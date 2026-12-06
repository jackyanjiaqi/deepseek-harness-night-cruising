// Called after the coexistence fixture opens the actual DSH remote workspace.
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

async function checkStickyFilters({js,until,run}) {
  // Give the short integration fixture enough scroll range without adding remote sessions.
  await js(`(()=>{const style=document.createElement('style');style.id='scroll-fixture';
    style.textContent='.am-tree-pane::after{content:"";display:block;height:200vh}';document.head.append(style)})()`)
  const scrollTo=y=>js(`document.querySelector('.am-tree-pane').scrollTop=${y}`)
  const geometry=()=>js(`(()=>{const pane=document.querySelector('.am-tree-pane'), header=pane.querySelector('.am-tree-header');
    return {offset:pane.scrollTop, pane:pane.getBoundingClientRect().top, header:header.getBoundingClientRect().top,
      input:header.querySelector('input[type=search]').getBoundingClientRect().top,
      row:pane.querySelector('.am-tree-row').getBoundingClientRect().top}})()`)
  const clickVisible=async selector=>{
    const point=await js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return;
      const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      if(el.contains(document.elementFromPoint(x,y)))return {x,y}})()`)
    assert(point,'Scrolled filter control must be clickable: '+selector)
    for(const type of ['mousePressed','mouseReleased']) await run('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1})
  }
  const resize=(key,steps)=>js(`(()=>{const s=document.querySelector('.am-splitter');
    for(let i=0;i<${steps};i++)s.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true}))})()`)
  const startWidth=await js("parseFloat(document.querySelector('.am-tree-pane').style.width)")
  const steps=Math.max(0,Math.ceil((520-startWidth)/16))
  try {
    for(const wide of [false,true]){
      if(wide) await resize('ArrowRight',steps)
      await scrollTo(0)
      const before=await geometry()
      await scrollTo(180)
      const after=await until(async()=>{const g=await geometry();return g.offset>=175 && g})
      assert(Math.abs(after.header-after.pane)<=1 && Math.abs(after.input-before.input)<=1)
      assert(before.row-after.row>=175,'The session list itself must scroll')
      await clickVisible('.am-filter-input')
      await run('Input.insertText',{text:'Shared workspace test'})
      await until(()=>js("document.querySelector('.am-filter-input').value==='Shared workspace test' && !!document.querySelector('.am-filter-hint')"))
      if(wide){
        await clickVisible('.am-tree-header button.am-tab')
      }else{
        await clickVisible('.am-filter-more-button')
        await clickVisible('.am-filter-more .am-filter-menu-item')
      }
      await clickVisible('.am-tag-control > button')
      await until(()=>js("!!document.querySelector('.am-tag-board')"))
      await clickVisible('.am-tag-heading button')
      await clickVisible('.am-filter-input')
      await run('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape'})
      await until(()=>js("document.querySelector('.am-filter-input').value===''"))
      assert((await geometry()).offset>0,'Using the controls must not jump to the top')
    }
    console.log('PASS sticky remote workspace filters remain clickable while rows scroll, in narrow and wide panes.')
  } finally {
    await resize('ArrowLeft',steps)
    await scrollTo(0)
    await js("document.querySelector('#scroll-fixture')?.remove()")
  }
}

export async function exerciseTags({js,until,click,run}) {
  const state=()=>js("JSON.parse(localStorage.getItem('account-mesh.workspace-tags.v1'))")
  const tagButton='.am-tag-control > button'
  const trigger=()=>js(`document.querySelector('${tagButton}').click()`)
  const context=()=>js(`document.querySelector('${tagButton}').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`)
  const menu=async labels=>{await context();await until(()=>click(labels))}
  const selectChip=labels=>js(`(()=>{const b=[...document.querySelectorAll('.am-tag-chip')].find(b=>${JSON.stringify(labels)}.includes(b.getAttribute('aria-label')));if(b){b.click();return true}})()`)
  const submitName=async name=>{
    await js(`(()=>{const input=document.querySelector('.am-tag-board input:not([type=color])');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(name)});input.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await js("document.querySelector('.am-tag-board button[type=submit]').click()")
  }
  const importConfig=config=>js(`(()=>{const input=document.querySelector('.am-tag-control input[type=file]'), dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(JSON.stringify(config))}],'tags.json'));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  const customNames=()=>js("Array.from(document.querySelectorAll('.am-tag-board section')).find(s=>['自定义标签','Custom tags'].includes(s.querySelector('strong').textContent))?.querySelectorAll('button')?.length ?? 0")
  const duplicateAlert=()=>js("['已有同名自定义标签，请使用其他名称','A custom tag already has this name. Choose another name.'].includes(document.querySelector('.am-tag-board [role=alert]')?.textContent)")
  await until(()=>js("document.querySelector('.am-tag-control') && document.body.innerText.includes('Shared workspace test')"))
  await checkStickyFilters({js,until,run})
  await trigger()
  await until(()=>js("document.querySelectorAll('.am-tag-chip[aria-pressed=true]').length>=8"))
  const builtinLabels = () => js("Array.from(document.querySelectorAll('.am-tag-board section:nth-of-type(-n+2) .am-tag-chip'), b=>b.textContent.trim())")
  const labels = await builtinLabels()
  const chinese=labels.includes('无会话')
  const expected = chinese
    ? ['无会话','设备在线','设备离线','电脑端','手机端','父会话','子会话','已关联','未关联']
    : ['No sessions','Online device','Offline device','Desktop','Phone','Parent','Child session','Linked','Unlinked']
  assert.deepEqual(labels,expected)
  const tip=await js("document.querySelector('.am-tag-board section .am-tag-chip').title")
  for(const word of (chinese?['标签展示','标签过滤','工作空间','搜索','设备离线']:['Show tags','Filter tags','workspace','Search','Offline']))assert(tip.includes(word))
  console.log('PASS built-in device and session tags display text labels.')
  const legacyVisible=()=>js("document.body.innerText.includes('Legacy mobile fixture')")
  const badge=type=>js(`!!document.querySelector(':is(.am-avatar,img) + svg[data-device-type="${type}"]')`)
  await until(legacyVisible)
  assert(await badge('phone') && await badge('desktop'))
  await selectChip(['手机端','Phone'])
  await until(async()=>!await legacyVisible())
  assert(await badge('desktop') && !await badge('phone'))
  await selectChip(['手机端','Phone'])
  await until(legacyVisible)
  await trigger()
  await until(()=>js("document.querySelectorAll('.am-tag-chip[aria-pressed=true]').length===0"))
  await selectChip(['手机端','Phone'])
  await until(async()=>!await legacyVisible())
  await selectChip(['手机端','Phone'])
  await until(legacyVisible)
  console.log('PASS avatar before the device icon, legacy mobile filtering in show and exclude modes.')
  const offline=['设备离线','Offline device'],empty=['无会话','No sessions']
  const search=value=>js(`(()=>{const el=document.querySelector('.am-filter-input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  const sessionVisible=()=>js("Array.from(document.querySelectorAll('.am-tree-row')).some(row=>row.textContent.includes('Shared workspace test'))")
  await search('no matching workspace session')
  await until(async()=>!await sessionVisible() && await badge('desktop'))
  await selectChip(empty)
  await until(async()=>!await badge('desktop'))
  assert(await legacyVisible())
  await search('Shared workspace test')
  await until(async()=>await sessionVisible() && await badge('desktop'))
  await search('')
  await until(sessionVisible)
  await selectChip(offline)
  await until(async()=>!await legacyVisible())
  assert(await js("document.body.innerText.includes('Shared workspace test')"))
  await trigger()
  await until(async()=>(await state()).mode==='show')
  assert(!await legacyVisible())
  await selectChip(offline)
  await until(legacyVisible)
  await selectChip(empty)
  await trigger()
  await until(async()=>(await state()).mode==='filter' && (await state()).blocked.length===0)
  console.log('PASS offline device filtering is independent of empty online nodes in both tag modes.')
  const linked=['已关联','Linked'], unlinked=['未关联','Unlinked']
  await selectChip(linked)
  await until(sessionVisible)
  await selectChip(unlinked)
  await until(async()=>!await sessionVisible())
  await trigger()
  await until(async()=>(await state()).mode==='show')
  assert(!await sessionVisible())
  await selectChip(unlinked)
  await until(sessionVisible)
  await selectChip(linked)
  await trigger()
  await until(async()=>(await state()).mode==='filter' && (await state()).blocked.length===0)
  console.log('PASS linked and unlinked session tags in show and filter modes.')
  await selectChip(['电脑端','Desktop'])
  await until(()=>js("!document.body.innerText.includes('Shared workspace test')"))
  await selectChip(['电脑端','Desktop'])
  await until(()=>js("document.body.innerText.includes('Shared workspace test')"))
  assert.equal(await customNames(),0)
  await menu(['新增标签','Add tag'])
  // A plain HTTP LAN origin only provides the older Web Crypto methods.
  await js("Object.defineProperty(crypto,'randomUUID',{value:undefined,configurable:true})")
  try{
    await submitName('验收Tag')
    await until(()=>js("!!document.querySelector('.am-tag-chip[title=验收Tag]')"))
  }finally{await js("delete crypto.randomUUID")}
  assert.equal((await state()).mode,'filter')
  assert.deepEqual((await state()).assigned,{})
  await trigger()
  await until(async()=>(await state()).mode==='show' && await customNames()===1)
  await selectChip(['验收Tag'])
  await until(()=>js("document.querySelector('.am-tag-chip[title=验收Tag]')?.getAttribute('aria-pressed')==='false'"))
  await selectChip(['验收Tag'])
  await menu(['新增标签','Add tag'])
  const beforeDuplicate=await state()
  await submitName('  验收tag  ')
  await until(duplicateAlert)
  assert.deepEqual(await state(),beforeDuplicate)
  await submitName('待分配')
  await until(async()=>await customNames()===2)
  await js("document.querySelector('.am-row-tags summary').click();document.querySelector('.am-row-tags input').click()")
  await trigger()
  await until(async()=>await customNames()===2)
  await menu(['编辑标签','Edit tags'])
  assert.deepEqual(await builtinLabels(),expected)
  await selectChip(['隐藏 · 设备在线','Hide · Online device'])
  await selectChip(['隐藏 · 未关联','Hide · Unlinked'])
  await js(`(()=>{const sections=[...document.querySelectorAll('.am-tag-board section > strong')],dataTransfer=new DataTransfer();
    sections[0].dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer}));sections[1].dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer}))})()`)
  await until(async()=>(await state())?.groups[0]==='session')
  const snapshot=await state()
  assert(snapshot.hidden.includes('online') && snapshot.hidden.includes('unlinked') && Object.values(snapshot.assigned).some(ids=>ids.includes(snapshot.custom[0].id)))
  const dir=await mkdtemp(join(tmpdir(),'dsh-tag-download-'))
  try{
    await run('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dir})
    await menu(['导出标签','Export tags'])
    const downloaded=await until(async()=>JSON.parse(await readFile(join(dir,'workspace-tags.json'),'utf8')))
    assert.deepEqual(downloaded,snapshot)
    await menu(['编辑标签','Edit tags'])
    await selectChip(['删除 · 验收Tag','Delete · 验收Tag'])
    await selectChip(['删除 · 待分配','Delete · 待分配'])
    await until(async()=>(await state()).custom.length===0)
    assert.equal(await js("Array.from(document.querySelectorAll('.am-tag-board section > strong')).some(h=>['自定义标签','Custom tags'].includes(h.textContent))"),false)
    await importConfig(downloaded)
    await until(async()=>JSON.stringify(await state())===JSON.stringify(snapshot))
    await until(async()=>await customNames()===2)
    const legacy=structuredClone(downloaded)
    legacy.blocked.push('content','empty-workspace')
    legacy.order.device=['empty-workspace','content','empty','online']
    await importConfig(legacy)
    await until(async()=>(await state()).blocked.includes('empty'))
    assert.deepEqual(await state(),{...snapshot,blocked:[...snapshot.blocked,'empty'],order:{...snapshot.order,device:['empty','online']}})
    await importConfig(downloaded)
    await until(async()=>JSON.stringify(await state())===JSON.stringify(snapshot))
    const conflicting=structuredClone(downloaded)
    conflicting.custom[1].label=' 验收TAG '
    await importConfig(conflicting)
    await until(duplicateAlert)
    assert.deepEqual(await state(),snapshot)
    assert.equal(await customNames(),2)
  }finally{await rm(dir,{recursive:true,force:true})}
  console.log('PASS unassigned custom tags visible in both modes, duplicate creation and import rejected, empty group removed.')
  console.log('PASS workspace tag modes, device filter, session assignment, hiding, group drag, deletion and JSON download/restore in Chrome.')
}
