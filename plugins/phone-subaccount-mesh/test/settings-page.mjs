import {generateKeyPairSync,X509Certificate} from 'node:crypto'
import {createServer} from 'node:http'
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
try{await until(()=>click(['子账号互联','Subaccount network']))}catch(e){console.log('visible control labels',await js("Array.from(document.querySelectorAll('button,[role=menuitem],[role=tab]')).filter(b=>b.offsetWidth).map(b=>b.getAttribute('aria-label')||b.innerText).slice(0,45)"));throw e}
const inFrame=expression=>js(`(()=>{const d=document.querySelector('iframe[src*="phone-subaccount-mesh"]')?.contentDocument;if(d)return ${expression}})()`)
await until(()=>inFrame("d.getElementById('site-fields')?.disabled===false"))
async function checkPanelStyle() {
  const current=await js("document.body.hasAttribute('data-ds-dark-theme')")
  for(const dark of [!current,current]){
    await js(`document.body.toggleAttribute('data-ds-dark-theme',${dark})`)
    await until(()=>inFrame(`d.documentElement.style.colorScheme===${JSON.stringify(dark?'dark':'light')} &&
      d.documentElement.style.getPropertyValue('--dsw-alias-bg-layer-1').trim()===getComputedStyle(d.defaultView.frameElement).getPropertyValue('--dsw-alias-bg-layer-1').trim() &&
      d.defaultView.getComputedStyle(d.querySelector('.card')).borderRadius==='10px'`))
  }
  await inFrame("d.getElementById('tls-options').open=true")
  await until(()=>inFrame("Math.abs(d.querySelector('main').getBoundingClientRect().height-d.defaultView.innerHeight)<2"))
  await inFrame("d.getElementById('tls-options').open=false")
}
if(await inFrame("!d.querySelector('[name=platformOrigin]').value")){
  await checkPanelStyle()
  if(await inFrame("!!d.querySelector('[name=registrationPublicKey]').value || !!d.querySelector('[name=tlsCertificate]').value"))throw Error('Expected an empty site')
  const setField=(name,value)=>inFrame(`(()=>{const field=d.querySelector('[name="${name}"]');field.value=${JSON.stringify(value)};field.dispatchEvent(new Event('input'));return true})()`)
  const importFile=(id,name,contents)=>inFrame(`(()=>{const input=d.getElementById('${id}');const files=new DataTransfer();files.items.add(new File([${typeof contents==='string'?JSON.stringify(contents):'new Uint8Array('+JSON.stringify([...contents])+')'}],'${name}'));input.files=files.files;input.dispatchEvent(new Event('change'));return true})()`)
  await setField('platformOrigin',process.env.NC_TEST_ORIGIN+'/account-center/')
  await setField('registrationPublicKey','invalid')
  await inFrame("d.getElementById('site-form').requestSubmit()")
  await until(()=>inFrame("d.getElementById('site-result').textContent.includes('公钥无效')"))
  await importFile('key-file','issuer.pub',process.env.NC_TEST_PUBLIC_KEY)
  await until(()=>inFrame("d.querySelector('[name=registrationPublicKey]').value==="+JSON.stringify(process.env.NC_TEST_PUBLIC_KEY)))
  await importFile('tls-file','test-ca.cer',new X509Certificate(readFileSync(process.env.NC_TEST_CA_FILE)).raw)
  await until(()=>inFrame("d.querySelector('[name=tlsCertificate]').value.includes('BEGIN CERTIFICATE')"))
  await setField('registrationPublicKey','')
  await inFrame("d.getElementById('site-form').requestSubmit()")
  await until(()=>inFrame("d.getElementById('site-result').textContent.includes('已保存')"))
  await until(()=>inFrame("d.querySelector('[name=registrationPublicKey]').value==="+JSON.stringify(process.env.NC_TEST_PUBLIC_KEY)))
  console.log('PASS',edition,'discovered the platform identity key over trusted HTTPS without a manually supplied key')
  const selectProfile=value=>inFrame(`(()=>{const s=d.getElementById('profile-select');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change'));return true})()`)
  const postAction=id=>inFrame(`d.getElementById('${id}').click()`)
  const original=await inFrame("d.getElementById('profile-select').value")
  await selectProfile('')
  await setField('label','本机备用')
  await setField('platformOrigin','http://127.0.0.1:8787')
  await setField('registrationPublicKey',process.env.NC_TEST_PUBLIC_KEY)
  await inFrame("d.getElementById('site-form').requestSubmit()")
  await until(()=>inFrame("!d.getElementById('activate-profile').hidden && d.getElementById('site-result').textContent.includes('已保存')"))
  const backup=await inFrame("d.getElementById('profile-select').value")
  await inFrame("d.defaultView.confirm=()=>true")
  await postAction('activate-profile')
  await until(()=>inFrame("d.getElementById('platform').textContent.includes('http://127.0.0.1:8787')"))
  await selectProfile(original)
  await postAction('activate-profile')
  await until(()=>inFrame("d.getElementById('platform').textContent.includes("+JSON.stringify(process.env.NC_TEST_ORIGIN)+")"))
  await selectProfile(backup)
  const generateKey=()=>generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url')
  let published=generateKey()
  const local=createServer((req,res)=>{
    if(req.url!=='/.well-known/dsh-subaccount.json'){res.writeHead(404);res.end();return}
    res.writeHead(200,{'content-type':'application/json'})
    res.end(JSON.stringify({registrationPublicKey:published}))
  })
  try{
    await new Promise(resolve=>local.listen(0,'127.0.0.1',resolve))
    const url='http://127.0.0.1:'+local.address().port
    const keyIs=key=>inFrame("d.getElementById('public-key').value==="+JSON.stringify(key))
    const save=()=>inFrame("d.getElementById('site-form').requestSubmit()")
    await setField('platformOrigin',url)
    if(!await keyIs(''))throw Error('old key retained after port change')
    await setField('platformOrigin','http://127.0.0.1:8787/account-center/')
    if(!await keyIs(process.env.NC_TEST_PUBLIC_KEY))throw Error('original pin not restored on returning to the same origin')
    await setField('platformOrigin',url)
    await save()
    await until(()=>keyIs(published))
    const previous=published
    published=generateKey()
    await inFrame("d.getElementById('key-options').open=true")
    await postAction('discover-key')
    await until(()=>keyIs(published))
    await inFrame("d.defaultView.confirm=message=>{d.body.dataset.prompt=message;return false}")
    await save()
    const prompt=await inFrame('d.body.dataset.prompt')
    if(!prompt?.includes(previous)||!prompt.includes(published))throw Error('replacement did not show both keys')
    await selectProfile(original)
    await selectProfile(backup)
    if(!await keyIs(previous))throw Error('cancelled key replacement was saved')
    await postAction('discover-key')
    await until(()=>keyIs(published))
    await inFrame("d.defaultView.confirm=()=>true")
    await save()
    await until(()=>inFrame("!d.getElementById('site-fields').disabled && d.getElementById('site-result').textContent==='站点与证书已保存。'"))
    await selectProfile(original)
    await selectProfile(backup)
    if(!await keyIs(published))throw Error('confirmed key replacement was not saved')
    console.log('PASS',edition,'port change, original pin restoration, key preview, cancel and confirm replacement')
  }finally{local.close()}
  await postAction('remove-profile')
  await until(()=>inFrame("d.getElementById('profile-select').options.length===2 && d.getElementById('tls-cert').value.includes('BEGIN CERTIFICATE')"))
  console.log('PASS',edition,'saved alternate backend, explicit activation, switched back with its TLS certificate and removed inactive profile')
}
await inFrame("d.getElementById('open-management').click()")
await until(()=>inFrame("!d.getElementById('back-to-settings').hidden && !d.getElementById('sign-in').disabled"))
if(process.argv[5]==='resume'){
  await until(()=>inFrame("d.getElementById('device-status').textContent.includes('等待手动重连') && !d.getElementById('reconnect').hidden"))
  await inFrame("d.getElementById('reconnect').click()")
  await until(()=>inFrame("d.getElementById('device-status').textContent==='在线' && d.getElementById('reconnect').hidden"))
}
if(process.argv[4]==='relay'){
  await until(()=>inFrame("d.querySelector('#account option:checked')?.textContent==='房主' && d.getElementById('account').value===d.getElementById('account-id').textContent && d.getElementById('account').value.startsWith('sa_')"))
  await until(()=>inFrame("d.getElementById('peer').options.length && d.getElementById('connect').hidden && d.getElementById('transport').textContent.includes('加密中继')"))
}
if(await inFrame("!!d.querySelector('#issue-ticket, #pretest, #open-room, #account-cards')"))throw Error('设备管理页面包含签票控件')
await inFrame("d.getElementById('back-to-settings').click()")
await until(()=>inFrame("!d.getElementById('site-section').hidden"))
await inFrame("d.getElementById('open-management').click()")
await run('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
await run('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
await until(()=>inFrame("!d.getElementById('site-section').hidden && d.activeElement.id==='open-management'"))
const primaryLabels=['打开主账号互联面板','Open primary account mesh']
if(combination==='both'){
  await until(()=>click(primaryLabels))
  await until(()=>js("[...document.querySelectorAll('span')].some(el=>['远端工作区','Remote workspaces'].includes(el.textContent.trim()) && el.offsetWidth) && !document.querySelector('iframe[src*=phone-subaccount-mesh]')"))
  const {exerciseTags}=await import('../../account-mesh/spike/workspace-tags-browser.mjs')
  await exerciseTags({js,until,click,run})
}else if(await click(primaryLabels))throw Error('Primary panel offered on a subaccount-only host')
await run('Page.navigate',{url:new URL('/phone-subaccount-mesh/',launch).href})
await until(()=>js("document.getElementById('platform')?.textContent.includes('账号平台')"))
await run('Emulation.setDeviceMetricsOverride',{width:360,height:780,deviceScaleFactor:1,mobile:true})
await until(()=>js("innerWidth===360 && document.documentElement.scrollWidth<=360 && getComputedStyle(document.querySelector('.field-row')).gridTemplateColumns.split(' ').length===1"))
await run('Emulation.clearDeviceMetricsOverride',{})
await js("document.getElementById('back-to-host').click()")
await until(()=>js("location.pathname==='/' && document.querySelectorAll('button').length>4 && !document.getElementById('site-form')"))
await until(()=>click(['插件','Plugins','插件管理','Plugin manager']))
await until(()=>js("(()=>{const button=document.querySelector('[data-plugin-package=dsh-phone-subaccount-mesh] button:not([role=switch])');if(button){button.click();return true}})()"))
await until(()=>inFrame("d.querySelector('[name=platformOrigin]')?.value==="+JSON.stringify(process.env.NC_TEST_ORIGIN)))
console.log('PASS',edition,combination,'plugin detail, site settings, embedded management Back/Escape, standalone return to DSH')
ws.close()
}finally{c.kill();await end;await rm(dir,{recursive:true,force:true,maxRetries:3})}
