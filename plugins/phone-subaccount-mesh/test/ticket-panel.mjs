import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const {chromium}=await import(process.env.NC_TEST_PLAYWRIGHT||'playwright-core')
const host=readFileSync(0,'utf8').trim(),browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN})
let page
try{
  page=await browser.newPage({locale:'zh-CN'})
  await page.goto(host)
  const tab=page.getByRole('button',{name:/子账号签票|Subaccount tickets/}).first()
  // A fresh host may show preview onboarding before the sidebar is interactive.
  const next=page.getByRole('button',{name:/^(继续|Continue)$/})
  await next.waitFor({timeout:3500}).catch(()=>{})
  if(await next.isVisible()){
    await next.click()
    const close=page.getByRole('button',{name:/^(关闭|Close)$/}).first()
    await close.waitFor({timeout:2500}).catch(()=>{})
    if(await close.isVisible())await close.click()
  }
  const forbiddenRequests=[]
  page.on('request',req=>{
    if(/\/api\/(?:config|state|peers|contacts|devices)(?:[?]|$)/.test(req.url()) && req.frame().url().includes('view=tickets'))forbiddenRequests.push(req.url())
  })
  await tab.waitFor()
  const primary=page.getByRole('button',{name:/^(远端工作区|Remote workspaces)$/})
  if(process.argv[2]==='both')await primary.waitFor();else assert.equal(await primary.count(),0)
  for(let i=0;i<5;i++){
    try{await tab.click({timeout:1200});break}catch(e){
      const dialog=page.getByRole('dialog').last()
      if(!await dialog.isVisible()){if(i===4)throw e;continue}
      const close=dialog.getByRole('button',{name:/^(关闭|继续|Close|Continue|跳过|Skip)$/}).first()
      if(await close.isVisible())await close.click();else await page.keyboard.press('Escape')
    }
  }
  const plugins=page.getByRole('button',{name:/^(插件|插件管理|Plugins|Plugin manager)$/i}).first()
  const toggle=page.locator('[data-sidebar-toggle]:visible').first()
  for(const [index,size] of [16,18,16].entries()){
    if(index)await toggle.click()
    const reference=plugins.locator('svg[height="'+size+'"]')
    await reference.waitFor()
    const [native,ticket]=await Promise.all([reference.boundingBox(),tab.locator('svg').boundingBox()])
    assert.deepEqual([ticket.width,ticket.height,ticket.x],[native.width,native.height,native.x],
      '签票图标应与同栏插件图标等大且左侧对齐')
  }
  let originalScope
  page.on('request',r=>{if(r.method()==='POST' && r.url().endsWith('/api/pretest-offers'))originalScope=r.postDataJSON()})
  const frame=page.frameLocator('iframe[src*="view=tickets"]')
  await frame.locator('#account-cards button').filter({hasText:'房主'}).click()
  const admin='#site-form, #account-admin, #login, #account, #device, #reconnect, #logout, #own-devices, #contacts, #send'
  assert.equal(await frame.locator(admin).count(),0,'签票文档包含管理控件')
  const gutters=await frame.locator('.page-head').evaluate(header=>{
    const bounds=header.getBoundingClientRect()
    return [bounds.left,document.documentElement.clientWidth-bounds.right]
  })
  assert(Math.min(...gutters)>=16 && Math.abs(gutters[0]-gutters[1])<=1,'签票标题需要居中，并保留左右边距')
  await frame.locator('#open-room [name=roomId]').fill('panel-test')
  await frame.locator('#game-kind').selectOption('cards')
  await frame.locator('#open-room button').click()
  await frame.locator('#use-room').click()
  const form=frame.locator('#pretest')
  await form.locator('[name=label]').fill('签票草稿')
  await frame.locator('#account-cards button').filter({hasText:'听众'}).click()
  await frame.locator('#account-cards [aria-pressed=true]').filter({hasText:'听众'}).waitFor()
  await frame.locator('#account-cards button').filter({hasText:'房主'}).click()
  await frame.locator('#account-cards [aria-pressed=true]').filter({hasText:'房主'}).waitFor()
  await form.locator('[name=label]').waitFor()
  assert.equal(await form.locator('[name=label]').inputValue(),'签票草稿')
  const live=frame.frameLocator('#live-frame')
  const preview=await frame.locator('#live-frame').evaluate(f=>f.src)
  assert.equal((await page.request.get(preview)).status(),403,'opening preview as a document is denied')
  const outsider=await page.context().browser().newContext()
  try{
    const denied=await outsider.request.post(preview,{data:{},maxRedirects:0})
    assert.ok([401,403,302].includes(denied.status()),'a guest cannot download the owner preview')
  }finally{await outsider.close()}
  await live.getByText('本场牌桌',{exact:true}).waitFor()
  await frame.locator('#chat-test').click()
  await frame.locator('#room-chat input').fill('房主链路检测')
  await frame.locator('#room-chat button').click()
  await frame.locator('#chat-result').filter({hasText:'收到房间回传'}).waitFor()
  await frame.locator('#chat-test-dialog button').first().click()
  await live.getByRole('button',{name:'1',exact:true}).click()
  await live.getByText('剩余 5 张').waitFor()
  await frame.locator('#table-state').filter({hasText:'第 1 手'}).waitFor()
  await frame.locator('#ticket-settings').click()
  const settings=page.locator('[role="dialog"][data-shortcut-modal="settings"]')
  await settings.waitFor({timeout:5000})
  await settings.locator('nav button[aria-current=true]').filter({hasText:/子账号互联|Subaccount network/}).waitFor()
  await page.getByRole('button',{name:/^(子账号签票|Subaccount tickets)$/,includeHidden:true})
    .and(page.locator('[aria-current="page"]')).waitFor({state:'attached'})
  const manage=settings.frameLocator('iframe[src*="view=manage"]')
  await manage.getByRole('heading',{name:/^设备管理/}).waitFor()
  await manage.locator('#management').waitFor()
  assert(await manage.locator('#site-section').isHidden())
  await manage.locator('#logout').waitFor()
  await manage.locator('#account-admin summary').click()
  await manage.locator('#login').waitFor()
  assert.equal(await manage.locator('#open-room, #pretest, #account-cards').count(),0,'设备管理文档包含签票控件')
  assert.equal(await manage.locator('#account option:checked').textContent(),'房主')
  await manage.locator('#account').selectOption({label:'听众'})
  await manage.locator('#to-ticket').click()
  await settings.waitFor({state:'detached'})
  await frame.locator('#account-cards [aria-pressed=true]').filter({hasText:'听众'}).waitFor()
  await frame.locator('#account-cards button').filter({hasText:'房主'}).click()
  await frame.locator('#account-cards [aria-pressed=true]').filter({hasText:'房主'}).waitFor()
  await frame.locator('#ticket-settings').click()
  await manage.locator('#logout').waitFor()
  await settings.getByRole('button',{name:/^(关闭|Close)$/}).click()
  await settings.waitFor({state:'detached'})
  await form.locator('[name=label]').waitFor()
  assert.equal(await form.locator('[name=label]').inputValue(),'签票草稿')
  const platform=process.env.NC_TEST_ORIGIN
  const player=await browser.newPage()
  const credentials={email:crypto.randomUUID()+'@example.invalid',password:crypto.randomUUID(),displayName:'验收购票'}
  const registration=await fetch(platform+'/auth/email/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(credentials)})
  assert.equal(registration.status,201)
  await player.goto(platform+'/account-center/')
  await player.locator('#email').fill(credentials.email)
  await player.locator('#password').fill(credentials.password)
  await player.locator('#submit').click()
  await player.getByText('退出登录',{exact:true}).waitFor()
  const switchTo=async name=>{
    await frame.locator('#account-cards button').filter({hasText:name}).click()
    await frame.locator('#account-cards [aria-pressed=true]').filter({hasText:name}).waitFor()
  }
  const time=ms=>{const d=new Date(ms);return new Date(ms-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}
  for(const drop of [false,true]){
    await frame.locator('#use-room').click()
    // Public listings need an official decision. This panel-only suite has no reviewer.
    await form.locator('[name=delivery]').selectOption('bearer-ticket')
    await form.locator('[name=label]').fill(drop?'丢回包':'延迟回包')
    await form.locator('[name=start]').fill(time(Date.now()-60000))
    await form.locator('[name=end]').fill(time(Date.now()+3600000))
    const issued=Promise.withResolvers(),release=Promise.withResolvers(),handled=Promise.withResolvers()
    const pattern='**/api/pretest-offers'
    await page.route(pattern,async route=>{
      try{
        const response=await route.fetch()
        if(!response.ok())throw Error('签发失败 · '+await response.text())
        issued.resolve(await response.json());await release.promise
        if(drop)await route.abort('failed');else await route.fulfill({response})
        handled.resolve()
      }catch(error){issued.reject(error);handled.reject(error)}
    },{times:1})
    await form.locator('button').click()
    const saved=await issued.promise
    await switchTo('听众')
    if(drop){
      assert.equal(await player.evaluate(async claimCode=>{
        const me=await (await fetch('/account/me')).json()
        return (await fetch('/account/tickets/collect',{method:'POST',headers:{'content-type':'application/json','x-csrf-token':me.csrfToken},body:JSON.stringify({claimCode})})).ok
      },saved.claimCode),true)
      await player.goto(platform+'/account-center/#tickets')
      await player.getByRole('button',{name:'绑定本机',exact:true}).waitFor()
    }
    release.resolve();await handled.promise
    assert(!(await frame.locator('#issue-result').innerText()).includes('已签发'))
    await switchTo('房主')
    if(drop){
      await frame.locator('#query-issue').click()
      await frame.locator('#issue-result').filter({hasText:'已签发、已领取'}).waitFor()
      await form.locator('button').click()
      await frame.locator('#issue-result').filter({hasText:/^已签发、已领取$/}).waitFor()
    }else await frame.locator('#issue-result').filter({hasText:'已签发领取码'}).waitFor()
  }
  const oldEpoch=originalScope.epoch
  page.once('dialog',dialog=>dialog.accept())
  await frame.locator('#close-room').click();await frame.locator('#open-room').waitFor()
  await frame.locator('#open-room [name=roomId]').fill('panel-test')
  await frame.locator('#game-kind').selectOption('cards')
  await frame.locator('#open-room button').click();await frame.locator('#live-room').waitFor()
  const panel=page.frames().find(f=>f.url().includes('view=tickets'))
  const stale=await panel.evaluate(async scope=>{
    const out=[]
    for(const route of ['room-close','room-chat','pretest-offers']){
      const res=await fetch('./api/'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...scope,message:'旧场消息'})})
      out.push([res.status,(await res.json()).code])
    }
    return out
  },originalScope)
  assert(originalScope.epoch===oldEpoch && stale.every(([status,code])=>status===409 && code==='room-reconnected'))
  await frame.locator('#live-room').waitFor()
  assert.deepEqual(forbiddenRequests,[])
  page.once('dialog',d=>d.accept())
  await frame.locator('#close-room').click()
  await frame.locator('#game-kind').selectOption('npm')
  await frame.locator('#game-example').click()
  await frame.locator('#game-preview').filter({hasText:'serve:game'}).waitFor()
  await frame.locator('#guide-button').click()
  const guide=page.getByRole('dialog',{name:'启动指南'})
  await guide.locator('#guide-text').fill('请保留草稿')
  await guide.getByRole('button',{name:'关闭'}).click()
  await guide.waitFor({state:'detached'})
  assert.equal(await frame.locator('#game-task').inputValue(),'serve:game')
  assert.equal(await frame.locator('#live-room').isVisible(),false)
  await frame.locator('#open-room [name=roomId]').fill('stars')
  await frame.locator('#game-verify').click()
  await frame.locator('#result').filter({hasText:'试运行已停止'}).waitFor({timeout:12500})
  await frame.locator('#open-room button').click()
  await frame.locator('#table-state').filter({hasText:'星图'}).waitFor()
  await frame.locator('#game-log summary').click()
  await frame.locator('#game-log-output').filter({hasText:'星图已在回环端口'}).waitFor()
  const stars=frame.frameLocator('#live-frame')
  await stars.locator('#light').click()
  await stars.getByText('已点亮 1 颗').waitFor()
  await frame.locator('#chat-mode').filter({hasText:'内置'}).waitFor()
  page.once('dialog',d=>d.accept())
  await frame.locator('#close-room').click()
  await frame.locator('#open-room').waitFor()
  console.log('PASS DSH npm verify, publish, shared game and interrupt')
  await player.close()
  await frame.locator('#panel-back').click()
  await page.locator('iframe[src*="view=tickets"]').waitFor({state:'detached'})
  const standalone=page
  const settingsUrl=new URL('/phone-subaccount-mesh/?view=settings',host)
  await standalone.goto(settingsUrl.href)
  await standalone.locator('#to-ticket').click()
  await standalone.locator('#issuer-heading').waitFor()
  assert.equal(await standalone.locator(admin).count(),0)
  await standalone.locator('#panel-back').click()
  await standalone.locator('#site-form').waitFor()
  const accounts=[]
  await standalone.route('**/api/ticket-state',route=>route.fulfill({json:{
    configured:true,platform:process.env.NC_TEST_ORIGIN,accounts
  }}))
  await standalone.locator('#to-ticket').click()
  await standalone.locator('#issuer-notice').filter({hasText:'登录签发用的子账号'}).waitFor()
  assert(await standalone.locator('#ticket-workflow').isHidden())
  assert.equal(await standalone.locator(admin).count(),0)
  accounts.push({subId:'test-host',displayName:'离线房主',online:false})
  await standalone.locator('#issuer-notice').filter({hasText:'重连'}).waitFor()
  assert(await standalone.locator('#ticket-workflow').isHidden())
  assert.equal(await standalone.locator(admin).count(),0)
  await standalone.locator('#ticket-settings').click()
  await standalone.locator('#logout').waitFor()
  await standalone.close()
  console.log('PASS separate ticket and management pages, settings fallback, sidebar, drafts, shared progress, delayed issue after switching identity and recovery of a collected ticket after a lost reply')
} catch(e){
  for(const frame of page?.frames()||[]){
    const state=await frame.evaluate(()=>[document.querySelector('#result')?.textContent,document.querySelector('#title')?.textContent,
      document.querySelector('#revision')?.textContent,document.querySelector('#status')?.textContent].filter(Boolean).join(' · ')).catch(()=>'')
    if(state)console.error(state)
  }
  console.error('Panel acceptance:',e.message);throw e
}
finally{await browser.close()}
