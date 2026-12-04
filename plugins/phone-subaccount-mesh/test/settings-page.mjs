import {readFileSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
const [edition,combination]=process.argv.slice(2)
const dir=await mkdtemp(join(tmpdir(),'sub-settings-'))
const c=spawn(process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless','--window-size=1440,1000','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{stdio:'ignore'})
const end=once(c,'exit')
async function until(f){for(let i=0;i<120;i++){try{const x=await f();if(x)return x}catch{}await wait(100)}throw Error('settings UI did not appear')}
try{
const p=await until(async()=>(await readFile(join(dir,'DevToolsActivePort'),'utf8')).split('\n')[0])
const tab=(await fetch('http://127.0.0.1:'+p+'/json').then(r=>r.json()))[0]
const ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r)
let id=0;const calls=new Map
ws.onmessage=e=>{const v=JSON.parse(e.data);calls.get(v.id)?.(v.result);calls.delete(v.id)}
const run=(method,params)=>new Promise(resolve=>{const n=++id;calls.set(n,resolve);ws.send(JSON.stringify({id:n,method,params}))})
const js=async expression=>(await run('Runtime.evaluate',{expression,returnByValue:true})).result?.value
const launch=readFileSync(0,'utf8').trim()
await run('Page.navigate',{url:launch})
await until(()=>js("document.body?.querySelectorAll('button').length>4"))
const click=labels=>js("(()=>{const found=[...document.querySelectorAll('button,[role=menuitem],[role=tab]')].find(b=>"+JSON.stringify(labels)+".includes((b.getAttribute('aria-label')||b.textContent).trim())&&b.offsetWidth);if(found){found.click();return true}return false})()")
await wait(800)
if(edition==='stock' || edition==='community'){
  const footer=await js("!!document.querySelector('#night-track')")
  if(footer!==(edition==='community'))throw Error('Host web assets do not match the requested '+edition+' edition')
}
for(let i=0;i<8;i++){
  if(!await click(['继续','添加 API Key','Add API Key','Add API key','Set up later','稍后配置','Configure later','跳过','稍后','完成','开始使用','我知道了','Continue','Skip','Done']))break
  await wait(300)
}
await run('Input.dispatchKeyEvent',{type:'keyDown',key:',',code:'Comma',modifiers:5,windowsVirtualKeyCode:188})
await run('Input.dispatchKeyEvent',{type:'keyUp',key:',',code:'Comma',modifiers:5,windowsVirtualKeyCode:188})
try{await until(()=>click(['子账号网络','Subaccount network']))}catch(e){console.log('visible control labels',await js("Array.from(document.querySelectorAll('button,[role=menuitem],[role=tab]')).filter(b=>b.offsetWidth).map(b=>b.getAttribute('aria-label')||b.innerText).slice(0,45)"));throw e}
const href=await until(()=>js("document.querySelector('a[href=\"/phone-subaccount-mesh/\"]')?.href"))
await until(()=>click(['打开子账号网络管理页','Open subaccount network']))
await until(()=>js("document.querySelector('iframe[src=\"/phone-subaccount-mesh/\"]')?.contentDocument?.getElementById('platform')?.textContent.includes('账号平台')"))
const primaryLabels=['打开主账号网络面板','Open primary account network']
if(process.argv[4]==='relay'){
  await until(()=>js("(()=>{const d=document.querySelector('iframe[src=\"/phone-subaccount-mesh/\"]').contentDocument;return d.getElementById('peer').options.length && d.getElementById('connect').hidden && d.getElementById('transport').textContent.includes('加密中继')})()"))
}
if(combination==='both'){
  await until(()=>click(primaryLabels))
  await until(()=>js("[...document.querySelectorAll('span')].some(el=>['远端工作区','Remote workspaces'].includes(el.textContent.trim()) && el.offsetWidth) && !document.querySelector('iframe[src=\"/phone-subaccount-mesh/\"]')"))
}else if(await click(primaryLabels))throw Error('Primary panel offered on a subaccount-only host')
await run('Page.navigate',{url:href})
await until(()=>js("document.getElementById('platform')?.textContent.includes('账号平台')"))
console.log('PASS',edition,combination,'settings, embedded owner page, standalone owner page and available navigation in Chrome')
ws.close()
}finally{c.kill();await end;await rm(dir,{recursive:true,force:true,maxRetries:3})}
