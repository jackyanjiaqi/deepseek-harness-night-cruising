import {startPublisher} from './room-gateway.js'
import {attachTunnel} from './room-tunnel.js'
import {GameRoom} from './game-room.js'
import { WorkspaceReads } from './workspaces.js'
import {WebSocket} from 'undici'
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { canonical,verifyPlatformRecord } from './domain.js'
import { encodedKey, problem, proof, request } from './identity.js'
import { checkPresence, frameCrypto, hello } from './channel.js'
import { DirectLink, rtcAvailable } from './rtc.js'

import {closeHistory} from './room-history.js'
export class NetworkClient {
  constructor(config, identity) {
    this.config = config
    this.id = identity
    this.links = new Map()
    this.received = new Map()
    this.inbox = []
    this.workspaceReads = new WorkspaceReads(this)
    // Narrow extension point: inbound command types served by sibling plugins.
    this.commandOps = new Map()
    this.seq = 0
    this.pipeline = Promise.resolve()
  }
  api(route,body) { return request(this.config,route,body,this.id.token) }
  /**
   * Narrow extension point: let a sibling plugin (e.g. dsh-mesh-safe-command)
   * serve one inbound command type over this authenticated link. The handler
   * runs only after permitted()/challenge validation; the registering plugin
   * owns its own gating and error semantics.
   * @param type - inbound frame `value.type` to handle.
   * @param handler - async (value, peer) => result; replied as `<type>/reply`.
   * @returns disposer removing the registration.
   */
  registerCommand(type, handler) {
    if (typeof type !== 'string' || type === '') throw Error('registerCommand: type must be non-empty')
    if (typeof handler !== 'function') throw Error('registerCommand: handler must be a function')
    this.commandOps.set(type, handler)
    return () => { this.commandOps.delete(type) }
  }
  unregisterCommand(type) { this.commandOps.delete(type) }
  state() {
    return {subId:this.id.subId,displayName:this.id.displayName,domainId:this.id.domainId,peerId:this.id.peerId,online:!!this.presence,
      expiresAt:this.id.expiresAt,remembered:!!this.id.sealed,
      roomUpdate:this.roomUpdate,room:this.room?.epoch?this.room.state():null,webRTC:rtcAvailable,inbox:[...this.inbox],directPeers:[...this.links].filter(([,v])=>v.link.ready).map(([id])=>id)}
  }
  openRoom(roomId,origin,options={}) {
    const key=JSON.stringify([roomId,origin,options])
    if(this.opening?.key===key)return this.opening.promise
    const promise=this.startRoom(roomId,origin,options).finally(()=>{if(this.opening?.promise===promise)this.opening=null})
    if(!this.opening)this.opening={key,promise}
    return promise
  }
  async startRoom(roomId,origin,options) {
    if(this.publisher && origin && origin!==this.publisher.origin)throw problem(409,'room-address-changed')
    if(options.move && this.room?.epoch){
      const current=this.room
      if(current.roomId!==roomId || options.activityId!==current.activityId || options.expectedEpoch!==current.epoch || this.candidate)throw problem(409,'room-reconnected')
      const candidate=new GameRoom(this,roomId);this.candidate=candidate
      const target=new URL(origin || current.origin)
      const samePort=!!this.publisher || Number(process.env.NC_ROOM_PORT??(target.port||443))===current.probeDeployment.listenPort
      try{
        if(samePort)await current.suspendListener()
        const result=await candidate.start(origin,options)
        if(this.room!==current)throw problem(409,'room-reconnected')
        this.room=candidate
        this.candidate=null
        await current.stop().catch(()=>{})
        return result
      }catch(err){
        await candidate.stop().catch(()=>{})
        if(samePort && this.room===current && !current.closed)await current.resumeListener()
        throw err
      }
      finally{this.candidate=null}
    }
    if(this.room)throw problem(409,'room-already-open')
    const room=new GameRoom(this,roomId)
    this.room=room
    try{
      if(process.env.NC_ROOM_GATEWAY_BIN){
        const gateway=await startPublisher(this,roomId,process.env.NC_ROOM_GATEWAY_BIN)
        if(this.room!==room || this.stopped || (origin && origin!==gateway.origin)){
          await gateway.stop()
          throw problem(409,'room-address-changed')
        }
        this.publisher=gateway
        origin=gateway.origin
      }
      const result=await room.start(origin,options)
      if(this.room!==room || this.stopped || this.publisher?.exited)throw problem(409,'room-offline')
      this.publisher?.activate()
      return result
    }catch(err){
      if(this.room===room)await this.closeRoom().catch(()=>{})
      else await room.stop().catch(()=>{})
      throw err
    }
  }
  async closeRoom(reason,expected){
    if(expected && this.room!==expected)return {ok:true}
    const room=this.room,publisher=this.publisher,candidate=this.candidate
    this.room=null;this.publisher=null;this.candidate=null
    const rooms=[...new Set([room,candidate].filter(Boolean))]
    await Promise.all([...rooms.map(item=>item.stop(reason)),publisher?.stop()])
    return {ok:true}
  }
  async offerPretest(input) {
    const live=this.room?.epoch && this.room.roomId===input.roomId ? this.room : null
    if(!live)throw problem(409,'room-offline')
    if(input.epoch!==undefined && input.epoch!==live.epoch)throw problem(409,'room-reconnected')
    if(live.buildDigest!==input.buildDigest || live.manifestDigest!==input.manifestDigest)throw problem(409,'room-deployment-mismatch')
    if(live.source){
      try{await live.source.check()}catch{
        await this.closeRoom('host-interrupted',live)
        throw problem(409,'room-offline')
      }
      if(live!==this.room||live.closed)throw problem(409,'room-reconnected')
    }
    const identity=live.identity
    const purpose=input.delivery==='free-board'?'subaccount/issue-free-board':
      input.delivery==='bearer-ticket'?'subaccount/issue-bearer-ticket':'subaccount/issue-private-pretest'
    const g = {v:3,activityId:live.activityId,epoch:live.epoch,roomCert:identity.roomCert,purpose,grantId:input.grantId,
      roomAccountId:this.id.subId,domainId:this.id.domainId,hostId:this.id.devicePub,
      roomId:input.roomId,holderSubId:purpose==='subaccount/issue-private-pretest'?input.holderSubId:null,label:input.label,
      notBefore:input.notBefore,notAfter:input.notAfter,buildDigest:input.buildDigest,manifestDigest:input.manifestDigest}
    return this.api('/host/pretest-offers',{grant:g,roomSig:identity.sign('room/issue/v1',g),sig:proof(this.id.privateKey,canonical(g))})
  }
  async syncRoomUpdates(){
    const {items}=await this.api('/account/room-updates')
    for(const update of items){
      const ticket=verifyPlatformRecord(update.ticket,this.config.pin,'dsh-room-certificate','ticket/publish')
      if(ticket.ticketId!==update.ticketId || ticket.activityId!==update.activityId || ticket.version!==Number(update.version))throw problem(403,'room-certificate-mismatch')
      await this.api('/account/room-updates/ack',{ticketId:ticket.ticketId,version:ticket.version})
      this.roomUpdate='门票已更新 · '+ticket.roomId
    }
    const incoming=await this.api('/account/prechecks').catch(()=>null)
    const last=incoming?.items?.[0]
    if(last && last.id!==this.latestCheck){
      this.latestCheck=last.id
      const text={'precheck/pass':'预检通过，可按票面时间入场','precheck/deferred':'活动延期，等待复检',
        'precheck/pending':'预检待人工核对','precheck/closed':'活动已关闭，请查看门票记录'}[last.kind]
      if(text)this.roomUpdate=text+' · '+last.ticketId
    }
  }
  async start() {
    if (this.stopped) throw problem(503,'mesh-stopped')
    this.challenge = null
    this.ephemeral = generateKeyPairSync('x25519')
    const url = new URL('/mesh/v1',this.config.origin)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    this.ws = new WebSocket(url,{dispatcher:this.config.dispatcher})
    await new Promise((resolve,reject)=>{
      const socket=this.ws
      const timer = setTimeout(()=>{reject(problem(503,'mesh-unavailable'));socket.close()},12000)
      const finish = fn => {clearTimeout(timer);fn()}
      socket.onclose = event => {
        if (socket !== this.ws){finish(()=>reject(problem(503,'mesh-disconnected')));return}
        if (event.code === 1000 && event.reason === 'reconnected') this.stopped=true
        this.cleanup();finish(()=>reject(problem(503,'mesh-disconnected')))
        if(this.id.sealed)this.id.privateKey=undefined
      }
      this.ws.onerror = () => finish(()=>reject(problem(503,'mesh-unavailable')))
      this.ws.onmessage = ({data}) => {
        if(socket!==this.ws || this.stopped)return
        try {
          const frame = JSON.parse(data)
          if (this.presence) {
            if (frame.type === 'room-tunnel')attachTunnel(this,frame)
            if (frame.type === 'room-updated')this.enqueue(()=>this.syncRoomUpdates())
            if (frame.type === 'peers-changed') this.enqueue(()=>this.connectOwnDevices())
            if (frame.type === 'ticket-challenge' || frame.type === 'precheck-request') {
              const {subject,requestId}=frame
              if(frame.type==='precheck-request' && (!this.room?.epoch || this.room.epoch!==subject?.epoch ||
                this.room.activityId!==subject?.activityId || this.room.roomId!==subject?.roomId))return
              if(subject?.roomAccountId===this.id.subId && subject.domainId===this.id.domainId && subject.hostDevice===this.id.devicePub &&
                  typeof requestId==='string' && typeof subject.ticketId==='string') {
                const nonce=randomBytes(32).toString('base64url')
                const sig=proof(this.id.privateKey,canonical({...subject,purpose:'dsh-private-ticket/challenge',requestId,nonce}))
                this.ws.send(JSON.stringify({type:'ticket-challenge-reply',requestId,nonce,sig}))
              }
            }
            if (frame.type === 'relay') this.enqueue(()=>this.receive(frame,'relay'))
            return
          }
          if (frame.type === 'challenge' && !this.challenge) {
            this.challenge = frame.challenge
            const xpk = encodedKey(this.ephemeral.publicKey)
            this.ws.send(JSON.stringify({type:'authenticate',token:this.id.token,xpk,workspaceReader:this.config.readWorkspace?1:undefined,webRTC:rtcAvailable,
              sig:proof(this.id.privateKey,hello({peerId:this.id.peerId,challenge:this.challenge,xpk}))}))
          } else if (frame.type === 'ready') {
            const p = checkPresence(frame.presence,this.config.pin)
            if (p.peerId !== this.id.peerId || p.challenge !== this.challenge || p.xpk !== encodedKey(this.ephemeral.publicKey)) throw Error('mesh-binding')
            this.iceServers=this.config.iceServers?.length ? this.config.iceServers : (frame.stunServers || [])
            this.presence = p
            this.enqueue(()=>this.syncRoomUpdates())
            finish(resolve)
          } else throw Error('unexpected-handshake')
        } catch (e) {finish(()=>reject(e));socket.close()}
      }
    })
  }
  enqueue(fn) {
    this.pipeline = this.pipeline.then(fn).catch(()=>{}) // Discard unauthenticated or stale frames.
  }
  cleanup() {
    void this.closeRoom().catch(()=>{})
    this.presence = null
    for (const {link} of this.links.values()) link.close()
    this.links.clear()
    this.received.clear()
    this.workspaceReads.clear()
  }
  close() {
    this.stopped=true
    clearTimeout(this.expiryTimer)
    this.cleanup()
    closeHistory(this)
    this.ws?.close()
  }
  async logout() { this.close(); await this.api('/auth/logout',{}) }
  async peers() {
    if (!this.presence) throw problem(503,'mesh-offline')
    const {peers} = await this.api('/mesh/peers')
    const authorized = peers.map(({peerId,presence})=>{
      const p = checkPresence(presence,this.config.pin)
      if (p.peerId !== peerId) throw Error('peer-mismatch')
      return p
    })
    const challenges=new Map(authorized.map(p=>[p.peerId,p.challenge]))
    for (const [id,entry] of this.links) {
      if(challenges.get(id)!==entry.challenge){entry.link.close();this.links.delete(id)}
    }
    return authorized
  }
  async permitted(peerId) {
    const peer = (await this.peers()).find(p=>p.peerId === peerId)
    if (!peer) throw problem(403,'peer-unavailable')
    return peer
  }
  frame(peer,value,carrier) {
    const seq = ++this.seq
    const ciphertext = frameCrypto(this.ephemeral.privateKey,peer,this.presence,peer,seq,carrier).encrypt(value)
    return {seq,ciphertext}
  }
  relay(peer,value) {
    if (!this.presence) throw problem(503,'mesh-offline')
    const frame = this.frame(peer,value,'relay')
    this.ws.send(JSON.stringify({type:'relay',to:peer.peerId,id:value.id,...frame}))
  }
  direct(peer) {
    let entry = this.links.get(peer.peerId)
    if (entry && (entry.challenge !== peer.challenge || entry.link.closed)) {
      entry.link.close()
      this.links.delete(peer.peerId)
      entry = null
    }
    return entry?.link
  }
  makeLink(peer) {
    if (this.stopped || !this.presence) throw problem(503,'mesh-offline')
    const link = new DirectLink(peer.peerId,this.iceServers || [],packet=>{
      if (this.presence && this.direct(peer) === link) this.relay(peer,packet)
    },raw=>this.enqueue(async()=>{
      const frame = JSON.parse(raw)
      await this.receive({...frame,from:peer.peerId,presence:peer},'webrtc')
    }))
    this.links.set(peer.peerId,{challenge:peer.challenge,link})
    return link
  }
  async connectOwnDevices() {
    const presence=this.presence
    const peers=await this.peers()
    if (!presence || this.presence!==presence || !rtcAvailable) return
    for (const peer of peers) {
      if (peer.subId!==this.id.subId || peer.domainId!==this.id.domainId || peer.webRTC===false || this.direct(peer)) continue
      if (this.id.peerId<peer.peerId) this.makeLink(peer).offer()
      else this.relay(peer,{type:'connect'})
    }
  }
  async connect(peerId) {
    const p = await this.permitted(peerId)
    if (!rtcAvailable || p.webRTC === false) throw problem(503,'webrtc-unavailable')
    if (!this.direct(p)) {
      // One deterministic offerer also handles simultaneous requests to connect.
      if (this.id.peerId < p.peerId) this.makeLink(p).offer()
      else this.relay(p,{type:'connect'})
    }
    return {ok:true}
  }
  async send(peerId,text,preferRelay=false) {
    if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text)>8192) throw problem(400,'invalid-message')
    const peer = await this.permitted(peerId)
    const packet = {type:'message',id:randomUUID(),text}
    const link = this.direct(peer)
    if (!preferRelay && link?.ready) {
      const message = JSON.stringify(this.frame(peer,packet,'webrtc'))
      try {
        if (link.channel.sendMessage(message)) return {id:packet.id,transport:'webrtc',status:'sent'}
      } catch {
        // The native channel can close between isOpen() and sendMessage().
        link.close()
      }
    }
    this.relay(peer,packet)
    return {id:packet.id,transport:'relay',status:'sent'}
  }
  async receive(frame,carrier) {
    const peer = await this.permitted(frame.from)
    if (!this.presence || peer.challenge !== frame.presence?.challenge) return
    const slot = peer.peerId+'/'+carrier
    const last = this.received.get(slot)
    if (last?.challenge === peer.challenge && frame.seq <= last.seq) return
    const value = frameCrypto(this.ephemeral.privateKey,peer,peer,this.presence,frame.seq,carrier).decrypt(frame.ciphertext)
    this.received.set(slot,{seq:frame.seq,challenge:peer.challenge})
    if (carrier==='relay' && value.type?.startsWith('workspace-')) return this.workspaceReads.receive(peer,value)
    if (value.type === 'message' && typeof value.id === 'string' && typeof value.text === 'string' && Buffer.byteLength(value.text)<=8192) {
      this.inbox.push({id:value.id,from:peer.peerId,transport:carrier,text:value.text,at:new Date().toISOString()})
      if (this.inbox.length>200) this.inbox.shift()
    } else if (carrier === 'relay' && rtcAvailable) {
      let link = this.direct(peer)
      if (value.type === 'connect' && !link && this.id.peerId < peer.peerId) this.makeLink(peer).offer()
      if (value.type === 'description' && value.kind === 'offer' && this.id.peerId > peer.peerId && !link) link = this.makeLink(peer)
      link?.apply(value)
    } else if (this.commandOps.has(value.type)) {
      const result = await this.commandOps.get(value.type)(value, peer)
      this.relay(peer, { id: value.id, type: `${value.type}/reply`, ok: true, result })
    }
  }
}
