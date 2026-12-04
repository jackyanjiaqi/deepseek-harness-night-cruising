// Isolated local DSH profile for reviewing this plugin from the source checkout.
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {spawn,execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
const pkg=fileURLToPath(new URL('../',import.meta.url))
const dir=join(pkg,'.local-dev')
const env={...process.env,DSH_HOME:join(dir,'dsh')}
const origin=process.env.NC_PLATFORM_ORIGIN || 'http://127.0.0.1:8787'
let pin=process.env.NC_PLATFORM_PUBLIC_KEY
if(!pin){
  if(!['http://127.0.0.1:8787','http://localhost:8787'].includes(origin))throw Error('Set NC_PLATFORM_PUBLIC_KEY for this platform')
  try{pin=(await readFile(new URL('../../../../deepseek-harness-nc-subaccount-backend/.local-dev/issuer.pub',import.meta.url),'utf8')).trim()}
  catch{throw Error('Start npm run local in the subaccount backend first, or set NC_PLATFORM_PUBLIC_KEY')}
}
await mkdir(dir,{recursive:true,mode:0o700})
const patch=join(dir,'profile.yml')
await writeFile(patch,'- id: phone-subaccount-mesh\n  config:\n    platformOrigin: '+JSON.stringify(origin)+'\n    registrationPublicKey: '+JSON.stringify(pin)+'\n',{mode:0o600})
const dsh=process.env.DSH_BIN || 'dsh'
const run=(...args)=>execFileSync(dsh,args,{env,cwd:dir,encoding:'utf8'})
if(!run('web','--dump-config').includes('dsh-phone-subaccount-mesh'))run('plugin','--profile','web','add','link:'+pkg)
console.log('请用 DSH 的本机启动链接登录后，在同一浏览器打开 /phone-subaccount-mesh/')
const server=spawn(dsh,['web','--patch',patch,'--host','127.0.0.1','--port',process.env.NC_MESH_UI_PORT || '8790','--no-open'],{env,cwd:dir,stdio:'inherit'})
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.kill(signal))
server.once('exit',code=>{process.exitCode=code || 0})
