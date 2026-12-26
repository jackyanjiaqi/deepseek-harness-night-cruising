import {setTimeout as wait} from 'node:timers/promises'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile,mkdtemp,rm,symlink,cp} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {plan,launch,gameCommand} from '../src/game-source.js'
import {npmArgs,npmChain,inspectEntry,localOwner} from '../src/script-plan.js'

const sample=fileURLToPath(new URL('../examples/star',import.meta.url))
const script={root:sample,path:'server.mjs',page:'play/index.html',resources:['play/star.js','play/star.css']}
async function port(){
  const s=createServer()
  await new Promise(res=>s.listen(0,'127.0.0.1',res))
  const {port}=s.address()
  await new Promise(res=>s.close(res))
  return port
}
async function directory(t){
  const root=await mkdtemp(join(tmpdir(),'nc-source-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  await cp(sample,root,{recursive:true})
  return root
}

test('only admitted same-origin local owners can launch',()=>{
  const req={method:'POST',socket:{remoteAddress:'127.0.0.1'},headers:{'content-type':'application/json',host:'localhost:80',origin:'http://localhost:80'}}
  const peer={principal:{kind:'owner'}}
  assert.ok(localOwner(req,peer))
  assert.ok(!localOwner(req,{principal:{kind:'guest'}}))
  assert.ok(!localOwner({...req,socket:{remoteAddress:'192.168.1.4'}},peer))
  assert.ok(!localOwner({...req,headers:{...req.headers,origin:'null'}},peer))
})
test('npm hook chain, passthrough, manual override and cycles',async()=>{
  const chain=npmChain({serve:'npm run live',prelive:'echo prepare',live:'node app.js'},'serve')
  assert.equal(chain.steps[1].pre,'echo prepare')
  assert.deepEqual(npmArgs('serve',['--port','8001'],chain),['run','serve','--','--','--port','8001'])
  assert.deepEqual(npmArgs('serve',['--port','8111'],chain,['insert','present']),['run','serve','--','--port','8111'])
  assert.throws(()=>npmArgs('serve',['--port'],chain,['insert','none']),{code:'check-forwarding'})
  assert.deepEqual(npmArgs('serve',[],chain,['none','none']),['run','serve'])
  assert.equal(npmChain({a:'npm run b --',b:'node main.js'},'a').count,1)
  assert.throws(()=>npmChain({a:'npm run b',b:'npm run a'},'a'),{code:'script-cycle'})
  assert.throws(()=>npmArgs('dev',['x'],npmChain({dev:'make && node server.js'},'dev')),{code:'check-forwarding'})
  assert.equal((await inspectEntry({root:sample,path:'package.json'})).summary.tasks.find(t=>t.id==='test').candidate,false)
})
test('revision pins script and static content, rejects traversal, symlinks and fixed listeners',async t=>{
  const root=await directory(t)
  const a={...script,root,port:await port(),path:'package.json',task:'serve'}
  const p=await plan(a)
  await writeFile(join(root,'server.mjs'),'app.listen(8000)')
  await assert.rejects(launch(a,p.revision),{code:'source-changed'})
  await assert.rejects(plan({...a,path:'server.mjs'}),{code:'script-only'})
  await symlink(join(root,'server.mjs'),join(root,'link.mjs'))
  for(const path of ['../outside.js','link.mjs'])await assert.rejects(inspectEntry({root,path}),{code:'entry-outside-root'})
  const stat={root,path:'play/index.html',resources:['star.js','star.css']}
  const {revision}=await plan(stat)
  await writeFile(join(root,'play/star.js'),'alert(1)')
  await assert.rejects(launch(stat,revision),{code:'source-changed'})
  const missing=await plan({...stat,resources:[]})
  await assert.rejects(launch(missing.raw,missing.revision),{code:'resource-not-listed'})
})
test('named flags, environment, temporary config and nested npm HTTPS use the same approved port and release it',async()=>{
  const target=await port()
  for(const opts of [{},{map:{port:{mode:'env',target:'PORT'}}},{map:{port:{mode:'json',target:'port'}}},{tls:true,path:'package.json',task:'serve'}]){
    const p=await plan({...script,...opts,port:target})
    const game=await launch(p.raw,p.revision)
    try{
      await assert.rejects(launch(p.raw,p.revision),{code:'port-busy'})
      assert.deepEqual(await game.step({game:{},version:0},'light'),{stars:1})
      await game.check()
    }finally{await game.release()}
    assert.ok(game.child.ended)
  }
})
test('an unprotected origin or wildcard listener cannot publish',async t=>{
  const root=await directory(t)
  for(const [from,to,code] of [["if(token&&req.headers.authorization","if(false&&req.headers.authorization",'unprotected-origin'],
    ['server.listen(port,host,',"server.listen(port,'0.0.0.0',",'listener-unverified']]){
    const source=await readFile(join(sample,'server.mjs'),'utf8')
    await writeFile(join(root,'server.mjs'),source.replace(from,to))
    const p=await plan({...script,root,port:await port()})
    await assert.rejects(launch(p.raw,p.revision),{code})
  }
})

test('an explicit static root can include assets above the HTML directory but cannot escape the project',async t=>{
  const root=await directory(t)
  const profile=await plan({root,path:'play/index.html',assetRoot:'.',resources:['play/star.css','play/star.js']})
  const runtime=await launch(profile.raw,profile.revision)
  try{
    assert.equal(runtime.game.page,'play/index.html')
    assert.match(runtime.files.get('/').toString(),/data:text\/javascript;base64/)
  }finally{await runtime.release()}
  await assert.rejects(plan({...profile.raw,assetRoot:'..'}),{code:'entry-outside-root'})
})

test('v1 project manifests are opt-in, never overwritten and invalidate changed launch plans',async t=>{
  const root=await directory(t),client={presence:true,id:{devicePub:'local'}}
  const raw={...script,root,port:await port(),args:['play/star.js']}
  const call=(op,p=raw)=>gameCommand(client,op,{devicePub:'local',raw:p,name:'测试'})
  assert.deepEqual((await call('scan')).scripts,[])
  const {id}=await call('write-manifest')
  await assert.rejects(call('write-manifest'),{code:'manifest-exists'})
  const imported={...raw,scriptId:id}
  assert.deepEqual((await call('read-manifest',imported)).args,raw.args)
  const p=await plan(imported)
  await writeFile(join(root,'.dsh-nc-scripts.json'),JSON.stringify({version:1,scripts:[]}))
  await assert.rejects(launch(p.raw,p.revision),{code:'manifest-changed'})
})
test('known unbundled dynamic resources cannot count as a ready game',async t=>{
  const root=await directory(t)
  await writeFile(join(root,'play/star.js'),"import('./later.js')")
  const p=await plan({root,path:'play/index.html',resources:['star.js','star.css']})
  await assert.rejects(launch(p.raw,p.revision),{code:'bundle-imports-first'})
})

test('a crashed service releases the published listener and refuses to restart changed code',async t=>{
  const {NetworkClient}=await import('../src/network.js')
  const root=await directory(t)
  const client=new NetworkClient({origin:'https://example.invalid',dataDir:root},{subId:'host',devicePub:'device'})
  t.after(()=>client.closeRoom())
  client.presence=true
  let saved,closed=0,opens=0
  client.api=async(route,body)=>{
    if(route==='/host/rooms/registered')return {items:saved?[saved]:[]}
    if(route==='/host/rooms/open'){
      const {deployment}=body
      saved={deployment,epoch:String(++opens),version:1,table:{version:0,game:{}},activityId:deployment.activityId}
      return saved
    }
    if(route==='/host/rooms/close'){closed++;return {}}
    throw Error('unexpected '+route)
  }
  const raw={...script,root,port:await port()}
  const {revision}=await plan(raw)
  const profile=await gameCommand(client,'save',{devicePub:'device',roomId:'stars',revision,raw})
  await client.openRoom('stars',undefined,{profileId:profile.id,profileRevision:revision})
  const original=client.room
  // Stop only this test's private child and observe the room's independent response.
  await original.source.child.stop()
  for(let i=0;i<50&&!closed;i++)await wait(30)
  assert.equal(client.room,null)
  assert.equal(original.server.listening,false)
  assert.equal(closed,1)
  await writeFile(join(root,'play/star.js'),'// modified')
  await assert.rejects(client.openRoom('stars'),{code:'source-changed'})
  assert.equal(opens,1)
})

test('standalone nc-room.cjs uses the file-row pipeline without npm, pins and runs an external authority',async t=>{
  const {execFileSync}=await import('node:child_process')
  const {chmod}=await import('node:fs/promises')
  const root=await mkdtemp(join(tmpdir(),'nc native room '))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const sdk=fileURLToPath(new URL('../sdk/',import.meta.url))
  execFileSync(process.execPath,[join(sdk,'install.mjs'),root,'--engine'])
  const executable='Game Authority'
  const program=join(root,executable)
  const config={protocol:'nc-realtime/v1',engine:{executable,args:['--nc-stdio'],capacity:4,stepHz:30},
    page:'index.html',resources:['vendor/player.js'],sources:[]}
  const manifest=join(root,'nc-room.json')
  await writeFile(manifest,JSON.stringify(config))
  await writeFile(join(root,'index.html'),'<!doctype html><script src="vendor/player.js"></script>')
  await writeFile(program,`#!/usr/bin/env node
    if(process.argv[2]!=='--nc-stdio')process.exit(1)
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {v,seq,tick,roster}=JSON.parse(line)
      const views=Object.fromEntries((roster||[]).map(p=>[p.id,{owner:p.id}]))
      console.log(JSON.stringify({v,seq,tick,views,state:{tick}}))
    })
  `)
  await chmod(program,0o700)
  const raw={root,path:'nc-room.cjs',port:await port()}
  const client={presence:true,id:{devicePub:'local'}}
  const scan=await gameCommand(client,'scan',{devicePub:'local',raw})
  assert.deepEqual(scan.sdk.engineCommand,[executable,'--nc-stdio'])
  const p=await plan(raw)
  assert.equal(p.game.protocol,config.protocol)
  assert.equal(p.preview.argv[0],'node')
  assert.ok(p.spec.sources.includes(executable))
  const active=await launch(p.raw,p.revision)
  try{
    assert.deepEqual((await active.live.update([{id:'c',name:'Guest',ready:true}])).views[0].view,{owner:'c'})
    assert.ok(!active.files.has('/'+executable))
  }finally{await active.release()}
  await writeFile(program,'changed')
  await assert.rejects(launch(raw,p.revision),{code:'source-changed'})
  await writeFile(manifest,JSON.stringify({...config,engine:{...config.engine,executable:'../outside'}}))
  await assert.rejects(plan(raw),{code:'invalid-resource'})
  await writeFile(manifest,JSON.stringify({...config,resources:[executable]}))
  await assert.rejects(plan(raw),{code:'invalid-engine-entry'})
})

test('the shipped SDK file row is a complete, playable standalone room and never exposes the authority',async t=>{
  const client={presence:true,id:{devicePub:'local'}}
  const command=(op,extra={})=>gameCommand(client,op,{devicePub:'local',...extra})
  const {engineRoot:root}=await command('example')
  assert.equal(root,fileURLToPath(new URL('../sdk',import.meta.url)))
  const raw={root,path:'nc-room.cjs',port:await port()}
  const {sdk}=await command('scan',{raw})
  assert.deepEqual(sdk.engineCommand,['demo/beacon.cjs','--nc-stdio'])
  assert.equal(sdk.capacity,8)
  const p=await plan(raw)
  assert.deepEqual(p.preview.argv,['node',join(root,raw.path),'--host','127.0.0.1','--port',String(raw.port)])
  assert.equal(p.game.protocol,'nc-realtime/v1')
  assert.equal(p.spec.tls,false)
  for(const file of ['nc-room.json','demo/beacon.cjs','host.cjs','engine.cjs','vendor/host.cjs','vendor/engine.cjs']){
    assert.ok(p.spec.sources.includes(file),file)
  }
  const active=await launch(p.raw,p.revision)
  t.after(()=>active.release())
  assert.deepEqual([...active.files.keys()].sort(),['/','/demo/index.html','/player.js'])
  assert.equal(active.live.trial,undefined)
  const owner={id:'owner',name:'房主',ready:true,input:{next:1}}
  assert.deepEqual((await active.live.update([owner])).views[0].view,{mine:1,total:1})
  const c={id:'c',name:'C',ready:true},d={id:'d',name:'D',ready:true}
  assert.equal((await active.live.update([c,d])).views[0].view.total,1)
  const players=[{...c,input:{next:1}},d]
  await active.live.update(players)
  const result=await active.live.update(players)
  assert.deepEqual(result.views.map(v=>v.view),[{mine:1,total:2},{mine:0,total:2}])
})

test('missing or incomplete engine projects stop at scan and never fall back to nc-web/v1',async t=>{
  const {chmod,rename}=await import('node:fs/promises')
  const root=await mkdtemp(join(tmpdir(),'nc incomplete engine '))
  t.after(()=>rm(root,{recursive:true,force:true}))
  await cp(fileURLToPath(new URL('../sdk',import.meta.url)),root,{recursive:true})
  const raw={root,path:'nc-room.cjs',port:8101,page:'index.html'}
  const scan=()=>gameCommand({presence:true,id:{devicePub:'local'}},'scan',{raw,devicePub:'local'})
  for(const [file,code] of [
    ['nc-room.json','engine-manifest-missing'],
    ['demo/beacon.cjs','engine-executable-missing'],
    ['vendor/host.cjs','engine-runtime-missing'],
    ['vendor/engine.cjs','engine-runtime-missing'],
    ['demo/index.html','engine-asset-missing'],
    ['player.js','engine-asset-missing'],
    ['host.cjs','engine-source-missing']
  ]){
    const path=join(root,file)
    await rename(path,path+'.bak')
    await assert.rejects(scan(),{code})
    await assert.rejects(plan(raw),{code})
    await rename(path+'.bak',path)
  }
  if(process.platform!=='win32'){
    await chmod(join(root,'demo/beacon.cjs'),0o600)
    await assert.rejects(scan(),{code:'engine-not-executable'})
  }
  await writeFile(join(root,'nc-room.json'),'{')
  await assert.rejects(scan(),{code:'invalid-engine-entry'})
})
