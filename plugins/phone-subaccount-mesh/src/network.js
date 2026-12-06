import {GameRoom} from './game-room.js'
import {roomIdentity} from './room-identity.js'
import { WorkspaceReads } from './workspaces.js'
import {WebSocket} from 'undici'
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { canonical } from './domain.js'
import { encodedKey, problem, proof, request } from './identity.js'
import { checkPresence, frameCrypto, hello } from './channel.js'
import { DirectLink, rtcAvailable } from './rtc.js'

export class NetworkClient {
  constructor(config, identity) {
    this.config = config
    this.id = identity
    this.links = new Map()
    this.received = new Map()
    this.inbox = []
    this.workspaceReads = new WorkspaceReads(this)
    this.seq = 0
    this.pipeline = Promise.resolve()
  }
  api(route,body) { return request(this.config,route,body,this.id.token) }
  state() {
    return {subId:this.id.subId,displayName:this.id.displayName,domainId:this.id.domainId,peerId:this.id.peerId,online:!!this.presence,
      expiresAt:this.id.expiresAt,remembered:!!this.id.sealed,
      room:this.room?.epoch?this.room.state():null,webRTC:rtcAvailable,inbox:[...this.inbox],directPeers:[...this.links].filter(([,v])=>v.link.ready).map(([id])=>id)}
  }
  async openRoom(roomId,origin) {
    if(this.room)throw problem(409,'room-already-open')
    const room=new GameRoom(this,roomId)
    this.room=room
    try{return await room.start(origin)}catch(err){await room.stop().catch(()=>{});if(this.room===room)this.room=null;throw err}
  }
  async closeRoom(){
    const room=this.room;this.room=null
    if(room)await room.stop()
    return {ok:true}
  }
  async offerPretest(input) {
    const live=this.room?.epoch && this.room.roomId===input.roomId ? this.room : null
    if(live && (live.buildDigest!==input.buildDigest || live.manifestDigest!==input.manifestDigest))throw problem(409,'room-deployment-mismatch')
    const identity=live?.identity ?? await roomIdentity(this,input.roomId)
    const purpose=input.delivery==='free-board'?'subaccount/issue-free-board':
      input.delivery==='bearer-ticket'?'subaccount/issue-bearer-ticket':'subaccount/issue-private-pretest'
    const g = {v:2,roomCert:identity.roomCert,purpose,grantId:input.grantId,
      roomAccountId:this.id.subId,domainId:this.id.domainId,hostId:this.id.devicePub,
      roomId:input.roomId,holderSubId:purpose==='subaccount/issue-private-pretest'?input.holderSubId:null,label:input.label,
      notBefore:input.notBefore,notAfter:input.notAfter,buildDigest:input.buildDigest,manifestDigest:input.manifestDigest}
    return this.api('/host/pretest-offers',{grant:g,roomSig:identity.sign('room/issue/v1',g),sig:proof(this.id.privateKey,canonical(g))})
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
            if (frame.type === 'peers-changed') this.enqueue(()=>this.connectOwnDevices())
            if (frame.type === 'ticket-challenge') {
              const {subject,requestId}=frame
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
    }
  }
}
