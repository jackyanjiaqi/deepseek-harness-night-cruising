const el = id=>document.getElementById(id)
const fields = form=>Object.fromEntries(new FormData(form))
async function api(route,body){
  const res=await fetch('./api/'+route,{method:body?'POST':'GET',headers:body?{'content-type':'application/json'}:{},body:body&&JSON.stringify(body)})
  const data=await res.json()
  if(!res.ok)throw Error(data.code)
  return data
}
function select(id,values){
  const e=el(id),before=e.value
  e.replaceChildren(...values.map(v=>new Option(v,v)))
  if(values.includes(before))e.value=before
}
function list(id,items){
  el(id).replaceChildren(...items.map(text=>{const li=document.createElement('li');li.textContent=text;return li}))
}
function showTransport(localRTC,peers) {
  const update=()=>{
    const peer=peers.find(p=>p.peerId===el('peer').value)
    const relayOnly=!localRTC || peer?.webRTC===false
    el('connect').hidden=relayOnly || !peer
    el('transport').textContent=relayOnly?'使用加密中继收发消息。':''
  }
  el('peer').onchange=update
  update()
}
let epoch=0
async function refresh(){
  const n=++epoch,state=await api('state')
  if(n!==epoch)return
  el('platform').textContent=state.configured?'账号平台 '+state.platform:'请在本插件配置中填写平台地址和平台签名公钥。'
  select('account',state.accounts.map(a=>a.subId))
  const a=state.accounts.find(a=>a.subId===el('account').value)
  el('network').hidden=!a
  if(!a)return
  el('device').textContent=(a.online?'在线设备 ':'已断开 ')+a.peerId
  list('inbox',a.inbox.map(m=>m.from+' · '+m.transport+' · '+m.text))
  const suffix='?account='+encodeURIComponent(a.subId)
  const [p,c]=await Promise.all([api('peers'+suffix),api('contacts'+suffix)])
  if(n!==epoch)return
  select('peer',p.peers.map(v=>v.peerId))
  showTransport(a.webRTC,p.peers)
  list('contacts',c.items.map(v=>v.hostSubId+' → '+v.guestSubId+' · '+(v.acceptedAt?'已连接':'待接受')))
}
function bind(id,event,work){
  el(id).addEventListener(event,async e=>{
    e.preventDefault()
    try{const result=await work();el('result').textContent=result||'';await refresh()}
    catch(err){el('result').textContent=err.message}
  })
}
bind('login','submit',async()=>{const form=el('login');await api('login',fields(form));form.reset();return '设备登录成功'})
const account=()=>el('account').value
bind('account','change',async()=>{})
bind('contact','submit',async()=>{await api('contacts',{account:account(),...fields(el('contact'))});return '联系人已更新'})
bind('logout','click',async()=>{await api('logout',{account:account()});return '已退出'})
bind('connect','click',async()=>{await api('connect',{account:account(),peerId:el('peer').value});return '已请求建立直连'})
bind('send','submit',async()=>{const form=el('send');const r=await api('send',{account:account(),peerId:el('peer').value,...fields(form)});form.reset();return '已发送 · '+r.transport})
function poll(){refresh().catch(e=>{el('result').textContent=e.message})}
poll()
setInterval(poll,3000)

const offerForm=el('pretest')
let grantId
offerForm.addEventListener('input',()=>{grantId=undefined})
bind('pretest','submit',async()=>{
  const f=fields(offerForm)
  grantId ||= crypto.randomUUID()
  const r=await api('pretest-offers',{...f,grantId,account:account(),notBefore:Math.floor(Date.parse(f.start)/1000),notAfter:Math.floor(Date.parse(f.end)/1000)})
  offerForm.reset();grantId=undefined
  return '已签发预验邀请 · '+r.offerId
})
