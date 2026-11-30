import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const profile=await fs.mkdtemp('/tmp/nc-s2-')
const child=spawn(chrome,['--headless=new','--no-sandbox','--disable-gpu','--hide-scrollbars','--remote-debugging-port=0','--remote-allow-origins=*',`--user-data-dir=${profile}`,'--window-size=1440,1100','about:blank'],{stdio:['ignore','ignore','pipe']})
let log='';child.stderr.on('data',d=>log+=d)
let ep;for(let i=0;i<100;i++){const m=log.match(/DevTools listening on (ws:\/\/\S+)/);if(m){ep=m[1];break}await new Promise(r=>setTimeout(r,100))}
const port=new URL(ep).port
const tabs=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const sock=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl)
await new Promise((res,rej)=>{sock.onopen=res;sock.onerror=rej})
let id=0;const pend=new Map()
sock.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pend.has(m.id)){const p=pend.get(m.id);pend.delete(m.id);m.error?p.reject(new Error(m.error.message)):p.resolve(m.result)}}
const cdp=(m,p={})=>new Promise((res,rej)=>{const rid=++id;pend.set(rid,{resolve:res,reject:rej});sock.send(JSON.stringify({id:rid,method:m,params:p}))})
const ev=async x=>{const r=await cdp('Runtime.evaluate',{expression:x,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text);return r.result.value}
await cdp('Runtime.enable');await cdp('Page.enable')
await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:2,mobile:false})
for (const [name,url] of [['market-plugins','https://deepseek-harness.partyplay.top/plugins.html'],['market-index','https://deepseek-harness.partyplay.top/']]) {
  await cdp('Page.navigate',{url}); await new Promise(r=>setTimeout(r,3500))
  const box = await ev(`(() => { const b=document.querySelector('.market-index'); const r=b.getBoundingClientRect(); return {x:Math.max(0,r.left-10), y:Math.max(0,r.top-10+window.scrollY), w:r.width+20, h:r.height+20, scroll: window.scrollY}; })()`)
  const shot = await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:box.x,y:box.y,width:box.w,height:box.h,scale:2}})
  await fs.writeFile(name+'.png', Buffer.from(shot.data,'base64'))
  console.log(name, JSON.stringify(box))
}
sock.close();child.kill()
