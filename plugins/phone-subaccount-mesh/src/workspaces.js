// Only a device signed into the same subaccount can read this projection.
import { randomUUID } from 'node:crypto'
import { digest, problem } from './identity.js'

const operations = new Set(['catalog', 'sessions/index', 'sessions/events'])
const roles = new Map([['user/message','user'],['assistant/message','assistant'],['tool/call','tool-call'],['tool/result','tool-result']])
function blockText(block) {
  if (block.type==='text') return block.text
  if (block.type==='image') return '[图片: '+(block.attachment?.mediaType ?? 'image')+']'
  if (block.type==='file') return '[文件: '+(block.attachment?.name ?? 'file')+']'
  return ''
}
const chunkSize = 16384
const idleMs = 15000

export function hostReader(ctx, sessionSources = null) {
  return async (op, params) => {
    const query = ctx.get('sessionQuery')
    const accountMesh = ctx.get('accountMesh')
    const readSource = async (source, name, input) => name === 'sessions/index'
      ? await source.index(input.sessionId, {})
      : await source.events(input.sessionId, input)
    if (op === 'catalog') {
      let catalog = null
      if (accountMesh?.sessionCatalog) {
        try { catalog = await accountMesh.sessionCatalog({}) } catch {}
      }
      if (!catalog) {
        if (!query) throw problem(503,'session-query-unavailable')
        const records = await query.listSessions()
        const ids = records.map(({header}) => header.id)
        const titles = new Map()
        const snapshots = await query.readTitleSnapshots?.(ids)
        for (const entry of snapshots ?? []) {
          if (entry.status === 'fulfilled') titles.set(entry.sessionId,entry.value?.title?.title)
        }
        catalog = {
          workspaces: (ctx.get('workspaceRegistry')?.list() ?? []).map(({id,title,path}) => ({id,title,path})),
          sessions: records.map(({header,live}) => ({
            id:header.id, title:titles.get(header.id), cwd:header.cwd, createdAt:header.createdAt,
            parentSessionId:header.parentSession ?? null, origin:header.origin ?? null, live:live===true,
            source:'dsh',
          })),
          sources: [{id:'dsh',label:'dsh',builtin:true}],
        }
      }
      const sessions = [...(catalog.sessions ?? [])]
      const seen = new Set(sessions.map(session => session.id))
      if (sessionSources) {
        for (const source of sessionSources.all()) {
          try {
            const listed = await source.list({})
            for (const session of listed?.sessions ?? []) {
              if (!session?.id || seen.has(session.id)) continue
              seen.add(session.id)
              sessions.push({ ...session, source: session.source ?? source.id })
            }
          } catch {}
        }
      }
      const sources = [...(catalog.sources ?? [{id:'dsh',label:'dsh',builtin:true}])]
      for (const source of sessionSources?.list() ?? []) {
        if (!sources.some(entry => entry.id === source.id)) sources.push(source)
      }
      return {
        workspaces: catalog.workspaces ?? (ctx.get('workspaceRegistry')?.list() ?? []).map(({id,title,path}) => ({id,title,path})),
        sessions,
        sources,
      }
    }
    if (!operations.has(op) || typeof params?.sessionId !== 'string') throw problem(400,'invalid-workspace-read')
    const source = sessionSources?.resolve(params.sessionId)
    if (source) return await readSource(source, op, params)
    if (accountMesh?.sessionOp) {
      try { return await accountMesh.sessionOp(op, params) } catch {}
    }
    if (!query) throw problem(503,'session-query-unavailable')
    const snapshot = await query.readSession(params.sessionId)
    const {id,cwd,createdAt} = snapshot.session
    const items = []
    for (const event of snapshot.events) {
      const role = roles.get(event.type)
      if (!role) continue
      const data = event.data ?? {}
      const content = data.message?.content ?? data.content
      const blocks = Array.isArray(content) ? content.filter(Boolean) : []
      const text = kind => blocks.filter(b=>b?.type===kind).map(b=>b.text).join('\n')
      const calls = blocks.filter(b=>b?.type==='tool-call').map(({name,arguments:args})=>({name,arguments:args}))
      items.push({seq:event.seq,time:event.time,role,name:data.name,
        text:role==='tool-call' ? data.arguments : blocks.map(blockText).filter(Boolean).join('\n'), reasoning:text('reasoning'),
        toolCalls:calls.map(c=>c.name),toolCallDetails:calls,isError:!!(data.error || data.message?.isError),
        errorName:data.error?.name,errorCode:data.error?.code})
    }
    const index = items.map(({seq,time,role,text,reasoning})=>({seq,time,role,bytes:Buffer.byteLength(String(text ?? '')+reasoning)}))
    const common = {session:{id,cwd,createdAt},totalBytes:index.reduce((sum,item)=>sum+item.bytes,0)}
    if (op==='sessions/index') return {...common,totalItems:index.length,items:index}
    const remaining = items.filter(item=>item.seq >= (params.fromSeq ?? 0))
    const page = remaining.slice(0,Math.max(1,Math.min(500,Number(params.limit)||200)))
    return {...common,items:page,itemCount:items.length,hasMore:page.length<remaining.length,nextSeq:page.at(-1)?.seq+1 || 0}
  }
}

export class WorkspaceReads {
  constructor(client) {
    this.client=client
    this.pending=new Map()
    this.outgoing=new Map()
  }
  clear() {
    for (const job of this.pending.values()) job.reject(problem(503,'mesh-offline'))
    for (const job of this.outgoing.values()) clearTimeout(job.timer)
    this.outgoing.clear()
  }
  own(peer) {
    return peer.subId===this.client.id.subId && peer.domainId===this.client.id.domainId
  }
  async call(peerId,op,params) {
    const peer=await this.client.permitted(peerId)
    if (!this.own(peer) || peer.workspaceReader!==1 || !operations.has(op)) throw problem(403,'workspace-unavailable')
    const id=randomUUID()
    return new Promise((resolve,reject)=>{
      const finish=(fn,value)=>{clearTimeout(job.timer);this.pending.delete(id);fn(value)}
      const job={peer:peer.peerId,challenge:peer.challenge,parts:[],resolve:v=>finish(resolve,v),reject:e=>finish(reject,e)}
      job.arm=()=>{clearTimeout(job.timer);job.timer=setTimeout(()=>job.reject(problem(504,'workspace-read-timeout')),idleMs)}
      this.pending.set(id,job);job.arm()
      try { this.client.relay(peer,{type:'workspace-read',id,op,params}) } catch(e){job.reject(e)}
    })
  }
  async receive(peer,packet) {
    if (!this.own(peer) || typeof packet.id!=='string' || packet.id.length>64) return
    const {id,type}=packet
    if (type==='workspace-part') {
      const job=this.pending.get(id)
      if (!job || job.peer!==peer.peerId || job.challenge!==peer.challenge) return
      try {
        if (packet.error || typeof packet.part!=='string' || packet.index!==job.parts.length) throw problem(502,'workspace-read-failed')
        job.parts.push(Buffer.from(packet.part,'base64'))
        if (packet.last) job.resolve(JSON.parse(Buffer.concat(job.parts).toString()))
        else {job.arm();this.client.relay(peer,{type:'workspace-next',id,index:job.parts.length})}
      } catch(e){job.reject(e)}
      return
    }
    const key=peer.peerId+'/'+peer.challenge+'/'+id
    let job=this.outgoing.get(key)
    if (type==='workspace-read') {
      try {
        if (!operations.has(packet.op) || !this.client.config.readWorkspace || this.outgoing.size>=32) throw Error()
        const result=await this.client.config.readWorkspace(packet.op,packet.params)
        job={bytes:Buffer.from(JSON.stringify(result)),index:0}
      } catch { this.client.relay(peer,{type:'workspace-part',id,error:true});return }
    } else if(type!=='workspace-next' || !job || packet.index!==job.index) return
    clearTimeout(job.timer)
    const index=job.index++, start=index*chunkSize
    const last=start+chunkSize>=job.bytes.length
    if (last) this.outgoing.delete(key)
    else {
      this.outgoing.set(key,job)
      job.timer=setTimeout(()=>this.outgoing.delete(key),idleMs).unref()
    }
    this.client.relay(peer,{type:'workspace-part',id,index,last,part:job.bytes.subarray(start,start+chunkSize).toString('base64')})
  }
}

function workspaceDeviceType(device, peer) {
  if (device.deviceType === 'phone' || device.deviceType === 'desktop') return device.deviceType
  if (device.deviceType === 'client' && device.deviceName === 'Flutter') return 'phone'
  return peer?.workspaceReader === 1 ? 'desktop' : device.deviceType
}

// Stable across reconnects, unique across issuers, subjects and device keys.
const deviceKey=(client,pub)=>'sub-'+digest(JSON.stringify([client.config.pin,client.id.subId,pub]))
export function workspaceProvider(runtime) {
  async function collect(client) {
    const {subId,displayName,devicePub}=client.id
    const [devices,online,profile]=await Promise.all([client.api('/account/devices'),
      client.presence?client.peers():[],client.api('/account/avatar').catch(()=>({}))])
    if (runtime.clients.get(subId)!==client) return {devices:[]}
    const accountId='sub-'+digest(JSON.stringify([client.config.pin,subId]))
    const account={accountId,accountName:displayName||subId,avatar:profile.avatar ?? null}
    return {account,devices:devices.items.filter(d=>d.devicePub!==devicePub && !d.revokedAt && !d.blockedHere && !d.blockedByPeer).map(device=>{
      const peer=online.find(p=>p.devicePub===device.devicePub && p.subId===subId)
      const deviceId=deviceKey(client,device.devicePub)
      return {...account,deviceId,shortId:deviceId,name:device.deviceName,source:'subaccount',online:!!peer,
        verified:!!peer,trusted:true,readable:peer?.workspaceReader===1,lastSeenAt:device.lastSeenAt,
        deviceType:workspaceDeviceType(device,peer),workspaces:[]}
    })}
  }
  return {
    async list() {
      const groups=await Promise.allSettled([...runtime.clients.values()].map(collect))
      const available=groups.filter(g=>g.status==='fulfilled').map(g=>g.value)
      return {accounts:available.flatMap(g=>g.account?[g.account]:[]),peers:available.flatMap(g=>g.devices)}
    },
    async read(key,op,params) {
      for(const client of runtime.clients.values()){
        if(!client.presence)continue
        const online=await client.peers().catch(()=>[])
        const peer=online.find(p=>p.subId===client.id.subId && deviceKey(client,p.devicePub)===key)
        if(peer)return client.workspaceReads.call(peer.peerId,op,params)
      }
      throw problem(403,'workspace-unavailable')
    },
  }
}
