import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const profile=await fs.mkdtemp('/tmp/nc-t-')
const child=spawn(chrome,['--headless=new','--no-sandbox','--disable-gpu','--hide-scrollbars','--remote-debugging-port=0','--remote-allow-origins=*',`--user-data-dir=${profile}`,'--window-size=1440,1200','about:blank'],{stdio:['ignore','ignore','pipe']})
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
for (const w of [1440,1024,820,700,480]) {
  await cdp('Emulation.setDeviceMetricsOverride',{width:w,height:1200,deviceScaleFactor:1,mobile:false})
  await cdp('Page.navigate',{url:'http://127.0.0.1:8732/'})
  await new Promise(r=>setTimeout(r,1200))
  const out = await ev(`(() => {
    const rows = el => new Set([...el.children].map(c => Math.round(c.getBoundingClientRect().top))).size;
    const tabs = document.querySelector('.showcase-tabs');
    const idx = document.querySelector('.showcase-index ol');
    const labels = [...tabs.children].map(b => b.querySelector('.n-full') && getComputedStyle(b.querySelector('.n-full')).display !== 'none' ? b.querySelector('.n-full').textContent : b.querySelector('.n-short').textContent);
    const light = document.querySelector('.hero-actions .button.light').getBoundingClientRect();
    const ghost = document.querySelector('.hero-actions .button.ghost').getBoundingClientRect();
    return {rowsTabs: rows(tabs), rowsIndex: rows(idx), labels, h:[+light.height.toFixed(2), +ghost.height.toFixed(2)], top:[+light.top.toFixed(2),+ghost.top.toFixed(2)]};
  })()`);
  console.log(w, JSON.stringify(out))
}
sock.close();child.kill()
