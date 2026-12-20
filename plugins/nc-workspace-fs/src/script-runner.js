import {reserve} from './publication.js'
import {dirname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {within,inspectEntry,invocation,startProcess,displayCommand,fail} from './script-plan.js'

export function scriptRunner(ctx){
  const approvals=new Map(),running=new Map()
  let disposed=false
  // NC working roots are browser-local and can exist before a DSH workspace does.
  // Only the admitted local owner listing a directory gets its opaque capability.
  const grants=new Map()
  function grant(root,dir){
    const id=JSON.stringify([root,dir])
    if(!grants.has(id))grants.set(id,randomUUID())
    return grants.get(id)
  }
  function authorized(body){
    if(!body.root||!body.path||!body.access)return false
    return grants.get(JSON.stringify([body.root,dirname(body.path)]))===body.access
  }
  const status=job=>({running:!job.ended,output:job.output,pid:job.pid})
  async function command(op,body){
    if(disposed||!authorized(body))fail('workspace-not-authorized')
    const id=JSON.stringify([body.root,body.path,body.task||''])
    const old=running.get(id)
    if(op==='status')return old?status(old):{running:false,output:''}
    if(op==='stop'){
      await old?.stop()
      return {running:false,output:old?.output||''}
    }
    const info=await inspectEntry(body)
    if(op==='inspect')return {summary:info.summary,dir:info.dir}
    if(op==='prepare'){
      const token=randomUUID(),args=body.args||[],forwarding=body.forwarding||'auto'
      const argv=info.kind==='static'?[]:invocation(info,args,forwarding)
      for(const [key,v] of approvals)if(v.until<Date.now()||v.id===id)approvals.delete(key)
      approvals.set(token,{id,args,forwarding,digest:info.digest,until:Date.now()+120000})
      return {token,argv:argv.map(displayCommand),dir:info.dir,summary:info.summary}
    }
    if(op!=='start')fail('unknown-script-command')
    const approved=approvals.get(body.token)
    approvals.delete(body.token)
    if(!approved||approved.id!==id||approved.until<Date.now()||approved.digest!==info.digest||disposed||!authorized(body))fail('confirmation-expired')
    if(info.kind==='static')return preview(info)
    if(running.get(id)&&!running.get(id).ended)fail('script-running')
    const argv=invocation(info,approved.args,approved.forwarding),unlock=reserve(info.dir,'preview')
    let job
    try{job=startProcess(argv,info.dir)}catch(e){unlock();throw e}
    running.set(id,job)
    job.exit.then(()=>job.stop()).finally(unlock)
    return status(job)
  }
  return {grant,command,dispose(){
    grants.clear()
    disposed=true
    approvals.clear()
    for(const job of running.values())void job.stop()
    running.clear()
  }}
}

async function preview(info){
  const unlock=reserve(info.dir,'preview')
  try{
    const html=await readFile(info.file,'utf8')
    const links=html.matchAll(/<(script|link|img)\b[^>]*?\s(?:src|href)=["']([^"']+)["'][^>]*>/gi)
    let page=html
    for(const [tag,,src] of links){
      const ext=src.split('.').pop().toLowerCase()
      const mime={js:'text/javascript',mjs:'text/javascript',css:'text/css',png:'image/png',jpeg:'image/jpeg',jpg:'image/jpeg',webp:'image/webp',gif:'image/gif'}[ext]
      if(!mime || src.startsWith('/')||src.split('/').some(x=>x==='..'||x.startsWith('.')&&x!=='.'))continue
      const bytes=await readFile(await within(info.dir,src))
      page=page.replace(tag,()=>tag.replace(src,'data:'+mime+';base64,'+bytes.toString('base64')))
    }
    return {html:page}
  }finally{unlock()}
}
