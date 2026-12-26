#!/usr/bin/env node
'use strict'
// The only transport is the SDK's JSON Lines pipe. State belongs to the authority.
const {createInterface}=require('node:readline')
if(process.argv[2]!=='--nc-stdio')throw Error('Use the nc-room.cjs room entry')

let lights
createInterface({input:process.stdin}).on('line',line=>{
  const {v,seq,op,tick,state,roster,inputs}=JSON.parse(line)
  if(v!==1)throw Error('Unsupported engine protocol')
  const views=new Map(),actions=[]
  if(op==='init'){
    lights=new Map(state?.lights)
  }else if(op==='advance'){
    const active=roster.filter(p=>p.online && p.ready)
    for(const {id} of active){
      const current=lights.get(id)??0
      // A held or repeated sample must light only one beacon per click.
      const sample=inputs.find(input=>input.id===id)?.sample
      if(sample?.next===current+1){lights.set(id,current+1);actions.push(id)}
    }
    const total=[...lights.values()].reduce((sum,count)=>sum+count,0)
    for(const {id} of active)views.set(id,{mine:lights.get(id)??0,total})
  }else throw Error('Unknown engine operation')
  process.stdout.write(JSON.stringify({v,seq,tick,actions,state:{lights:[...lights]},views:Object.fromEntries(views)})+'\n')
})
