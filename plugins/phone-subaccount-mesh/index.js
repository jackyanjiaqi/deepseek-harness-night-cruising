import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { DomainStore } from './src/domain.js'
import { SubjectTable } from './src/subjects.js'
import { digest, platformOrigin, problem, signIn } from './src/identity.js'
import { NetworkClient } from './src/network.js'

export const name = 'phone-subaccount-mesh'
export const inject = []
const prefix = '/phone-subaccount-mesh'
const assets = new Map([['/',['index.html','text/html']],['/app.js',['app.js','text/javascript']],['/style.css',['style.css','text/css']]])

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
    this.clients = new Map()
    this.pending = new Set()
    if (!options.platformOrigin || !options.registrationPublicKey) return
    const root = path.join(process.env.DSH_HOME || path.join(os.homedir(),'.dsh'),'phone-subaccount-mesh')
    const pin = options.registrationPublicKey
    const origin = platformOrigin(options.platformOrigin)
    const dataDir=path.join(root,'platforms',digest(origin+'\n'+pin))
    mkdirSync(dataDir,{recursive:true,mode:0o700})
    const domains = new DomainStore({dataDir,registrationPublicKey:pin})
    const subjects = new SubjectTable(path.join(dataDir,'subjects.sqlite'))
    this.config = {dataDir,origin,pin,domains,subjects,iceServers:options.iceServers ?? []}
  }
  async login(body) {
    const email = body.email?.trim?.().toLowerCase()
    if (!email) throw problem(400,'credentials-required')
    if (this.pending.has(email)) throw problem(409,'login-in-progress')
    this.pending.add(email)
    let client
    try {
      const identity = await signIn(this.config,body)
      client = new NetworkClient(this.config,identity)
      await client.start()
      if (this.disposed) throw problem(503,'plugin-stopped')
      const previous = this.clients.get(identity.subId)
      this.clients.set(identity.subId,client)
      if (previous) await previous.logout().catch(()=>{})
      return client.state()
    } catch (e) {if (client) await client.logout().catch(()=>{}); throw e}
    finally { this.pending.delete(email) }
  }
  async route(method,route,query,body) {
    if (route === '/api/state' && method === 'GET') return {configured:!!this.config,platform:this.config?.origin,accounts:[...this.clients.values()].map(c=>c.state())}
    if (!this.config) throw problem(503,'platform-unconfigured')
    if (route === '/api/login' && method === 'POST') return this.login(body)
    const subId = method === 'GET' ? query.get('account') : body.account
    const client = this.clients.get(subId)
    if (!client) throw problem(401,'account-login-required')
    if (route === '/api/peers' && method === 'GET') return {peers:(await client.peers()).map(({peerId,subId,domainId,webRTC})=>({peerId,subId,domainId,webRTC}))}
    if (route === '/api/contacts' && method === 'GET') return client.api('/mesh/contacts')
    if (route === '/api/contacts' && method === 'POST') return client.api('/mesh/contacts',{subId:body.subId,action:body.action})
    if (route === '/api/pretest-offers' && method === 'POST') return client.offerPretest(body)
    if (route === '/api/connect' && method === 'POST') return client.connect(body.peerId)
    if (route === '/api/send' && method === 'POST') return client.send(body.peerId,body.text,body.transport==='relay')
    if (route === '/api/logout' && method === 'POST') {
      this.clients.delete(subId)
      await client.logout()
      return {ok:true}
    }
    throw problem(404,'unknown-route')
  }
  dispose() {
    this.disposed = true
    for (const client of this.clients.values()) {client.close();void client.api('/auth/logout',{}).catch(()=>{})}
    this.clients.clear()
    this.config?.subjects.close()
  }
}

export function apply(ctx,options={}) {
  const runtime = new Runtime(options)
  ctx.effect(()=>()=>runtime.dispose())
  ctx.inject(['webServer','connection'],child=>{
    child.effect(()=>child.webServer.register({kind:'prefix',path:prefix,handler:async(req,res)=>{
      res.setHeader('Cache-Control','no-store')
      res.setHeader('X-Content-Type-Options','nosniff')
      res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'")
      const json = (status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}
      try {
        const rejection = child.connection.requestRejection(req)
        if (rejection) throw problem(rejection,'owner-required')
        const url = new URL(req.url,'http://localhost')
        if (url.pathname === prefix) {res.writeHead(302,{Location:prefix+'/'});res.end();return}
        const route = url.pathname.slice(prefix.length)
        if(req.method === 'GET' && assets.has(route)){
          const [file,type] = assets.get(route)
          res.writeHead(200,{'Content-Type':type+'; charset=utf-8'})
          res.end(readFileSync(new URL('./web/'+file,import.meta.url)));return
        }
        if (req.method !== 'GET' && req.method !== 'POST') throw problem(405,'unsupported-method')
        if (req.method === 'POST' && (req.headers['sec-fetch-site']==='cross-site' ||
            (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host))) throw problem(403,'origin-rejected')
        const body = req.method === 'POST' ? await readJson(req) : {}
        json(200,await runtime.route(req.method,route,url.searchParams,body))
      } catch (e) {json(e.status || 500,{ok:false,code:e.status ? e.code : 'mesh-operation-failed'})}
    }}))
  })
}
