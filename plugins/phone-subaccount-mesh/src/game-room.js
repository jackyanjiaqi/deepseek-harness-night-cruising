import {history,publicEvent} from './room-history.js'
import {LiveHub} from '../sdk/hub.js'
import {launch,readProfile,storeProfile} from './game-source.js'
import https from 'node:https'
import {readFile,mkdir,rename,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {randomBytes,randomUUID} from 'node:crypto'
import {canonical,verifyPlatformRecord} from './domain.js'
import {problem} from './identity.js'
import {roomIdentity,sha} from './room-identity.js'
import {CardTable} from './card-game.js'
import {DirectLink,rtcAvailable} from './rtc.js'
import {exchangeKey,sessionKey,seal,unseal} from '../web/room/wire.js'

const assets={'/':'index.html','/room.js':'room.js','/wire.js':'wire.js','/room.css':'room.css'}
async function json(req){
  if(req.headers['content-type']?.split(';')[0]!=='application/json')throw problem(415,'json-required')
  const chunks=[];let size=0
  for await(const chunk of req){size+=chunk.length;if(size>65536)throw problem(413,'request-too-large');chunks.push(chunk)}
  try{return JSON.parse(Buffer.concat(chunks))}catch{throw problem(400,'invalid-json')}
}
export class GameRoom {
  constructor(client,roomId){
    this.client=client;this.roomId=roomId;this.sessions=new Map();this.handshakes=0;this.chats=[];this.table=new CardTable()
    this.closed=false;this.stopping=null
  }
  state(){
    return {activityId:this.activityId,version:this.version,roomId:this.roomId,origin:this.origin,epoch:this.epoch,
      bind:this.probeDeployment?.bind,listenPort:this.probeDeployment?.listenPort,certHash:this.identity?.certHash,
      buildDigest:this.buildDigest,manifestDigest:this.manifestDigest,game:this.source?.game,profileName:this.profile?.name,table:{...this.table},
      chats:!this.source&&this.log?this.cardChat({start:0}).slice(-30):this.chats.slice(-30),historyError:!!this.log?.gaps.has(this.activityId),officialReview:this.officialReview}
  }
  checkpointPath(){
    const dir=join(this.client.config.dataDir,'room-state')
    return {dir,file:join(dir,sha(canonical([this.client.config.origin,this.client.id.subId,this.client.id.devicePub,this.activityId]))+'.json')}
  }
  async saveCheckpoint(){
    if(!this.alive())return
    const state={activityId:this.activityId,epoch:this.epoch,version:this.version,deployment:this.probeDeployment,
      profileId:this.profile?.id,table:structuredClone({...this.table})}
    const {dir,file}=this.checkpointPath()
    // Serialize local snapshots, including a candidate taking over on the same device.
    const write=async()=>{
      if(!this.alive())return
      await mkdir(dir,{recursive:true,mode:0o700})
      if(!this.alive())return
      const temp=file+'.'+randomUUID()
      try{
        await writeFile(temp,JSON.stringify(state),{mode:0o600,flag:'wx',flush:true})
        if(!this.alive())return
        await rename(temp,file)
      }
      finally{await rm(temp,{force:true})}
    }
    const previous=this.client.checkpointWrite || Promise.resolve()
    const next=previous.catch(()=>{}).then(write);this.client.checkpointWrite=next
    await next
  }
  alive(){
    if(this.closed || this.stopping || this.client.stopped || this.client.disposed)return false
    if(this.client.room===this)return true
    return this.client.candidate===this && this.client.room!=null
  }
  async closeServer(){
    if(this.server?.listening){
      this.server.closeAllConnections?.()
      await new Promise(resolve=>this.server.close(()=>resolve()))
    }
  }
  async registered(){
    return this.client.api('/host/rooms/registered',{roomId:this.roomId})
  }
  async prepareIdentity(host,credentialId){
    const identity=await roomIdentity(this.client,this.roomId,host,credentialId)
    const files=new Map()
    for(const [route,name] of Object.entries(assets))files.set(route,await readFile(new URL('../web/room/'+name,import.meta.url)))
    const buildDigest=sha(await readFile(new URL('card-game.js',import.meta.url)))
    return {identity,files,buildDigest}
  }
  async listenServer(port,bind){
    await new Promise((resolve,reject)=>{this.server.once('error',reject);this.server.listen(port,bind,resolve)})
  }
  async publishRoom(body){
    try{return await this.client.api('/host/rooms/open',body)}catch(err){
      if(err.status && err.status<500)throw err
      return this.client.api('/host/rooms/open',body)
    }
  }
  startTimers(){
    if(this.closed || this.stopping)return
    this.heartbeat=setInterval(()=>{this.heartbeatOnce().catch(()=>{})},10000).unref()
    this.timer=setInterval(()=>{
      for(const [k,s] of this.sessions){
        if(s.until<=Date.now()||(!s.live&&s.seatId&&Date.now()-s.last>20000)){
          this.presence(s,'suspended','disconnected')
          s.link?.close();this.sessions.delete(k)
        }
      }
    },5000).unref()
  }
  async start(advertised,options={}){
    if(!this.alive())throw problem(409,'room-offline')
    const {items}=await this.registered()
    if(!this.alive())throw problem(409,'room-offline')
    if(!options.activityId && !options.newActivity && items.length>1)throw problem(409,'room-activity-review')
    const saved=options.newActivity?null:options.activityId?items.find(a=>a.activityId===options.activityId):items[0]
    if(options.activityId && !saved)throw problem(409,'activity-unavailable')
    if(saved && options.expectedEpoch!==undefined && options.expectedEpoch!==saved.epoch)throw problem(409,'room-reconnected')
    if(saved && !saved.table)throw problem(409,'room-state-unavailable')
    this.activityId=saved?.activityId || randomUUID()
    let local
    if(saved){
      try{local=JSON.parse(await readFile(this.checkpointPath().file,'utf8'))}catch(e){if(e.code!=='ENOENT' && !(e instanceof SyntaxError))throw e}
      if(!this.alive())throw problem(409,'room-offline')
      const matches=local?.activityId===saved.activityId && canonical(local.table)===canonical(saved.table)
      if(saved.deployment.game)this.table={}
      Object.assign(this.table,matches?local.table:saved.table)
    }
    const external=advertised || process.env.NC_ROOM_PUBLIC_ORIGIN || saved?.deployment.origin
    let host
    if(external){
      let url
      try{url=new URL(external)}catch{}
      if(!url || url.protocol!=='https:' || url.origin!==external || url.hostname===new URL(this.client.config.origin).hostname)throw problem(400,'invalid-room-origin')
      host=url.hostname.replace(/^\[|\]$/g,'')
    }
    const credentialId=options.rotateCredential?randomUUID():saved?.deployment.credentialId
    const prepared=await this.prepareIdentity(host,credentialId)
    if(!this.alive())throw problem(409,'room-offline')
    this.identity=prepared.identity
    this.files=prepared.files
    this.buildDigest=prepared.buildDigest
    const profileId=options.profileId || (saved?.deployment.game && local?.profileId)
    if(saved && (!!profileId!==!!saved.deployment.game))throw problem(409,'room-deployment-mismatch')
    if(profileId){
      const profile=this.profile=await readProfile(this.client,profileId)
      if(profile.roomId!==this.roomId || (options.profileId && profile.revision!==options.profileRevision) ||
        (saved && profile.buildDigest && saved.deployment.buildDigest!==profile.buildDigest))throw problem(409,'source-changed')
      if(options.move && this.client.room?.source){
        if(this.client.room.profile.revision!==profile.revision)throw problem(409,'source-changed')
        this.source=this.client.room.source.retain()
      }else this.source=await launch(profile.raw,profile.revision,{stateFile:this.checkpointPath().file+'.match',restore:!!saved})
      if(!this.alive()){await this.source.release();throw problem(409,'room-offline')}
      this.files=this.source.files
      this.buildDigest=this.source.buildDigest
      if(!saved)this.table={version:0,game:{}}
      this.source.child?.exit.then(()=>this.client.closeRoom('host-interrupted',this)).catch(()=>{})
    }
    this.manifest=Object.fromEntries([...this.files].map(([route,bytes])=>[route,sha(bytes)]))
    this.manifestDigest=sha(canonical(this.manifest))
    this.cacheKey=randomBytes(32)
    if(this.source && saved && (saved.deployment.buildDigest!==this.buildDigest||saved.deployment.manifestDigest!==this.manifestDigest))throw problem(409,'room-deployment-mismatch')
    this.server=https.createServer({cert:this.identity.cert,key:this.identity.key,minVersion:'TLSv1.2'},(req,res)=>this.serve(req,res))
    const bind=this.client.publisher?'127.0.0.1':process.env.NC_ROOM_BIND || saved?.deployment.bind || (external && !['localhost','127.0.0.1','::1'].includes(host)?(host.includes(':')?'::':'0.0.0.0'):'127.0.0.1')
    const port=this.client.publisher?.local??Number(process.env.NC_ROOM_PORT ?? (saved?.deployment.listenPort && !options.move?saved.deployment.listenPort:external?(new URL(external).port||443):0))
    if(!this.alive())throw problem(409,'room-offline')
    await this.listenServer(port,bind)
    if(!this.alive()){
      await this.closeServer()
      throw problem(409,'room-offline')
    }
    const alias=new URL(this.client.config.origin).hostname==='localhost'?'127.0.0.1':'localhost'
    this.origin=external || 'https://'+alias+':'+this.server.address().port
    const deployment={access:'ticket-first/v1',roomId:this.roomId,origin:this.origin,hostAccount:this.client.id.subId,hostDevice:this.client.id.devicePub,
      roomCert:this.identity.roomCert,buildDigest:this.buildDigest,manifestDigest:this.manifestDigest}
    if(this.source)deployment.game=this.source.game
    Object.assign(deployment,{activityId:this.activityId,requestId:randomUUID(),expectedEpoch:saved?.epoch??null,
      expectedVersion:saved?.version??null,...(credentialId?{credentialId}:{}),bind,listenPort:this.server.address().port,move:!!options.move,reason:options.reason||''})
    this.probeDeployment={...(deployment.game?{game:deployment.game}:{}),access:deployment.access,origin:this.origin,roomCert:this.identity.roomCert,certHash:this.identity.certHash,
      buildDigest:this.buildDigest,manifestDigest:this.manifestDigest,...(credentialId?{credentialId}:{}),bind,listenPort:this.server.address().port}
    const body={deployment,sig:this.identity.sign('room/publish/v1',deployment)}
    const response=await this.publishRoom(body)
    if(!this.alive()){
      if(response?.epoch)await this.client.api('/host/rooms/close',{epoch:response.epoch}).catch(()=>{})
      await this.closeServer()
      throw problem(409,'room-offline')
    }
    const {epoch,version,table}=response
    this.version=version
    this.epoch=epoch
    Object.assign(this.table,table)
    this.log=history(this.client)
    this.log.open(this,!!saved)
    this.lastChatSeq=String(this.log.tail(this.activityId))
    this.chats=this.log.read(this.activityId,Math.max(0,this.log.tail(this.activityId)-80),80)
      .filter(e=>e.type==='chat.message').map(e=>({id:e.eventId,name:e.actor.displayName,message:e.data.text}))
    if(this.source?.live)this.live=new LiveHub(this,this.source)
    this.startTimers()
    await this.saveCheckpoint()
    if(this.profile)await storeProfile(this.client,{...this.profile,buildDigest:this.buildDigest,origin:this.origin,activityId:this.activityId,linked:true})
    if(!this.alive()){
      await this.stop().catch(()=>{})
      throw problem(409,'room-offline')
    }
    return this.state()
  }
  async heartbeatOnce(){
    if(!this.alive())return
    const epoch=this.epoch
    try{await this.source?.check()}catch{await this.client.closeRoom('host-interrupted',this);return}
    try{
      let active=[]
      try{active=this.log?.members(this.activityId).filter(m=>m.status!=='left')||[]}
      catch{this.log?.gaps.set(this.activityId,new Date().toISOString())}
      const heartbeat=await this.client.api('/host/rooms/heartbeat',{epoch,visits:active.map(m=>m.visitId)})
      if(!this.alive() || this.client.room!==this || this.epoch!==epoch)return
      const closed=new Set(heartbeat.closedVisits)
      for(const m of active)if(closed.has(m.visitId))this.presence(m,'left','confirmed')
      this.officialReview=heartbeat.officialReview
    }catch(e){
      if(e.code==='room-reconnected' && !this.closed && this.client.room===this &&
          this.epoch===epoch && !this.client.candidate)
        await this.client.closeRoom('host-interrupted',this).catch(()=>{})
    }
  }
  async suspendListener(){
    this.suspended=true
    this.log.add(this,'room.migrating',{})
    for(const session of this.sessions.values()){this.presence(session,'suspended','migrating');session.link?.close()}
    this.sessions.clear()
    if(this.server.listening)await new Promise(resolve=>{this.server.close(resolve);this.server.closeAllConnections()})
  }
  async resumeListener(){
    if(this.closed)return
    await new Promise((resolve,reject)=>{
      const failed=error=>reject(error)
      this.server.once('error',failed)
      this.server.listen(this.probeDeployment.listenPort,this.probeDeployment.bind,()=>{this.server.off('error',failed);resolve()})
    })
    this.suspended=false
  }
  stop(reason){
    if(this.stopping)return this.stopping
    this.closed=true
    this.stopping=(async()=>{
      clearInterval(this.timer);clearInterval(this.heartbeat);this.timer=null;this.heartbeat=null
      for(const s of this.sessions.values())this.presence(s,'suspended','host')
      this.live?.close()
      await this.closeServer()
      await this.source?.release()
      for(const s of this.sessions.values())s.link?.close()
      this.sessions.clear()
      if(this.epoch)await this.client.api('/host/rooms/close',{epoch:this.epoch,reason})
    })()
    return this.stopping
  }
  presence(s,status,reason){
    try{this.log?.member(this,s,status,reason)}catch{ /* A storage error must never prevent revocation. */ }
  }
  connected(s){
    if(!s.seatId||s.online)return
    s.online=true
    this.presence(s,'online')
  }
  chatPage(s,after){
    const start=Math.max(s.start||0,Number.isSafeInteger(+after)?+after:0)
    const events=this.log.read(this.activityId,start,24)
    return {events:events.map(e=>publicEvent(e,s)).filter(Boolean),through:events.at(-1)?.seq||String(start)}
  }
  cardChat(s){
    const types={'member.online':'上线','member.suspended':'掉线暂离','member.resumed':'原席恢复','member.left':'正式离场'}
    return this.log.read(this.activityId,Math.max(s.start,this.log.tail(this.activityId)-80),80)
      .filter(e=>e.type==='chat.message'||types[e.type])
      .map(e=>e.data.member?{system:true,name:'系统',message:e.data.member.displayName+' · '+types[e.type]}:
        {name:e.actor.displayName,message:e.data.text})
  }
  chat(s,{message,clientMessageId,challenge,mode}){
    const before=this.lastChatSeq
    const e=this.log.send(this,s,message,clientMessageId)
    if(!this.chats.some(c=>c.id===e.eventId)){
      this.chats.push({id:e.eventId,name:e.actor.displayName,message:e.data.text})
      if(this.chats.length>80)this.chats.shift()
    }
    const receipt={clientMessageId,messageId:e.data.messageId,eventId:e.eventId,status:'accepted'}
    if(challenge&&s&&this.lastChatSeq!==before&&['builtin','custom'].includes(mode)&&e.epoch===this.epoch&&e.visitId===s.visitId){
      const proof={activityId:this.activityId,epoch:this.epoch,visitId:s.visitId,seatId:s.seatId,
        buildDigest:this.buildDigest,challenge,mode,messageId:e.data.messageId,eventId:e.eventId,
        contentDigest:sha(e.data.text),gameAction:s.live?.played===true}
      receipt.proof=proof
      receipt.roomSig=this.identity.sign('room/chat/v1',proof)
    }
    return receipt
  }
  async ownerAction(body){
    const {version,input,operationId}=body
    if(this.live||version!==this.table.version)throw problem(409,'room-table-changed')
    const move={version,input,operationId,epoch:this.epoch,activityId:this.activityId}
    if(this.source)move.result=await this.source.step(structuredClone(this.table),input)
    if(!this.alive()||this.suspended||this.client.room!==this)throw problem(409,'room-reconnected')
    const {table,played}=await this.client.api('/host/rooms/owner-action',{move,sig:this.identity.sign('room/owner-action/v1',move)})
    if(table.version>this.table.version){Object.assign(this.table,table);await this.saveCheckpoint()}
    return {table:this.table,played}
  }
  async hello({contract,clientPub}){
    let ticket
    try{ticket=verifyPlatformRecord(contract,this.client.config.pin,'dsh-room-ticket','room/locate')}
    catch{throw problem(403,'ticket-required')}
    if(ticket.exp*1000<=Date.now() || ticket.epoch!==this.epoch || ticket.roomId!==this.roomId || ticket.origin!==this.origin ||
        ticket.hostAccount!==this.client.id.subId || ticket.certHash!==this.identity.certHash ||
        ticket.manifestDigest!==this.manifestDigest)throw problem(403,'room-deployment-mismatch')
    const ticketId=ticket.ticketId
    if(typeof ticketId!=='string'|| !/^ticket_[\w-]{36}$/.test(ticketId)||typeof clientPub!=='string'|| !/^[\w-]{87}$/.test(clientPub))throw problem(400,'invalid-challenge')
    // Reserve before the asynchronous exchange so concurrent handshakes cannot all grab the last slot.
    if(this.handshakes+[...this.sessions.values()].filter(s=>!s.pass).length>=1000)throw problem(503,'room-busy')
    this.handshakes++
    try{
      const pair=await exchangeKey()
      const nonce=randomBytes(32).toString('base64url'),until=Math.floor(Date.now()/1000)+60
      const hello={access:'ticket-first/v1',manifestDigest:this.manifestDigest,ticketId,clientPub,serverPub:pair.pub,epoch:this.epoch,certHash:this.identity.certHash,nonce,until}
      const key=await sessionKey(pair.privateKey,clientPub,hello)
      if(this.closed || this.suspended || ticket.epoch!==this.epoch)throw problem(409,'room-offline')
      this.sessions.set(nonce,{key,ticketId,until:until*1000,seq:0})
      return {hello,roomSig:this.identity.sign('room/hello/v1',hello)}
    }finally{this.handshakes--}
  }
  async frame(f,carrier){
    const s=this.sessions.get(f.nonce)
    if(!s || s.until<=Date.now() || !Number.isSafeInteger(f.seq) || f.seq<=s.seq || s.busy)throw problem(403,'invalid-room-frame')
    s.busy=true
    try{
      let value
      try{value=await unseal(s.key,f,'player')}catch{throw problem(403,'invalid-room-frame')}
      s.seq=f.seq
      const entering=value.action==='enter',action=entering?'enter':'access'
      if(entering){
        if(s.pass)throw problem(409,'already-entered')
        const p=verifyPlatformRecord(value.pass,this.client.config.pin,'dsh-room-pass','room/enter')
        if(p.epoch!==this.epoch || p.nonce!==f.nonce || p.certHash!==this.identity.certHash || p.ticketId!==s.ticketId || p.joinBy*1000<=Date.now())throw problem(403,'invalid-room-pass')
      }else if(!s.pass)throw problem(403,'ticket-required')
      const pass=entering?value.pass:s.pass
      if(this.closed || this.suspended || !this.client.presence)throw problem(409,'room-offline')
      if(value.action==='leave'){
        const exit=verifyPlatformRecord(value.exit,this.client.config.pin,'dsh-room-exit','room/left')
        if(exit.visitId!==s.visitId||exit.seat!==s.seatId||exit.activityId!==this.activityId||exit.ticketId!==s.ticketId)
          throw problem(403,'room-seat-unavailable')
        this.presence(s,'left','left')
        s.until=0
        return seal(s.key,f.nonce,f.seq,'room',{left:true})
      }
      const check={pass,action:value.action==='play'?'play':action,...(s.visitId?{visitId:s.visitId}:{}),
        ...(value.action==='play'?{move:{card:value.card,version:value.version}}:{})}
      const validate=body=>this.client.api('/host/rooms/check',{...body,roomSig:this.identity.sign('room/check/v1',body)})
      if(!entering && this.live && this.live.peers.get(s.live?.id)!==s.live)throw problem(403,'room-seat-unavailable')
      const release=entering&&this.live?.reserve(s)
      let validated
      try{validated=await validate(check)}finally{if(release)release()}
      let {name,visitId,table,played}=validated
      if(value.action==='interact'){
        if(!this.source)throw problem(400,'invalid-action')
        const {version,operationId,input,deviceSig}=value
        if(version===table.version){
          const result=await this.source.step(table,input)
          ;({table,played}=await validate({...check,action:'interact',move:{version,operationId,input,deviceSig,result}}))
          if(played&&s.live&&input==='ready'){
            s.live.ready=true
            this.log.add(this,'member.ready',{member:{seatId:s.seatId,displayName:s.name}},undefined,s.visitId,'ready/'+s.visitId)
          }
        }
      }
      if(this.closed || this.suspended || !this.client.presence)throw problem(409,'room-offline')
      s.last=Date.now()
      if(entering){
        for(const [nonce,old] of this.sessions)if(old!==s&&old.seatId===validated.seat){
          if(old.visitId!==visitId)this.presence(old,'left','new-visit')
          old.until=0;this.sessions.delete(nonce)
        }
        Object.assign(s,{pass,visitId,name,seatId:validated.seat,until:pass.exp*1000,start:this.log.firstForVisit(this.activityId,validated.seat,visitId)})
        if(this.live)this.live.admit(s,validated,validate)
        else this.connected(s)
      }
      if(table && table.version>this.table.version){Object.assign(this.table,table);await this.saveCheckpoint()}
      if(value.action==='preload-key')return seal(s.key,f.nonce,f.seq,'room',{key:this.cacheKey.toString('base64url')})
      if(value.action==='asset'){
        const asset=this.files.get(value.path)
        if(!asset)throw problem(404,'unknown-asset')
        return seal(s.key,f.nonce,f.seq,'room',{path:value.path,bytes:asset.toString('base64')})
      }
      let error
      let receipt
      if(value.action==='chat')receipt=this.chat(s,value)
      else if(value.action==='play' && !played)error='请按从小到大的顺序出牌，查看最新桌面后再试。'
      else if(value.action==='signal'){
        if(carrier!=='https'||!rtcAvailable)throw problem(409,'webrtc-unavailable')
        if(this.live)this.live.signal(s,value.packets)
        else if(!s.link || s.link.closed){
          s.signals=[]
          s.link=new DirectLink('room-'+f.nonce,this.client.iceServers||[],packet=>s.signals.push(packet),async raw=>{
            try{
              const incoming=JSON.parse(raw)
              if(incoming.nonce!==f.nonce)return
              const reply=await this.frame(incoming,'webrtc')
              s.link?.channel?.sendMessage(JSON.stringify(reply))
            }catch{s.link?.close()}
          },'ticket-room-v1')
        }
        if(!this.live)for(const packet of value.packets||[])s.link.apply(packet)
      }else if(!['enter','read','chat','play','interact'].includes(value.action))throw problem(400,'invalid-action')
      return seal(s.key,f.nonce,f.seq,'room',{...(entering?{manifest:this.manifest,visitId:s.visitId,chatVerified:validated.chatVerified}:{}),...(this.live?{live:true,played}:{}),name,carrier,chats:this.source?[]:this.cardChat(s),...(!this.live&&this.source?{...this.chatPage(s,value.after),receipt}:{}),game:this.table.game,cards:this.table.cards,version:this.table.version,
        rtc:rtcAvailable,signals:value.action==='signal'?s.signals.splice(0):[],error})
    }finally{s.busy=false}
  }
  async preload(record){
    const permit=verifyPlatformRecord(record,this.client.config.pin,'dsh-preload','room/preload')
    if(permit.exp*1000<=Date.now() || permit.epoch!==this.epoch || permit.activityId!==this.activityId ||
      permit.origin!==this.origin || permit.hostAccount!==this.client.id.subId || permit.certHash!==this.identity.certHash ||
      permit.manifestDigest!==this.manifestDigest)throw problem(403,'ticket-required')
    const key=await crypto.subtle.importKey('raw',this.cacheKey,'AES-GCM',false,['encrypt'])
    const bundle=Object.fromEntries([...this.files].filter(([path])=>!this.source||path==='/').map(([path,bytes])=>[path,bytes.toString('base64')]))
    return seal(key,this.manifestDigest,1,'preload',bundle)
  }
  async serve(req,res){
    const platform=this.client.config.origin
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors "+platform+"; form-action 'none'")
    try{
      if(!this.closed && !this.suspended && this.probeDeployment && req.method==='POST' && req.url==='/room-recheck'){
        const input=await json(req)
        const record=verifyPlatformRecord(input,this.client.config.pin,'dsh-room-probe','room/recheck')
        if(record.exp*1000<=Date.now() || record.activityId!==this.activityId ||
          (this.epoch?record.epoch!==this.epoch:record.epoch!=null) ||
          record.digest!==sha(canonical(this.probeDeployment)))throw problem(403,'room-recheck-failed')
        await this.source?.check()
        if(record.tableVersion!==this.table.version)throw problem(409,'room-table-changed')
        res.setHeader('content-type','application/json')
        res.end(JSON.stringify({sig:this.identity.sign('room/recheck/v1',input)}));return
      }
      if(this.closed||this.suspended||!this.epoch)throw problem(503,'room-offline')
      const path=new URL(req.url,this.origin).pathname
      // HTTPS authenticates the publisher. No navigation, HEAD, range or static-file
      // handler serves room bytes. Only the checked session's encrypted asset action does.
      if(!['/hello','/frame','/preload'].includes(path) || !['POST','OPTIONS'].includes(req.method)){
        res.writeHead(403);res.end();return
      }
      if(req.headers.host!==new URL(this.origin).host)throw problem(403,'invalid-room-origin')
      const caller=req.headers.origin
      if(caller && caller!==platform && caller!=='null')throw problem(403,'origin-rejected')
      if(caller){
        res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Origin',caller)
      }
      if(req.method==='OPTIONS'){
        res.writeHead(204,{'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'content-type'});res.end();return
      }
      const input=await json(req)
      const result=path==='/preload'?await this.preload(input):path==='/hello'?await this.hello(input):await this.frame(input,'https')
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result))
    }catch(err){if(!res.destroyed){res.writeHead(err.status||400,{'Content-Type':'application/json'});res.end(JSON.stringify({code:err.code||'invalid-room-request'}))}}
  }
}
