import {configureGame} from './game-config.js'
import {el, fields, feedback, request, messages, bindAction, pollPanel} from './panel.js'
import {queryText,retryOutcome} from './ticket-status.js'

const from=new URLSearchParams(location.search).get('from')
function back(){
  if(window.parent!==window && !from)parent.postMessage('subaccount-panel-back',location.origin)
  else location.assign(from==='all'?'./':'?view='+(from==='manage'?'manage':'settings'))
}
const standalone=window.parent===window || !!from
el('ticket-settings').onclick=()=>{
  if(standalone)location.assign('?view=manage')
  else parent.postMessage('subaccount-open-device-settings',location.origin)
}
el('panel-back').onclick=back
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!el('game-guide').open){event.preventDefault();back()}
})

let site,issuer
const account=()=>issuer?.subId
const api=(route,body)=>request(route,body,site?.activeRevision)
const offerForm=el('pretest')
let grantId,draftEpoch,currentRoom,subjectKey='',supportsDirectTickets=false,trialContext
const drafts=new Map(),requests=new Map(),profiles=new Map()
function context(){
  return {account:account(),devicePub:issuer?.devicePub,epoch:currentRoom?.epoch,activityId:currentRoom?.activityId}
}
const launcher=configureGame(api,context)
el('game-log').ontoggle=async()=>{
  const current=context()
  el('game-log-output').textContent=''
  if(!el('game-log').open)return
  try{
    const {logs}=await api('game/logs',current)
    if(current.epoch===currentRoom?.epoch)el('game-log-output').textContent=logs||'尚无服务输出'
  }catch(e){feedback('result',e.message,true)}
}
function writeDraft(key,draft){
  drafts.set(key,draft)
  try{sessionStorage.setItem('phone-subaccount/draft/'+key,JSON.stringify({...draft,code:undefined}))}catch{}
}
function stash(){
  if(subjectKey)writeDraft(subjectKey,{values:fields(offerForm),grantId,draftEpoch,result:el('issue-result').textContent,code:el('ticket-code').value})
}
addEventListener('pagehide',stash)
function loadDraft(key){
  stash();subjectKey=key;offerForm.reset();clearTicketOutput()
  let draft=drafts.get(key)
  if(!draft)try{draft=JSON.parse(sessionStorage.getItem('phone-subaccount/draft/'+key))}catch{}
  for(const [name,value] of Object.entries(draft?.values||{}))offerForm.elements[name].value=value
  grantId=draft?.grantId;draftEpoch=draft?.draftEpoch;showDelivery()
  if(draft?.result)feedback('issue-result',draft.result)
  if(draft?.code){el('ticket-code').value=draft.code;el('ticket-code-output').hidden=false}
  offerForm.inert=requests.has(key);offerForm.querySelector('button').disabled=requests.has(key)
  resetPreview(null)
}
function showDelivery(){
  const delivery=offerForm.elements.delivery.value
  const named=delivery==='private-pretest'
  el('ticket-holder').hidden=!named
  offerForm.elements.holderSubId.disabled=!named
  offerForm.elements.holderSubId.required=named
  offerForm.querySelector('button').textContent=named?'签署零元预验邀请':delivery==='free-board'?'签发并发布免费门票':'签发领取码'
}
function sdkRoom(){return currentRoom?.game?.protocol==='nc-realtime/v1'}
function syncTicketBinding(){
  const automatic=sdkRoom()
  const f=offerForm.elements
  for(const key of ['buildDigest','manifestDigest']){
    f[key].disabled=automatic
    f[key].closest('label').hidden=automatic
    if(automatic)f[key].value=''
  }
  if(automatic){
    if(!draftEpoch)draftEpoch=currentRoom.epoch
    f.roomId.value=currentRoom.roomId
  }
  const stale=automatic&&draftEpoch!==currentRoom.epoch
  el('use-room').hidden=automatic&&!stale
  el('use-room').textContent=stale?'确认使用恢复后的房间':'用本场证书和摘要签票'
  el('room-pin').hidden=automatic
  el('sdk-binding').hidden=!automatic
  el('sdk-binding').textContent=stale?'房间连接已更新。先查询上一笔签发结果，再确认要使用的房间。':
    automatic?'已关联本场。签票时自动核对证书、构建和资源。':''
}
function issueSummary(){
  const f=offerForm.elements
  el('issue-summary').textContent=[issuer?.displayName||account(),site?.platform,
    f.delivery.value==='private-pretest'?(f.holderSubId.value||'请选择受邀玩家'):f.delivery.value==='free-board'?'公开布告板':'凭码领取'].filter(Boolean).join(' · ')
}
function updateLiveFrame(){
  const frame=el('live-frame')
  if(!trialContext && frame.contentWindow && currentRoom)frame.contentWindow.postMessage({type:'live-state',state:{...currentRoom.table,chats:currentRoom.chats,rtc:false}},'*')
}
function clearTicketOutput(){
  el('ticket-code-output').hidden=true
  el('ticket-code').value=''
  feedback('issue-result','')
}
offerForm.elements.delivery.onchange=showDelivery
el('ticket-code').onclick=event=>event.target.select()
function setTicketPermission(message){
  offerForm.hidden=!!message
  el('issue-status').textContent=message
}
async function getTicketPermission(item,revision){
  return api('issuing-permission?'+new URLSearchParams({account:item.subId,activeRevision:revision}))
}
let epoch=0
async function refresh(){
  const n=++epoch,state=await api('ticket-state')
  if(n!==epoch)return
  const accountKey='phone-subaccount/selected/'+state.platform
  const selectedId=sessionStorage.getItem(accountKey)
  site=state
  issuer=state.accounts.find(item=>item.subId===selectedId) || state.accounts.find(item=>item.online) || state.accounts[0]
  const a=issuer
  if(a && !selectedId)sessionStorage.setItem(accountKey,a.subId)
  supportsDirectTickets=state.supportsDirectTickets===true
  el('version').textContent=state.version?'v'+state.version:''
  el('version').hidden=!state.version
  el('platform').textContent=state.configured?'账号平台 · '+state.platform:''
  const flow=el('ticket-workflow')
  flow.hidden=!a?.online
  const notice=el('issuer-notice')
  notice.textContent=!state.configured?'请先在「设置 → 子账号互联」配置站点。':
    !a?'请先在「设置 → 子账号互联 → 设备管理」登录签发用的子账号。':
    !a.online?'签发身份已离线，请前往「设置 → 子账号互联 → 设备管理」重连。':a.roomUpdate||''
  const issueTicket=el('issue-ticket')
  issueTicket.hidden=!a?.online
  if(currentRoom?.epoch!==a?.room?.epoch){el('game-log').open=false;el('game-log-output').textContent=''}
  currentRoom=a?.room
  el('game-log').hidden=currentRoom?.game?.kind!=='service'
  for(const k of ['roomId','buildDigest','manifestDigest'])offerForm.elements[k].readOnly=!!currentRoom
  launcher.update(state,a).catch(e=>feedback('result',e.message,true))
  el('game-settings').hidden=!!currentRoom
  const review=currentRoom?.officialReview,reviewLine=el('official-review')
  reviewLine.hidden=!currentRoom
  reviewLine.textContent=review?'本次发布的官方审核'+(review.passed?'已通过':'未通过')+' · '+new Date(review.decidedAt).toLocaleString():'本次发布待官方审核'
  const peerId=a && a.subId+'/'+a.devicePub
  const key=JSON.stringify([state.platform,a?.subId,peerId,currentRoom?.activityId])
  if(subjectKey!==key){
    feedback('result','')
    loadDraft(key);issueTicket.dataset.account=a?.subId||'';issueTicket.open=true
    setTicketPermission('正在查询签票资格…')
  }
  syncTicketBinding()
  const cards=el('account-cards')
  cards.replaceChildren(...state.accounts.map(item=>{
    const card=document.createElement('button'),info=profiles.get(state.platform+'/'+item.subId)
    const name=item.displayName||item.subId
    if(info?.avatar){const img=document.createElement('img');img.src=info.avatar;img.alt='';card.append(img)}
    const same=state.accounts.filter(x=>x.displayName===item.displayName).length>1
    card.append(name+(same?' · '+item.subId.slice(-5):''),' · '+(item.online?'在线':'待重连'),
      info?(info.canIssueTickets?' · 可签票':' · 无签票权'):'',item.room?' · '+item.room.roomId:'',item===a?' · 当前身份':'')
    card.setAttribute('aria-pressed',String(item===a))
    card.onclick=()=>{
      if(item===a)return
      sessionStorage.setItem(accountKey,item.subId)
      flow.inert=true
      refresh().catch(e=>feedback('result',e.message,true))
    }
    return card
  }))
  for(const item of state.accounts){
    const pk=state.platform+'/'+item.subId
    if(item===a || !item.online || profiles.has(pk))continue
    profiles.set(pk,null)
    getTicketPermission(item,state.activeRevision).then(v=>profiles.set(pk,v)).catch(()=>profiles.delete(pk))
  }
  el('open-room').hidden=!!currentRoom && el('open-room').dataset.moving!==currentRoom.epoch
  el('live-room').hidden=!currentRoom
  if(currentRoom){
    if(currentRoom.game&&!trialContext)el('live-frame').title='正式游戏'
    const source='./preview?'+new URLSearchParams({account:a.subId,epoch:currentRoom.epoch})
    if(trialContext && trialContext.epoch!==currentRoom.epoch)resetPreview(null)
    if(el('live-frame').getAttribute('src')!==source)el('live-frame').src=source
    else updateLiveFrame()
    el('room-url').href=currentRoom.origin;el('room-url').textContent=currentRoom.origin
    el('table-state').textContent=currentRoom.game?[currentRoom.profileName,currentRoom.game.entry,currentRoom.game.page,'版本 '+currentRoom.table.version,'场次 '+currentRoom.epoch].join(' · '):'正式牌桌 · 第 '+currentRoom.table.version+' 手 · '+(currentRoom.table.cards.join('、')||'已结束')
    el('room-listener').textContent='监听地址 '+(currentRoom.bind||'')+' · 端口 '+(currentRoom.listenPort||'')+' · 票面版本 '+currentRoom.version
    el('room-digests').textContent='构建 SHA-256 · '+currentRoom.buildDigest+'\n资源清单 SHA-256 · '+currentRoom.manifestDigest
    el('room-pin').textContent='证书 SHA-256 · '+currentRoom.certHash
    if(sdkRoom())el('room-digests').textContent+='\n'+el('room-pin').textContent
    el('room-chats').replaceChildren(...currentRoom.chats.map(m=>{const li=document.createElement('li');li.textContent=m.name+' · '+m.message;return li}))
  }
  if(!currentRoom){
    if(trialContext)resetPreview(null)
    el('live-frame').removeAttribute('src')
  }
  issueSummary()
  flow.inert=false
  if(!a?.online)return
  try{
    const permission=await getTicketPermission(a,state.activeRevision)
    if(n!==epoch)return
    profiles.set(state.platform+'/'+a.subId,permission)
    setTicketPermission(permission.canIssueTickets?'':messages['issuer-required'])
  }catch(err){
    if(n===epoch)setTicketPermission('签票资格查询失败，将自动重试。'+err.message)
  }
}
const bind=(id,event,work)=>bindAction(id,event,work,refresh,()=>subjectKey)
bind('open-room','submit',async()=>{
  const form=el('open-room'),opts=fields(form),who=account(),revision=site.activeRevision,displayedEpoch=form.dataset.moving
  const {items}=await api('room-registered',{account:who,roomId:opts.roomId})
  if(who!==account() || revision!==site.activeRevision)return
  if(items.length>1 && opts.mode!=='new')throw Error(messages['room-activity-review'])
  const saved=opts.mode==='new'?null:items[0]
  if(opts.mode==='move' && displayedEpoch && saved?.epoch!==displayedEpoch)throw Error(messages['room-reconnected'])
  if(opts.mode==='move' && (!saved || !opts.reason.trim()))throw Error('请选择已登记房间并填写候选地址及故障原因。')
  if(opts.mode==='move')feedback('result','正在等待平台复检候选线路…')
  const game=await launcher.prepare(opts,saved)
  if(who!==account()||revision!==site.activeRevision)return
  await api('room-open',{...opts,...game,devicePub:issuer.devicePub,origin:opts.origin||saved?.deployment.origin,rotateCredential:opts.mode==='move' && opts.rotateCredential==='on',account:who,activityId:saved?.activityId,expectedEpoch:saved?.epoch,newActivity:opts.mode==='new',move:opts.mode==='move'})
  launcher.changed()
  delete el('open-room').dataset.moving
  return opts.mode==='move'?'平台已批准换线，门票将自动更新。':'房间已启动'
})
el('change-line').onclick=()=>{
  if(!currentRoom)return
  const f=el('open-room');f.dataset.moving=currentRoom.epoch;f.hidden=false
  f.elements.mode.value='move';f.elements.roomId.value=currentRoom.roomId;f.elements.origin.focus()
}
bind('close-room','click',async()=>{if(!confirm('中断直播将使持票玩家暂时离线，平台可据此核对履约信用。继续？'))return;await api('room-close',context());return '房间已中断，可按原配置恢复'})
bind('room-chat','submit',async()=>{const where=context(),message=el('room-chat').elements.message.value;await api('room-chat',{...where,message});if(where.account===account()&&where.epoch===currentRoom?.epoch&&el('room-chat').elements.message.value===message)el('room-chat').reset()})
el('use-room').onclick=()=>{
  if(!currentRoom)return
  if(requests.has(subjectKey))return
  if(sdkRoom()&&grantId&&!confirm('上一笔签发可能已经完成，请先查询结果。确认另行准备一张新票？'))return
  for(const k of ['roomId','buildDigest','manifestDigest'])offerForm.elements[k].value=currentRoom[k]
  grantId=undefined;draftEpoch=currentRoom.epoch;syncTicketBinding();clearTicketOutput();el('issue-ticket').open=true;offerForm.elements.label.focus()
}
offerForm.addEventListener('input',()=>{grantId=undefined;clearTicketOutput();issueSummary()})
offerForm.addEventListener('submit',async event=>{
  event.preventDefault()
  const button=offerForm.querySelector('button')
  const issuer=account()
  if(offerForm.hidden || button.disabled || el('issue-ticket').dataset.account!==issuer)return
  const f=fields(offerForm)
  if(!supportsDirectTickets && f.delivery!=='private-pretest'){
    feedback('issue-result','当前 DSH 仍在运行旧版子账号插件，请重新启动 DSH 以加载免费门票签发功能。',true)
    return
  }
  const start=Math.floor(Date.parse(f.start)/1000),end=Math.floor(Date.parse(f.end)/1000)
  if(end<=start || end<=Date.now()/1000){
    feedback('issue-result','结束时间须晚于开场时间和当前时间。',true)
    return
  }
  if(!grantId&&sdkRoom()&&draftEpoch!==currentRoom.epoch){
    feedback('issue-result','房间已重连，请先确认使用恢复后的房间。',true)
    return
  }
  const retrying=!!grantId
  grantId ||= crypto.randomUUID()
  const key=subjectKey,submittedGrant=grantId,where=context()
  const revision=site.activeRevision,preparedEpoch=draftEpoch
  requests.set(key,submittedGrant)
  button.disabled=true
  offerForm.inert=true
  try{
    let r
    if(retrying){
      const {items}=await api('issued-tickets?'+new URLSearchParams({account:issuer,activeRevision:revision}))
      const found=items.find(t=>t.offerId===submittedGrant)
      if(found){
        const outcome=retryOutcome(found)
        if(outcome?.blocked)throw Error(outcome.message||messages['invitation-rejected'])
        if(outcome?.result)r=outcome.result
      }
    }
    if(!r && (!where.epoch || preparedEpoch && preparedEpoch!==where.epoch))throw Error(sdkRoom()?'房间已重连，请先确认使用恢复后的房间。':'房间已重连，请刷新后点击「用本场证书和摘要签票」。')
    if(key===subjectKey && submittedGrant===grantId)draftEpoch=where.epoch
    if(!r)r=await request('pretest-offers',{
      ...where,...f,holderSubId:f.holderSubId?.trim(),grantId:submittedGrant,notBefore:start,notAfter:end
    },revision)
    const result=r.collected?'已签发、已领取':r.mode==='free-board'?'已发布至布告板':r.mode==='bearer-ticket'?'已签发领取码':'已邀请 '+f.holderSubId+'，可在「定向邀请」接受'
    writeDraft(key,{values:{},result,code:r.claimCode})
    if(key===subjectKey && issuer===account() && submittedGrant===grantId){
      offerForm.reset();showDelivery();grantId=undefined;syncTicketBinding();clearTicketOutput();feedback('issue-result',result)
      if(r.claimCode){el('ticket-code').value=r.claimCode;el('ticket-code-output').hidden=false}
    }
  }catch(err){
    if(key===subjectKey && grantId===submittedGrant)feedback('issue-result',err.message+' · 可查询签发结果',true)
    else if(drafts.get(key)?.grantId===submittedGrant)drafts.get(key).result=err.message
  }finally{requests.delete(key);if(key===subjectKey){button.disabled=false;offerForm.inert=false}}
})
el('query-issue').onclick=async()=>{
  const key=subjectKey,id=grantId,who=account()
  try{
    const {items}=await api('issued-tickets?'+new URLSearchParams({account:who,activeRevision:site.activeRevision}))
    if(key!==subjectKey || grantId!==id)return
    const found=id?items.find(t=>t.offerId===id):items[0]
    feedback('issue-result',queryText(found))
  }catch(error){if(key===subjectKey)feedback('issue-result',error.message,true)}
}
// The frame receives only its own trial view. It never receives an authenticated request port.
let trialPort
function realtimeTrial(frame,where,port){
  if(!port||trialPort)return
  trialPort=port
  let ready=false,input,id,sampled=0,roster
  const active=()=>trialPort===port&&trialContext===where&&where.account===account()&&where.epoch===currentRoom?.epoch
  port.onmessage=({data})=>{
    if(!active())return
    if(data?.input==='ready')ready=true
    if(data?.sample){input=data.sample;sampled=performance.now()}
  }
  async function poll(){
    if(!active())return
    try{
      const state=await api('trial',{...where,reset:!id,id,ready,input:performance.now()-sampled<250?input:null})
      if(!active())return
      if(!id){
        id=state.id
        frame.contentWindow.postMessage({type:'trial-state',state:{live:true,version:0,game:{}}},'*')
        port.postMessage({t:'status',phase:'connected'})
      }
      const next=JSON.stringify(state.roster)
      if(next!==roster){
        roster=next
        port.postMessage({t:'roster',id:'trial',players:state.roster})
      }
      if(state.view)port.postMessage({t:'state',view:state.view,match:state.match,tick:state.tick,full:true})
      setTimeout(poll,50)
    }catch(err){
      if(active())feedback('result','独立试玩已停止。'+err.message,true)
    }
  }
  void poll()
}
function resetPreview(where){
  trialPort?.close();trialPort=null
  trialContext=where
  const old=el('live-frame'),fresh=old.cloneNode(false)
  fresh.removeAttribute('src')
  fresh.title=currentRoom?.game?(where?'独立游戏试玩':'正式游戏'):(where?'独立纸牌试玩':'正式牌桌')
  old.replaceWith(fresh)
  el('trial').textContent=where?(currentRoom?.game?'返回正式游戏':'返回正式牌桌'):'本机试玩'
  return fresh
}
el('trial').onclick=()=>{
  const where=context(),frame=resetPreview(trialContext?null:where)
  frame.src='./preview?'+new URLSearchParams({account:where.account,epoch:where.epoch})
  frame.scrollIntoView({block:'center'})
}
addEventListener('message',async e=>{
  const frame=el('live-frame'),where=trialContext
  if(!currentRoom || e.source!==frame.contentWindow || e.origin!=='null')return
  if(!where){if(e.data?.type==='room-ready')updateLiveFrame();return}
  if(where.epoch!==currentRoom.epoch || where.account!==account())return
  if(currentRoom.game?.protocol==='nc-realtime/v1'){
    if(e.data?.type==='nc-controls')realtimeTrial(frame,where,e.ports[0])
    return
  }
  if(!['room-ready','trial-play'].includes(e.data?.type))return
  try{
    const state=await api('trial',{...where,...(e.data.type==='room-ready'?{reset:true}:{card:e.data.card,input:e.data.input,version:e.data.version})})
    if(trialContext===where)frame.contentWindow.postMessage({type:'trial-state',state:{...state,chats:[],rtc:false}},'*')
  }catch(err){if(trialContext===where)feedback('result',err.message,true)}
})

addEventListener('storage',event=>{
  if(site && event.storageArea===sessionStorage && event.key==='phone-subaccount/selected/'+site.platform){
    el('ticket-workflow').inert=true
    refresh().catch(error=>feedback('result',error.message,true))
  }
})
pollPanel(refresh)
