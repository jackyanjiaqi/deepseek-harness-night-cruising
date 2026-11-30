import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const profile=await fs.mkdtemp('/tmp/nc-m-')
const child=spawn(chrome,['--headless=new','--no-sandbox','--disable-gpu','--hide-scrollbars','--remote-debugging-port=0','--remote-allow-origins=*',`--user-data-dir=${profile}`,'--window-size=1440,1000','about:blank'],{stdio:['ignore','ignore','pipe']})
let log='';child.stderr.on('data',d=>log+=d)
let ep;for(let i=0;i<100;i++){const m=log.match(/DevTools listening on (ws:\/\/\S+)/);if(m){ep=m[1];break}await new Promise(r=>setTimeout(r,100))}
const port=new URL(ep).port
const tabs=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const sock=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl)
await new Promise((res,rej)=>{sock.onopen=res;sock.onerror=rej})
let id=0;const pend=new Map()
sock.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pend.has(m.id)){const p=pend.get(m.id);pend.delete(m.id);m.error?p.reject(new Error(m.error.message)):p.resolve(m.result)}}
const cdp=(method,params={})=>new Promise((res,rej)=>{const rid=++id;pend.set(rid,{resolve:res,reject:rej});sock.send(JSON.stringify({id:rid,method,params}))})
const ev=async x=>{const r=await cdp('Runtime.evaluate',{expression:x,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text);return r.result.value}
await cdp('Runtime.enable');await cdp('Page.enable')
await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false})
await cdp('Page.navigate',{url:process.argv[2]||'https://deepseek-harness.partyplay.top/'})
await new Promise(r=>setTimeout(r,4000))
console.log(JSON.stringify(await ev(`(() => {
  const pick = s => { const el=document.querySelector(s); if(!el) return null; const r=el.getBoundingClientRect(); const cs=getComputedStyle(el); return {h:+r.height.toFixed(2), top:+r.top.toFixed(2), pad:cs.padding, border:cs.borderTopWidth, mt:cs.marginTop, fs:cs.fontSize}; }
  return {light: pick('.hero-actions .button.light'), ghost: pick('.hero-actions .button.ghost')};
})()`),null,2))
sock.close();child.kill()
