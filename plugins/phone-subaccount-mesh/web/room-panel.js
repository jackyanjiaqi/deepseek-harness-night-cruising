import {desktopBridge,mountGuest} from './room-guest.js'
import {el,feedback} from './panel.js'

const modes={checking:'正在检测聊天室…',none:'游戏未接入聊天室',builtin:'SDK 内置聊天室',custom:'游戏自绘聊天室'}
const kinds={'member.online':'上线','member.ready':'已准备','member.resumed':'原席恢复','member.suspended':'暂离','member.left':'正式离场','room.migrating':'房间换线中','room.restored':'房间已恢复','history.gap':'历史记录有缺口'}
function describe(e){
  const name=e.data.member?.displayName||e.actor.displayName
  return [new Date(e.recordedAt).toLocaleString(),name,e.type==='chat.message'?e.data.text:kinds[e.type]||e.type].filter(Boolean).join(' · ')
}
function render(list,events,select){
  list.replaceChildren(...events.map(e=>{
    const li=document.createElement('li')
    li.className=e.type==='chat.message'?'':'notice'
    li.textContent=describe(e)
    if(select){
      const button=document.createElement('button')
      button.textContent='上下文'
      button.onclick=()=>select(e)
      li.append(button)
    }
    return li
  }))
}
export function roomPanel(api,context,getRoom){
  let view,activities=[],historyId=0,historyCursor
  const listeners=new Set()
  function getChatIntegration(){
    if(!view||!valid(view))return null
    const {where:{epoch,activityId},launchId,mode}=view
    return {activityId,epoch,launchId,mode}
  }
  function onChatIntegrationChanged(listener){listeners.add(listener);return ()=>listeners.delete(listener)}
  const historyDialog=el('room-archive')
  function valid(v){
    const current=context()
    return v===view&&v.where.epoch===getRoom()?.epoch&&
      ['account','devicePub','activityId'].every(key=>v.where[key]===current[key])
  }
  function integration(v,mode){
    if(!valid(v)||!Object.hasOwn(modes,mode))return
    if(v.mode===mode)return
    v.mode=mode
    for(const listener of listeners)listener(getChatIntegration())
    el('chat-mode').textContent=modes[mode]
    el('chat-test').hidden=mode!=='none'
    if(mode!=='none')el('chat-test-dialog').close()
  }
  const surface=el('room-surface'),exitButton=el('room-exit-full')
  let restoreShell
  function setFull(active,request,gesture=false){
    const v=view
    if(!v)return
    if(active&&!gesture){
      v.port?.postMessage({t:'fullscreen',id:request?.id,active:!!v.full,error:'gesture-required'})
      return
    }
    if(active!==!!v.full){
      v.full=active
      document.documentElement.classList.toggle('room-full',active)
      exitButton.hidden=!active
      const shell=window.frameElement
      if(shell&&active){
        const props=['position','inset','width','height','zIndex','maxWidth','maxHeight']
        const saved=Object.fromEntries(props.map(k=>[k,shell.style[k]]))
        Object.assign(shell.style,{position:'fixed',inset:'0',width:'100%',height:'100%',zIndex:'2147483646',maxWidth:'none',maxHeight:'none'})
        const owner=shell.ownerDocument.defaultView
        owner.addEventListener('keydown',escapeFull,true)
        restoreShell=()=>{
          owner.removeEventListener('keydown',escapeFull,true)
          Object.assign(shell.style,saved)
        }
      }else if(!active){restoreShell?.();restoreShell=null}
    }
    // A nested guest can still hit-test the previous viewport until the host has painted.
    if(!active)surface.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(valid(v)&&!!v.full===active)v.port?.postMessage({t:'fullscreen',id:request?.id,active})
    }))
  }
  exitButton.onclick=()=>setFull(false)
  function escapeFull(event){
    if(event.key==='Escape'&&view?.full){event.preventDefault();event.stopImmediatePropagation();setFull(false)}
  }
  addEventListener('keydown',escapeFull,true)
  addEventListener('pagehide',()=>reset())
  function reset(){
    if(view?.full)setFull(false)
    view?.guest?.dispose()
    view?.port?.close()
    view=null
    for(const listener of listeners)listener(null)
    el('chat-test-dialog').close()
    el('room-chat').reset()
    el('chat-result').textContent=''
    el('room-chats').replaceChildren()
    el('live-members').textContent=''
    el('chat-live').replaceChildren()
    el('chat-mode').textContent=modes.checking
    el('chat-test').hidden=true
    surface.replaceChildren()
  }
  function show(v){
    if(!valid(v))return
    const room=getRoom()
    const value={type:'live-state',state:{...room.table,chats:room.game?[]:room.chats,rtc:false,live:v.live}}
    if(v.guest)v.guest.show(value)
    else v.frame?.contentWindow?.postMessage(value,'*')
  }
  async function send(v,data,test=false){
    if(!valid(v)||test&&v.mode!=='none')return
    try{
      const {receipt}=await api('room-chat',{...v.where,message:data.message,clientMessageId:data.clientMessageId})
      if(!valid(v))return
      v.port?.postMessage({t:'chat-receipt',receipt})
      if(test){
        v.test=receipt.eventId
        el('chat-result').textContent='已发送，等待房间回传…'
        confirmed(v)
      }
    }catch(e){
      if(!valid(v))return
      v.port?.postMessage({t:'chat-error',id:data.clientMessageId,code:'delivery-unknown'})
      if(test)el('chat-result').textContent=e.message
    }
  }
  function confirmed(v){
    if(v.test&&v.events.some(e=>e.eventId===v.test)){
      el('chat-result').textContent='已收到房间回传 · 房间聊天已连通 · 游戏未接入'
      el('room-chat').reset();v.test=null;v.draft=null
    }
  }
  async function play(v,input,version,gesture){
    if(!valid(v)||v.moving||!gesture)return
    v.moving=true
    try{
      const {table,played}=await api('owner-action',{...v.where,version,input,operationId:crypto.randomUUID()})
      if(!valid(v))return
      if(table.version>=getRoom().table.version)getRoom().table=table
      show(v)
      if(!played)feedback('result','局面已更新，请核对后再操作。',true)
    }catch(e){if(valid(v))feedback('result',e.message,true)}
    finally{v.moving=false}
  }
  async function poll(v){
    if(!valid(v))return
    try{
      const ready=v.ready
      const r=await api('room-view',{...v.where,after:v.after,launchId:v.launchId,ready,
        input:performance.now()-v.sampled<250?v.input:null})
      if(!valid(v))return
      if(ready)v.ready=false
      if(r.table.version>getRoom().table.version){getRoom().table=r.table;show(v)}
      if(r.members){
        const display=m=>m.displayName+(r.members.some(other=>other!==m&&other.displayName===m.displayName)?' · '+m.seatId.slice(-6):'')
        const names=status=>r.members.filter(m=>m.status===status).map(display).join('、')
        el('live-members').textContent=['在线 '+(names('online')||'暂无玩家'),names('suspended')&&'暂离 '+names('suspended')].filter(Boolean).join('　')
      }
      if(r.events.length){
        v.events=v.events.concat(r.events).slice(-100)
        render(el('room-chats'),v.events.slice(-12))
        render(el('chat-live'),v.events.slice(-12))
        v.port?.postMessage({t:'chat-events',events:r.events,through:r.through})
        confirmed(v)
      }
      v.after=r.through
      if(r.roster){
        const roster=JSON.stringify(r.roster)
        if(v.roster!==roster){
          v.roster=roster
          v.port?.postMessage({t:'roster',id:'owner',players:r.roster})
        }
        if(r.view)v.port?.postMessage({t:'state',view:r.view,match:r.match,tick:r.tick,full:true})
      }
      if(r.historyError)feedback('result','聊天室历史暂时无法写入，记录可能不完整。',true)
    }catch(e){
      if(!valid(v))return
      v.ready=false
      feedback('result',e.message,true)
      if([401,403].includes(e.status)||['room-reconnected','room-offline','mesh-offline','settings-changed','account-offline'].includes(e.code)){
        reset()
        return
      }
      v.port?.postMessage({t:'status',phase:'retry-ready'})
      if(!valid(v))return
    }
    setTimeout(()=>poll(v),v.live&&v.playing?50:650)
  }
  function attach(v,port){
    v.port=port
    port.onmessage=event=>{
      const {data}=event
      if(!valid(v)||!data)return
      const gesture=v.desktop?event.gesture===true:navigator.userActivation.isActive
      if(data.fullscreen&&typeof data.fullscreen.active==='boolean')return setFull(data.fullscreen.active,data.fullscreen,gesture)
      if(data.exitFullscreen){if(v.full)setFull(false);return}
      if(['builtin','custom'].includes(data.chatMode))integration(v,data.chatMode)
      if(data.initialized&&v.mode==='checking')integration(v,'none')
      if(data.chat&&gesture)void send(v,data.chat)
      if(v.live){
        if(data.input==='ready'&&gesture){v.ready=true;v.playing=true}
        if(data.sample){v.input=data.sample;v.sampled=performance.now()}
      }else if(data.input)void play(v,data.input,data.version,gesture)
    }
    port.postMessage({t:'status',phase:'connected'})
    if(v.events.length)port.postMessage({t:'chat-events',events:v.events,through:v.after})
  }
  function page(v,data,gesture){
    if(!valid(v))return
    if(data?.type==='room-ready'){
      show(v)
      if(!getRoom().game)integration(v,'none')
    }
    if(!getRoom().game&&data?.type==='owner-play')void play(v,data.card,data.version,gesture)
  }
  addEventListener('message',e=>{
    const v=view
    if(!v||v.desktop||!valid(v)||e.source!==v.frame?.contentWindow||e.origin!=='null')return
    if(e.data?.type==='nc-controls'&&!v.port&&e.ports[0])attach(v,e.ports[0])
    page(v,e.data,navigator.userActivation.isActive)
  })
  function update(){
    const room=getRoom()
    if(view&&valid(view)){show(view);return}
    reset()
    if(!room)return
    const where=context(),bridge=desktopBridge()
    const v=view={where,launchId:crypto.randomUUID(),mode:'checking',events:[],desktop:!!bridge,live:room.game?.protocol==='nc-realtime/v1'}
    for(const listener of listeners)listener(getChatIntegration())
    const src='./preview?'+new URLSearchParams({account:where.account,epoch:where.epoch})
    if(bridge){
      const fail=()=>{
        if(!valid(v))return
        if(v.full)setFull(false)
        feedback('result','本场游戏容器未能启动，请重新打开签票面板。',true)
      }
      void mountGuest(bridge,surface,src,{
        valid:()=>valid(v),attach:port=>attach(v,port),page:(m,g)=>page(v,m,g),
        exit:()=>{if(valid(v)&&v.full)setFull(false)},fail
      }).then(guest=>{
        if(!valid(v))return guest?.dispose()
        v.guest=guest;v.frame=guest?.frame
      }).catch(fail)
    }else{
      const frame=v.frame=document.createElement('iframe')
      frame.id='live-frame';frame.title=room.game?'本场游戏':'本场牌桌'
      frame.setAttribute('sandbox','allow-scripts allow-pointer-lock')
      frame.src=src;surface.replaceChildren(frame)
    }
    void poll(v)
  }
  el('chat-test').onclick=()=>{
    if(view?.mode!=='none')return
    el('test-title').textContent=getRoom().roomId+' · 房主 · '+context().account
    el('chat-test-dialog').showModal()
  }
  el('room-chat').onsubmit=e=>{
    e.preventDefault()
    if(!view||view.mode!=='none')return
    const message=e.target.elements.message.value
    if(view.draft?.message!==message)view.draft={message,clientMessageId:crypto.randomUUID()}
    void send(view,view.draft,true)
  }
  const activity=()=>el('archive-id').value
  const cmd=(tool,data={})=>api('room-history',{...context(),activityId:activity(),tool,...data})
  const showError=e=>{el('archive-status').textContent=e.message}
  function scopes(){
    const allowed=activities.find(a=>a.activityId===activity())?.permissions||[]
    for(const input of historyDialog.querySelectorAll('[name=scope]'))input.checked=allowed.includes(input.value)
  }
  async function query(next=false,target){
    const n=++historyId
    const type=el('archive-type').value
    const time=id=>el(id).value?new Date(el(id).value).toISOString():undefined
    const result=target?await cmd('room_event_context',{eventId:target.eventId,before:10,after:10}):
      await cmd('room_events_query',{after:next?historyCursor:undefined,types:type?[type]:undefined,
        seatId:el('archive-seat').value||undefined,from:time('archive-from'),until:time('archive-until')})
    if(n!==historyId||!historyDialog.open)return
    historyCursor=result.nextCursor
    el('archive-next').hidden=!result.hasMore
    el('archive-status').textContent=result.gaps.length||result.unavailableSince?'记录存在缺口':target?'事件上下文':result.events.length+' 条记录'
    render(el('archive-events'),result.events,e=>query(false,e).catch(showError))
    const snapshot=await cmd('room_presence_get')
    if(n!==historyId)return
    el('archive-members').textContent=(snapshot.availability==='online'?'本场成员':'上次记录（当前状态未知）')+' · '+snapshot.members.map(m=>m.displayName+' '+({online:'在线',left:'离场',suspended:'暂离'}[m.status])).join('、')
    const sel=el('archive-seat'),prior=sel.value
    sel.replaceChildren(new Option('全部成员',''),...snapshot.members.map(m=>new Option(m.displayName+' · '+m.seatId.slice(-6),m.seatId)))
    sel.value=prior
  }
  el('show-history').onclick=async()=>{
    const n=++historyId
    try{
      const {items}=await cmd('list')
      if(n!==historyId)return
      activities=items
      if(!items.length){feedback('result','当前身份还没有房间历史。');return}
      el('archive-id').replaceChildren(...items.map(x=>new Option(x.roomId+' · '+x.activityId,x.activityId)))
      if(getRoom())el('archive-id').value=getRoom().activityId
      scopes();historyDialog.showModal()
      await query()
    }catch(e){feedback('result',e.message,true)}
  }
  el('archive-id').onchange=()=>{el('archive-seat').value='';scopes();query().catch(showError)}
  el('archive-query').onclick=()=>query().catch(showError)
  el('archive-next').onclick=()=>query(true).catch(showError)
  el('grant-monitor').onclick=async()=>{
    const id=activity()
    try{
      const allowed=[...historyDialog.querySelectorAll('[name=scope]:checked')].map(i=>i.value)
      await cmd('grant',{scopes:allowed})
      if(id!==activity())return
      activities.find(x=>x.activityId===id).permissions=allowed
      el('archive-status').textContent=allowed.length?'已更新本次登录的只读授权':'已撤销授权'
    }catch(e){showError(e)}
  }
  return {update,getChatIntegration,onChatIntegrationChanged,clear(){reset();historyId++;historyDialog.close();el('archive-events').replaceChildren()}}
}
