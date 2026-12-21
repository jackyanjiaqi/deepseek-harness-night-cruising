// Run a trusted local engine without DSH, credentials, a browser, or any network service.
import {createRoom} from './host.cjs'
import {engine} from './engine.cjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
const [executable,...args]=process.argv.slice(2)
if(!executable)throw Error('node check-engine.mjs <trusted-executable> [arguments]')
const dir=mkdtempSync(join(tmpdir(),'nc-engine-'))
const settings={build:'conformance',stateFile:join(dir,'match')}
const adapter=engine({executable,args,capacity:2,stepHz:30})
const c={id:'000000000000000000000001',name:'玩家 C',ready:true}
const d={id:'000000000000000000000002',name:'玩家 D',ready:true}
let room
try{
  room=createRoom(adapter,settings)
  await room.update([{...c,ready:false}],1000)
  const joined=await room.update([c,d],1100)
  assert.ok(joined.views.every(x=>x.view&&typeof x.view==='object'))
  const paused=await room.update([d],1200)
  assert.ok(paused.tick>joined.tick)
  assert.equal(paused.roster.find(x=>x.id===c.id).online,false)
  room.close()
  room=createRoom(adapter,{...settings,restore:true})
  const resumed=await room.update([{...c,ready:false},d],8000)
  assert.equal(resumed.match,paused.match)
  assert.equal(resumed.tick,paused.tick)
  assert.equal(resumed.views.length,2)
  assert.ok(resumed.views.every(x=>x.view&&typeof x.view==='object'))
  console.log('PASS engine protocol v1 · join / ready / suspend / save / restore / resume')
}finally{
  room?.close()
  rmSync(dir,{recursive:true,force:true})
}
