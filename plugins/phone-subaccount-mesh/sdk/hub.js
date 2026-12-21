// DSH-side bridge. Only a verified ticket session can create a peer.
// No game-supplied URL, key, account or player id is accepted from a DataChannel.
import {createHash} from 'node:crypto'
import {problem} from '../src/identity.js'
import {DirectLink,rtcAvailable} from '../src/rtc.js'

const idFor=ticket=>createHash('sha256').update(ticket).digest('hex').slice(0,24)
const json=JSON.stringify
export function diff(a,b,path=[],out=[]){
  if(a===b)return out
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b)||
      (Array.isArray(b)&&a.length!==b.length)){
    out.push([path,b]);return out
  }
  for(const key of Object.keys(a))if(!Object.hasOwn(b,key))out.push([[...path,key]])
  for(const key of Object.keys(b))diff(a[key],b[key],[...path,key],out)
  return out
}

export class LiveHub{
  constructor(room,source){
    this.room=room
    this.source=source
    this.occupied=new Set(source.live.occupied)
    this.pending=new Set()
    this.peers=new Map()
    this.timer=setInterval(()=>this.pump(),50).unref()
  }
  reserve(s){
    if(!rtcAvailable)throw problem(409,'webrtc-unavailable')
    const id=idFor(s.ticketId)
    if(this.pending.has(id))throw problem(409,'room-reconnected')
    if(!this.occupied.has(id)&&new Set([...this.occupied,...this.pending]).size>=this.source.live.capacity)
      throw problem(409,'room-full')
    this.pending.add(id)
    return ()=>this.pending.delete(id)
  }
  admit(s,result,validate){
    if(!Number.isFinite(result.accessUntil)||result.accessUntil<=Date.now())throw problem(403,'room-seat-unavailable')
    const id=idFor(s.ticketId)
    this.drop(this.peers.get(id),'replaced')
    this.occupied.add(id)
    const peer={s,id,name:result.name,avatar:result.avatar,validate,expires:result.accessUntil,checkAt:0,
      last:Date.now(),seq:0,force:true,inputs:0,ready:false,images:new Map()}
    this.peers.set(id,peer)
    s.live=peer
  }
  drop(p,reason){
    if(!p||this.peers.get(p.id)!==p)return
    this.peers.delete(p.id)
    p.s.until=0
    if(p.s.link?.ready)this.send(p,{t:'pause',reason})
    p.s.link?.close()
  }
  close(){
    clearInterval(this.timer)
    for(const p of this.peers.values())this.drop(p,'host')
  }
  signal(s,packets){
    const p=s.live
    if(!p||this.peers.get(p.id)!==p||!Array.isArray(packets)||packets.length>80)throw problem(403,'room-seat-unavailable')
    if(!s.link){
      s.signals=[]
      s.link=new DirectLink('live-'+s.ticketId,this.room.client.iceServers||[],v=>s.signals.push(v),raw=>{
        if(this.peers.get(p.id)!==p||raw.length>4096||p.expires<=Date.now())return
        try{
          const msg=JSON.parse(raw)
          p.last=Date.now()
          if(msg.t==='pull'&&(!p.pulled||Date.now()-p.pulled>=200||(msg.initial&&!p.initialized))){
            p.pulled=Date.now()
            p.force=true
            if(msg.initial&&!p.initialized){p.initialized=true;p.roster=null;p.images.clear()}
          }
          if(msg.t==='ping')this.send(p,{t:'pong',at:msg.at})
          if(msg.t==='input'&&Number.isSafeInteger(msg.seq)&&msg.seq>p.seq&&++p.inputs<=12){
            p.input=msg.input;p.seq=msg.seq;p.lastInput=Date.now()
          }
        }catch{this.drop(p,'invalid')}
      },'nc-live-v1')
    }
    for(const packet of packets)s.link.apply(packet)
  }
  send(p,value){
    try{return p.s.link.channel.sendMessage(json(value))}catch{return false}
  }
  async check(p){
    p.checking=true
    try{
      const proof=await p.validate({action:'access',pass:p.s.pass,visitId:p.s.visitId})
      if(proof.visitId!==p.s.visitId||!Number.isFinite(proof.accessUntil))throw Error('invalid lease')
      p.expires=proof.accessUntil
      p.checkAt=Date.now()+2500
    }catch(error){
      if([401,403,409].includes(error.status))this.drop(p,'reauth')
      else p.checkAt=Date.now()+750
    }finally{p.checking=false}
  }
  async pump(){
    const room=this.room,now=Date.now()
    if(this.busy||room.closed||room.suspended||!room.epoch||room.client.room!==room)return
    const players=[]
    for(const p of this.peers.values()){
      if(now>=p.expires||now>=p.s.until||!room.client.presence||now-p.last>15000||p.s.link?.closed){
        this.drop(p,'disconnected');continue
      }
      if(!p.checking && now>=p.checkAt)void this.check(p)
      if(!p.s.link?.ready)continue
      p.inputs=0
      players.push({id:p.id,name:p.name,ready:p.ready,input:now-p.lastInput<250?p.input:null})
    }
    if(!players.length&&!this.hadPlayers)return
    this.hadPlayers=players.length>0
    this.busy=true
    try{
      const state=await this.source.live.update(players)
      if(room.closed||room.suspended||room.client.room!==room)return
      const score=json(state.roster)
      for(const {id,view} of state.views){
        const p=this.peers.get(id)
        if(!p?.s.link?.ready||p.expires<=Date.now())continue
        if(p.s.link.channel.bufferedAmount()>131072){p.force=true;continue}
        if(p.roster!==score){
          if(!this.send(p,{t:'roster',id,players:state.roster}))continue
          p.roster=score
        }
        // Avatar data must never be retransmitted on every full state pull or slow-link retry.
        for(const peer of this.peers.values()){
          const image=peer.avatar
          if(!image||p.images.get(peer.id)===image)continue
          if(p.s.link.channel.bufferedAmount()>32768)break
          let offset=0
          while(offset<image.length){
            const part=image.slice(offset,offset+12000)
            if(!this.send(p,{t:'avatar',id:peer.id,offset,part,end:offset+part.length===image.length}))break
            offset+=part.length
          }
          if(offset===image.length)p.images.set(peer.id,image)
          else break
        }
        if(!view){p.force=false;continue}
        const frame={tick:state.tick,match:state.match}
        const delta=!p.force&&p.prev&&diff(p.prev,view)
        const full={...frame,t:'full',view}
        const change=delta&&{...frame,t:'delta',base:p.tick,changes:delta}
        const packet=change&&json(change).length<json(full).length?change:full
        if(this.send(p,packet)){p.tick=state.tick;p.prev=view;p.force=false}else p.force=true
      }
    }catch{
      this.close()
      if(room.client.room===room)void room.client.closeRoom('host-interrupted',room).catch(()=>{})
    }finally{this.busy=false}
  }
}
