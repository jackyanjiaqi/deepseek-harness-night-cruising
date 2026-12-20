// Independent npm packages ship this small host-only launcher. Keep both copies identical.
import {readFile,realpath,stat} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {basename,dirname,extname,isAbsolute,relative,resolve,sep} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'

export const fail=code=>{throw Object.assign(Error(code),{code,status:400})}
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
export function localOwner(req,peer){
  return peer?.principal?.kind==='owner' && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress) &&
    req.method==='POST' && req.headers['content-type']?.split(';')[0]==='application/json' &&
    (!req.headers.origin || req.headers.origin===(req.socket.encrypted?'https://':'http://')+req.headers.host) &&
    (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site']==='same-origin')
}
export async function within(root,name,dir=false){
  const path=resolve(root,name), rel=relative(root,path)
  if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))fail('entry-outside-root')
  const real=await realpath(path).catch(()=>fail('entry-not-found'))
  if(real!==path)fail('entry-outside-root')
  const info=await stat(real)
  if(dir?!info.isDirectory():!info.isFile())fail('entry-not-found')
  return real
}
export function npmChain(scripts,task){
  const seen=new Set(),steps=[]
  let current=task, count=1, manual=false
  for(;;){
    if(seen.has(current))fail('script-cycle')
    if(!Object.hasOwn(scripts,current)||typeof scripts[current]!=='string'||!scripts[current].trim()||
       !/^[a-zA-Z0-9_][\w.:/-]*$/.test(current))fail('task-missing')
    seen.add(current)
    const command=scripts[current].trim()
    steps.push({task:current,pre:scripts['pre'+current],command,post:scripts['post'+current]})
    const nest=/^npm\s+run(?:-script)?\s+([\w.:/-]+)(\s+--)?$/.exec(command)
    if(!nest){
      manual=/[|;&\x60$<>]|\bnpm\s+run|(?:^|\s)--(?:\s|$)/.test(command)
      break
    }
    if(!nest[2])count++
    current=nest[1]
  }
  return {steps,count,manual}
}
export function npmArgs(task,args,chain,forwarding='auto'){
  if(!args.length)return ['run',task]
  if(chain.manual && forwarding==='auto')fail('check-forwarding')
  let count=forwarding==='auto'?chain.count:Number(forwarding)
  if(Array.isArray(forwarding)){
    if(forwarding.length!==chain.steps.length||forwarding[0]==='present')fail('check-forwarding')
    count=0
    for(const [i,mode] of forwarding.entries()){
      if(!['auto','insert','present'].includes(mode))fail('check-forwarding')
      const existing=i>0&&/\s--\s*$/.test(chain.steps[i-1].command)
      if(mode==='insert'||(mode==='auto'&&!existing))count++
      if(mode==='auto'&&chain.manual&&i===chain.steps.length-1)fail('check-forwarding')
    }
  }
  if(!Number.isInteger(count)||count<1||count>chain.steps.length)fail('check-forwarding')
  return ['run',task,...Array(count).fill('--'),...args]
}
export const displayCommand=s=>s.replace(/((?:password|token|secret|key|auth|cookie)\S*?[= ]+)\S+/ig,'$1***')
export async function inspectEntry({root,path,task}){
  if(typeof root!=='string'||typeof path!=='string'||!isAbsolute(root))fail('select-entry')
  root=await realpath(root).catch(()=>fail('entry-not-found'))
  const file=await within(root,path), ext=extname(file).toLowerCase(),name=basename(file)
  const kind=name==='package.json'?'npm':['.html','.htm'].includes(ext)?'static':
    ['.js','.mjs','.cjs'].includes(ext)?'node':({'.sh':'sh','.bash':'bash','.zsh':'zsh','.py':'python3','.bin':'binary','.exe':'binary'})[ext]
  if(!kind)fail('unsupported-entry')
  const bytes=await readFile(file)
  let scripts={},chain,source=kind==='binary'?'':bytes.toString()
  if(kind==='npm'){
    try{scripts=JSON.parse(source).scripts||{}}catch{fail('invalid-package')}
    if(!scripts||typeof scripts!=='object'||Array.isArray(scripts))fail('invalid-package')
    if(task){
      chain=npmChain(scripts,task)
      source=chain.steps.at(-1).command
    }else source=''
  }
  const tasks=Object.entries(scripts).filter(([,cmd])=>typeof cmd==='string'&&cmd.trim()).map(([id,cmd])=>({
    id,command:displayCommand(cmd),candidate:!/(^|:)(?:pre|post)?(?:build|test|lint|clean|install|deploy|publish)(:|$)/i.test(id)&&
      !/(?:\bvite(?:\s+(?:preview|build))?$|--host(?:=|\s+)0\.0\.0\.0)/.test(cmd)
  }))
  const port=source.match(/(?:--port[= ]+|\.listen\(\s*|\bPORT\s*(?:\|\||=|\?\?)\s*)['"]?(\d{2,5})/)?.[1]
  const fixed=/\.listen\(\s*\d+/.test(source)&&!/process\.(env|argv)/.test(source)
  const envPort=/process\.env\.PORT|\$\{?PORT\b/.test(source)
  const summary={kind,tasks,port,envPort,fixed,manual:chain?.manual,count:chain?.count,
    steps:chain?.steps.map((s,i)=>({task:s.task,hasSeparator:i>0&&/\s--\s*$/.test(chain.steps[i-1].command),commands:[s.pre,s.command,s.post].filter(Boolean).map(displayCommand)})),
    hint:source.split(/\r?\n/).findIndex(line=>/--port|PORT\b|\.listen\(/.test(line))+1}
  return {root,file,dir:dirname(file),kind,chain,summary,digest:sha(chain?JSON.stringify(chain):bytes)}
}
export function invocation(info,args,forwarding){
  if(!Array.isArray(args)||args.some(x=>typeof x!=='string'||x.includes('\0')))fail('invalid-arguments')
  if(info.kind==='npm'){
    if(!info.chain)fail('task-missing')
    return ['npm',...npmArgs(info.chain.steps[0].task,args,info.chain,forwarding)]
  }
  if(info.kind==='static')fail('unsupported-entry')
  return [...(info.kind==='binary'?[]:[info.kind]),info.file,...args]
}
export function startProcess(argv,cwd,extra={},init){
  const env={PATH:process.env.PATH,LANG:process.env.LANG,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,...extra}
  const child=spawn(argv[0],argv.slice(1),{cwd,detached:process.platform!=='win32',stdio:['pipe','pipe','pipe'],env,shell:false})
  let ended=false,stopped,output=''
  const capture=buf=>{output=(output+buf.toString()).slice(-4000)}
  child.stdout.on('data',capture);child.stderr.on('data',capture)
  child.stdin.on('error',()=>{})
  child.stdin.end(init)
  const exit=new Promise(resolve=>{
    child.once('error',e=>{ended=true;capture(e.code);resolve(-1)})
    child.once('exit',code=>{ended=true;resolve(code)})
  })
  function signal(sig){
    if(!child.pid)return
    try{
      if(process.platform==='win32')child.kill(sig)
      else process.kill(-child.pid,sig)
    }catch{}
  }
  const kill=()=>signal('SIGKILL')
  process.once('exit',kill)
  return {exit,pid:child.pid,get ended(){return ended},get output(){return displayCommand(output)},
    stop(){return stopped??=(async()=>{
      signal('SIGTERM')
      await Promise.race([exit,wait(1000)])
      kill()
      process.removeListener('exit',kill)
    })()}}
}
