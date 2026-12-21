'use strict'
// Runs in the trusted publisher's game process. This origin is never a browser endpoint.
const http=require('node:http')
const fs=require('node:fs')
const path=require('node:path')
const v8=require('node:v8')
const {createHash,randomUUID}=require('node:crypto')
const protocol='nc-realtime/v1'
const digest=data=>createHash('sha256').update(data).digest('hex')

function checkpoint(filename,build,restore){
  if(!filename)return {read(){},write(){}}
  const dir=path.dirname(filename)
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  return {
    read(){
      if(!fs.existsSync(filename)){
        if(restore)throw Error('Missing room checkpoint. Refusing to reset the match.')
        return
      }
      const {bytes,hash}=v8.deserialize(fs.readFileSync(filename))
      if(hash!==digest(bytes))throw Error('Invalid checkpoint digest')
      const saved=v8.deserialize(bytes)
      if(saved.build!==build)throw Error('Different game build')
      return saved
    },
    write(value){
      const bytes=v8.serialize({...value,build})
      const temp=filename+'.'+randomUUID()
      const fd=fs.openSync(temp,'wx',0o600)
      try{fs.writeFileSync(fd,v8.serialize({hash:digest(bytes),bytes}));fs.fsyncSync(fd)}
      finally{fs.closeSync(fd)}
      fs.renameSync(temp,filename)
      const directory=fs.openSync(dir,'r')
      try{fs.fsyncSync(directory)}finally{fs.closeSync(directory)}
    }
  }
}

// The SDK owns presence and seat continuity. The adapter owns all combat and simulation.
function createRoom(adapter,options={}){
  const {capacity,stepHz=30}=adapter
  if(!Number.isInteger(capacity)||capacity<1||capacity>256||!Number.isInteger(stepHz)||stepHz<1||stepHz>120)throw Error('Invalid game limits')
  const file=checkpoint(options.stateFile,options.build,options.restore)
  const restored=file.read()
  const game=adapter.create(restored?.state)
  const seats=restored?.seats??new Map()
  const match=restored?.match??randomUUID()
  let tick=restored?.tick??0,previous=0,elapsed=0,failed=false
  for(const seat of seats.values()){
    seat.online=false
    game.suspend(seat.id)
  }
  function save(){
    file.write({match,tick,seats,state:game.save()})
  }
  const init=Promise.resolve(game.init?.({match,tick,stepHz,capacity})).then(()=>{if(!restored)save()})
  async function run(players,now){
    await init
    const before=tick
    const online=new Map(players.map(p=>[p.id,p]))
    if(online.size!==players.length||players.length>capacity)throw Error('Invalid roster')
    for(const seat of seats.values()){
      if(seat.online&&!online.has(seat.id)){
        seat.online=false
        game.suspend(seat.id)
      }
    }
    for(const {id,name,ready,input} of players){
      let seat=seats.get(id)
      const resume=!!seat
      if(!seat){
        if(seats.size>=capacity)throw Error('Full match')
        seat={id,name,ready:false,online:false}
        seats.set(id,seat)
      }
      if(!seat.online)game.join?.(id,name,resume)
      seat.name=name
      seat.online=true
      // Readiness belongs to the game. A signed user gesture, not a network reconnection, changes it.
      if(!seat.ready && (ready||adapter.autoReady)){
        game.ready(id,name)
        seat.ready=true
      }
      if(seat.ready)game.input(id,input??null)
    }
    const playing=players.some(p=>seats.get(p.id).ready)
    if(playing){
      elapsed+=previous?Math.min(150,Math.max(0,now-previous)):0
      while(elapsed>=1000/stepHz){
        game.step(1/stepHz)
        tick++
        elapsed-=1000/stepHz
      }
    }
    previous=playing?now:0
    const roster=[...seats.values()].map(s=>({...s}))
    if(game.flush)await game.flush({match,tick,steps:tick-before,roster})
    const common=playing?game.snapshot?.():null
    const views=players.map(({id})=>({id,view:seats.get(id).ready?game.view(id,common):null}))
    // Publish only after the authoritative state is durable.
    save()
    return {match,tick,roster,views}
  }
  return {
    capacity,
    occupied(){return [...seats.keys()]},
    init,
    close(){game.close?.()},
    async update(players,now=performance.now()){
      if(failed||this.busy)throw Error('Match suspended or busy')
      this.busy=true
      try{return await run(players,now)}catch(error){failed=true;throw error}
      finally{this.busy=false}
    }
  }
}

async function serve(adapter,root=process.cwd(),gameManifest){
  const arg=name=>process.argv[process.argv.indexOf('--'+name)+1]
  const host=arg('host'),port=Number(arg('port'))
  if(host!=='127.0.0.1'||!Number.isInteger(port)||port<1024||port>65535)throw Error('Launch through DSH room publishing')
  let data=''
  for await(const bytes of process.stdin){data+=bytes;if(data.includes('\n'))break}
  const config=JSON.parse(data)
  if(!config.token||config.protocol!==protocol)throw Error('Missing DSH launch proof')
  const manifest=gameManifest??JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).ncRoom
  const assets=new Map()
  const real=fs.realpathSync(root)+path.sep
  for(const entry of [manifest.page,...manifest.resources]){
    const file=fs.realpathSync(path.resolve(root,entry))
    if(!file.startsWith(real))throw Error('Invalid asset path')
    assets.set('/'+entry,fs.readFileSync(file))
  }
  const room=createRoom(adapter,config)
  await room.init
  // The owner's local trial gets a separate adapter instance without durable state or a seat.
  let trial,expiry
  function discard(){
    clearTimeout(expiry)
    trial?.room.close()
    trial=null
  }
  async function preview({reset,id,ready,input}){
    if(reset){
      discard()
      trial={id:randomUUID(),room:createRoom(adapter)}
    }else if(!trial||id!==trial.id)throw Error('Trial ended')
    clearTimeout(expiry)
    expiry=setTimeout(discard,15000).unref()
    const current=trial
    const state=await current.room.update([{id:'trial',name:'房主试玩',ready:ready===true,input}])
    return {id:current.id,tick:state.tick,match:state.match,view:state.views[0].view,roster:state.roster}
  }
  const server=http.createServer(async(req,res)=>{
    const send=(code,value)=>{res.writeHead(code,{'cache-control':'no-store'});res.end(Buffer.isBuffer(value)?value:JSON.stringify(value))}
    if(req.headers.authorization!=='Bearer '+config.token)return send(403,{})
    try{
      const url=decodeURI(req.url)
      if(req.method==='GET'&&url==='/ready')return send(200,{protocol,ready:true,capacity:room.capacity,occupied:room.occupied()})
      if(req.method==='GET'&&assets.has(url))return send(200,assets.get(url))
      if(req.method!=='POST'||!['/live','/action','/trial'].includes(url))return send(404,{})
      let body=''
      for await(const bytes of req){body+=bytes;if(body.length>1048576)return send(413,{})}
      const msg=JSON.parse(body)
      if(url==='/trial')return send(200,await preview(msg))
      if(url==='/live')return send(200,await room.update(msg.players))
      if(msg.input!=='ready')return send(400,{})
      return send(200,{game:{readyActions:(msg.game?.readyActions||0)+1}})
    }catch(error){
      console.error('Room halted:',error.message)
      if(!res.headersSent)send(500,{})
    }
  })
  server.on('close',()=>{discard();room.close()})
  server.listen(port,host)
  return server
}
module.exports={serve,createRoom,protocol}
