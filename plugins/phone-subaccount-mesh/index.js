import { hostReader, workspaceProvider } from './src/workspaces.js'
import { SessionSourceRegistry } from './src/session-sources.js'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { DomainStore } from './src/domain.js'
import { SubjectTable } from './src/subjects.js'
import { digest, platformOrigin, problem, request, signIn, checkAccessToken } from './src/identity.js'
import manifest from './package.json' with {type:'json'}
import { discoverSite, readSettings, siteDispatcher, siteProfile, siteSettings, writeSettings } from './src/settings.js'
import { RememberedSessions, exchange, unlockDevice } from './src/remembered.js'
import {gameCommand} from './src/game-source.js'
import {localOwner} from './src/script-plan.js'
import {history,registerRoomTools} from './src/room-history.js'
import { NetworkClient } from './src/network.js'

export const name = 'phone-subaccount-mesh'
export const inject = []
const prefix = '/phone-subaccount-mesh'
const panelPolicy="default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'"
// Electron 44 injects exactly ":host { display: flex; }" in the webview shadow root.
// Permit only that style in the ticket panel. The isolated game has its own nonce policy.
export const ticketPanelPolicy=panelPolicy+"; style-src 'self' 'sha256-XNfYdUW7S7AWSxlvq47SGsGIxvvzKwvUGdsFQQ/zXf4='"

export const assets = new Map([['/',['index.html','text/html']],['/app.js',['app.js','text/javascript']],['/game-config.js',['game-config.js','text/javascript']],
  ['/launch-guide.js',['launch-guide.js','text/javascript']],['/launch-guide.css',['launch-guide.css','text/css']],
  ['/room-guest.js',['room-guest.js','text/javascript']],['/room-panel.js',['room-panel.js','text/javascript']],['/tickets.js',['tickets.js','text/javascript']],['/panel.js',['panel.js','text/javascript']],['/ticket-status.js',['ticket-status.js','text/javascript']],['/style.css',['style.css','text/css']]])

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw problem(415,'json-required')
  const chunks = []
  let size = 0
  for await (const bytes of req) {
    size += bytes.length
    if (size > 32768) throw problem(413,'request-too-large')
    chunks.push(bytes)
  }
  try { const obj = JSON.parse(Buffer.concat(chunks)); if (obj && !Array.isArray(obj) && typeof obj==='object') return obj } catch {}
  throw problem(400,'invalid-json')
}

export class Runtime {
  constructor(options={}) {
    this.readWorkspace=options.readWorkspace
    this.clients = new Map()
    // C7 (rev10): remote-command registrations are isolated per site public key.
    this.commandOpsByPub = new Map()
    this.serviceRegistrations = new Map() // key -> { service, subId, disposers: Map<client, dispose> }
    this.renewTimers = new Map()
    this.events = new Map()
    this.pending = new Set()
    this.unverified=new Map()
    this.root = path.join(process.env.DSH_HOME || path.join(os.homedir(),'.dsh'),'phone-subaccount-mesh')
    this.settingsFile = path.join(this.root,'site.json')
    this.iceServers = options.iceServers ?? []
    this.sites = {profiles:[],activeId:null}
    try { this.sites = readSettings(this.settingsFile,options) }
    catch (err) {
      if (!(err instanceof SyntaxError) && err.status !== 400) throw err
      this.settingsError = err.code || 'invalid-saved-settings'
    }
    const active = this.sites.profiles.find(p=>p.id===this.sites.activeId)
    if (active) this.useSite(this.openSite(siteSettings(active)))
    this.revision = active ? digest(JSON.stringify(this.sites)) : null
  }
  openSite(settings) {
    const {platformOrigin:origin,registrationPublicKey:pin,tlsCertificate} = settings
    const dataDir = path.join(this.root,'platforms',digest(origin+'\n'+pin))
    mkdirSync(dataDir,{recursive:true,mode:0o700})
    const domains = new DomainStore({dataDir,registrationPublicKey:pin})
    const subjects = new SubjectTable(path.join(dataDir,'subjects.sqlite'))
    const dispatcher = siteDispatcher(tlsCertificate)
    const sessions=new RememberedSessions(dataDir)
    return {readWorkspace:this.readWorkspace,settings,revision:digest(JSON.stringify(settings)),dataDir,origin,pin,domains,subjects,dispatcher,sessions,iceServers:this.iceServers}
  }
  useSite(site) {
    this.config=site
    this.sessionNotice=''
    for(const saved of site.sessions.list()){
      this.unverified.set(saved.subId,saved)
      void this.restore(saved).catch(()=>{})
    }
  }
  async restore(saved) {
    const site=this.config, key='refresh/'+saved.subId
    if(this.pending.has(key))throw problem(409,'reconnect-in-progress')
    this.pending.add(key)
    try{
      const profile=await exchange(site,saved)
      if(this.disposed || this.config!==site || this.unverified.get(saved.subId)!==saved)return
      checkAccessToken(profile.token,profile.sessionExpiresAt)
      unlockDevice(site,saved,profile)
      const id={...saved,token:profile.token,expiresAt:profile.sessionExpiresAt,displayName:profile.displayName ?? saved.displayName}
      this.unverified.delete(saved.subId)
      this.track(new NetworkClient(site,id))
    }catch(err){
      if(!this.disposed && this.config===site && this.unverified.get(saved.subId)===saved && (err.status===401 || err.status===403)){
        site.sessions.forget(saved)
        this.unverified.delete(saved.subId)
        this.sessionNotice=(saved.displayName || saved.subId)+' 的登录已失效，请重新登录。'
      }
      throw err
    }finally{this.pending.delete(key)}
  }
  registerCommand(type, handler, devicePub) {
    const key = devicePub ?? '*'
    let ops = this.commandOpsByPub.get(key)
    if (!ops) { ops = new Map(); this.commandOpsByPub.set(key, ops) }
    ops.set(type, handler)
    for (const client of this.clients.values()) if (key === '*' || client.id.devicePub === key) client.registerCommand(type, handler)
    return () => {
      ops.delete(type)
      for (const client of this.clients.values()) if (key === '*' || client.id.devicePub === key) client.unregisterCommand(type)
    }
  }
  registerService(service, { subId } = {}) {
    if (!service || typeof service.id !== 'string' || !service.id || service.id.length > 64 ||
        typeof service.handle !== 'function' || typeof service.authorize !== 'function') {
      throw problem(400, 'invalid-service')
    }
    for (const existing of this.serviceRegistrations.values()) {
      if (existing.service.id !== service.id) continue
      // Same id: wildcard with anything, or equal/crossing specified subIds,
      // would overwrite another registration on the same client.
      if (!existing.subId || !subId || existing.subId === subId) throw problem(409, 'service-registration-conflict')
    }
    const key = service.id + ':' + (subId ?? '*')
    const registration = { service, subId, disposers: new Map() }
    this.serviceRegistrations.set(key, registration)
    try {
      for (const client of this.clients.values()) {
        if (subId && client.id.subId !== subId) continue
        registration.disposers.set(client, client.services.register(service))
      }
    } catch (error) {
      for (const dispose of registration.disposers.values()) dispose()
      registration.disposers.clear()
      if (this.serviceRegistrations.get(key) === registration) this.serviceRegistrations.delete(key)
      throw error
    }
    this.emit('service', { type: 'registered', serviceId: service.id, subId: subId ?? null })
    return () => {
      if (this.serviceRegistrations.get(key) !== registration) return
      this.serviceRegistrations.delete(key)
      for (const dispose of registration.disposers.values()) dispose()
      registration.disposers.clear()
      this.emit('service', { type: 'unregistered', serviceId: service.id, subId: subId ?? null })
    }
  }
  applyServicesToClient(client) {
    for (const registration of this.serviceRegistrations.values()) {
      if (registration.subId && registration.subId !== client.id.subId) continue
      if (registration.disposers.has(client)) continue
      registration.disposers.set(client, client.services.register(registration.service))
    }
  }
  emit(event, value) {
    for (const listener of this.events.get(event) ?? []) {
      try { listener(value) } catch {}
    }
  }
  on(event, listener) {
    if (typeof listener !== 'function') throw problem(400, 'invalid-listener')
    const list = this.events.get(event) ?? []
    list.push(listener)
    this.events.set(event, list)
    return () => {
      const current = this.events.get(event) ?? []
      const index = current.indexOf(listener)
      if (index >= 0) current.splice(index, 1)
    }
  }
  track(client) {
    const id=client.id
    this.clients.set(id.subId,client)
    for (const [key, ops] of this.commandOpsByPub) if (key === '*' || key === id.devicePub) for (const [type, handler] of ops) client.registerCommand(type, handler)
    this.applyServicesToClient(client)
    client.onEvent = (event, value) => this.emit(event, value)
    client.onRenewed = () => {
      client.renewBackoff = 0
      this.config?.sessions.updateRefresh?.(client.id.subId, client.id.refreshToken, client.id.refreshExpiresAt)
      this.scheduleRenewal(client)
      this.rescheduleExpiry(client)
    }
    client.onClosed = event => this.handleClientClosed(client, event)
    this.scheduleRenewal(client)
    this.rescheduleExpiry(client)
  }
  rescheduleExpiry(client) {
    const id = client.id
    clearTimeout(client.expiryTimer)
    const expire=()=>{
      if(this.clients.get(id.subId)!==client)return
      const left=id.expiresAt-Date.now()
      if(!Number.isFinite(left))return
      if(left<=0){
        this.clients.delete(id.subId)
        client.close()
        delete id.token;delete id.privateKey
        this.unverified.set(id.subId,id)
      }
      else client.expiryTimer=setTimeout(expire,Math.min(left,2147483647)).unref()
    }
    expire()
  }
  scheduleRenewal(client) {
    clearTimeout(this.renewTimers.get(client))
    this.renewTimers.delete(client)
    const left = client.id.expiresAt - Date.now()
    if (!client.id.refreshToken || !client.sessionRenew || !Number.isFinite(left) || left <= 0) return
    const lead = Math.min(5 * 60_000, Math.max(30_000, Math.floor(left / 4)))
    const timer = setTimeout(() => { void this.renewClient(client) }, Math.max(1_000, left - lead)).unref()
    this.renewTimers.set(client, timer)
  }
  async renewClient(client) {
    if (this.clients.get(client.id.subId) !== client || !client.presence) return
    try {
      await client.renewSession()
    } catch (error) {
      if (this.clients.get(client.id.subId) !== client) return
      if (error?.status === 401 || error?.status === 403) { this.forget(client); return }
      if (error?.code === 'renew-unsupported') return
      // Authentication maintenance backoff only; never cancels model streams.
      const attempt = Math.min(client.renewBackoff ?? 0, 4)
      client.renewBackoff = attempt + 1
      const timer = setTimeout(() => { void this.renewClient(client) }, Math.min(300_000, 30_000 * 2 ** attempt)).unref()
      this.renewTimers.set(client, timer)
    }
  }
  forget(client) {
    clearTimeout(this.renewTimers.get(client))
    this.renewTimers.delete(client)
    clearTimeout(client.reconnectTimer)
    client.reconnectTimer = null
    client.config.sessions.forget(client.id)
    this.clients.delete(client.id.subId)
    client.close()
  }
  handleClientClosed(client) {
    if (this.disposed || client.stopped || this.clients.get(client.id.subId) !== client) return
    const attempt = client.reconnectBackoff ?? 0
    client.reconnectBackoff = attempt + 1
    const delay = Math.min(60_000, 1_000 * 2 ** Math.min(attempt, 6))
    clearTimeout(client.reconnectTimer)
    client.reconnectTimer = setTimeout(() => { void this.autoReconnect(client) }, delay).unref()
  }
  async autoReconnect(client) {
    if (this.disposed || client.stopped || this.clients.get(client.id.subId) !== client) return
    try {
      await this.reconnect(client)
      client.reconnectBackoff = 0
    } catch (error) {
      if (this.clients.get(client.id.subId) !== client) return
      if (error?.status === 401 || error?.status === 403) { this.forget(client); return }
      this.handleClientClosed(client)
    }
  }
  findClient(peerId) {
    for (const client of this.clients.values()) {
      if (!client.presence) continue
      if (client.id.subId === String(peerId).split('/')[0] || client.links.has(peerId) || client.peerCache.has(peerId)) return client
    }
    return [...this.clients.values()].find(client => client.presence) ?? null
  }
  async peers() {
    const result = []
    for (const client of this.clients.values()) {
      if (!client.presence) continue
      for (const peer of await client.peers().catch(() => [])) {
        result.push({ ...peer, carrier: client.linkState(peer.peerId) })
      }
    }
    return result
  }
  async connect(peerId, options = {}) {
    const client = this.findClient(peerId)
    if (!client) throw problem(503, 'mesh-offline')
    try {
      await client.connect(peerId)
      return await client.waitDirect(peerId, options)
    } catch (error) {
      // Only a direct-link failure can fall back. Lost authorization or an
      // offline peer also precludes relay, even if ICE was already pending.
      if (!['webrtc-unavailable', 'link-closed'].includes(error?.code) ||
          !client.presence || !client.peerCache.has(peerId)) throw error
      client.linkStates.set(peerId, 'relay')
      client.emit('link', { peerId, state: 'relay' })
      return { peerId, transport: 'relay' }
    }
  }
  linkState(peerId) {
    return this.findClient(peerId)?.linkState(peerId) ?? 'offline'
  }
  async describe(peerId, options) {
    const client = this.findClient(peerId)
    if (!client) throw problem(503, 'mesh-offline')
    return await client.services.describe(peerId, options)
  }
  async open(peerId, serviceId, request) {
    const client = this.findClient(peerId)
    if (!client) throw problem(503, 'mesh-offline')
    return await client.services.open(peerId, serviceId, request)
  }
  closePeer(peerId, error) {
    for (const client of this.clients.values()) client.services.closePeer(peerId, error)
  }
  closeService(serviceId, error, scope = 'incoming') {
    for (const client of this.clients.values()) client.services.closeService(serviceId, error, true, scope)
  }
  closeSubId(subId, error) {
    for (const client of this.clients.values()) client.services.closeSubId(subId, error)
  }
  async register(body) {
    if (!this.config) throw problem(409, 'site-not-configured')
    const email = body?.email?.trim?.().toLowerCase()
    const password = body?.password
    const displayName = body?.displayName?.trim?.()
    if (!email || typeof password !== 'string' || [...password].length < 12 || !displayName || displayName.length > 120) {
      throw problem(400, 'invalid-registration')
    }
    return await request(this.config, '/auth/email/register', { email, password, displayName })
  }
  settingsState() {
    return {...this.config?.settings,...this.sites,revision:this.revision,activeRevision:this.config?.revision ?? null,error:this.settingsError}
  }
  async configureSite(input) {
    const action=input.action ?? 'save'
    if (action!=='save' && action!=='discover') return this.saveSite(input)
    const revision=Object.hasOwn(input,'revision') ? input.revision : this.revision
    if (revision!==this.revision) throw problem(409,'settings-changed')
    if (action==='save' && input.registrationPublicKey?.trim?.()) {
      const id=Object.hasOwn(input,'id') ? input.id : this.sites.activeId
      const saved=this.sites.profiles.find(p=>p.id===id)
      // Older forms post every field, including the key filled in for the previous origin.
      if (!saved || input.manualPublicKey===true || input.registrationPublicKey.trim()!==saved.registrationPublicKey)
        return this.saveSite(input)
      let origin
      try { origin=platformOrigin(input.platformOrigin.trim()) }
      catch { throw problem(400,'invalid-platform-origin') }
      if (origin===saved.platformOrigin) return this.saveSite(input)
    }
    const site=await discoverSite(input)
    if (this.disposed) throw problem(503,'plugin-stopped')
    if (revision!==this.revision) throw problem(409,'settings-changed')
    // Preview only. Adopting a replacement for an existing pin requires an explicit save.
    if (action==='discover') return {platformOrigin:site.platformOrigin,registrationPublicKey:site.registrationPublicKey}
    if (this.sites.profiles.some(p=>p.platformOrigin===site.platformOrigin && p.registrationPublicKey!==site.registrationPublicKey))
      throw problem(409,'platform-key-changed')
    return this.saveSite({...input,...site,revision})
  }
  saveSite(input) {
    if (Object.hasOwn(input,'revision') && input.revision !== this.revision) throw problem(409,'settings-changed')
    let {profiles,activeId} = this.sites
    const action = input.action ?? 'save'
    const id = Object.hasOwn(input,'id') ? input.id : activeId
    const existing = profiles.find(p=>p.id===id)
    if (id != null && !existing) throw problem(404,'unknown-profile')
    if (action === 'save') {
      const profile = siteProfile(id ?? randomUUID(),{...input,label:input.label ?? existing?.label})
      if (profiles.some(p=>p.id!==profile.id && p.platformOrigin===profile.platformOrigin &&
          p.registrationPublicKey===profile.registrationPublicKey)) throw problem(409,'duplicate-profile')
      profiles = existing ? profiles.map(p=>p===existing ? profile : p) : [...profiles,profile]
      activeId ??= profile.id
    } else if (action === 'activate' && existing) {
      activeId = id
    } else if (action === 'remove' && existing) {
      if (id===activeId) throw problem(409,'active-profile')
      profiles = profiles.filter(p=>p!==existing)
    } else throw problem(400,'invalid-profile')

    const sites = {profiles,activeId}
    const settings = siteSettings(profiles.find(p=>p.id===activeId))
    const changed = digest(JSON.stringify(settings)) !== this.config?.revision
    if (changed && (this.pending.size || (this.clients.size && action!=='activate'))) throw problem(409,'site-in-use')
    const next = changed ? this.openSite(settings) : this.config
    try { writeSettings(this.settingsFile,sites) }
    catch (err) { if (changed) this.closeSite(next); throw err }
    if (changed) {
      const previous = this.config
      const logouts = [...this.clients.values()].map(client=>{
        if(client.id)previous.sessions.forget(client.id)
        return client.logout()
      })
      for(const saved of this.unverified.values()){
        previous.sessions.forget(saved)
        logouts.push(exchange(previous,saved,'logout'))
      }
      this.unverified.clear()
      this.clients.clear()
      if (logouts.length) void Promise.allSettled(logouts).then(()=>this.closeSite(previous))
      else this.closeSite(previous)
      this.useSite(next)
    }
    this.sites = sites
    this.revision = digest(JSON.stringify(sites))
    this.settingsError = undefined
    return this.settingsState()
  }
  closeSite(site) {
    site?.sessions.close()
    site?.subjects.close()
    if (site?.dispatcher) void site.dispatcher.close().catch(()=>{})
  }
  async login(body) {
    if (Object.hasOwn(body,'revision') && body.revision !== this.revision && body.revision !== this.config?.revision) throw problem(409,'settings-changed')
    const email = body.email?.trim?.().toLowerCase()
    if (!email) throw problem(400,'credentials-required')
    if (this.pending.has(email)) throw problem(409,'login-in-progress')
    this.pending.add(email)
    let client
    try {
      const identity = await signIn(this.config,body)
      client = new NetworkClient(this.config,identity)
      try{await client.start()}catch(err){
        if(!identity.rememberSecret || !['mesh-unavailable','mesh-disconnected'].includes(err.code))throw err
        client.close()
      }
      if (this.disposed) throw problem(503,'plugin-stopped')
      const previous = this.clients.get(identity.subId)
      if(identity.rememberSecret){
        identity.sealed=this.config.sessions.save(this.config,identity,identity.rememberSecret)
        delete identity.rememberSecret
        if(!client.presence)identity.privateKey=undefined
      }
      this.unverified.delete(identity.subId)
      this.sessionNotice=''
      this.track(client)
      if (previous) await previous.logout().catch(()=>{})
      return client.state()
    } catch (e) {if (client) await client.logout().catch(()=>{}); throw e}
    finally { this.pending.delete(email) }
  }
  async signOutSaved(id) {
    try{await exchange(this.config,id,'logout')}
    catch(err){if(err.status!==401 && err.status!==403)throw err}
  }
  async reconnect(client) {
    clearTimeout(client.reconnectTimer)
    client.reconnectTimer = null
    if(client.presence)return client.state()
    const {id}=client, key='reconnect/'+id.subId
    if(this.pending.has(key))throw problem(409,'reconnect-in-progress')
    this.pending.add(key)
    try {
      let profile
      try {profile=await client.api('/account/me')}
      catch(err){
        if(err.status!==401 || this.clients.get(id.subId)!==client)throw err
        // Only a rejected refresh invalidates the remembered login.
        this.clients.delete(id.subId)
        client.close();delete id.token;delete id.privateKey
        this.unverified.set(id.subId,id)
        await this.restore(id)
        const renewed=this.clients.get(id.subId)
        if(!renewed)throw problem(401,'remembered-session-expired')
        renewed.id.privateKey=unlockDevice(renewed.config,renewed.id,await renewed.api('/account/me'))
        await renewed.start()
        return renewed.state()
      }
      if(this.clients.get(id.subId)!==client || this.disposed)throw problem(409,'account-changed')
      id.privateKey=unlockDevice(client.config,id,profile)
      client.stopped=false
      await client.start()
      if(this.clients.get(id.subId)!==client || this.disposed)throw problem(409,'account-changed')
      this.scheduleRenewal(client)
      this.rescheduleExpiry(client)
      return client.state()
    }catch(err){
      if(!this.disposed && this.clients.get(id.subId)===client && (err.status===401 || err.status===403)){
        this.forget(client)
        throw problem(401,'remembered-session-expired')
      }
      throw err
    }finally{this.pending.delete(key)}
  }
  async route(method,route,query,body) {
    if (route === '/api/state' && method === 'GET') return {version:manifest.version,supportsDirectTickets:true,configured:!!this.config,platform:this.config?.origin,activeRevision:this.config?.revision,sessionNotice:this.sessionNotice,pendingAccounts:[...this.unverified.values()].map(id=>({subId:id.subId,displayName:id.displayName,busy:this.pending.has('refresh/'+id.subId)})),accounts:[...this.clients.values()].map(c=>c.state())}
    if (route === '/api/ticket-state' && method === 'GET') {
      return {
        version:manifest.version, gameProtocol:'nc-web/v1', supportsDirectTickets:true, configured:!!this.config,
        platform:this.config?.origin, activeRevision:this.config?.revision,
        accounts:[...this.clients.values()].map(client=>({
          subId:client.id.subId, displayName:client.id.displayName, devicePub:client.id.devicePub,
          online:!!client.presence, roomUpdate:client.roomUpdate, room:client.room?.epoch?client.room.state():null
        }))
      }
    }
    if (route === '/api/config' && method === 'GET') return this.settingsState()
    if (route === '/api/config' && method === 'POST') return this.configureSite(body)
    if (!this.config) throw problem(503,'platform-unconfigured')
    if (route === '/api/register' && method === 'POST') return this.register(body)
    const expected = method === 'GET' ? query.get('activeRevision') : body.activeRevision
    if (expected != null && expected !== this.config.revision) throw problem(409,'settings-changed')
    if (route === '/api/login' && method === 'POST') return this.login(body)
    const subId = method === 'GET' ? query.get('account') : body.account
    const saved=this.unverified.get(subId)
    if(saved && method==='POST' && route==='/api/refresh'){await this.restore(saved);return {ok:true}}
    if(saved && method==='POST' && route==='/api/logout'){
      await this.signOutSaved(saved)
      this.config.sessions.forget(saved)
      this.unverified.delete(subId)
      return {ok:true}
    }
    const client = this.clients.get(subId)
    if (!client) throw problem(401,'account-login-required')
    if(method==='POST'&&route.startsWith('/api/game/'))return gameCommand(client,route.slice(10),body)
    if(route==='/api/reconnect' && method==='POST')return this.reconnect(client)
    if(route==='/api/logout' && method==='POST'){
      await this.signOutSaved(client.id)
      this.forget(client)
      return {ok:true}
    }
    if(!client.presence)throw problem(409,'mesh-offline')
    if (route === '/api/issuing-permission' && method === 'GET') {
      const account=await client.api('/account/me')
      const {avatar}=await client.api('/account/avatar')
      return {canIssueTickets:account.canIssueTickets===true,...(avatar?{avatar}:{})}
    }
    if (route === '/api/peers' && method === 'GET') return {peers:(await client.peers()).map(({peerId,subId,domainId,webRTC})=>({peerId,subId,domainId,webRTC}))}
    if (route === '/api/devices' && method === 'GET') return client.api('/account/devices')
    if (route === '/api/device-trust' && method === 'POST') return client.api('/mesh/device-trust',{devicePub:body.devicePub,trusted:body.trusted})
    if (route === '/api/contacts' && method === 'GET') return client.api('/mesh/contacts')
    if (route === '/api/contacts' && method === 'POST') return client.api('/mesh/contacts',{subId:body.subId,action:body.action})
    if(route==='/api/issued-tickets' && method==='GET')return client.api('/account/issued-tickets')
    if(route==='/api/room-registered' && method==='POST')return client.api('/host/rooms/registered',{roomId:body.roomId})
    if(method==='POST' && route==='/api/room-close'){
      if(body.devicePub!==client.id.devicePub)throw problem(409,'room-reconnected')
      const room=client.room
      if(!room)return client.closeRoom('host-interrupted')
      if(body.epoch!==room.epoch || body.activityId!==room.activityId)throw problem(409,'room-reconnected')
      return client.closeRoom('host-interrupted')
    }
    if(method==='POST'&&route==='/api/room-history'){
      if(body.devicePub!==client.id.devicePub||body.activeRevision!==this.config.revision)throw problem(409,'settings-changed')
      const db=history(client)
      if(body.tool==='list')return {items:db.list()}
      if(body.tool==='revoke'){db.revoke();return {ok:true}}
      if(body.tool==='grant'){
        if(!db.list().some(x=>x.activityId===body.activityId))throw problem(403,'forbidden')
        return db.grant(body.activityId,body.scopes)
      }
      return db.query(body.tool,body)
    }
    if(method==='POST' && ['/api/room-chat','/api/pretest-offers','/api/room-view','/api/owner-action'].includes(route)){
      const room=client.room
      if(!room?.epoch || room.closed || body.epoch!==room.epoch || body.activityId!==room.activityId || body.devicePub!==client.id.devicePub)throw problem(409,'room-reconnected')
      if(route==='/api/pretest-offers'&&room.source?.game.protocol==='nc-realtime/v1'){
        if(body.roomId!==room.roomId||['buildDigest','manifestDigest'].some(k=>Object.hasOwn(body,k)&&body[k]!==room[k]))
          throw problem(409,'room-deployment-mismatch')
        // Bind to the validated device, activity and epoch above. The owner submits business terms only.
        return client.offerPretest({...body,buildDigest:room.buildDigest,manifestDigest:room.manifestDigest})
      }
      if(room.suspended)throw problem(409,'room-reconnected')
      if(route==='/api/owner-action')return room.ownerAction(body)
      if(route==='/api/room-view'){
        if(typeof body.launchId!=='string'||!body.launchId)throw problem(400,'invalid-request')
        const active=room.live?.ownerState(body)
        const start=body.after??Math.max(0,room.log.tail(room.activityId)-30)
        const page=room.chatPage({owner:true},start)
        const members=body.after==null||page.events.some(e=>e.type.startsWith('member.'))?
          room.log.members(room.activityId).map(({displayName,status,seatId})=>({displayName,status,seatId})):undefined
        return {...active,...page,members,table:room.table,historyError:room.log.gaps.has(room.activityId)}
      }
      if(route==='/api/room-chat')return {receipt:room.chat(null,body)}
    }
    if (route==='/api/room-open' && method==='POST'){
      if(body.profileId && (!client.presence||body.devicePub!==client.id.devicePub))throw problem(409,'room-reconnected')
      return client.openRoom(body.roomId,body.origin?.trim(),body)
    }
    if (route === '/api/pretest-offers' && method === 'POST') return client.offerPretest(body)
    if (route === '/api/connect' && method === 'POST') return client.connect(body.peerId)
    if (route === '/api/send' && method === 'POST') return client.send(body.peerId,body.text,body.transport==='relay')
    throw problem(404,'unknown-route')
  }
  dispose() {
    if(this.disposed)return
    this.disposed = true
    for (const timer of this.renewTimers.values()) clearTimeout(timer)
    this.renewTimers.clear()
    for (const client of this.clients.values()) clearTimeout(client.reconnectTimer)
    this.serviceRegistrations.clear()
    this.events.clear()
    this.unverified.clear()
    for (const client of this.clients.values()) client.close()
    this.clients.clear()
    this.closeSite(this.config)
  }
}

export function apply(ctx,options={}) {
  const sessionSources = new SessionSourceRegistry()
  const runtime = new Runtime({...options,readWorkspace:hostReader(ctx, sessionSources)})
  ctx.inject(['tools'],child=>child.effect(()=>registerRoomTools(child,runtime)))
  ctx.provide('subaccountWorkspaces',workspaceProvider(runtime))
  // Generic read-only session source seam for sibling plugins (e.g. Codex).
  ctx.provide('subaccountSessionSources', {
    register: source => sessionSources.register(source),
    list: () => sessionSources.list(),
  })
  // Narrow extension point for sibling plugins to serve inbound command types.
  ctx.provide('phoneMeshCommands', { register: (type, handler, devicePub) => runtime.registerCommand(type, handler, devicePub) })
  // Generic service-stream seam for sibling plugins (omlx provider / remote bridge).
  ctx.provide('phoneMeshServices', {
    register: (service, options) => runtime.registerService(service, options),
    peers: () => runtime.peers(),
    connect: (peerId, options) => runtime.connect(peerId, options),
    linkState: peerId => runtime.linkState(peerId),
    describe: (peerId, options) => runtime.describe(peerId, options),
    open: (peerId, serviceId, request) => runtime.open(peerId, serviceId, request),
    closePeer: (peerId, error) => runtime.closePeer(peerId, error),
    closeService: (serviceId, error, scope) => runtime.closeService(serviceId, error, scope),
    closeSubId: (subId, error) => runtime.closeSubId(subId, error),
    on: (event, listener) => runtime.on(event, listener),
  })
  ctx.effect(()=>()=>runtime.dispose())
  // 0.2.3-alpha.1 removed connection.requestRejection; webServer admission
  // (auth:'required', the default) rejects anonymous requests and hands the
  // admitted Peer to the handler, which re-checks the owner principal.
  ctx.inject(['webServer'],child=>{
    child.effect(()=>child.webServer.register({kind:'prefix',path:prefix,auth:'required',handler:async(req,res,peer)=>{
      res.setHeader('Cache-Control','no-store')
      res.setHeader('X-Content-Type-Options','nosniff')
      res.setHeader('Content-Security-Policy',panelPolicy)
      const json = (status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}
      try {
        if (peer?.principal?.kind !== 'owner') throw problem(403,'owner-required')
        const url = new URL(req.url,'http://localhost')
        if (url.pathname === prefix) {res.writeHead(302,{Location:prefix+'/'});res.end();return}
        const route = url.pathname.slice(prefix.length)
        if((route.startsWith('/api/game/')||['/api/room-open','/api/owner-action','/api/room-view','/api/room-history','/api/room-chat'].includes(route))&&!localOwner(req,peer))throw problem(403,'local-owner-required')
        if(route==='/preview'){
          const frame=req.method==='GET'&&req.headers['sec-fetch-dest']==='iframe'&&
            (!req.headers['sec-fetch-site']||req.headers['sec-fetch-site']==='same-origin')
          if(!frame&&!localOwner(req,peer))throw problem(403,'local-owner-required')
          const room=runtime.clients.get(url.searchParams.get('account'))?.room
          if(!room?.client.presence||room.closed||room.suspended)throw problem(409,'room-offline')
          if(!room?.epoch || room.epoch!==url.searchParams.get('epoch'))throw problem(409,'room-reconnected')
          const nonce=randomUUID()
          res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts allow-pointer-lock`)
          const html=room.source?room.files.get('/').toString().replaceAll('__NC_NONCE__',nonce):room.files.get('/').toString().replace('<title>', '<meta name="room-platform" content="'+(req.socket.encrypted?'https':'http')+'://'+new URL('http://'+req.headers.host).host+'"><title>')
            .replace('<link rel="stylesheet" href="/room.css">',()=>'<style nonce="'+nonce+'">'+room.files.get('/room.css')+'</style>')
            .replace(/<script type="module" src="(\/wire.js|\/room.js)"><\/script>/g,(_,file)=>'<script type="module" nonce="'+nonce+'" src="data:text/javascript;base64,'+room.files.get(file).toString('base64')+'"></script>')
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);return
        }
        if(req.method === 'GET' && assets.has(route)){
          const [asset,type] = assets.get(route)
          const file=route==='/' && url.searchParams.get('view')==='tickets'?'tickets.html':asset
          if(file==='tickets.html')res.setHeader('Content-Security-Policy',ticketPanelPolicy)
          res.writeHead(200,{'Content-Type':type+'; charset=utf-8'})
          res.end(readFileSync(new URL('./web/'+file,import.meta.url)));return
        }
        if (req.method !== 'GET' && req.method !== 'POST') throw problem(405,'unsupported-method')
        if (req.method === 'POST' && (req.headers['sec-fetch-site']==='cross-site' ||
            (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host))) throw problem(403,'origin-rejected')
        const body = req.method === 'POST' ? await readJson(req) : {}
        json(200,await runtime.route(req.method,route,url.searchParams,body))
      } catch (e) {json(e.status || 500,{ok:false,code:e.status ? e.code : 'mesh-operation-failed',...(e.retryAt?{retryAt:e.retryAt}:{})})}
    }}))
  })
}
