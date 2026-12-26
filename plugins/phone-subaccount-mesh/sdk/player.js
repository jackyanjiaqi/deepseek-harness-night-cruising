// Private MessagePort only. The trusted DSH player validates the ticket and owns the network.
;(function(){
  const bridge=window.ncGame
  if(!bridge)return
  const listeners=new Map()
  let status='connecting',key=null,roster=[],self=null,latest
  const avatars=new Map()
  function emit(type,value){for(const fn of listeners.get(type)||[])fn(value)}
  const users=()=>roster.map(p=>({...p,avatar:avatars.get(p.id)||null,me:p.id===self}))
  function phase(value){status=value;emit('status',value)}
  bridge.subscribe(m=>{
    if(m.t==='status'){
      key=m.key?Object.freeze({...m.key}):null
      if(m.phase==='reconnecting')latest=null
      phase(m.phase)
    }else if(m.t==='avatar'){
      avatars.set(m.id,m.url);emit('players',users())
    }else if(m.t==='roster'){
      self=m.id;roster=m.players;emit('players',users())
    }else if(m.t==='state'){
      latest={...m,self}
      emit('state',latest)
      if(status!=='playing')phase('playing')
    }else if(m.t==='latency')emit('latency',m.ms)
  })
  window.NCRoom=Object.freeze({
    chat:bridge.chat,fullscreen:bridge.fullscreen,
    on(type,fn){
      if(!listeners.has(type))listeners.set(type,new Set())
      listeners.get(type).add(fn)
      if(type==='status')fn(status)
      if(type==='players'&&self)fn(users())
      if(type==='state'&&latest)fn(latest)
      return ()=>listeners.get(type).delete(fn)
    },
    ready(){if(['connected','retry-ready'].includes(status))bridge.play('ready')},
    input(data){if(status==='playing')bridge.input(data)},
    resync(){bridge.requestFull()},
    verifiedRoomKey(){return key}
  })
})()
