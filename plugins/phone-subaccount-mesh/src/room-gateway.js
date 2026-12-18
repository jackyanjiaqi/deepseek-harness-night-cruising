import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {access,constants,mkdir,stat} from 'node:fs/promises'
import {isAbsolute,join} from 'node:path'
import {isIPv4} from 'node:net'
import {problem} from './identity.js'

// Operator-selected binary only. The backend cannot supply a path, arguments,
// environment, or a forwarding destination on the publisher's machine.
export async function startPublisher(client,roomId,bin){
  if(!isAbsolute(bin))throw problem(400,'gateway-path-required')
  await access(bin,constants.X_OK).catch(()=>{throw problem(503,'gateway-unavailable')})
  const local=Number(process.env.NC_ROOM_PORT??9443)
  if(!Number.isInteger(local)||local<1||local>65535)throw problem(400,'invalid-room-port')
  const info=await client.api('/account/tailnet/enroll',{roomId})
  const control=new URL(info.control)
  if(control.origin!==info.control || !(control.protocol==='https:' ||
      (control.protocol==='http:' && control.hostname==='127.0.0.1')))throw problem(409,'invalid-network')
  const id=createHash('sha256').update(JSON.stringify([client.config.origin,client.id.subId,roomId,info.tailnetId,info.control])).digest('hex')
  const state=join(client.config.dataDir,'gateways',id)
  await mkdir(state,{recursive:true,mode:0o700})
  let saved=false
  try{const record=await stat(join(state,'tailscaled.state'));saved=record.isFile()&&record.size>0}
  catch(err){if(err.code!=='ENOENT')throw err}
  if(!info.authKey && !saved){
    if(info.registered)throw problem(409,'gateway-state-missing')
    const retry=problem(409,'enrollment-in-progress')
    if(info.retryAt)retry.retryAt=info.retryAt
    throw retry
  }
  const child=spawn(bin,['-managed','-state',state,'-control',info.control,'-name','nc-'+id.slice(0,20),
    '-publish','9443','-local',String(local)],{stdio:['pipe','pipe','ignore'],
      env:{HOME:process.env.HOME,PATH:process.env.PATH,TS_NO_LOGS_NO_SUPPORT:'true'}})
  const ready=Promise.withResolvers()
  const died=()=>ready.reject(problem(503,'gateway-unavailable'))
  let ending=false
  const exited=new Promise(resolve=>child.once('close',resolve))
  const service={local,child,exited:false,
    activate(){child.stdin.write('ACTIVATE\n')},
    async stop(){
      if(!ending){
        ending=true
        child.stdin.end()
        child.kill('SIGTERM')
      }
      await exited
    }
  }
  child.on('error',died)
  child.stdin.on('error',died)
  child.once('exit',()=>{
    service.exited=true
    died()
    if(!ending && client.publisher===service)service.interruption=client.closeRoom('host-interrupted').catch(()=>{})
  })
  let line=''
  child.stdout.on('data',chunk=>{
    line+=chunk
    if(line.length>4096)return died()
    if(line.includes('\n'))try{ready.resolve(JSON.parse(line))}catch{died()}
  })
  const deadline=setTimeout(died,30000).unref()
  child.stdin.write((info.authKey??'')+'\n')
  try{
    const {ip,node}=await ready.promise
    if(!isIPv4(ip)||!/^100\./.test(ip)||!node)throw problem(409,'wrong-network-node')
    const route=info.registered?info:await client.api('/account/tailnet/confirm',{membershipId:info.membershipId,nodeId:String(node)})
    if(route.tailnetIp!==ip || route.tailnetId!==info.tailnetId || service.exited)throw problem(409,'room-address-changed')
    service.origin='https://'+ip+':9443'
    return service
  }catch(err){await service.stop();throw err}
  finally{clearTimeout(deadline)}
}
