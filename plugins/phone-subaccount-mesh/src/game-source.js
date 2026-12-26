import {reserve} from './publication.js'
import {fileURLToPath} from 'node:url'
import {randomUUID,randomBytes} from 'node:crypto'
import {access,constants,mkdtemp,readFile,writeFile,rm,mkdir,rename} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {basename,join,relative,posix,resolve,isAbsolute} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import {canonical} from './domain.js'
import {inspectEntry,invocation,within,startProcess,fail,sha,displayCommand} from './script-plan.js'
const exec=promisify(execFile),host='127.0.0.1'
const digest=value=>sha(canonical(value))
const adapter='nc-web/v1'
const resource=/^[\w\p{L} @./-]+\.(?:html?|css|m?js|png|webp|jpe?g|gif|ico|woff2?)$/iu
function safe(path){
  if(!path || typeof path!=='string'||path.split('/').some(x=>!x||x.startsWith('.')||x==='node_modules')||path.includes('\\')||path.includes('\0'))fail('invalid-resource')
  return path
}
function mapping(info,p,paths={}){
  const args=[],env={},config={}
  const values={host,port:String(p.port),...(p.tls?{cert:paths.cert||'<服务证书>',key:paths.key||'<服务私钥>'}:{})}
  const used=new Set()
  for(const name of Object.keys(values).sort((a,b)=>Number(p.map[a]?.order||0)-Number(p.map[b]?.order||0))){
    const {mode='flag',target='--'+name}=p.map[name]||{}
    if(mode!=='position' && used.has(target))fail('mapping-conflict')
    used.add(target)
    const val=values[name]
    if(mode==='env' && /^(?:[A-Z][A-Z0-9_]*_)?(?:HOST|PORT|ADDR|CERT|KEY|CERT_FILE|KEY_FILE)$/.test(target))env[target]=val
    else if(mode==='position')args.push(val)
    else if(mode==='json' && /^[a-zA-Z]\w*(\.[a-zA-Z]\w*)*$/.test(target)){
      let dest=config
      const keys=target.split('.')
      for(const k of keys.slice(0,-1)){
        if(Object.hasOwn(dest,k)&&typeof dest[k]!=='object')fail('mapping-conflict')
        if(!Object.hasOwn(dest,k))dest[k]={}
        dest=dest[k]
      }
      dest[keys.at(-1)]=name==='port'?Number(val):val
    }else if(['flag','equals'].includes(mode)&&/^--?[\w-]+$/.test(target)){
      if(mode==='flag')args.push(target,val)
      else args.push(target+'='+val)
    }else fail('invalid-mapping')
  }
  if(Object.keys(config).length)args.push('--config',paths.config||'<临时配置>')
  if(p.args?.some?.(s=>typeof s==='string'&&/^npm\s+run(?:-script)?\s/.test(s)))fail('paste-arguments')
  if(!Array.isArray(p.args)||p.args.some(a=>typeof a!=='string'||used.has(a.split('=')[0])||/^--(?:port|host|cert|key|config)(=|$)/.test(a)))fail('mapping-conflict')
  return {config,env,argv:invocation(info,[...p.args,...args],p.forwarding)}
}

const manifestName='.dsh-nc-scripts.json'
async function scriptsFor(info){
  const {dir,file}=info
  let data
  try{data=await readFile(await within(dir,manifestName),'utf8')}catch(e){
    if(e.code==='entry-not-found')return []
    throw e
  }
  let doc
  try{doc=JSON.parse(data)}catch{fail('invalid-script-manifest')}
  if(doc?.version!==1||!Array.isArray(doc.scripts))fail('invalid-script-manifest')
  const seen=new Set()
  const slots=[]
  for(const row of doc.scripts){
    if(typeof row?.id!=='string'||seen.has(row.id)||typeof row.entry!=='string')fail('invalid-script-manifest')
    seen.add(row.id)
    if(resolve(dir,row.entry)!==file)continue
    if(!Array.isArray(row.args)||row.args.some(arg=>typeof arg!=='string'||arg.includes('\0')))fail('invalid-script-manifest')
    slots.push({id:row.id,name:typeof row.name==='string'?row.name:row.id,args:row.args,task:row.task||''})
  }
  return slots
}
async function manifestArgs(info,id){
  const row=(await scriptsFor(info)).find(r=>r.id===id)
  if(!row)fail('manifest-changed')
  if(row.task&&info.chain?.steps[0]?.task!==row.task)fail('manifest-changed')
  const args=[]
  for(const path of row.args){
    if(isAbsolute(path))fail('entry-outside-root')
    const value=await within(info.root,resolve(info.dir,path))
    args.push(relative(info.dir,value))
  }
  return {...row,args}
}
async function writeManifest(info,raw,name){
  if(info.kind==='static')fail('script-only')
  const args=raw.args||[]
  for(const arg of args){
    if(typeof arg!=='string'||isAbsolute(arg)||arg.startsWith('-'))fail('manifest-arguments')
    await within(info.root,resolve(info.dir,arg))
  }
  const item={id:randomUUID(),name:String(name||basename(info.file)),entry:info.file,args,
    platform:process.platform==='win32'?'windows':'posix',physicalPath:null,createdAt:new Date().toISOString(),
    ...(raw.task?{task:raw.task}:{})}
  try{
    await writeFile(join(info.dir,manifestName),JSON.stringify({version:1,scripts:[item]},null,2)+'\n',{flag:'wx',mode:0o600})
  }catch(e){
    if(e.code==='EEXIST')fail('manifest-exists')
    throw e
  }
  return {id:item.id}
}

const realtime='nc-realtime/v1'
async function engineFile(dir,name,missing){
  try{return await within(dir,safe(name))}
  catch(error){
    if(error.code==='entry-not-found')fail(missing)
    throw error
  }
}
async function sdkProfile(info,task){
  let config,engine,required=[]
  if(info.kind==='npm'&&task){
    config=JSON.parse(await readFile(info.file,'utf8')).ncRoom
    if(!config||config.task!==task)return
  }else if(info.kind==='node'&&basename(info.file)==='nc-room.cjs'){
    // This reserved launcher never speaks nc-web/v1. Do not offer an ordinary
    // HTTP configuration if its project manifest or authority is missing.
    const manifest=await engineFile(info.dir,'nc-room.json','engine-manifest-missing')
    try{config=JSON.parse(await readFile(manifest,'utf8'))}catch{fail('invalid-engine-entry')}
    engine=config?.engine
    if(!engine||!Number.isInteger(engine.capacity)||engine.capacity<1||engine.capacity>256||
       (engine.stepHz!==undefined&&(!Number.isInteger(engine.stepHz)||engine.stepHz<1||engine.stepHz>120))||
       !Array.isArray(engine.args??[])||(engine.args??[]).some(x=>typeof x!=='string'||x.includes('\0')))fail('invalid-engine-entry')
    const executable=await engineFile(info.dir,engine.executable,'engine-executable-missing')
    await access(executable,constants.X_OK).catch(()=>fail('engine-not-executable'))
    const runtime=['vendor/engine.cjs','vendor/host.cjs']
    for(const file of runtime)await engineFile(info.dir,file,'engine-runtime-missing')
    required=['nc-room.json',...runtime,engine.executable]
  }else return
  if(config?.protocol!==realtime||!Array.isArray(config.resources)||!Array.isArray(config.sources)||!config.page)fail('invalid-resource')
  if(engine){
    const assets=[config.page,...config.resources]
    if(assets.some(x=>required.includes(x)))fail('invalid-engine-entry')
    for(const file of assets)await engineFile(info.dir,file,'engine-asset-missing')
    for(const file of config.sources)await engineFile(info.dir,file,'engine-source-missing')
  }
  const chat=config.chat
  if(chat&&(!['builtin','custom'].includes(chat.mode)||!['bubble','window'].includes(chat.presentation??'bubble')))fail('invalid-resource')
  return {...(chat?{chat:{mode:chat.mode,presentation:chat.presentation??'bubble'}}:{}),page:config.page,resources:config.resources,sources:[...new Set([...required,...config.sources])],protocol:realtime,
    ...(engine?{engineCommand:[engine.executable,...engine.args??[]].map(displayCommand),capacity:engine.capacity,stepHz:engine.stepHz??30}:{})}
}

export async function plan(raw){
  const info=await inspectEntry(raw),{kind,summary,root,file}=info
  const sdk=await sdkProfile(info,raw.task)
  if(sdk){
    raw={...raw,...sdk,tls:false,ready:'ready'}
    info.summary.sdk=sdk
  }
  if(kind==='static'&&raw.assetRoot)info.dir=await within(root,raw.assetRoot,true)
  const {dir}=info
  if(summary.fixed || (kind==='npm'&&!summary.tasks.find(t=>t.id===raw.task)?.candidate))fail('script-only')
  const service=kind!=='static',page=safe(service?raw.page?.replace(/^\//,''):relative(dir,file))
  const resources=[...new Set([page,...(raw.resources||[])])].sort()
  if(!/\.html?$/i.test(page)||resources.length>128||resources.some(r=>!resource.test(safe(r))))fail('invalid-resource')
  const entry=safe(relative(root,file))
  const spec={entry,page,resources,protocol:sdk?realtime:adapter,kind:service?'service':'static'}
  if(sdk?.chat)spec.chat=sdk.chat
  if(!service)spec.assetRoot=relative(root,dir)||'.'
  if(service){
    const port=Number(raw.port)
    if(!Number.isInteger(port)||port<1024||port>65535)fail('invalid-port')
    const ready=safe((raw.ready||'ready').replace(/^\//,''))
    if(!/^[\w/-]+$/.test(ready))fail('invalid-resource')
    if(raw.scriptId){
      const row=await manifestArgs(info,raw.scriptId)
      spec.scriptId=row.id
      spec.manifestDigest=digest(row)
      if(!raw.args)raw={...raw,args:row.args}
    }
    Object.assign(spec,{task:kind==='npm'?raw.task:'',port,tls:!!raw.tls,ready,map:raw.map||{},args:raw.args||[],forwarding:raw.forwarding||'auto'})
  }
  const sources=new Set(raw.sources||[])
  for(const step of info.chain?.steps||[]){
    for(const cmd of [step.pre,step.command,step.post]){
      if(typeof cmd==='string')for(const hit of cmd.matchAll(/(?:^|\s)(?:\.\/)?([\w/.-]+\.(?:[cm]?js|sh|bash|zsh|py))(?=\s|$)/g))sources.add(hit[1])
    }
  }
  for(const name of ['package-lock.json','npm-shrinkwrap.json','pnpm-lock.yaml','yarn.lock']){
    try{await within(dir,name);sources.add(name)}catch(e){if(e.code!=='entry-not-found')throw e}
  }
  // Source-backed web builds may also synthesize assets, so pin any local
  // resource that actually exists in addition to the served manifest.
  if(service)for(const name of resources){
    try{await within(dir,name);sources.add(name)}catch(e){if(e.code!=='entry-not-found')throw e}
  }
  spec.sources=[...sources].sort()
  const hashes={}
  for(const path of new Set([...spec.sources,...(service?[]:resources)])){
    if(!/^[\w\p{L}./ @-]+$/u.test(safe(path))||/\.(?:pem|key|env|p12)$/i.test(path))fail('invalid-resource')
    const bytes=await readFile(await within(dir,path))
    hashes[path]=sha(bytes)
  }
  const game={fullscreen:'v1',...(sdk?{chat:'v1'}:{}),kind:spec.kind,protocol:spec.protocol,page,entry,mappingDigest:digest(spec)}
  const buildDigest=digest({game,hashes,script:info.digest,runtime:service?process.versions.node:null})
  const preview=service?mapping(info,spec):null
  const revision=digest([root,buildDigest])
  return {info,spec,game,buildDigest,revision,preview:preview&&{argv:preview.argv.map(displayCommand),env:preview.env},raw:{...spec,root,path:entry}}
}
async function ensureFree(port){
  const socket=net.createServer()
  await new Promise((resolve,reject)=>{
    socket.once('error',()=>reject(Object.assign(Error('port-busy'),{status:409,code:'port-busy'})))
    socket.listen(port,host,()=>socket.close(resolve))
  })
}
async function ownsPort(child,port){
  const {stdout}=await exec('lsof',['-nP','-a','-g',String(child.pid),'-iTCP','-sTCP:LISTEN','-Fn']).catch(()=>fail('listener-unverified'))
  const sockets=stdout.split('\n').filter(x=>x.startsWith('n'))
  if(!sockets.length||sockets.some(x=>x!=='n'+host+':'+port))fail('listener-unverified')
}
function request(spec,ca,token,path,body){
  return new Promise((resolve,reject)=>{
    const req=(spec.tls?https:http).request({host,port:spec.port,ca,agent:false,path:'/'+encodeURI(path),method:body?'POST':'GET',
      headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})}},res=>{
      const list=[];let bytes=0
      res.on('error',reject)
      res.on('data',chunk=>{
        bytes+=chunk.length
        if(bytes>4194304)res.destroy(Error('asset-size'))
        else list.push(chunk)
      })
      res.on('end',()=>resolve({status:res.statusCode,data:Buffer.concat(list)}))
    })
    req.on('error',reject)
    req.setTimeout(3000,()=>req.destroy(Error('origin-timeout')))
    req.end(body&&JSON.stringify(body))
  })
}
function parse(bytes){
  try{return JSON.parse(bytes)}catch{fail('invalid-game-response')}
}
async function service(plan,temp,context){
  const {info,spec:p}=plan
  await ensureFree(p.port)
  const cert=join(temp,'cert.pem'),key=join(temp,'key.pem'),config=join(temp,'config.json')
  let ca
  if(p.tls){
    await exec('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-pkeyopt','ec_param_enc:named_curve','-nodes','-days','30',
      '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert])
    ca=await readFile(cert)
  }
  const mapped=mapping(info,p,{cert,key,config})
  await writeFile(config,JSON.stringify(mapped.config),{mode:0o600})
  const token=randomBytes(32).toString('base64url')
  const startup=p.protocol===realtime?{...context,protocol:realtime,token,build:plan.buildDigest}:{token}
  const child=startProcess(mapped.argv,info.dir,mapped.env,JSON.stringify(startup)+'\n')
  async function fetch(path,body){
    if(child.ended)fail('process-exited')
    const r=await request(p,ca,token,path,body)
    if(r.status!==200)fail('game-path-failed')
    return r.data
  }
  async function check(){
    await ownsPort(child,p.port)
    const value=parse(await fetch(p.ready))
    if(value.protocol!==p.protocol||value.ready!==true)fail('invalid-game-response')
    if(p.protocol===realtime && (!Number.isInteger(value.capacity)||value.capacity<1||value.capacity>256||!Array.isArray(value.occupied)))fail('invalid-game-response')
    return value
  }
  try{
    for(let i=0;i<100;i++){
      if(child.ended)fail('process-exited')
      const res=await request(p,ca,null,p.ready).catch(e=>{
        if(!['ECONNREFUSED','ECONNRESET'].includes(e.code))fail('game-tls-failed')
      })
      if(res)break
      await wait(60)
    }
    const ready=await check()
    for(const path of new Set(['',p.ready,...p.resources,'action',...(p.protocol===realtime?['live']:[])])){
      const r=await request(p,ca,null,path,['action','live'].includes(path)?{}:undefined)
      if(![401,403].includes(r.status))fail('unprotected-origin')
    }
    const live=p.protocol===realtime?{capacity:ready.capacity,occupied:ready.occupied,
      async update(players){
        const state=parse(await fetch('live',{players}))
        this.occupied=state.roster.map(p=>p.id)
        return state
      }}:null
    return {child,fetch,check,live,
      get logs(){return child.output.replaceAll(token,'***').replaceAll(temp,'<临时目录>').replaceAll(info.dir,'<工作目录>')},
      async action(data){return parse(await fetch('action',data)).game}}
  }catch(e){await child.stop();throw e}
}

// The sandbox receives only public game state. Credentials and signing stay in the parent.
import {createChat} from './chat-client.js'
function bootstrap(createChat,config){
  let table,gesture=false,mode='live'
  const channel=new MessageChannel()
  const send=channel.port1.postMessage.bind(channel.port1)
  parent.postMessage({type:'nc-controls'},'*',[channel.port2])
  window.addEventListener('message',e=>{
    if(e.source!==parent||!['live-state','player-state'].includes(e.data?.type))return
    table=e.data.state;mode=e.data.type
    dispatchEvent(new CustomEvent('nc-state',{detail:table}))
  })
  let click
  window.addEventListener('click',e=>{
    click=e.isTrusted?e:undefined
    gesture=e.isTrusted
    setTimeout(()=>{if(click===e){gesture=false;click=undefined}},0)
  },true)
  const listeners=new Set()
  channel.port1.onmessage=({data})=>{for(const fn of listeners)fn(data)}
  const subscribe=fn=>{listeners.add(fn);return ()=>listeners.delete(fn)}
  // Browser activation outlives a click. Require a fresh gesture for each transition.
  const chat=createChat(send,subscribe,document.currentScript.nonce,()=>{
    if(!gesture||!click?.eventPhase)return false
    gesture=false
    return true
  })
  const fullscreen=chat.fullscreen
  window.addEventListener('keydown',e=>{
    if(e.isTrusted&&e.key==='Escape'){
      if(fullscreen.active){e.preventDefault();e.stopImmediatePropagation()}
      send({exitFullscreen:true})
    }
  },true)
  window.ncGame={chat,fullscreen,subscribe,
    input(sample){if(mode==='player-state'||mode==='live-state')send({sample})},
    requestFull(){send({pull:true})},
    play(input){
      if(!gesture||!table||!['live-state','player-state'].includes(mode)||typeof input!=='string'||!input||input.length>256)return
      gesture=false
      send({input,version:table.version})
    }
  }
  addEventListener('DOMContentLoaded',()=>{
    if(config?.mode==='builtin')chat.mount(config)
    parent.postMessage({type:'room-ready'},'*')
    send({initialized:true})
  })
}
function bundle(p,files){
  const html=files.get('/'+p.page).toString()
  if(!/<(?:!doctype html|html|head|body)[\s>]/i.test(html))fail('invalid-resource')
  function get(path,pattern){
    const key=path.startsWith('/')?path:posix.join('/',posix.dirname(p.page),path)
    if(!files.has(key)||!pattern.test(key))fail('resource-not-listed')
    return files.get(key)
  }
  const data=path=>{
    const body=get(path,/\.(png|gif|webp|ico|jpe?g|woff2?)$/i)
    const ext=path.split('.').pop().toLowerCase().replace(/^jpg$/,'jpeg')
    return 'data:'+(ext.startsWith('woff')?'font':'image')+'/'+ext+';base64,'+body.toString('base64')
  }
  const attr=' nonce="__NC_NONCE__"'
  const csp="default-src 'none'; script-src 'nonce-__NC_NONCE__'; style-src 'nonce-__NC_NONCE__'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"
  const viewport='<style'+attr+'>html,body{box-sizing:border-box;width:100%;height:100%;min-height:0!important;min-width:0!important;margin:0;overflow:hidden!important;overscroll-behavior:none}</style>'
  const head='<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'">'+viewport+'<script'+attr+'>('+bootstrap.toString()+')('+createChat.toString()+','+JSON.stringify(p.chat||null)+')</script>'
  const body=html.replace(/<script\b([^>]*)>/gi,(_,attrs)=>{
    const path=attrs.match(/\bsrc\s*=\s*['"]([^'"]+)['"]/i)?.[1]
    return '<script'+attr+(!path?attrs:attrs.replace(path,'data:text/javascript;base64,'+get(path,/\.m?js$/i).toString('base64'))) +'>'
  }).replace(/<link\b[^>]*href=["']([^"']+\.css)["'][^>]*>/gi,(_,path)=>{
    const css=get(path,/\.css$/i).toString().replace(/url\(['"]?([^()'"]+)['"]?\)/gi,(_,url)=>
      'url('+data(posix.join(posix.dirname(path),url))+')')
    return '<style'+attr+'>'+css+'</style>'
  }).replace(/<style(\s|>)(?!nonce=)/gi,'<style'+attr+'$1')
    .replace(/(<img\b[^>]*\bsrc=['"])([^'"]+)(['"])/gi,(_,a,path,b)=>a+data(path)+b)
  return Buffer.from('<!doctype html>'+head+body.replace(/<!doctype html>/i,''))
}
export async function launch(raw,revision,context={}){
  const selected=await plan(raw)
  if(selected.revision!==revision)fail('source-changed')
  const {spec:p,info,game,buildDigest}=selected
  const unlock=reserve(info.dir,'room')
  const temp=await mkdtemp(join(tmpdir(),'nc-game-')).catch(e=>{unlock();throw e})
  const files=new Map()
  let server,refs=1
  async function release(){
    if(--refs!==0)return
    try{await server?.child.stop()}finally{unlock();await rm(temp,{recursive:true,force:true})}
  }
  try{
    if(game.kind==='service')server=await service(selected,temp,context)
    const load=async path=>server?server.fetch(path):readFile(await within(info.dir,path))
    let size=0
    for(const path of p.resources){
      const bytes=await load(path)
      if(!bytes.length||(size+=bytes.length)>4194304)fail('asset-size')
      if(/\.(?:m?js|html?)$/i.test(path)){
        const code=bytes.toString()
        if(/\bnew\s+(?:WebSocket|EventSource|SharedWorker|Worker)\s*\(/.test(code))fail('unsupported-live-transport')
        if(/\bimport\s*\(|\bimport\s+[^;]*?\s+from\s*["']/.test(code))fail('bundle-imports-first')
        if(/<(?:script|link|img|iframe)\b[^>]*\b(?:src|href)=["'](?:https?:)?\/\//i.test(code))fail('external-resources')
      }
      if(/\.css$/i.test(path)&&/@import\b/i.test(bytes.toString()))fail('bundle-imports-first')
      files.set('/'+path,bytes)
    }
    files.set('/',bundle(p,files))
    if((await plan(raw)).revision!==revision)fail('source-changed')
    return {game,buildDigest,files,live:server?.live,release,get logs(){return server?.logs||''},retain(){refs++;return this},child:server?.child,
      async check(){
        if(server){
          await server.check()
          if(!(await load(p.page)).equals(files.get('/'+p.page)))fail('source-changed')
        }
      },
      async step(table,input){
        if(typeof input!=='string'||!input.trim()||input.length>256)fail('invalid-interaction')
        const value=server?await server.action({version:table.version,game:table.game,input}):{last:input,count:table.version+1}
        if(!value||typeof value!=='object'||Array.isArray(value)||Buffer.byteLength(JSON.stringify(value))>16384||digest(table.game)===digest(value))fail('invalid-game-response')
        return value
      }}
  }catch(e){await release();throw e}
}

function profilePath(client,id){
  if(!/^[a-f0-9-]{36}$/.test(id))fail('invalid-profile')
  return join(client.config.dataDir,'game-profiles',digest([client.config.origin,client.id.subId,client.id.devicePub]),id+'.json')
}
export async function readProfile(client,id){
  const bytes=await readFile(profilePath(client,id)).catch(()=>fail('invalid-profile'))
  return parse(bytes)
}
export async function storeProfile(client,profile){
  const file=profilePath(client,profile.id)
  await mkdir(join(file,'..'),{recursive:true,mode:0o700})
  const temp=file+'.'+randomUUID()
  await writeFile(temp,JSON.stringify(profile),{mode:0o600})
  await rename(temp,file)
}
export async function gameCommand(client,op,body){
  if(!client.presence||body.devicePub!==client.id.devicePub)fail('room-reconnected')
  if(op==='logs'){
    const room=client.room
    if(!room?.source||room.activityId!==body.activityId||room.epoch!==body.epoch)fail('room-reconnected')
    return {logs:room.source.logs}
  }
  if(op==='example')return {
    root:fileURLToPath(new URL('../examples/star',import.meta.url)),
    engineRoot:fileURLToPath(new URL('../sdk',import.meta.url))
  }
  if(op==='list'){
    const {readdir}=await import('node:fs/promises')
    const names=await readdir(join(profilePath(client,randomUUID()),'..')).catch(e=>e.code==='ENOENT'?[]:Promise.reject(e))
    const items=[]
    for(const name of names.filter(n=>n.endsWith('.json')))items.push(await readProfile(client,name.slice(0,-5)))
    return {items}
  }
  if(op==='unlink'){
    const saved=await readProfile(client,body.id)
    await storeProfile(client,{...saved,linked:false})
    return {ok:true}
  }
  if(op==='scan'){
    const info=await inspectEntry(body.raw)
    const scripts=await scriptsFor(info).catch(()=>null)
    return {...info.summary,sdk:await sdkProfile(info,body.raw.task),scripts:scripts?.map(({id,name,task})=>({id,name,task}))??null}
  }
  if(op==='read-manifest')return manifestArgs(await inspectEntry(body.raw),body.raw.scriptId)
  if(op==='write-manifest')return writeManifest(await inspectEntry(body.raw),body.raw,body.name)
  const {preview,raw,info,revision,game,buildDigest}=await plan(body.raw)
  if(op==='plan')return {preview,revision,game,buildDigest,summary:info.summary}
  if(body.revision!==revision)fail('source-changed')
  if(op==='verify'){
    const running=await launch(raw,revision)
    try{return {game,buildDigest,resources:running.files.size-1,port:raw.port}}finally{await running.release()}
  }
  if(op!=='save')fail('invalid-profile')
  const saved={id:randomUUID(),name:String(body.name||game.entry).slice(0,80),raw,revision,roomId:body.roomId,origin:body.origin,linked:false}
  await storeProfile(client,saved)
  return saved
}
