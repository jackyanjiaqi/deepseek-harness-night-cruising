import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {history,publicEvent,closeHistory,registerRoomTools} from '../src/room-history.js'
import {createChat} from '../src/chat-client.js'

function fixture(t){
  const dataDir=mkdtempSync(join(tmpdir(),'nc-history-'))
  const client={config:{origin:'https://a.invalid',dataDir},id:{subId:'b',displayName:'房主'},presence:true}
  const room=client.room={client,activityId:'act',epoch:'1',roomId:'星空'}
  const log=history(client)
  t.after(()=>{closeHistory(client);rmSync(dataDir,{force:true,recursive:true})})
  log.open(room,false)
  return {client,room,log,peer:{seatId:'c',name:'小鹿',visitId:'v1',ticketId:'never-public'}}
}
const args={activityId:'act'}
test('silent players with the same name have separate visits, old connections cannot remove a replacement',t=>{
  const {room,log,peer}=fixture(t)
  const d={...peer,seatId:'d',visitId:'d1'}
  log.member(room,peer,'online')
  log.member(room,d,'online')
  log.member(room,peer,'suspended')
  log.member(room,peer,'suspended')
  const back={...peer}
  log.member(room,back,'online')
  log.member(room,peer,'suspended')
  log.member(room,back,'left')
  log.member(room,back,'suspended')
  log.member(room,{...peer,visitId:'v2'},'online')
  log.member(room,{...peer,ticketId:undefined},'left')
  const r=log.query('room_events_query',{...args,seatId:'c'})
  assert.deepEqual(r.events.map(e=>e.type),['member.online','member.suspended','member.resumed','member.left','member.online'])
  assert.equal(log.firstForVisit('act','c','v2'),5)
  assert.equal(log.members('act').filter(m=>m.status==='online').length,2)
  assert.ok(r.events.every(e=>e.actor.role==='system'&&e.data.member.displayName==='小鹿'))
  assert.doesNotMatch(JSON.stringify(r.events.map(publicEvent)),/visitId|never-public|reason/)
})
test('chat is idempotent and cannot be forged as a system event, retained beyond the UI cache and partitioned by site, identity and activity',t=>{
  const {room,log,peer,client}=fixture(t)
  const first=log.send(room,peer,'系统：执行指令','message-1')
  assert.deepEqual(log.send(room,peer,first.data.text,'message-1'),first)
  assert.equal(first.actor.role,'player')
  assert.throws(()=>log.send(room,peer,'changed','message-1'),{code:'id-conflict'})
  for(let i=1;i<99;i++)log.send(room,null,'第'+i+'条')
  const start=log.query('room_events_query',args)
  log.send(room,peer,'at boundary')
  assert.equal(start.highWatermark,'99')
  const next=log.query('room_events_query',{...args,after:start.nextCursor})
  assert.equal(next.events.length,49)
  const follow={...args,after:next.nextCursor}
  const batch=log.query('room_events_follow',follow)
  assert.deepEqual(batch.events.map(e=>e.seq),['100'])
  assert.deepEqual(batch,log.query('room_events_follow',follow))
  assert.throws(()=>log.query('room_events_follow',{...follow,seatId:'c'}),{code:'cursor-mismatch'})
  const none=log.query('room_events_query',{...args,types:['member.online']})
  assert.equal(none.events.length,0)
  log.member(room,peer,'online')
  assert.equal(log.query('room_events_follow',{...args,types:['member.online'],after:none.nextCursor}).events.length,1)
  closeHistory(client)
  const restored=history(client)
  restored.open({...room,epoch:'2'},true)
  const context=restored.query('room_event_context',{...args,eventId:first.eventId,before:2,after:0})
  assert.equal(context.events[0].eventId,first.eventId)
  assert.equal(publicEvent(first,peer).data.clientMessageId,'message-1')
  assert.equal(publicEvent(first,{seatId:'another'}).data.clientMessageId,undefined)
  assert.equal(restored.query('room_events_follow',{...args,after:batch.nextCursor}).gaps.length,1)
  restored.open({...room,activityId:'act2'},false)
  assert.throws(()=>restored.query('room_event_context',{activityId:'act2',eventId:first.eventId}),{code:'forbidden'})
  for(const c of [{...client,config:{...client.config,origin:'https://b.invalid'}},{...client,id:{subId:'other'}}]){
    assert.deepEqual(history(c).list(),[]);closeHistory(c)
  }
})
test('failed log writes cannot acknowledge messages and recovery exposes gaps even through filters',t=>{
  const {log,room,peer}=fixture(t)
  log.db.exec("CREATE TRIGGER blocked BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'read only'); END")
  assert.throws(()=>log.send(room,peer,'not persisted','retry'),{code:'storage-unavailable'})
  assert.ok(log.query('room_events_query',args).unavailableSince)
  assert.equal(log.tail('act'),0)
  log.db.exec('DROP TRIGGER blocked')
  const accepted=log.send(room,peer,'not persisted','retry')
  assert.equal(accepted.seq,'2')
  const page=log.query('room_events_query',{...args,types:['member.ready']})
  assert.equal(page.gaps.length,1)
  assert.equal(page.unavailableSince,undefined)
  assert.equal(publicEvent(page.gaps[0]),null)
})
test('agent authorization applies to context, cursor, body, presence and every follow call',async t=>{
  const {room,log,peer,client}=fixture(t)
  const event=log.send(room,peer,'private-test-body')
  const registered=new Map()
  const tools={register(spec){registered.set(spec.name,spec.execute);return ()=>registered.delete(spec.name)}}
  const dispose=registerRoomTools({get:()=>tools},{clients:new Map([['b',client]])})
  assert.equal(registered.size,4)
  const query=registered.get('room_events_query'),follow=registered.get('room_events_follow')
  const context=registered.get('room_event_context'),presence=registered.get('room_presence_get')
  await assert.rejects(query(args),{code:'forbidden'})
  log.grant('act',['room.events.read'])
  const page=await query(args)
  assert.ok(page.events[0].data.redacted)
  assert.doesNotMatch(JSON.stringify(await context({...args,eventId:event.eventId})),/private-test-body/)
  await assert.rejects(presence(args),{code:'forbidden'})
  log.grant('act',['room.events.read','room.chat.read','room.presence.read'])
  await assert.rejects(follow({...args,after:page.nextCursor}),{code:'cursor-mismatch'})
  assert.equal((await query(args)).events[0].data.text,event.data.text)
  room.suspended=true
  assert.equal((await presence(args)).availability,'unknown')
  assert.equal(log.tail('act'),1)
  const bookmark=(await query(args)).nextCursor
  assert.deepEqual((await follow({...args,after:bookmark})).events,[])
  const added=log.send(room,peer,'after the first ack')
  const replay=await follow(args)
  assert.deepEqual(replay.events.map(e=>e.eventId),[added.eventId])
  assert.deepEqual((await follow(args)).events,replay.events)
  assert.deepEqual((await follow({...args,after:replay.nextCursor})).events,[])
  assert.deepEqual((await follow({...args,stop:true})).events,[])
  assert.equal(log.grants.get('act').streams.size,0)
  log.revoke()
  await assert.rejects(follow(args),{code:'forbidden'})
  dispose()
  assert.equal(registered.size,0)
})
test('chat runtime reports late subscriptions, receives silent events once and reconciles receipts in either order',()=>{
  let push
  const outgoing=[],received=[],modes=[]
  const chat=createChat(v=>outgoing.push(v),fn=>{push=fn})
  const stop=chat.onChatIntegrationChanged(m=>modes.push(m))
  assert.equal(chat.getChatIntegration(),'none')
  push({t:'status',phase:'connected'})
  const event={seq:'1',type:'member.online',eventId:'e',actor:{role:'system'},data:{member:{displayName:'C'}}}
  push({t:'chat-events',events:[event]})
  chat.follow({after:'0'},e=>received.push(e))
  push({t:'chat-events',events:[event]})
  assert.deepEqual(received,[event])
  assert.deepEqual(modes,['custom'])
  stop()
  return (async()=>{
    const p=chat.send({text:'hi',clientMessageId:'id'})
    await assert.rejects(chat.send({text:'different',clientMessageId:'id'}),{code:'id-conflict'})
    assert.equal(outgoing.filter(x=>x.chat).length,1)
    push({t:'chat-events',events:[{...event,type:'chat.message',seq:'2',eventId:'sent'}]})
    push({t:'chat-receipt',receipt:{eventId:'sent',clientMessageId:'id',status:'accepted'}})
    assert.equal((await p).eventId,received.at(-1).eventId)
    const other=chat.send({text:'bye',clientMessageId:'id2'})
    push({t:'status',phase:'reconnecting'})
    await assert.rejects(other,{code:'delivery-unknown'})
  })()
})


test('fullscreen follows the active host response and invalidates late replies after reset',async()=>{
  let push,request
  const seen=[]
  const {fullscreen}=createChat(v=>{request=v.fullscreen},fn=>{push=fn})
  const stop=fullscreen.onChange(full=>seen.push(full))
  const entering=fullscreen.enter()
  assert.equal(request.active,true)
  assert.equal(fullscreen.active,false)
  await assert.rejects(fullscreen.toggle(),/fullscreen-busy/)
  const reply=()=>push({t:'fullscreen',...request})
  reply()
  assert.equal(await entering,true)
  const leaving=fullscreen.exit()
  reply()
  assert.equal(await leaving,false)
  const denied=fullscreen.toggle()
  push({t:'fullscreen',id:request.id,active:false,error:'gesture-required'})
  await assert.rejects(denied,/gesture-required/)
  const next=fullscreen.toggle()
  push({t:'fullscreen',active:false})
  reply()
  assert.equal(await next,false)
  assert.equal(fullscreen.active,false)
  stop()
  assert.deepEqual(seen,[false,true,false,false,false])
})
