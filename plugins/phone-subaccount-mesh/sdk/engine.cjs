'use strict'
// Engine host adapter. JSON lines over anonymous pipes, never a public command socket.
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')

function engine({executable,args=[],capacity,stepHz=30,autoReady=false,cwd=process.cwd(),env={}}){
  return {capacity,stepHz,autoReady,create(restored){
    const child=spawn(executable,args,{cwd,shell:false,stdio:['pipe','pipe','inherit'],
      env:{PATH:process.env.PATH,LANG:process.env.LANG,...env}})
    let seq=0,pending,stopped=false,saved=restored,views={},actions=[],events=[],inputs=[]
    function stop(reason){
      if(stopped)return
      stopped=true
      pending?.reject(new Error(reason))
      pending=null
      child.kill()
    }
    child.once('error',()=>stop('Engine failed to start'))
    child.once('exit',()=>stop('Engine stopped'))
    child.stdin.on('error',()=>stop('Engine pipe closed'))
    const lines=createInterface({input:child.stdout,crlfDelay:Infinity})
    lines.on('line',line=>{
      try{
        const reply=JSON.parse(line)
        if(!pending||reply.v!==1||reply.seq!==pending.seq||reply.error||reply.state==null)throw Error()
        const done=pending
        pending=null
        done.resolve(reply)
      }catch{stop('Invalid engine response')}
    })
    function exchange(op,body){
      if(stopped||pending)throw Error('Engine unavailable')
      return new Promise((resolve,reject)=>{
        pending={resolve,reject,seq:++seq}
        child.stdin.write(JSON.stringify({v:1,seq,op,...body})+'\n')
      })
    }
    return {
      async init(context){
        const r=await exchange('init',{...context,state:restored??null})
        saved=r.state
      },
      join(id,name,resume){events.push({type:resume?'resume':'join',id,name})},
      suspend(id){events.push({type:'suspend',id})},
      ready(id){events.push({type:'ready',id})},
      input(id,sample){inputs.push({id,sample})},
      step(){}, // The engine advances a batch of fixed steps on flush.
      async flush(context){
        const r=await exchange('advance',{...context,events,inputs})
        if(r.tick!==context.tick||!r.views||typeof r.views!=='object')throw Error('Engine state mismatch')
        actions=Array.isArray(r.actions)?r.actions:[];saved=r.state;views=r.views;events=[];inputs=[]
      },
      interacted(id){return actions.includes(id)},
      view(id){
        if(!Object.hasOwn(views,id))throw Error('Missing seat view')
        return views[id]
      },
      save(){return saved},
      close(){stop('Engine closed')}
    }
  }}
}
module.exports={engine}
