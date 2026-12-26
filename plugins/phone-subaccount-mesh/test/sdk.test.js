import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRoom} from '../sdk/host.cjs'
import {engine} from '../sdk/engine.cjs'
import {diff,LiveHub} from '../sdk/hub.js'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('engine sidecar has no DOM dependency, restores committed simulation and reports seat events',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'engine-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const options={build:'engine-1',stateFile:join(dir,'world')}
  const adapter=engine({executable:process.execPath,capacity:2,stepHz:10,args:['-e',`
    let state
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {v,seq,op,tick,state:save,roster,events,inputs}=JSON.parse(line)
      const views={}
      if(op==='init')state=save||{points:0}
      else{
        for(const input of inputs)state.points+=input.sample?.points||0
        for(const p of roster)views[p.id]={points:state.points,events:events.map(x=>x.type)}
      }
      console.log(JSON.stringify({v,seq,state,views,tick}))
    })
  `]})
  const a=createRoom(adapter,options)
  t.after(()=>a.close())
  const player={id:'C',name:'Player',ready:true,input:{points:3}}
  const start=await a.update([player],100)
  assert.deepEqual(start.views[0].view,{points:3,events:['join','ready']})
  const next=await a.update([{...player,input:null}],201)
  assert.equal(next.tick,1)
  a.close()
  const b=createRoom(adapter,{...options,restore:true})
  t.after(()=>b.close())
  const resume=await b.update([{id:'C',name:'Player',ready:false}],8000)
  assert.deepEqual(resume.views[0].view,{points:3,events:['suspend','resume']})
  assert.equal(resume.match,start.match)
  assert.equal(resume.tick,1)
})
test('live authorization expires closed and a forced full snapshot does not resend the avatar',async t=>{
  const room={epoch:1,client:{presence:true},presence(){},connected(){},chatPage(){return {events:[],through:'0'}}}
  room.client.room=room
  const idView={score:123}
  const hub=new LiveHub(room,{live:{occupied:[],capacity:1,async update(players){
    return {match:'m',tick:1,roster:players,views:players.map(({id})=>({id,view:idView}))}
  }}})
  clearInterval(hub.timer)
  t.after(()=>hub.close())
  const sent=[]
  const s={ticketId:'one',visitId:'first',until:Date.now()+60000,link:{ready:true,close(){this.closed=true},channel:{
    bufferedAmount:()=>0,sendMessage(value){sent.push(JSON.parse(value));return true}
  }}}
  assert.throws(()=>hub.admit(s,{},null),{code:'room-seat-unavailable'})
  const result={name:'C',accessUntil:Date.now()+5500,visitId:'first',avatar:'data:image/png;base64,abc'}
  hub.admit(s,result,async()=>result)
  await hub.pump()
  s.live.force=true
  await hub.pump()
  assert.equal(sent.filter(m=>m.t==='avatar').length,1)
  assert.equal(sent.filter(m=>m.t==='full').length,2)
  assert.throws(()=>hub.reserve({ticketId:'other'}),{code:'room-full'})
  s.live.expires=Date.now()-1
  await hub.pump()
  assert.equal(sent.at(-1).t,'pause')
  assert.equal(s.link.closed,true)
  assert.equal(hub.peers.size,0)
})
test('delta carries removals and changed leaves without resending unchanged entities',()=>{
  const a={players:[{x:1,hp:95},{x:3}],events:[1],gone:3}
  assert.deepEqual(diff(a,{players:[{x:2,hp:95},{x:3}],events:[]}),[[['gone']],[['players','0','x'],2],[['events'],[]]])
})
