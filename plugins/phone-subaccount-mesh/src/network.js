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
import { ServiceHub } from './services.js'

import {closeHistory} from './room-history.js'

const REVOKE_KINDS = new Set(['close-all', 'cancel-all'])
const URGENT_KINDS = new Set(['error', 'error-batch', 'cancel', 'cancel-batch'])
const CONTROL_KINDS = new Set(['open-ok', 'credit'])

// Four bounded outbound layers: revocation frames are reserved and always sent
// first; single-stream terminal frames, ordinary control and data rotate so no
// layer starves another. Any overflow triggers the owner's fallback (close the
// carrier streams, retire this outbox and announce close-all/cancel-all).
export class ServiceOutbox {
  constructor(send, dataLimit = 64, controlLimit = 128, urgentLimit = 256, revokeLimit = 256, onOverflow = null) {
    this.send = send; this.dataLimit = dataLimit; this.controlLimit = controlLimit
    this.urgentLimit = urgentLimit; this.revokeLimit = revokeLimit; this.onOverflow = onOverflow
    this.dataQueue = []; this.controlQueue = []; this.urgentQueue = []; this.revokeQueue = []
    this.rotation = ['urgent', 'control', 'data']; this.rotateIndex = 0
    this.draining = false; this.closed = false; this.retired = false; this.overflowed = false
  }
  enqueue(value, signal, priority = 'data') {
    if (signal?.aborted) return Promise.reject(problem(499, 'cancelled'))
    if (this.closed || this.retired) return Promise.reject(problem(503, 'outbox-closed'))
    const queue = priority === 'revoke' ? this.revokeQueue : priority === 'urgent' ? this.urgentQueue : priority === 'control' ? this.controlQueue : this.dataQueue
    const limit = priority === 'revoke' ? this.revokeLimit : priority === 'urgent' ? this.urgentLimit : priority === 'control' ? this.controlLimit : this.dataLimit
    if (queue.length >= limit) {
      // Terminal frames are never dropped silently: any full queue falls back
      // to closing this peer/carrier and sending close-all/cancel-all.
      if (!this.overflowed) {
        this.overflowed = true
        this.retired = true
        try { this.onOverflow?.() } catch {}
        this.dropQueued(problem(503, 'outbox-retired'))
      }
      return Promise.reject(problem(429, 'outbox-' + priority + '-full'))
    }
    return new Promise((resolve, reject) => {
      const item = { value, signal, queue, resolve: null, reject: null }
      const onAbort = () => {
        const index = item.queue.indexOf(item)
        if (index >= 0) item.queue.splice(index, 1)
        item.reject(problem(499, 'cancelled'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      const cleanup = () => signal?.removeEventListener('abort', onAbort)
      item.resolve = () => { cleanup(); resolve() }
      item.reject = error => { cleanup(); reject(error) }
      queue.push(item)
      void this.drain()
    })
  }
  dropQueued(error) {
    // Keep already-queued revocation frames so a policy close is still
    // announced; everything else belongs to the retired outbox and is rejected.
    for (const item of [...this.urgentQueue.splice(0), ...this.controlQueue.splice(0), ...this.dataQueue.splice(0)]) item.reject(error)
  }
  async drain() {
    if (this.draining) return
    this.draining = true
    try {
      while (this.revokeQueue.length || (!this.retired && (this.urgentQueue.length || this.controlQueue.length || this.dataQueue.length))) {
        let item
        if (this.revokeQueue.length) item = this.revokeQueue.shift()
        else {
          for (let i = 0; i < 3 && !item; i++) {
            const name = this.rotation[this.rotateIndex % 3]
            this.rotateIndex = (this.rotateIndex + 1) % 3
            const queue = name === 'urgent' ? this.urgentQueue : name === 'control' ? this.controlQueue : this.dataQueue
            if (queue.length) item = queue.shift()
          }
          if (!item) item = this.urgentQueue.shift() ?? this.controlQueue.shift() ?? this.dataQueue.shift()
        }
        if (!item) continue
        try { await this.send(item.value, item.signal); item.resolve() }
        catch (error) { item.reject(error) }
      }
    } finally { this.draining = false }
  }
  close(error = problem(503, 'outbox-closed')) {
    this.closed = true
    for (const item of [...this.revokeQueue.splice(0), ...this.urgentQueue.splice(0), ...this.controlQueue.splice(0), ...this.dataQueue.splice(0)]) item.reject(error)
  }
}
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
    this.peerCache = new Map()
    this.services = new ServiceHub(this)
    this.serviceOutboxes = new Map()
    this.sessionRenew = false
    this.renewPending = null
    this.linkWaiters = new Map()
    this.linkStates = new Map()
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
        const wasOnline = !!this.presence
        this.cleanup();finish(()=>reject(problem(503,'mesh-disconnected')))
        if(this.id.sealed)this.id.privateKey=undefined
        if (wasOnline) this.notifySocketClosed(event)
      }
      this.ws.onerror = () => finish(()=>reject(problem(503,'mesh-unavailable')))
      this.ws.onmessage = ({data}) => {
        if(socket!==this.ws || this.stopped)return
        try {
          const frame = JSON.parse(data)
          if (this.presence) {
            if (frame.type === 'room-tunnel')attachTunnel(this,frame)
            if (frame.type === 'room-updated')this.enqueue(()=>this.syncRoomUpdates())
            if (frame.type === 'peers-changed') this.enqueue(async()=>{await this.peers(); await this.connectOwnDevices()})
            if (frame.type === 'renewed') {
              this.handleRenewed(frame)
              return
            }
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
            this.sessionRenew = frame.sessionRenew === true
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
    for (const outbox of this.serviceOutboxes.values()) outbox.close(problem(503, 'mesh-offline'))
    this.serviceOutboxes.clear()
    this.services.closeAll(problem(503, 'mesh-offline'))
    this.peerCache.clear()
    this.linkStates.clear()
    for (const waiters of this.linkWaiters.values()) for (const waiter of waiters.splice(0)) waiter.reject(problem(503, 'link-closed'))
    this.linkWaiters.clear()
    const pending = this.renewPending
    this.renewPending = null
    pending?.reject(problem(503, 'mesh-offline'))
  }
  close() {
    this.stopped=true
    clearTimeout(this.expiryTimer)
    clearTimeout(this.renewTimer)
    this.cleanup()
    closeHistory(this)
    this.ws?.close()
  }
  notifySocketClosed(event) {
    if (this.stopped) return
    this.onClosed?.(event)
  }
  async logout() { this.close(); await this.api('/auth/logout',{}) }
  async peers() {
    const presence = this.presence
    if (!presence) throw problem(503,'mesh-offline')
    const token = this.id.token
    // The server invalidates the old token before its WebSocket reply can
    // arrive. Retry only this read, and only after the same session rotated.
    const {peers} = await this.api('/mesh/peers').catch(async error => {
      if (error.status !== 401 || error.code !== 'unauthenticated' || this.presence !== presence) throw error
      if (this.id.token === token && this.renewPending) await this.renewPending.promise
      if (this.presence !== presence || !this.id.token || this.id.token === token) throw error
      return this.api('/mesh/peers')
    })
    if (this.presence !== presence) throw problem(503,'mesh-offline')
    const authorized = peers.map(({peerId,presence})=>{
      const p = checkPresence(presence,this.config.pin)
      if (p.peerId !== peerId) throw Error('peer-mismatch')
      return p
    })
    const challenges=new Map(authorized.map(p=>[p.peerId,p.challenge]))
    // Offline or replaced peers must not stay authorized through the cache or
    // keep any active service stream alive. Compare with the previous session
    // before installing new entries, even for peers without a direct link.
    for (const peerId of [...this.peerCache.keys()]) {
      const cached = this.peerCache.get(peerId)
      if (challenges.get(peerId) === cached?.challenge) continue
      this.peerCache.delete(peerId)
      this.linkStates.delete(peerId)
      const waiters = this.linkWaiters.get(peerId)
      this.linkWaiters.delete(peerId)
      if (waiters) for (const waiter of waiters) waiter.reject(problem(403, 'peer-unavailable'))
      this.services.closePeer(peerId, problem(403,'peer-unavailable'), false)
    }
    for (const [id,entry] of this.links) {
      if(challenges.get(id)!==entry.challenge){
        entry.link.close();this.links.delete(id)
        this.linkStates.delete(id)
        this.services.closePeer(id, problem(403,'peer-unavailable'), false)
      }
    }
    for (const [key, outbox] of this.serviceOutboxes) {
      const [peerId, , challenge] = key.split('|')
      if (challenges.get(peerId) === challenge) continue
      outbox.close(problem(403,'peer-unavailable'))
      this.serviceOutboxes.delete(key)
    }
    for (const peer of authorized) this.peerCache.set(peer.peerId,peer)
    this.emit('peers', authorized)
    return authorized
  }
  emit(event, value) {
    try { this.onEvent?.(event, value) } catch {}
  }
  linkState(peerId) {
    const peer = this.peerCache.get(peerId)
    if (!peer) return 'offline'
    if (this.direct(peer)?.ready) return 'direct'
    return this.linkStates.get(peerId) ?? 'peer-online'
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
    this.linkStates.set(peer.peerId,'punching')
    link.onClose = () => {
      const entry = this.links.get(peer.peerId)
      if (entry?.link === link) this.links.delete(peer.peerId)
      if (this.linkStates.get(peer.peerId) === 'direct' || this.linkStates.get(peer.peerId) === 'punching') {
        this.linkStates.set(peer.peerId, this.peerCache.has(peer.peerId) ? 'peer-online' : 'offline')
      }
      this.services.closeCarrier(peer.peerId, 'webrtc', problem(503,'link-closed'), false)
      this.emit('link', {peerId: peer.peerId, state: this.linkState(peer.peerId)})
    }
    link.openState.promise.then(()=>{
      if (this.links.get(peer.peerId)?.link !== link) return
      this.linkStates.set(peer.peerId,'direct')
      this.emit('link', {peerId: peer.peerId, state: 'direct'})
    }, ()=>{})
    const waiters = this.linkWaiters.get(peer.peerId)
    if (waiters) {
      this.linkWaiters.delete(peer.peerId)
      for (const waiter of waiters) waiter.resolve(link)
    }
    return link
  }
  waitLinkCreated(peerId, signal) {
    const existing = this.links.get(peerId)?.link
    if (existing) return Promise.resolve(existing)
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(problem(499,'cancelled')); return }
      const waiters = this.linkWaiters.get(peerId) ?? []
      const waiter = {}
      const onAbort = () => {
        const list = this.linkWaiters.get(peerId) ?? []
        const index = list.indexOf(waiter)
        if (index >= 0) list.splice(index, 1)
        if (!list.length) this.linkWaiters.delete(peerId)
        reject(problem(499,'cancelled'))
      }
      waiter.resolve = value => { signal?.removeEventListener('abort', onAbort); resolve(value) }
      waiter.reject = error => { signal?.removeEventListener('abort', onAbort); reject(error) }
      signal?.addEventListener('abort', onAbort, { once: true })
      waiters.push(waiter)
      this.linkWaiters.set(peerId, waiters)
    })
  }
  async waitDirect(peerId, { signal } = {}) {
    const peer = await this.permitted(peerId)
    if (peer.webRTC === false) throw problem(503,'webrtc-unavailable')
    let link = this.direct(peer)
    if (!link) {
      await this.connect(peerId)
      link = this.direct(peer) ?? await this.waitLinkCreated(peerId, signal)
    }
    await link.waitOpen(signal)
    this.linkStates.set(peerId,'direct')
    return { peerId, transport: 'webrtc' }
  }
  async connectOwnDevices() {
    const presence=this.presence
    const peers=await this.peers()
    if (!presence || this.presence!==presence || !rtcAvailable) return
    for (const peer of peers) {
      if (peer.subId!==this.id.subId || peer.domainId!==this.id.domainId || peer.webRTC===false || this.direct(peer)) continue
      this.linkStates.set(peer.peerId,'punching')
      if (this.id.peerId<peer.peerId) this.makeLink(peer).offer()
      else this.relay(peer,{type:'connect'})
    }
  }
  async connect(peerId) {
    const p = await this.permitted(peerId)
    if (!rtcAvailable || p.webRTC === false) throw problem(503,'webrtc-unavailable')
    if (!this.direct(p)) {
      // One deterministic offerer also handles simultaneous requests to connect.
      this.linkStates.set(p.peerId,'punching')
      if (this.id.peerId < p.peerId) this.makeLink(p).offer()
      else this.relay(p,{type:'connect'})
      this.emit('link', {peerId: p.peerId, state: 'punching'})
    }
    return {ok:true, transport: this.direct(p)?.ready ? 'webrtc' : 'relay'}
  }
  renewSession() {
    if (!this.sessionRenew) return Promise.reject(problem(501,'renew-unsupported'))
    if (!this.presence || !this.id.refreshToken || this.ws?.readyState !== 1) return Promise.reject(problem(503,'mesh-offline'))
    if (this.renewPending) return Promise.reject(problem(409,'renew-in-progress'))
    const pending = Promise.withResolvers()
    this.renewPending = pending
    try { this.ws.send(JSON.stringify({type:'renew',refreshToken:this.id.refreshToken})) }
    catch { this.renewPending = null; return Promise.reject(problem(503,'mesh-offline')) }
    return pending.promise
  }
  handleRenewed(frame) {
    const pending = this.renewPending
    this.renewPending = null
    if (typeof frame.token === 'string') this.id.token = frame.token
    if (Number.isSafeInteger(frame.sessionExpiresAt)) this.id.expiresAt = frame.sessionExpiresAt
    if (typeof frame.refreshToken === 'string') this.id.refreshToken = frame.refreshToken
    if (Number.isSafeInteger(frame.refreshExpiresAt)) this.id.refreshExpiresAt = frame.refreshExpiresAt
    pending?.resolve(frame)
    this.onRenewed?.()
  }
  async sendServiceNow(peer, value, carrier, signal) {
    if (carrier === 'webrtc') {
      const link = this.direct(peer)
      if (!link?.ready) throw problem(503,'link-not-ready')
      const frame = this.frame(peer, value, 'webrtc')
      if (!await link.send(JSON.stringify(frame), signal)) throw problem(503,'link-busy')
      return
    }
    await this.waitRelayCapacity(signal)
    this.relay(peer, value)
  }
  async waitRelayCapacity(signal) {
    const limit = 1024 * 1024 // transport high-water mark, not a model content limit
    while (this.ws && typeof this.ws.bufferedAmount === 'number' && this.ws.bufferedAmount > limit) {
      if (signal?.aborted) throw problem(499,'cancelled')
      if (this.ws.readyState !== 1) throw problem(503,'relay-closed')
      await new Promise((resolve, reject) => {
        const onAbort = () => { clearTimeout(timer); reject(problem(499,'cancelled')) }
        const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, 5)
        signal?.addEventListener('abort', onAbort, { once: true })
      })
    }
  }
  sendService(peer, value, carrier, signal) {
    const key = peer.peerId + '|' + carrier + '|' + peer.challenge
    let outbox = this.serviceOutboxes.get(key)
    if (!outbox) {
      outbox = new ServiceOutbox((message, sendSignal) => this.sendServiceNow(peer, message, carrier, sendSignal), 64, 128, 256, 256, () => {
        // Overflow: close this carrier's streams (notifying a reachable peer),
        // retire this outbox and drop a direct link if this was WebRTC.
        // Remove the retired outbox first so fallback close-all/cancel-all
        // frames are queued on a fresh outbox and are actually delivered.
        if (this.serviceOutboxes.get(key) === outbox) this.serviceOutboxes.delete(key)
        this.services.closeCarrier(peer.peerId, carrier, problem(503,'outbox-full'), carrier !== 'webrtc')
        if (carrier === 'webrtc') this.direct(peer)?.close()
      })
      this.serviceOutboxes.set(key, outbox)
    }
    const priority = REVOKE_KINDS.has(value.kind) ? 'revoke' : URGENT_KINDS.has(value.kind) ? 'urgent' : CONTROL_KINDS.has(value.kind) ? 'control' : 'data'
    return outbox.enqueue({ type: 'service', ...value }, signal, priority)
  }
  async relayService(peerId, value) {
    const peer = this.peerCache.get(peerId) ?? await this.permitted(peerId)
    this.relay(peer, { type: 'service', ...value })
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
  async resolvePeer(frame) {
    const cached = this.peerCache.get(frame.from)
    if (cached && frame.presence?.challenge === cached.challenge) return cached
    const peer = await this.permitted(frame.from)
    this.peerCache.set(peer.peerId, peer)
    return peer
  }
  async receive(frame,carrier) {
    let peer = await this.resolvePeer(frame)
    if (!this.presence || peer.challenge !== frame.presence?.challenge) return
    const slot = peer.peerId+'/'+carrier
    const last = this.received.get(slot)
    if (last?.challenge === peer.challenge && frame.seq <= last.seq) return
    const value = frameCrypto(this.ephemeral.privateKey,peer,peer,this.presence,frame.seq,carrier).decrypt(frame.ciphertext)
    this.received.set(slot,{seq:frame.seq,challenge:peer.challenge})
    // Cached presence is only valid for data frames of an active service
    // stream. Everything else re-checks /mesh/peers right now.
    if (!(value?.type === 'service' && this.services.isActiveStream(peer.peerId, value.streamId, carrier))) {
      try {
        const live = await this.permitted(frame.from)
        if (!this.presence || live.challenge !== frame.presence?.challenge || live.challenge !== peer.challenge) return
        this.peerCache.set(live.peerId, live)
        peer = live
      } catch { return }
    }
    if (carrier==='relay' && value.type?.startsWith('workspace-')) return this.workspaceReads.receive(peer,value)
    if (value.type === 'message' && typeof value.id === 'string' && typeof value.text === 'string' && Buffer.byteLength(value.text)<=8192) {
      this.inbox.push({id:value.id,from:peer.peerId,transport:carrier,text:value.text,at:new Date().toISOString()})
      if (this.inbox.length>200) this.inbox.shift()
      return
    }
    if (value.type === 'service') return await this.services.receive(peer, value, carrier)
    if (this.commandOps.has(value.type)) {
      const result = await this.commandOps.get(value.type)(value, peer)
      this.relay(peer, { id: value.id, type: `${value.type}/reply`, ok: true, result })
      return
    }
    if (carrier === 'relay' && rtcAvailable) {
      let link = this.direct(peer)
      if (value.type === 'connect' && !link && this.id.peerId < peer.peerId) this.makeLink(peer).offer()
      if (value.type === 'description' && value.kind === 'offer' && this.id.peerId > peer.peerId && !link) link = this.makeLink(peer)
      link?.apply(value)
    }
  }
}
