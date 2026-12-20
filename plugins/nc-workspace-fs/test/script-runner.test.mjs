import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,rm,readFile,writeFile} from 'node:fs/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {scriptRunner} from '../src/script-runner.js'
import {reserve} from '../src/publication.js'
import {inspectEntry} from '../src/script-plan.js'

test('one-time local launch requires directory, task and reviewed bytes to match',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'nc-run-')))
  const manager=scriptRunner()
  t.after(async()=>{manager.dispose();await rm(root,{recursive:true,force:true})})
  const path=join(root,'start.mjs')
  await writeFile(path,"console.log('started');setInterval(()=>{},1000)")
  await assert.rejects(manager.command('prepare',{root,path}),{code:'workspace-not-authorized'})
  const select={root,path,access:manager.grant(root,root)}
  const cmd=(op,extra={})=>manager.command(op,{...select,...extra})
  const first=await cmd('prepare')
  assert.equal((await cmd('status')).running,false)
  await writeFile(path,"console.log('running');setInterval(()=>{},1000)")
  await assert.rejects(cmd('start',first),{code:'confirmation-expired'})
  const block=reserve(root,'room')
  await assert.rejects(cmd('start',await cmd('prepare')),{code:'preview-conflict'})
  block()
  const second=await cmd('prepare')
  await cmd('start',second)
  try{
    await assert.rejects(cmd('start',second),{code:'confirmation-expired'})
    assert.throws(()=>reserve(root,'room'),{code:'preview-conflict'})
    for(let i=0;i<40 && !(await cmd('status')).output;i++)await wait(50)
    assert.match((await cmd('status')).output,/running/)
  }finally{await cmd('stop')}
  assert.equal((await cmd('status')).running,false)
})
test('fixed-port script is detected without executing it',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'nc-fixed-')))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const path=join(root,'start.js')
  await writeFile(path,"throw Error('must never execute');app.listen(8000)")
  assert.equal((await inspectEntry({path,root})).summary.fixed,true)
})
test('shared host-only modules stay identical across separately installed packages',async()=>{
  for(const file of ['script-plan.js','publication.js']){
    const expected=await readFile(new URL('../src/'+file,import.meta.url),'utf8')
    for(const sibling of file==='publication.js'?['doc-server','phone-subaccount-mesh']:['phone-subaccount-mesh']){
      assert.equal(await readFile(new URL('../../'+sibling+'/src/'+file,import.meta.url),'utf8'),expected)
    }
  }
})
