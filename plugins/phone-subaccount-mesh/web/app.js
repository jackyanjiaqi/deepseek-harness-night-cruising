const el = id=>document.getElementById(id)
const fields = form=>Object.fromEntries(new FormData(form))
function feedback(id,text,error=false) {
  const output=el(id)
  output.textContent=text
  output.toggleAttribute('data-error',error)
}
async function api(route,body){
  const res=await fetch('./api/'+route,{method:body?'POST':'GET',headers:body?{'content-type':'application/json'}:{},body:body&&JSON.stringify(route==='config'?body:{...body,activeRevision:catalog?.activeRevision})})
  const data=await res.json()
  if(!res.ok)throw Error(messages[data.code] || data.code)
  return data
}
const messages = {
  'issuer-required':'后台已关闭这个子账号的门票签发权。',
  'own-ticket':'不能邀请当前签发账号领取自己的门票，请填写另一个子账号 ID。',
  'holder-not-found':'未找到可领票的玩家，请核对同一后台的玩家子账号 ID。',
  'expired':'场次已经结束，请调整结束时间。',
  'invalid-room-origin':'请填写完整的 HTTPS 源（含端口，不含路径），与账号后台使用不同主机名。地址须在房间证书的 SAN 中。',
  'invalid-room-certificate':'房间证书需为有效的 P-256 证书，并覆盖整段票期。',
  'room-publisher-update-required':'请重载子账号插件后重新开房。',
  'room-deployment-mismatch':'摘要与已部署房间不一致，请点击「用本场证书和摘要签票」。',
  'room-already-open':'请先关闭当前房间。',
  'invalid-grant':'请核对房间 ID、两项摘要和场次时间，结束时间须在房主账号有效期内。',
  'server-refresh-required':'后台不支持设备签名恢复登录，请更新后台。',
  'server-expiry-required':'后台未返回登录会话截止时间，请更新子账号后台。',
  'invalid-session-response':'后台返回的登录凭据无效。',
  'remembered-session-expired':'登录已失效，请重新输入账号和口令。',
  'reconnect-in-progress':'正在重连，请稍候。',
  'mesh-offline':'设备已离线，请点击重连。',
  'device-limit':'该站点使用旧版设备数量规则，请更新子账号后端。',
  'invalid-platform-origin':'请输入完整的 HTTPS 站点地址，可填写站点根地址或 /account-center/ 地址。本机回环地址也支持 HTTP。',
  'platform-key-unavailable':'站点未提供签名公钥。请确认站点地址，或展开「平台签名公钥」导入该站点提供的公钥。',
  'platform-key-changed':'该站点公布的公钥与已保存的公钥不同。请核实站点更换密钥后，手动导入新公钥。',
  'invalid-platform-key':'平台签名公钥无效。请选择 Ed25519 公钥文件或粘贴其公开内容。',
  'invalid-tls-certificate':'TLS 证书无效。可导入 PEM 或 DER 公开证书，也可粘贴 PEM 文本。',
  'tls-requires-https':'使用 TLS 证书时，站点地址须为 HTTPS。',
  'site-in-use':'请等待正在进行的登录完成。修改当前后台的地址或证书前，请先退出已登录的子账号。',
  'duplicate-profile':'这个地址和签名公钥已保存，请选择对应的后台。',
  'unknown-profile':'后台已被移除，请刷新列表。',
  'active-profile':'请先启用另一个后台，再移除此项。',
  'settings-changed':'站点配置已被其他窗口更改，请刷新后确认站点并重试。',
  'platform-tls-failed':'站点 TLS 证书校验失败，请核对地址和受信任的 TLS 证书。',
  'platform-signature-invalid':'平台签名校验失败，请核对该站点的 Ed25519 公钥。',
  'platform-unreachable':'无法连接子账号平台，请检查站点地址和网络。'
}
const embeddedSettings = window.parent !== window && new URLSearchParams(location.search).get('view') === 'settings'
function showPage(managing) {
  el('site-section').hidden=embeddedSettings && managing
  el('management').hidden=embeddedSettings && !managing
  el('open-management').hidden=!embeddedSettings || managing
  el('back-to-settings').hidden=!embeddedSettings || !managing
  el('back-to-host').hidden=window.parent!==window
}
el('open-management').onclick=()=>{showPage(true);el('back-to-settings').focus()}
function back(){
  showPage(false)
  el('open-management').focus()
}
el('back-to-settings').onclick=back
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && !el('back-to-settings').hidden){
    event.preventDefault()
    event.stopPropagation()
    back()
  }
})
showPage(false)

const siteForm=el('site-form')
const profileSelect=el('profile-select')
let catalog
let editorVersion=0
function editProfile(id) {
  editorVersion++
  const profile=catalog.profiles.find(p=>p.id===id)
  for(const name of ['label','platformOrigin','registrationPublicKey','tlsCertificate']){
    siteForm.elements[name].value=profile?.[name] ?? ''
  }
  profileSelect.value=profile?.id ?? ''
  el('tls-options').open=!!profile?.tlsCertificate
  const inactive=!!profile && profile.id!==catalog.activeId
  el('activate-profile').hidden=!inactive
  el('remove-profile').hidden=!inactive
  feedback('site-result','')
}
function showSettings(settings,id=settings.activeId) {
  catalog=settings
  const options=settings.profiles.map(p=>new Option((p.label || p.platformOrigin)+(p.id===settings.activeId?'（当前生效）':''),p.id))
  profileSelect.replaceChildren(...options,new Option('＋ 新增后台',''))
  editProfile(id)
  el('site-fields').disabled=false
  el('sign-in').disabled=!settings.activeId
}
profileSelect.onchange=()=>editProfile(profileSelect.value)
async function importPublicFile(file) {
  const bytes=new Uint8Array(await file.arrayBuffer())
  // X.509 DER begins with an ASN.1 SEQUENCE. Preserve the bytes for server validation.
  if(bytes[0]===0x30){
    let binary=''
    for(const byte of bytes)binary+=String.fromCharCode(byte)
    const lines=btoa(binary).match(/.{1,64}/g)
    return ['-----BEGIN CERTIFICATE-----',...lines,'-----END CERTIFICATE-----'].join('\n')
  }
  return new TextDecoder().decode(bytes).trim()
}
let pendingImports=0
const saveButton=siteForm.querySelector('button[type=submit]')
for(const [id,name] of [['key-file','registrationPublicKey'],['tls-file','tlsCertificate']]){
  el(id).onchange=async event=>{
    const file=event.target.files[0]
    if(!file)return
    const version=editorVersion
    pendingImports++
    saveButton.disabled=true
    try {
      const value=await importPublicFile(file)
      if(version!==editorVersion)return
      siteForm.elements[name].value=value
      feedback('site-result','已读取 '+file.name+'，保存后生效。')
    } catch {feedback('site-result','文件读取失败，请重新选择。',true)}
    finally {
      pendingImports--
      saveButton.disabled=pendingImports>0
      event.target.value=''
    }
  }
}
async function changeProfile(action) {
  if(pendingImports)return
  const id=profileSelect.value || null
  const profile=catalog.profiles.find(p=>p.id===id)
  const input=fields(siteForm)
  if(action==='activate'){
    if(Object.keys(input).some(key=>input[key]!==profile[key])){
      feedback('site-result','请先保存编辑的内容，再启用此后台。',true)
      return
    }
    if(!window.confirm('切换到 '+(profile.label || profile.platformOrigin)+'？当前后台的子账号将退出登录。'))return
  }
  if(action==='remove' && !window.confirm('从列表移除 '+(profile.label || profile.platformOrigin)+'？'))return
  if(action==='save' && profile && input.registrationPublicKey.trim() && input.registrationPublicKey.trim()!==profile.registrationPublicKey &&
      !window.confirm('将更换此后台信任的平台公钥。已核实新公钥并继续保存？'))return
  const data={...(action==='save'?input:{}),id,action,revision:catalog.revision}
  el('site-fields').disabled=true
  try {
    const settings=await api('config',data)
    const added=settings.profiles.find(p=>!catalog.profiles.some(old=>old.id===p.id))
    if(catalog.activeRevision!==settings.activeRevision){
      el('login').reset()
      el('contact').reset()
      el('send').reset()
      offerForm.reset()
      grantId=undefined
      feedback('result','')
    }
    showSettings(settings,action==='remove'?settings.activeId:id ?? added?.id)
    feedback('site-result',action==='activate'?'已切换生效后台。':action==='remove'?'已移除后台。':'站点与证书已保存。')
    await refresh()
  } catch(err){feedback('site-result',err.message,true)}
  finally{el('site-fields').disabled=false}
}
siteForm.addEventListener('submit',event=>{event.preventDefault();void changeProfile('save')})
el('activate-profile').onclick=()=>changeProfile('activate')
el('remove-profile').onclick=()=>changeProfile('remove')
api('config').then(settings=>{
  showSettings(settings)
  if(settings.error)feedback('site-result','已有配置无法读取，请重新填写并保存。',true)
}).catch(err=>{feedback('site-result',err.message,true)})
function select(id,items){
  const e=el(id),before=e.value
  if(items.length===e.options.length && items.every(([value,label],i)=>value===e.options[i].value && label===e.options[i].textContent))return
  e.replaceChildren(...items.map(([value,label])=>new Option(label,value)))
  if(items.some(([value])=>value===before))e.value=before
}
function list(id,items,emptyText) {
  const list=el(id)
  list.replaceChildren(...items.map(([meta,text])=>{
    const row=document.createElement('li')
    const label=document.createElement('span')
    label.className='meta'
    label.textContent=meta
    const content=document.createElement('span')
    content.className='message'
    content.textContent=text
    row.append(label,content)
    return row
  }))
  const empty=el(id+'-empty')
  empty.textContent=emptyText
  empty.hidden=items.length>0
}
function showTransport(localRTC,peers) {
  const update=()=>{
    const peer=peers.find(p=>p.peerId===el('peer').value)
    const relayOnly=!localRTC || peer?.webRTC===false
    el('connect').hidden=relayOnly || !peer
    el('send').querySelector('button').disabled=!peer
    el('transport').textContent=peer?(relayOnly?'使用加密中继收发消息。':''):'暂无可发送消息的在线设备。'
  }
  el('peer').onchange=update
  update()
}
const offerForm=el('pretest')
let grantId, currentRoom, supportsDirectTickets=false
function showDelivery(){
  const delivery=offerForm.elements.delivery.value
  const named=delivery==='private-pretest'
  el('ticket-holder').hidden=!named
  offerForm.elements.holderSubId.disabled=!named
  offerForm.elements.holderSubId.required=named
  offerForm.querySelector('button').textContent=named?'签署零元预验邀请':delivery==='free-board'?'签发并发布免费门票':'签发领取码'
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
async function refreshTicketPermission(suffix,n){
  let message
  try{
    const permission=await api('issuing-permission'+suffix)
    message=permission.canIssueTickets?'':messages['issuer-required']
  }catch(err){message='签票资格查询失败，将自动重试。'+err.message}
  if(n===epoch)setTicketPermission(message)
}
let epoch=0
async function refresh(){
  const n=++epoch,state=await api('state')
  if(n!==epoch)return
  supportsDirectTickets=state.supportsDirectTickets===true
  el('version').textContent=state.version?'v'+state.version:''
  el('version').hidden=!state.version
  el('platform').textContent=state.configured?'账号平台 · '+state.platform:'登录前，请先保存注册子账号时使用的站点地址。'
  const status=el('config-status')
  status.hidden=false
  status.dataset.on=String(state.configured)
  status.textContent=state.configured?'已配置':'未配置'
  if(catalog && (state.activeRevision ?? null)!==catalog.activeRevision){
    el('network').hidden=true
    el('sign-in').disabled=true
    feedback('result',messages['settings-changed'],true)
    return
  }
  el('session-notice').textContent=state.sessionNotice || ''
  el('pending-accounts').replaceChildren(...(state.pendingAccounts || []).map(saved=>{
    const row=document.createElement('div'),retry=document.createElement('button')
    row.append((saved.displayName || saved.subId)+(saved.busy?' · 正在验证登录 ':' · 登录待验证 '))
    retry.textContent='重新验证';retry.disabled=saved.busy
    retry.onclick=async()=>{
      retry.disabled=true
      try{await api('refresh',{account:saved.subId})}
      catch(e){feedback('result',e.message,true)}
      finally{await refresh()}
    }
    row.append(retry);return row
  }))
  select('account',state.accounts.map(a=>[a.subId,a.displayName || a.subId]))
  const a=state.accounts.find(a=>a.subId===el('account').value)
  el('network').hidden=!a
  const issueTicket=el('issue-ticket')
  issueTicket.hidden=!a
  if(issueTicket.dataset.account!==(a?.subId ?? '')){
    issueTicket.open=false
    issueTicket.dataset.account=a?.subId ?? ''
    offerForm.reset()
    showDelivery()
    grantId=undefined
    clearTicketOutput()
    setTicketPermission('正在查询签票资格…')
  }
  currentRoom=a?.room
  el('open-room').hidden=!!currentRoom
  el('live-room').hidden=!currentRoom
  if(currentRoom){
    el('room-url').href=currentRoom.origin;el('room-url').textContent=currentRoom.origin
    el('room-pin').textContent='证书 SHA-256 · '+currentRoom.certHash
    el('room-chats').replaceChildren(...currentRoom.chats.map(m=>{const li=document.createElement('li');li.textContent=m.name+' · '+m.message;return li}))
  }
  if(!a)return
  el('account-id').textContent=a.subId
  el('device').textContent=a.peerId
  el('device-status').dataset.on=String(a.online)
  el('device-status').textContent=a.online?'在线':'离线 · 等待手动重连'
  el('reconnect').hidden=a.online
  el('session-expiry').textContent=a.expiresAt?new Date(a.expiresAt).toLocaleString():'重连时向后台查询'
  for(const box of el('network').querySelectorAll('section.card:not(:first-child)'))box.hidden=!a.online
  if(!a.online){setTicketPermission('请在「当前设备」点击重连后签发门票。');return}
  list('inbox',a.inbox.map(m=>[m.from+' · '+m.transport,m.text]),'暂无已收消息')
  const suffix='?'+new URLSearchParams({account:a.subId,activeRevision:state.activeRevision})
  const [p,c,devices]=await Promise.all([api('peers'+suffix),api('contacts'+suffix),api('devices'+suffix),refreshTicketPermission(suffix,n)])
  if(n!==epoch)return
  const own=devices.items.filter(d=>!d.revokedAt && a.peerId!==a.subId+'/'+d.devicePub)
  el('own-devices-empty').hidden=own.length>0
  el('own-devices').replaceChildren(...own.map(d=>{
    const row=document.createElement('li')
    const label=document.createElement('span')
    const id=a.subId+'/'+d.devicePub
    const online=p.peers.some(peer=>peer.peerId===id)
    const connection=a.directPeers.includes(id)?'已直连':online?'在线':'离线'
    label.textContent=d.deviceName+' · '+d.devicePub+' · '+(typeof d.blockedHere!=='boolean'?connection:d.blockedHere?'本机已取消信任':d.blockedByPeer?'对方已取消信任':'默认互信 · '+connection)
    row.append(label)
    if(typeof d.blockedHere==='boolean'){
      const button=document.createElement('button')
      button.textContent=d.blockedHere?'恢复本机信任':'取消本机信任'
      button.onclick=async()=>{
        button.disabled=true
        try {await api('device-trust',{account:a.subId,devicePub:d.devicePub,trusted:d.blockedHere});await refresh()}
        catch(err){feedback('result',err.message,true);button.disabled=false}
      }
      row.append(button)
    }
    return row
  }))
  select('peer',p.peers.map(v=>[v.peerId,v.peerId]))
  showTransport(a.webRTC,p.peers)
  list('contacts',c.items.map(v=>[v.hostSubId+' → '+v.guestSubId,v.acceptedAt?'已连接':'待接受']),'暂无联系人')
}
function bind(id,event,work){
  el(id).addEventListener(event,async e=>{
    e.preventDefault()
    try{const result=await work();feedback('result',result||'');await refresh()}
    catch(err){feedback('result',err.message,true)}
  })
}
bind('login','submit',async()=>{const form=el('login');const a=await api('login',fields(form));form.reset();return a.online?'设备登录成功':'已记住账号，可点击重连'})
const account=()=>el('account').value
bind('open-room','submit',async()=>{await api('room-open',{account:account(),...fields(el('open-room'))});return '房间已启动'})
bind('close-room','click',async()=>{await api('room-close',{account:account()});return '房间已关闭'})
bind('room-chat','submit',async()=>{await api('room-chat',{account:account(),...fields(el('room-chat'))});el('room-chat').reset()})
el('use-room').onclick=()=>{
  if(!currentRoom)return
  for(const k of ['roomId','buildDigest','manifestDigest'])offerForm.elements[k].value=currentRoom[k]
  grantId=undefined;clearTicketOutput();el('issue-ticket').open=true;offerForm.elements.label.focus()
}
bind('account','change',async()=>{})
bind('contact','submit',async()=>{await api('contacts',{account:account(),...fields(el('contact'))});return '联系人已更新'})
bind('reconnect','click',async()=>{
  const button=el('reconnect')
  button.disabled=true
  try{await api('reconnect',{account:account()});return '已重新连接'}
  finally{button.disabled=false}
})
bind('logout','click',async()=>{await api('logout',{account:account()});return '已退出'})
bind('connect','click',async()=>{await api('connect',{account:account(),peerId:el('peer').value});return '已请求建立直连'})
bind('send','submit',async()=>{const form=el('send');const r=await api('send',{account:account(),peerId:el('peer').value,...fields(form)});form.reset();return '已发送 · '+r.transport})
let polling=false
async function poll(){
  if(polling)return
  polling=true
  try{await refresh()}catch(err){feedback('result',err.message,true)}
  finally{polling=false}
}
poll()
setInterval(poll,3000)

offerForm.addEventListener('input',()=>{grantId=undefined;clearTicketOutput()})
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
  grantId ||= crypto.randomUUID()
  const submittedGrant=grantId
  button.disabled=true
  offerForm.inert=true
  try{
    const r=await api('pretest-offers',{...f,holderSubId:f.holderSubId?.trim(),grantId,account:issuer,notBefore:start,notAfter:end})
    if(issuer===account() && submittedGrant===grantId){
      offerForm.reset();showDelivery();grantId=undefined
      clearTicketOutput()
      if(r.mode==='free-board'){
        feedback('issue-result','已发布至 Web 账号中心的「免费门票」。票号 '+r.ticketId)
      }else if(r.mode==='bearer-ticket'){
        el('ticket-code').value=r.claimCode
        el('ticket-code-output').hidden=false
        feedback('issue-result','请保存领取码。玩家可登录「我的门票」凭码领取。')
      }else feedback('issue-result','已签发预验邀请 · '+r.offerId+'。玩家可以在「我的门票」领取。')
    }
  }catch(err){if(issuer===account())feedback('issue-result',err.message,true)}
  finally{button.disabled=false;offerForm.inert=false}
})
