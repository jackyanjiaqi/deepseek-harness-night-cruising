import https from 'node:https'
import {readFile} from 'node:fs/promises'
import {randomBytes} from 'node:crypto'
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
    this.client=client;this.roomId=roomId;this.sessions=new Map();this.chats=[];this.table=new CardTable()
  }
  state(){return {roomId:this.roomId,origin:this.origin,epoch:this.epoch,certHash:this.identity?.certHash,buildDigest:this.buildDigest,manifestDigest:this.manifestDigest,chats:this.chats.slice(-30)}}
  async start(advertised){
    const external=advertised || process.env.NC_ROOM_PUBLIC_ORIGIN
    let host
    if(external){
      let url
      try{url=new URL(external)}catch{}
      if(!url || url.protocol!=='https:' || url.origin!==external || url.hostname===new URL(this.client.config.origin).hostname)throw problem(400,'invalid-room-origin')
      host=url.hostname.replace(/^\[|\]$/g,'')
    }
    this.identity=await roomIdentity(this.client,this.roomId,host)
    this.files=new Map()
    for(const [route,name] of Object.entries(assets)){
      this.files.set(route,await readFile(new URL('../web/room/'+name,import.meta.url)))
    }
    this.buildDigest=sha(await readFile(new URL('card-game.js',import.meta.url)))
    this.manifest=Object.fromEntries([...this.files].map(([route,bytes])=>[route,sha(bytes)]))
    this.manifestDigest=sha(canonical(this.manifest))
    this.server=https.createServer({cert:this.identity.cert,key:this.identity.key,minVersion:'TLSv1.2'},(req,res)=>this.serve(req,res))
    const bind=process.env.NC_ROOM_BIND || (advertised && !['localhost','127.0.0.1','::1'].includes(host)?(host.includes(':')?'::':'0.0.0.0'):'127.0.0.1')
    const port=Number(process.env.NC_ROOM_PORT ?? (external?(new URL(external).port||443):0))
    if(this.closed)throw problem(409,'room-offline')
    await new Promise((resolve,reject)=>{this.server.once('error',reject);this.server.listen(port,bind,resolve)})
    const alias=new URL(this.client.config.origin).hostname==='localhost'?'127.0.0.1':'localhost'
    this.origin=external || 'https://'+alias+':'+this.server.address().port
    const deployment={access:'ticket-first/v1',roomId:this.roomId,origin:this.origin,hostAccount:this.client.id.subId,hostDevice:this.client.id.devicePub,
      roomCert:this.identity.roomCert,buildDigest:this.buildDigest,manifestDigest:this.manifestDigest}
    const {epoch}=await this.client.api('/host/rooms/open',{deployment,sig:this.identity.sign('room/publish/v1',deployment)})
    this.epoch=epoch
    if(this.closed){await this.client.api('/host/rooms/close',{epoch});throw problem(409,'room-offline')}
    this.timer=setInterval(()=>{for(const [k,s] of this.sessions)if(s.until<=Date.now()){s.link?.close();this.sessions.delete(k)}},15000).unref()
    return this.state()
  }
  async stop(){
    this.closed=true;clearInterval(this.timer)
    if(this.server?.listening){this.server.close();this.server.closeAllConnections()}
    for(const s of this.sessions.values())s.link?.close()
    this.sessions.clear()
    if(this.epoch)await this.client.api('/host/rooms/close',{epoch:this.epoch})
  }
  chat(name,message){
    if(typeof message!=='string'||!message.trim()||message.length>1000)throw problem(400,'invalid-message')
    this.chats.push({name,message:message.trim()});if(this.chats.length>80)this.chats.shift()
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
    if([...this.sessions.values()].filter(s=>!s.pass).length>=1000)throw problem(503,'room-busy')
    const pair=await exchangeKey()
    const nonce=randomBytes(32).toString('base64url'),until=Math.floor(Date.now()/1000)+60
    const hello={access:'ticket-first/v1',manifestDigest:this.manifestDigest,ticketId,clientPub,serverPub:pair.pub,epoch:this.epoch,certHash:this.identity.certHash,nonce,until}
    const key=await sessionKey(pair.privateKey,clientPub,hello)
    this.sessions.set(nonce,{key,ticketId,until:until*1000,seq:0})
    return {hello,roomSig:this.identity.sign('room/hello/v1',hello)}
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
      const {name}=await this.client.api('/host/rooms/check',{pass,action,roomSig:this.identity.sign('room/check/v1',{pass,action})})
      if(this.closed || !this.client.presence)throw problem(409,'room-offline')
      if(entering){s.pass=pass;s.until=pass.exp*1000}
      if(value.action==='asset'){
        const asset=this.files.get(value.path)
        if(!asset)throw problem(404,'unknown-asset')
        return seal(s.key,f.nonce,f.seq,'room',{path:value.path,bytes:asset.toString('base64')})
      }
      let error
      if(value.action==='chat')this.chat(name,value.message)
      else if(value.action==='play' && !this.table.play(value.card,value.version))error='请按从小到大的顺序出牌，查看最新桌面后再试。'
      else if(value.action==='signal'){
        if(carrier!=='https'||!rtcAvailable)throw problem(409,'webrtc-unavailable')
        if(!s.link || s.link.closed){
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
        for(const packet of value.packets||[])s.link.apply(packet)
      }else if(!['enter','read','chat','play'].includes(value.action))throw problem(400,'invalid-action')
      return seal(s.key,f.nonce,f.seq,'room',{...(entering?{manifest:this.manifest}:{}),name,carrier,chats:this.chats,cards:this.table.cards,version:this.table.version,
        rtc:rtcAvailable,signals:value.action==='signal'?s.signals.splice(0):[],error})
    }finally{s.busy=false}
  }
  async serve(req,res){
    const platform=this.client.config.origin
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors "+platform+"; form-action 'none'")
    try{
      if(this.closed||!this.epoch)throw problem(503,'room-offline')
      const path=new URL(req.url,this.origin).pathname
      // HTTPS authenticates the publisher. No navigation, HEAD, range or static-file
      // handler serves room bytes. Only the checked session's encrypted asset action does.
      if(!['/hello','/frame'].includes(path) || !['POST','OPTIONS'].includes(req.method)){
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
      const result=path==='/hello'?await this.hello(input):await this.frame(input,'https')
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result))
    }catch(err){if(!res.destroyed){res.writeHead(err.status||400,{'Content-Type':'application/json'});res.end(JSON.stringify({code:err.code||'invalid-room-request'}))}}
  }
}
