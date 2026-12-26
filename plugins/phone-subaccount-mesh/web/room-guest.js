// The signed-in panel fetches the preview. Only its inert HTML and nonce cross
// into the disposable game partition. The guest never gets a DSH session cookie.
export function desktopBridge(){
  try{return window.top.ncRoomGuest}catch{return undefined}
}
export async function mountGuest(bridge,stage,src,callbacks){
  const response=await fetch(src,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',credentials:'same-origin',redirect:'error',cache:'no-store'})
  const nonce=response.headers.get('content-security-policy')?.match(/script-src 'nonce-([a-f0-9-]{36})'/i)?.[1]
  if(!response.ok||!nonce)throw Error('无法读取本场预览')
  const html=await response.text()
  if(!callbacks.valid())return
  const {lease,partition}=await bridge.acquire(html,nonce)
  let closed=false,ready=false
  const frame=window.top.document.createElement('webview')
  const dispose=()=>{
    if(closed)return
    closed=true
    frame.remove()
    void bridge.release(lease).catch(()=>{})
  }
  if(!callbacks.valid()){dispose();return}
  function send(kind,value){
    if(!closed&&callbacks.valid())void frame.send('nc-game',kind,value).catch(()=>callbacks.fail())
  }
  const port={postMessage:value=>send('control',value),close:dispose}
  frame.addEventListener('ipc-message',e=>{
    if(closed||!callbacks.valid()||e.channel!=='nc-game')return
    const [kind,value,gesture]=e.args
    if(kind==='attach'&&!ready){ready=true;callbacks.attach(port)}
    if(kind==='control'&&ready)port.onmessage?.({data:value,gesture:gesture===true})
    if(kind==='page')callbacks.page(value,gesture===true)
    if(kind==='exit')callbacks.exit()
  })
  frame.addEventListener('did-fail-load',e=>{if(!closed&&e.errorCode!==-3)callbacks.fail()})
  frame.addEventListener('render-process-gone',()=>{if(!closed)callbacks.fail()})
  frame.id='live-frame'
  frame.title='本场游戏'
  frame.setAttribute('partition',partition)
  frame.setAttribute('src','about:blank#'+lease)
  try{
    stage.replaceChildren(frame)
    if(typeof frame.send!=='function')throw Error('Desktop 未启用游戏 WebView')
    return {frame,dispose,show:value=>send('page',value)}
  }catch(error){dispose();throw error}
}
