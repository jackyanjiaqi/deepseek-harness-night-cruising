import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {createServer as reserveTcp} from 'node:net'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setTimeout as wait} from 'node:timers/promises'
import {Runtime} from '../index.js'
import {GameRoom} from '../src/game-room.js'
import {NetworkClient} from '../src/network.js'
import {problem} from '../src/identity.js'
import {startPublisher} from '../src/room-gateway.js'

function fakeClient(api){
  const client=new NetworkClient({origin:'https://platform.example',dataDir:'/tmp'},{subId:'sa_test',devicePub:'dev_test'})
  client.api=api
  return client
}

function roomClient(api,dataDir){
  const client=new NetworkClient({origin:'https://platform.example',dataDir},{subId:'sa_test',devicePub:'dev_test'})
  client.api=api
  activeClients.push(client)
  return client
}
const activeClients=[]
test.afterEach(async()=>{for(const client of activeClients.splice(0))await client.closeRoom().catch(()=>{})})

async function freePort(){
  const listener=reserveTcp().listen(0,'127.0.0.1')
  await once(listener,'listening')
  const port=listener.address().port
  await new Promise(resolve=>listener.close(resolve))
  return port
}

function assertRoomReleased(room,client){
  assert.equal(room.closed,true)
  assert.equal(room.heartbeat??null,null)
  assert.equal(room.timer??null,null)
  assert.equal(room.server?.listening??false,false)
  assert.equal(room.sessions.size,0)
  assert.equal(client.room,null)
  assert.equal(client.publisher,null)
  assert.equal(client.candidate,null)
}

test('heartbeat releases only the current room and ignores delayed old heartbeats or temporary network errors',async()=>{
  const client=fakeClient(async()=>({ok:true}))
  const room=new GameRoom(client,'room-a');room.epoch=1;room.closed=false
  const publisher={stops:0,async stop(){this.stops++}}
  client.room=room;client.publisher=publisher
  let mode='ok',closed=0
  client.api=async(route,body)=>{
    if(route==='/host/rooms/heartbeat'){
      if(mode==='ok')return {officialReview:{passed:true}}
      if(mode==='temporary')throw problem(503,'mesh-unavailable')
      throw problem(409,'room-reconnected')
    }
    if(route==='/host/rooms/close'){closed++;return {ok:true}}
    throw Error('unexpected '+route)
  }
  await room.heartbeatOnce()
  assert.deepEqual(room.officialReview,{passed:true})
  mode='temporary';await room.heartbeatOnce()
  assert.equal(client.room,room);assert.equal(room.closed,false);assert.equal(publisher.stops,0)
  client.candidate={}
  mode='reconnected';await room.heartbeatOnce()
  assert.equal(client.room,room);assert.equal(room.closed,false);assert.equal(publisher.stops,0)
  delete client.candidate
  mode='reconnected';await room.heartbeatOnce()
  assert.equal(client.room,null);assert.equal(client.publisher,null);assert.equal(room.closed,true);assert.equal(publisher.stops,1);assert.equal(closed,1)
  const delayed=new GameRoom(client,'room-b');delayed.epoch=1;delayed.closed=false
  const nextRoom={epoch:2,closed:false,stop:async()=>{throw Error('must not stop new room')}}
  const nextPublisher={stops:0,async stop(){this.stops++}}
  client.room=nextRoom;client.publisher=nextPublisher;mode='reconnected'
  await delayed.heartbeatOnce()
  assert.equal(client.room,nextRoom);assert.equal(client.publisher,nextPublisher);assert.equal(nextPublisher.stops,0);assert.equal(delayed.closed,false)
})

test('closeRoom releases the current room and publisher once and refuses to close a replaced room',async()=>{
  const client=fakeClient(async()=>({ok:true}))
  let roomStops=0,publisherStops=0
  const room={stop:async()=>{roomStops++}},publisher={stop:async()=>{publisherStops++}}
  client.room=room;client.publisher=publisher
  await Promise.all([client.closeRoom('host-interrupted'),client.closeRoom('host-interrupted')])
  assert.equal(roomStops,1);assert.equal(publisherStops,1);assert.equal(client.room,null);assert.equal(client.publisher,null)
  const nextRoom={stops:0,async stop(){this.stops++}},nextPublisher={stops:0,async stop(){this.stops++}}
  client.room=nextRoom;client.publisher=nextPublisher
  await client.closeRoom('host-interrupted',room)
  assert.equal(client.room,nextRoom);assert.equal(client.publisher,nextPublisher);assert.equal(nextRoom.stops,0);assert.equal(nextPublisher.stops,0)
  await client.closeRoom('host-interrupted',nextRoom)
  assert.equal(client.room,null);assert.equal(client.publisher,null);assert.equal(nextRoom.stops,1);assert.equal(nextPublisher.stops,1)
})

test('GameRoom stop is idempotent and releases timers, listener, sessions and closes the platform room once',async()=>{
  let apiClose=0
  const client=fakeClient(async(route)=>{if(route==='/host/rooms/close')apiClose++;return {ok:true}})
  const room=new GameRoom(client,'room');room.epoch=7
  let serverClosed=0,connectionsClosed=0,linksClosed=0
  room.server={listening:true,close(cb){serverClosed++;cb()},closeAllConnections(){connectionsClosed++}}
  room.sessions.set('n',{link:{close(){linksClosed++}}})
  room.timer=setInterval(()=>{},1000).unref();room.heartbeat=setInterval(()=>{},1000).unref()
  await Promise.all([room.stop('host-interrupted'),room.stop('host-interrupted')])
  assert.equal(room.closed,true);assert.equal(apiClose,1);assert.equal(serverClosed,1);assert.equal(connectionsClosed,1);assert.equal(linksClosed,1);assert.equal(room.sessions.size,0)
})

test('room-close route releases a closed room while a stale epoch cannot close a new room',async t=>{
  const home=mkdtempSync(join(tmpdir(),'dsh-room-close-'));const previous=process.env.DSH_HOME
  process.env.DSH_HOME=home
  t.after(()=>{if(previous===undefined)delete process.env.DSH_HOME;else process.env.DSH_HOME=previous;rmSync(home,{recursive:true,force:true})})
  const runtime=new Runtime();runtime.config={revision:'rev',origin:'https://platform.example',sessions:{close(){}},subjects:{close(){}}}
  const calls=[]
  const client={id:{subId:'sa_test',devicePub:'dev_test'},presence:{},room:{epoch:2,activityId:'act-a',closed:true},
    async closeRoom(reason,expected){calls.push([reason,expected]);this.room=null;return {ok:true}},close(){}}
  runtime.clients.set('sa_test',client)
  const body={account:'sa_test',devicePub:'dev_test',epoch:2,activityId:'act-a'}
  assert.deepEqual(await runtime.route('POST','/api/room-close',null,body),{ok:true})
  assert.equal(calls.length,1);assert.equal(client.room,null)
  client.room={epoch:3,activityId:'act-b',closed:false}
  await assert.rejects(runtime.route('POST','/api/room-close',null,{account:'sa_test',devicePub:'dev_test',epoch:2,activityId:'act-a'}),{code:'room-reconnected'})
  assert.equal(client.room.epoch,3);assert.equal(calls.length,1)
  runtime.dispose()
})

function gatewayFixture(){
  const dir=mkdtempSync(join(tmpdir(),'nc-gateway-test-'))
  const marker=join(dir,'spawned.txt'),stdinFile=join(dir,'stdin.txt')
  const script=join(dir,'gateway.sh')
  writeFileSync(script,'#!/bin/sh\nread line\nprintf %s "$line" > '+JSON.stringify(stdinFile)+'\ntouch '+JSON.stringify(marker)+'\necho \'{"ip":"100.64.0.2","node":"n1"}\'\ncat >/dev/null\n',{mode:0o755})
  chmodSync(script,0o755)
  return {dir,marker,stdinFile,script}
}
function stateDir(client,roomId,tailnetId='test',control='https://control.example'){
  const id=createHash('sha256').update(JSON.stringify([client.config.origin,client.id.subId,roomId,tailnetId,control])).digest('hex')
  const state=join(client.config.dataDir,'gateways',id)
  mkdirSync(state,{recursive:true,mode:0o700})
  return state
}
function publisherClient(dataDir,response,confirm){
  const calls=[]
  return {config:{origin:'https://platform.example',dataDir},id:{subId:'sa_test',devicePub:'dev_test'},
    async api(route,body){calls.push({route,body});if(route==='/account/tailnet/enroll')return response;
      if(route==='/account/tailnet/confirm')return confirm??{tailnetIp:'100.64.0.2',tailnetId:'test'};
      throw Error('unexpected '+route)},calls}
}

test('startPublisher refuses an empty-key gateway when no saved identity exists and reports the authorization retry time',async t=>{
  const fixture=gatewayFixture(),dataDir=join(fixture.dir,'dsh')
  t.after(()=>rmSync(fixture.dir,{recursive:true,force:true}))
  const retryAt=new Date(Date.now()+60000).toISOString()
  const client=publisherClient(dataDir,{tailnetId:'test',tailnetIp:'100.64.0.2',control:'https://control.example',registered:false,membershipId:'m1',retryAt})
  let service
  try{service=await startPublisher(client,'room-1',fixture.script)}catch(err){
    assert.equal(err.code,'enrollment-in-progress');assert.equal(err.retryAt,retryAt)
  }
  if(service){await service.stop();assert.fail('empty-key gateway must not start')}
  assert.throws(()=>readFileSync(fixture.marker),{code:'ENOENT'})
  assert.equal(client.calls.filter(c=>c.route==='/account/tailnet/confirm').length,0)
})

test('startPublisher allows a registered node to restart with its saved tsnet identity and never sends or persists a key',async t=>{
  const fixture=gatewayFixture(),dataDir=join(fixture.dir,'dsh')
  t.after(()=>rmSync(fixture.dir,{recursive:true,force:true}))
  const client=publisherClient(dataDir,{tailnetId:'test',tailnetIp:'100.64.0.2',control:'https://control.example',registered:true,online:false})
  const state=stateDir(client,'room-2')
  writeFileSync(join(state,'tailscaled.state'),'{"persisted":true}',{mode:0o600})
  const service=await startPublisher(client,'room-2',fixture.script)
  try{
    assert.equal(service.origin,'https://100.64.0.2:9443')
    assert.equal(readFileSync(fixture.stdinFile,'utf8'),'')
    assert.deepEqual(readdirSync(state),['tailscaled.state'])
    assert.equal(readFileSync(join(state,'tailscaled.state'),'utf8'),'{"persisted":true}')
    assert.equal(client.calls.filter(c=>c.route==='/account/tailnet/confirm').length,0)
  }finally{await service.stop()}
})

test('startPublisher allows a started-but-unconfirmed node with saved identity to confirm without resending the key',async t=>{
  const fixture=gatewayFixture(),dataDir=join(fixture.dir,'dsh')
  t.after(()=>rmSync(fixture.dir,{recursive:true,force:true}))
  const retryAt=new Date(Date.now()+60000).toISOString()
  const client=publisherClient(dataDir,{tailnetId:'test',tailnetIp:'100.64.0.2',control:'https://control.example',registered:false,membershipId:'m2',retryAt})
  const state=stateDir(client,'room-3')
  writeFileSync(join(state,'tailscaled.state'),'{"persisted":true}',{mode:0o600})
  const service=await startPublisher(client,'room-3',fixture.script)
  try{
    assert.equal(service.origin,'https://100.64.0.2:9443')
    assert.equal(readFileSync(fixture.stdinFile,'utf8'),'')
    const confirm=client.calls.find(c=>c.route==='/account/tailnet/confirm')
    assert.deepEqual(confirm.body,{membershipId:'m2',nodeId:'n1'})
    assert.deepEqual(readdirSync(state),['tailscaled.state'])
  }finally{await service.stop()}
})

test('closing during the room registration query aborts before creating any room resources',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-reg-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const entered=Promise.withResolvers(),release=Promise.withResolvers()
  const client=roomClient(async route=>{
    if(route==='/host/rooms/registered'){entered.resolve();await release.promise;return {items:[]}}
    if(route==='/host/rooms/close')return {ok:true}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  const opening=client.openRoom('room-reg')
  await entered.promise
  const room=client.room
  await client.closeRoom('host-interrupted')
  release.resolve()
  await assert.rejects(opening,{code:'room-offline'})
  assertRoomReleased(room,client)
})

test('closing while the HTTPS listener is being established closes the listener and aborts',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-listen-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const entered=Promise.withResolvers(),release=Promise.withResolvers()
  class GatedListenRoom extends GameRoom{
    async listenServer(port,bind){
      const pending=super.listenServer(port,bind)
      entered.resolve()
      await release.promise
      return pending
    }
  }
  const client=roomClient(async route=>{
    if(route==='/host/rooms/registered')return {items:[]}
    if(route==='/host/rooms/open')return {epoch:1,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}
    if(route==='/host/rooms/close')return {ok:true}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  const room=new GatedListenRoom(client,'room-listen');client.room=room
  const opening=room.start()
  await entered.promise
  await client.closeRoom('host-interrupted')
  release.resolve()
  await assert.rejects(opening,{code:'room-offline'})
  assertRoomReleased(room,client)
})

test('closing before the backend open response returns closes the remote room and never creates timers',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-open-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),closedEpochs=[]
  const client=roomClient(async(route,body)=>{
    if(route==='/host/rooms/registered')return {items:[]}
    if(route==='/host/rooms/open'){entered.resolve();await release.promise;return {epoch:41,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}}
    if(route==='/host/rooms/close'){closedEpochs.push(body.epoch);return {ok:true}}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  const opening=client.openRoom('room-open')
  await entered.promise
  const room=client.room
  await client.closeRoom('host-interrupted')
  release.resolve()
  await assert.rejects(opening,{code:'room-offline'})
  assert.deepEqual(closedEpochs,[41])
  assertRoomReleased(room,client)
})

test('closing during checkpoint saving aborts before timers or checkpoint files survive',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-checkpoint-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const entered=Promise.withResolvers(),release=Promise.withResolvers()
  class GatedCheckpointRoom extends GameRoom{
    async saveCheckpoint(){
      entered.resolve()
      await release.promise
      return super.saveCheckpoint()
    }
  }
  const client=roomClient(async route=>{
    if(route==='/host/rooms/registered')return {items:[]}
    if(route==='/host/rooms/open')return {epoch:1,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}
    if(route==='/host/rooms/close')return {ok:true}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  const room=new GatedCheckpointRoom(client,'room-checkpoint');client.room=room
  const opening=room.start()
  await entered.promise
  await client.closeRoom('host-interrupted')
  release.resolve()
  await assert.rejects(opening,{code:'room-offline'})
  assertRoomReleased(room,client)
  assert.equal(existsSync(join(dir,'dsh','room-state')),false)
})

test('closing while a heartbeat request is in flight keeps the closed room closed and discards the reply',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-heartbeat-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const entered=Promise.withResolvers(),release=Promise.withResolvers()
  const client=roomClient(async(route,body)=>{
    if(route==='/host/rooms/registered')return {items:[]}
    if(route==='/host/rooms/open')return {epoch:1,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}
    if(route==='/host/rooms/heartbeat'){entered.resolve();await release.promise;return {officialReview:{passed:true}}}
    if(route==='/host/rooms/close')return {ok:true}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  await client.openRoom('room-heartbeat')
  const room=client.room
  const beat=room.heartbeatOnce()
  await entered.promise
  await client.closeRoom('host-interrupted')
  release.resolve()
  await beat
  assert.equal(room.officialReview,undefined)
  assertRoomReleased(room,client)
})

test('logout during openRoom releases the room and aborts the late open result',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-logout-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const entered=Promise.withResolvers(),release=Promise.withResolvers()
  let loggedOut=0
  const client=roomClient(async route=>{
    if(route==='/host/rooms/registered')return {items:[]}
    if(route==='/host/rooms/open'){entered.resolve();await release.promise;return {epoch:1,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}}
    if(route==='/host/rooms/close')return {ok:true}
    if(route==='/auth/logout'){loggedOut++;return {ok:true}}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  const opening=client.openRoom('room-logout')
  await entered.promise
  const room=client.room
  const logout=client.logout()
  release.resolve()
  await assert.rejects(opening,{code:'room-offline'})
  await logout
  assert.equal(loggedOut,1)
  assertRoomReleased(room,client)
})

test('Runtime.dispose during openRoom releases the room and aborts the late open result',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-dispose-'))
  const home=mkdtempSync(join(tmpdir(),'nc-room-home-'))
  const previous=process.env.DSH_HOME
  process.env.DSH_HOME=home
  t.after(()=>{if(previous===undefined)delete process.env.DSH_HOME;else process.env.DSH_HOME=previous;rmSync(dir,{recursive:true,force:true});rmSync(home,{recursive:true,force:true})})
  const entered=Promise.withResolvers(),release=Promise.withResolvers()
  const client=roomClient(async route=>{
    if(route==='/host/rooms/registered')return {items:[]}
    if(route==='/host/rooms/open'){entered.resolve();await release.promise;return {epoch:1,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}}
    if(route==='/host/rooms/close')return {ok:true}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  const runtime=new Runtime()
  runtime.clients.set(client.id.subId,client)
  const opening=client.openRoom('room-dispose')
  await entered.promise
  const room=client.room
  runtime.dispose()
  release.resolve()
  await assert.rejects(opening,{code:'room-offline'})
  assertRoomReleased(room,client)
})

test('repeated openRoom and closeRoom cycles release listeners and timers every time',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-loop-'))
  const port=await freePort(),previous=process.env.NC_ROOM_PORT
  process.env.NC_ROOM_PORT=String(port)
  t.after(()=>{if(previous===undefined)delete process.env.NC_ROOM_PORT;else process.env.NC_ROOM_PORT=previous;rmSync(dir,{recursive:true,force:true})})
  let epoch=0
  const client=roomClient(async route=>{
    if(route==='/host/rooms/registered')return {items:[]}
    if(route==='/host/rooms/open')return {epoch:++epoch,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}
    if(route==='/host/rooms/close')return {ok:true}
    if(route==='/host/rooms/heartbeat')return {ok:true}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  for(let i=0;i<4;i++){
    await client.openRoom('room-loop')
    const room=client.room
    assert.equal(room.server.listening,true)
    assert.ok(room.heartbeat)
    assert.ok(room.timer)
    await client.closeRoom('host-interrupted')
    assertRoomReleased(room,client)
  }
})

test('a delayed old open response cannot touch a newly opened room',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-late-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),closedEpochs=[]
  let opens=0
  const client=roomClient(async(route,body)=>{
    if(route==='/host/rooms/registered')return {items:[]}
    if(route==='/host/rooms/open'){
      if(++opens===1){entered.resolve();await release.promise;return {epoch:101,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}}
      return {epoch:102,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}
    }
    if(route==='/host/rooms/close'){closedEpochs.push(body.epoch);return {ok:true}}
    if(route==='/host/rooms/heartbeat')return {ok:true}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  const oldOpening=client.openRoom('old-room')
  await entered.promise
  const oldRoom=client.room
  await client.closeRoom('host-interrupted')
  await client.openRoom('new-room')
  const newRoom=client.room
  release.resolve()
  await assert.rejects(oldOpening,{code:'room-offline'})
  assert.deepEqual(closedEpochs,[101])
  assert.equal(oldRoom.closed,true)
  assert.equal(client.room,newRoom)
  assert.equal(newRoom.closed,false)
  assert.equal(newRoom.server.listening,true)
  assert.ok(newRoom.heartbeat)
  await client.closeRoom('done')
  assertRoomReleased(newRoom,client)
})

test('closing during managed gateway startup stops the gateway and leaves no room or publisher',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-gateway-'))
  const started=join(dir,'started'),gate=join(dir,'gate'),exited=join(dir,'exited'),script=join(dir,'gateway.sh')
  writeFileSync(script,[
    '#!/bin/sh',
    'trap \'touch '+JSON.stringify(exited)+'; exit 0\' TERM INT',
    'read line',
    'touch '+JSON.stringify(started),
    'while [ ! -f '+JSON.stringify(gate)+' ]; do sleep 0.02; done',
    'echo \'{"ip":"100.64.0.2","node":"n1"}\'',
    'cat >/dev/null',
    ''
  ].join('\n'),{mode:0o755})
  chmodSync(script,0o755)
  const previous=process.env.NC_ROOM_GATEWAY_BIN
  process.env.NC_ROOM_GATEWAY_BIN=script
  t.after(()=>{if(previous===undefined)delete process.env.NC_ROOM_GATEWAY_BIN;else process.env.NC_ROOM_GATEWAY_BIN=previous;rmSync(dir,{recursive:true,force:true})})
  const client=roomClient(async route=>{
    if(route==='/account/tailnet/enroll')return {tailnetId:'test',control:'https://control.example',tailnetIp:'100.64.0.2',registered:false,membershipId:'m1',authKey:'auth'}
    if(route==='/account/tailnet/confirm')return {tailnetIp:'100.64.0.2',tailnetId:'test'}
    if(route==='/host/rooms/registered')return {items:[]}
    if(route==='/host/rooms/open')return {epoch:1,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}
    if(route==='/host/rooms/close')return {ok:true}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  const opening=client.openRoom('gateway-room')
  for(let i=0;i<200 && !existsSync(started);i++)await wait(10)
  assert.equal(existsSync(started),true)
  const room=client.room
  await client.closeRoom('host-interrupted')
  writeFileSync(gate,'open')
  await assert.rejects(opening)
  for(let i=0;i<200 && !existsSync(exited);i++)await wait(10)
  assert.equal(existsSync(exited),true)
  assertRoomReleased(room,client)
})

test('closing during a same-port candidate move releases both rooms and never resumes the old listener',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-move-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),closedEpochs=[]
  let saved=[]
  const client=roomClient(async(route,body)=>{
    if(route==='/host/rooms/registered')return {items:saved}
    if(route==='/host/rooms/open'){
      if(body.deployment.move){entered.resolve();await release.promise;return {epoch:2,version:2,table:{version:0,cards:[4,1,6,3,5,2]}}}
      return {epoch:1,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}
    }
    if(route==='/host/rooms/close'){closedEpochs.push(body.epoch);return {ok:true}}
    if(route==='/host/rooms/heartbeat')return {ok:true}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  await client.openRoom('room-move')
  const current=client.room
  saved=[{activityId:current.activityId,deployment:current.probeDeployment,version:1,epoch:current.epoch,
    table:{version:0,cards:[4,1,6,3,5,2]}}]
  const moving=client.openRoom('room-move',current.origin,{move:true,activityId:current.activityId,expectedEpoch:current.epoch,reason:'test'})
  await entered.promise
  const candidate=client.candidate
  await client.closeRoom('host-interrupted')
  release.resolve()
  await assert.rejects(moving)
  assert.equal(current.closed,true)
  assert.equal(candidate.closed,true)
  assert.equal(current.server.listening,false)
  assert.equal(candidate.server?.listening??false,false)
  assert.deepEqual([...closedEpochs].sort(),[1,2])
  assertRoomReleased(current,client)
})

test('a managed gateway exiting during startup leaves no room reference, listener or timer',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nc-room-gateway-exit-'))
  const script=join(dir,'gateway.sh')
  writeFileSync(script,['#!/bin/sh','read line','echo \'{"ip":"100.64.0.2","node":"n1"}\'','exit 0',''].join('\n'),{mode:0o755})
  chmodSync(script,0o755)
  const previous=process.env.NC_ROOM_GATEWAY_BIN
  process.env.NC_ROOM_GATEWAY_BIN=script
  t.after(()=>{if(previous===undefined)delete process.env.NC_ROOM_GATEWAY_BIN;else process.env.NC_ROOM_GATEWAY_BIN=previous;rmSync(dir,{recursive:true,force:true})})
  const client=roomClient(async route=>{
    if(route==='/account/tailnet/enroll')return {tailnetId:'test',control:'https://control.example',tailnetIp:'100.64.0.2',registered:false,membershipId:'m1',authKey:'auth'}
    if(route==='/account/tailnet/confirm')return {tailnetIp:'100.64.0.2',tailnetId:'test'}
    if(route==='/host/rooms/registered')return {items:[]}
    if(route==='/host/rooms/open')return {epoch:1,version:1,table:{version:0,cards:[4,1,6,3,5,2]}}
    if(route==='/host/rooms/close')return {ok:true}
    throw Error('unexpected '+route)
  },join(dir,'dsh'))
  const opening=client.openRoom('gateway-exit')
  const room=client.room
  await assert.rejects(opening)
  assertRoomReleased(room,client)
})
