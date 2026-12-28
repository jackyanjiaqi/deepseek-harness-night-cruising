import {el, fields, feedback, request, messages, bindAction, pollPanel} from './panel.js'

const mode=new URLSearchParams(location.search).get('view')
const settingsView=mode==='settings' || mode==='manage'?'settings':'all'
let viewMode
function showPage(view){
  viewMode=view
  const title=view==='manage'?'设备管理':'子账号互联'
  document.title=title
  el('page-title').firstChild.textContent=title
  el('site-section').hidden=view==='manage'
  el('management').hidden=view==='settings'
  el('open-management').hidden=view!=='settings'
  el('back-to-settings').hidden=view!=='manage'
  el('back-to-host').hidden=window.parent!==window
  document.body.dataset.view=view
}
el('to-ticket').onclick=()=>{
  if(mode==='manage' && new URLSearchParams(location.search).get('from')==='tickets'){
    location.replace('?view=tickets')
  }else if(document.documentElement.dataset.ticketPanelAvailable==='true'){
    parent.postMessage('subaccount-panel-open',location.origin)
  }else{
    location.assign('?view=tickets&from='+viewMode)
  }
}
el('open-management').onclick=()=>showPage('manage')
function back(){
  showPage(settingsView)
  el('open-management').focus()
}
el('back-to-settings').onclick=back
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && viewMode==='manage'){event.preventDefault();back()}
})
showPage(mode==='manage'?'manage':settingsView)

const siteForm=el('site-form')
const profileSelect=el('profile-select')
let catalog
const api=(route,body)=>request(route,body,catalog?.activeRevision)
let editorVersion=0
let editorOrigin='',manualPublicKey=false
function editProfile(id) {
  editorVersion++
  const profile=catalog.profiles.find(p=>p.id===id)
  editorOrigin=profile?.platformOrigin ?? ''
  manualPublicKey=false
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
  el('sign-up').disabled=!settings.activeId
}
profileSelect.onchange=()=>editProfile(profileSelect.value)
function syncOrigin(){
  let origin
  try{origin=new URL(el('site-url').value).origin}catch{return}
  if(!editorOrigin){editorOrigin=origin;return}
  if(origin===editorOrigin)return
  editorOrigin=origin
  editorVersion++
  manualPublicKey=false
  const saved=catalog.profiles.find(p=>p.id===profileSelect.value && p.platformOrigin===origin)
  el('public-key').value=saved?.registrationPublicKey ?? ''
  const hadTLS=!!el('tls-cert').value
  el('tls-cert').value=saved?.tlsCertificate ?? ''
  el('tls-options').open=!!saved?.tlsCertificate
  feedback('site-result',saved?'已恢复该站点保存的公钥和证书。':
    '站点已更改，保存时将自动获取新站点的公钥。'+(hadTLS && origin.startsWith('https:')?'如需私有 TLS 证书，请重新导入。':''))
}
el('site-url').addEventListener('input',syncOrigin)
el('public-key').addEventListener('input',()=>{manualPublicKey=true})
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
      if(name==='registrationPublicKey')manualPublicKey=true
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
  if(pendingImports || el('site-fields').disabled)return
  if(action==='save' || action==='discover'){
    if(!siteForm.reportValidity())return
    syncOrigin()
  }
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
  const pinned=profile?.platformOrigin===editorOrigin ? profile : catalog.profiles.find(p=>p.platformOrigin===editorOrigin)
  if(action==='save' && pinned && input.registrationPublicKey.trim() &&
      input.registrationPublicKey.trim()!==pinned.registrationPublicKey &&
      !window.confirm('将更换 '+editorOrigin+' 信任的平台公钥。\n原公钥：'+pinned.registrationPublicKey+
        '\n新公钥：'+input.registrationPublicKey.trim()+'\n请通过可信渠道核实。确认更换并保存？'))return
  const data={id,action,revision:catalog.revision}
  if(action==='save')Object.assign(data,input,{manualPublicKey})
  el('site-fields').disabled=true
  try {
    if(action==='discover'){
      const {platformOrigin,tlsCertificate}=input
      feedback('site-result','正在获取站点公钥…')
      const site=await api('config',{...data,platformOrigin,tlsCertificate})
      el('public-key').value=site.registrationPublicKey
      manualPublicKey=false
      const changed=pinned && site.registrationPublicKey!==pinned.registrationPublicKey
      feedback('site-result',changed?'公钥与原记录不同，请核实后再保存。当前配置未变。':
        pinned?'站点公钥与原记录一致。':'已取得站点公钥，保存后生效。',!!changed)
      return
    }
    if(action==='save')feedback('site-result',input.registrationPublicKey.trim()?'正在保存…':'正在获取站点公钥并保存…')
    const settings=await api('config',data)
    const added=settings.profiles.find(p=>!catalog.profiles.some(old=>old.id===p.id))
    if(catalog.activeRevision!==settings.activeRevision){
      el('login').reset()
      el('contact').reset()
      el('send').reset()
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
el('discover-key').onclick=()=>changeProfile('discover')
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

const account=()=>el('account').value
let subjectKey='',epoch=0,accountKey
async function refresh(){
  const n=++epoch,state=await api('state')
  if(n!==epoch)return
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
  accountKey='phone-subaccount/selected/'+state.platform
  const savedAccount=sessionStorage.getItem(accountKey)
  if(state.accounts.some(x=>x.subId===savedAccount))el('account').value=savedAccount

  const a=state.accounts.find(a=>a.subId===el('account').value)
  el('network').hidden=!a
  subjectKey=a?JSON.stringify([state.platform,a.subId,a.peerId]):''
  el('network').inert=false
  if(!a)return
  el('account-id').textContent=a.subId
  el('device').textContent=a.peerId
  el('device-status').dataset.on=String(a.online)
  el('device-status').textContent=a.online?'在线':'离线 · 等待手动重连'
  el('reconnect').hidden=a.online
  el('session-expiry').textContent=a.expiresAt?new Date(a.expiresAt).toLocaleString():'重连时向后台查询'
  for(const box of el('network').querySelectorAll('section.card:not(:first-child)'))box.hidden=!a.online
  if(!a.online)return
  list('inbox',a.inbox.map(m=>[m.from+' · '+m.transport,m.text]),'暂无已收消息')
  const suffix='?'+new URLSearchParams({account:a.subId,activeRevision:state.activeRevision})
  const [p,c,devices]=await Promise.all([api('peers'+suffix),api('contacts'+suffix),api('devices'+suffix)])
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
const bind=(id,event,work)=>bindAction(id,event,work,refresh,()=>subjectKey)
bind('login','submit',async()=>{const form=el('login');const a=await api('login',fields(form));form.reset();return a.online?'设备登录成功':'已记住账号，可点击重连'})
bind('register','submit',async()=>{
  const form=el('register'),values=fields(form)
  await request('register',values)
  const a=await api('login',{email:values.email,password:values.password})
  form.reset()
  return a.online?'注册成功，已登录此设备':'注册成功，已记住账号，可点击重连'
})
el('account').onchange=()=>{
  sessionStorage.setItem(accountKey,account())
  el('network').inert=true
  refresh().catch(e=>feedback('result',e.message,true))
}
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
pollPanel(refresh)
