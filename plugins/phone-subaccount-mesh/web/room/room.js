const {seal,unseal}=window.ticketRoomWire
const $=id=>document.getElementById(id)
const platform=document.querySelector('meta[name=room-platform]').content
let preview=false
let service,hello,key,seq,joined=false,chain=Promise.resolve(),pc,dc,pending,boardVersion
async function api(path,body){
  const r=await fetch(service+path,{method:'POST',credentials:'omit',redirect:'error',
    headers:{'content-type':'application/json'},body:JSON.stringify(body)})
  const data=await r.json();if(!r.ok)throw Error(data.code);return data
}
function show(data){
  $('carrier').textContent=data.carrier==='webrtc'?'WebRTC · 房间密钥已验证':'HTTPS · 房间密钥已验证'
  boardVersion=data.version
  $('revision').textContent=data.cards.length?'剩余 '+data.cards.length+' 张':'本局已完成'
  $('cards').replaceChildren(...data.cards.map(card=>{
    const b=document.createElement('button');b.textContent=String(card);b.onclick=()=>command({action:'play',card,version:boardVersion}).catch(report);return b
  }))
  $('empty').hidden=data.chats.length>0
  $('chat').replaceChildren(...data.chats.map(m=>{const li=document.createElement('li');li.textContent=m.name+' · '+m.message;return li}))
  $('rtc').hidden=!data.rtc || !window.RTCPeerConnection || !!pc
  if(data.error)$('status').textContent=data.error
}
function report(e){$('status').textContent=e.message}
function resetRTC(){
  const old=pc;pc=null;dc=null
  if(pending){pending.reject(Error('直连已断开，请确认牌桌或聊天记录后重试。'));pending=null}
  old?.close()
}
function command(value,forceHTTPS=false){
  if(preview){
    if(value.action==='play')parent.postMessage({type:'trial-play',card:value.card,version:value.version},platform)
    return Promise.resolve()
  }
  const run=chain.then(async()=>{
    const n=++seq, outbound=await seal(key,hello.nonce,n,'player',value)
    let frame
    if(!forceHTTPS && dc?.readyState==='open'){
      frame=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>resetRTC(),8000)
        pending={resolve:v=>{clearTimeout(timer);resolve(v)},reject:e=>{clearTimeout(timer);reject(e)}}
        try{dc.send(JSON.stringify(outbound))}catch{resetRTC()}
      })
    }else frame=await api('/frame',outbound)
    if(frame.seq!==n || frame.nonce!==hello.nonce)throw Error('房间回包不匹配')
    const data=await unseal(key,frame,'room');show(data);return data
  })
  chain=run.catch(()=>{});return run
}
addEventListener('message',e=>{
  if(e.source===parent && e.origin===platform && ['trial-state','live-state'].includes(e.data?.type) && !joined){
    preview=true;show(e.data.state);$('inside').hidden=false;$('send').hidden=true;$('rtc').hidden=true
    const live=e.data.type==='live-state'
    $('title').textContent=live?'正式牌桌':'本机试玩';$('carrier').textContent=live?'房主预览':'独立测试局'
    document.querySelector('header>span').textContent=live?'房主预览':'本机试玩'
    if(live)for(const button of $('cards').children)button.disabled=true
    return
  }
  if(joined || e.source!==parent || e.origin!==platform || e.data?.type!=='room-session')return
  const session=e.data
  joined=true;service=session.origin;hello=session.hello;seq=session.seq;key=session.key
  $('title').textContent='房间 '+session.roomId
  show(session.state);$('inside').hidden=false
  const refresh=async()=>{
    if(!joined)return
    try{await command({action:'read'})}catch(err){
      report(err)
      joined=false;resetRTC();$('inside').hidden=true
      parent.postMessage({type:'room-lost'},platform);return
    }
    setTimeout(refresh,2200)
  }
  setTimeout(refresh,2200)
})
const sendMessage=async e=>{e.preventDefault();const input=$('send').querySelector('input');try{await command({action:'chat',message:input.value});input.value=''}catch(e){report(e)}}
$('send').querySelector('button').onclick=sendMessage
$('send').querySelector('input').onkeydown=e=>{if(e.key==='Enter' && !e.isComposing)sendMessage(e)}
$('rtc').onclick=async()=>{
  if(pc)return
  const connection=new RTCPeerConnection();pc=connection
  const outgoing=[],early=[]
  const channel=connection.createDataChannel('ticket-room-v1');dc=channel
  channel.onmessage=e=>{try{const f=JSON.parse(e.data);pending?.resolve(f);pending=null}catch{resetRTC()}}
  channel.onclose=()=>{if(pc===connection)resetRTC()}
  connection.onicecandidate=e=>{if(e.candidate)outgoing.push({type:'candidate',candidate:e.candidate.candidate,mid:e.candidate.sdpMid})}
  try{
    const offer=await connection.createOffer();await connection.setLocalDescription(offer)
    outgoing.unshift({type:'description',kind:'offer',sdp:offer.sdp})
    for(let i=0;i<60 && pc===connection && channel.readyState!=='open';i++){
      const data=await command({action:'signal',packets:outgoing.splice(0)},true)
      for(const p of data.signals){
        if(p.type==='description')await connection.setRemoteDescription({type:p.kind,sdp:p.sdp})
        else early.push({candidate:p.candidate,sdpMid:p.mid})
      }
      if(connection.remoteDescription)while(early.length)await connection.addIceCandidate(early.shift())
      await new Promise(r=>setTimeout(r,200))
    }
    if(channel.readyState!=='open')throw Error('WebRTC 直连未建立，可继续使用 HTTPS。')
    await command({action:'read'})
  }catch(e){resetRTC();report(e)}
}
if(parent!==window)parent.postMessage({type:'room-ready'},platform)
