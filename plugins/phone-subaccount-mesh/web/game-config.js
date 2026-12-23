import {mountGuideEditor} from './launch-guide.js'
import {el,feedback} from './panel.js'
const node=k=>el('game-'+k),value=k=>node(k).value.trim()
const lines=k=>value(k).split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
const set=(k,v)=>{node(k).value=v??''}
const room=el('open-room'),controls=room.elements
const fields=['host','port','cert','key']
for(const [i,name] of fields.entries()){
  const row=document.createElement('label')
  row.className='mapping-row'
  row.textContent=['回环地址','端口','服务证书','服务私钥'][i]
  const mode=document.createElement('select')
  mode.id='game-mode-'+name
  for(const [id,label] of Object.entries({flag:'命名参数',equals:'等号参数',env:'环境变量',position:'位置参数',json:'临时 JSON'}))mode.add(new Option(label,id))
  const target=document.createElement('input'),order=document.createElement('input')
  target.id='game-target-'+name;order.id='game-order-'+name;order.type='number';order.min='1';order.title='参数顺序'
  mode.onchange=()=>{
    target.disabled=mode.value==='position'
    target.value=mode.value==='env'?(['cert','key'].includes(name)?'TLS_':'')+name.toUpperCase():mode.value==='json'?name:'--'+name
  }
  row.append(mode,target,order);node('map').append(row)
}
function loadMap(map={}){
  for(const [i,n] of fields.entries()){
    set('mode-'+n,map[n]?.mode||'flag')
    node('mode-'+n).onchange()
    if(map[n]?.target)set('target-'+n,map[n].target)
    set('order-'+n,map[n]?.order||i+1)
  }
}
function render(){
  const kind=value('kind')
  node('config').hidden=!kind||kind==='cards'
  node('npm').hidden=kind!=='npm'
  node('npm-layers').hidden=kind!=='npm'
  node('engine-example').hidden=kind!=='script'
  node('service').hidden=kind==='static'
  node('static').hidden=kind!=='static'
  for(const key of ['cert','key'])node('mode-'+key).parentElement.hidden=!value('tls')
}
function readLayers(){
  if(value('forwarding'))return value('forwarding')
  const modes=Array.from(node('layers').querySelectorAll('select'),s=>s.value)
  return modes.every(v=>v==='auto')?'auto':modes
}
function showLayers(steps=[],saved){
  set('forwarding',saved&&saved!=='auto'&&!Array.isArray(saved)?saved:'')
  node('layers').replaceChildren()
  for(const [i,step] of steps.entries()){
    const row=document.createElement('label')
    row.textContent='第 '+(i+1)+' 层 · '+step.task
    const select=document.createElement('select')
    select.add(new Option(step.hasSeparator?'自动 · 已有 --':'自动 · 补入 --','auto'))
    select.add(new Option('补入一个 --','insert'))
    if(i)select.add(new Option('脚本已有 --','present'))
    select.add(new Option('不经此层传参','none'))
    select.value=Array.isArray(saved)?saved[i]||'auto':'auto'
    select.onchange=()=>set('forwarding','')
    row.append(select);node('layers').append(row)
  }
}
function input(){
  return {root:value('root'),path:value('path'),task:value('kind')==='npm'?value('task'):undefined,
    scriptId:value('script'),assetRoot:value('asset-root'),page:value('page'),resources:lines('resources'),port:value('port'),ready:value('ready'),tls:!!value('tls'),
    map:Object.fromEntries(fields.filter(n=>value('tls')||!['cert','key'].includes(n)).map(n=>[n,{
      mode:value('mode-'+n),target:value('target-'+n),order:Number(value('order-'+n))}])),
    forwarding:readLayers(),args:lines('args'),sources:lines('sources')}
}
function engineFields(engine){
  for(const field of ['tls','page','ready','resources'])node(field).closest('label').hidden=engine
}
function describe(s){
  engineFields(!!s.sdk?.engineCommand)
  if(s.sdk?.engineCommand){
    node('summary').textContent=[
      '独立引擎 · 已读取 nc-room.json'+(s.sdk.capacity?' · '+s.sdk.capacity+' 个席位 · 每秒 '+s.sdk.stepHz+' 步':''),
      '引擎命令 '+JSON.stringify(s.sdk.engineCommand),
      '首页 '+s.sdk.page+' · 资源和本机协议已由 SDK 配置。请核对回环端口，验证启动后填写房间 ID。'
    ].join('\n')
    return
  }
  node('summary').textContent=[s.sdk?'实时多人 SDK · 自动读取资源清单':'',s.kind+' · '+value('path')+(s.hint?' 第 '+s.hint+' 行':''),
    s.fixed?'固定监听，仅允许脚本启动':s.port?'候选端口 '+s.port:'',
    s.envPort?'发现 PORT 环境变量':'',s.manual?'需要手动核对参数穿透':s.count?'转发 '+s.count+' 层 --':'',
    ...(s.steps||[]).flatMap(item=>item.commands)].filter(Boolean).join(' · ')
}
const kindOf=k=>['npm','static'].includes(k)?k:'script'
export function configureGame(api,context){
  let owner,profiles=[],last,selection,active,selected,loading,taskKey
  const taskDrafts=new Map()
  function rememberTask(){
    if(!taskKey)return
    taskDrafts.set(taskKey,{raw:input(),name:value('name'),roomId:controls.roomId.value,origin:controls.origin.value,
      revision:last,description:node('preview').textContent})
  }
  function keyFor(task){return JSON.stringify([owner,value('root'),value('path'),task])}
  async function call(op,body={}){
    const id=owner,reply=await api('game/'+op,{...context(),...body})
    if(owner!==id)throw Error('签发身份已变化，请重新选择入口。')
    return reply
  }
  function reset(){
    engineFields(false)
    taskKey=last=selected=null;showLayers();set('search','')
    node('preview').textContent=node('summary').textContent=''
    node('unlink').hidden=true
    for(const key of ['root','path','name','page','resources','sources','args','asset-root','forwarding','kind','profiles'])set(key,'')
    node('task').replaceChildren();node('script').replaceChildren(new Option('手动配置',''))
    loadMap();set('port','8101');set('ready','ready');set('tls','1');render()
  }
  async function scan(task,savedLayers){
    const raw=input()
    const s=await call('scan',{raw:{...raw,task:undefined}})
    if(raw.path!==value('path')||raw.root!==value('root'))return
    set('kind',kindOf(s.kind))
    const tasks=node('task');set('search','')
    tasks.replaceChildren(new Option('请选择任务',''))
    for(const item of s.tasks){
      const opt=new Option(item.id+' · '+item.command+(item.candidate?'':' · 仅独立启动'),item.id)
      opt.disabled=!item.candidate;tasks.add(opt)
    }
    if(task)set('task',task)
    const detail=value('task')?await call('scan',{raw:input()}):s
    if(!selected){
      if(detail.sdk){
        set('page',detail.sdk.page);set('resources',detail.sdk.resources.join('\n'))
        set('sources',detail.sdk.sources.join('\n'));set('tls','');set('ready','ready');render()
      }
      if(detail.port)set('port',detail.port)
      if(detail.envPort){set('mode-port','env');node('mode-port').onchange()}
    }
    node('script').replaceChildren(new Option(detail.scripts===null?'清单无效 · 手动配置':'手动配置',''),
      ...(detail.scripts||[]).filter(r=>!r.task||r.task===value('task')).map(r=>new Option(r.name,r.id)))
    if(selected?.raw.scriptId)set('script',selected.raw.scriptId)
    taskKey=value('task')?keyFor(value('task')):null
    showLayers(detail.steps,savedLayers??selected?.raw.forwarding)
    node('task').dataset.count=detail.count||1
    describe(detail);render()
    return detail
  }
  async function preview(){
    const raw=input()
    const result=await call('plan',{raw})
    if(JSON.stringify(input())!==JSON.stringify(raw))throw Error('入口已变化，请重新检测。')
    if(kindOf(result.summary.kind)!==value('kind'))throw Error('入口类型不匹配，请点击检测入口。')
    if(result.game.protocol==='nc-realtime/v1'&&raw.tls)throw Error('请点击「检测入口」读取 SDK 的回环 HTTP 配置。房间对外仍使用 HTTPS。')
    describe(result.summary)
    const url=result.preview?(raw.tls?'https':'http')+'://127.0.0.1:'+raw.port+'/'+result.game.page:'静态入口 '+result.game.page
    node('preview').textContent=[url,...(result.preview?[JSON.stringify(result.preview.argv),JSON.stringify(result.preview.env)]:[]),
      '构建 '+result.buildDigest,selected&&result.revision!==selected.revision?'构建或参数已改变，请使用新的房间 ID。':''].filter(Boolean).join('\n')
    last=result.revision
    return {raw,revision:last,name:value('name'),roomId:controls.roomId.value,origin:controls.origin.value}
  }
  async function confirmed(){
    const seen=last,p=await preview()
    if(p.revision!==seen)throw Error('请先核对启动预览和任务内容，再点击一次确认执行。')
    return p
  }
  function showProfiles(items){
    profiles=items
    node('profiles').replaceChildren(new Option('选择配置',''),...items.map(p=>new Option(p.name+' · '+(p.roomId||'草稿')+(p.linked?' · 已关联':''),p.id)))
  }
  async function load(p){
    reset()
    selected=p
    const r=p.raw
    set('profiles',p.id);set('name',p.name);set('root',r.root);set('path',r.path);set('page',r.page);set('asset-root',r.assetRoot)
    set('resources',r.resources.filter(a=>a!==r.page).join('\n'));set('port',r.port||8101);set('ready',r.ready||'ready')
    set('tls',r.tls?'1':'');set('args',r.args?.join('\n'));set('sources',r.sources?.join('\n'))
    loadMap(r.map)
    controls.roomId.value=p.roomId||'';controls.origin.value=p.origin||''
    node('unlink').hidden=!p.linked
    await scan(r.task)
    const plan=await preview()
    return plan.revision===p.revision
  }
  async function consume(){
    if(!selection)return
    if(!active||loading)return
    const s=selection,actor=owner;selection=null
    if(active.room){el('live-room').scrollIntoView();feedback('result','当前身份已在发布，已保留运行中的房间。');return}
    const same=profiles.filter(p=>p.linked && p.raw.root===s.root && p.raw.path===s.path.slice(s.root.replace(/\/$/,'').length+1) && (p.raw.task||'')===(s.task||''))
    if(same.length===1){
      const unchanged=await load(same[0])
      if(unchanged&&s.start&&actor===owner&&selected===same[0])room.requestSubmit()
    }else{
      reset();set('kind',kindOf(s.kind));render()
      set('root',s.root);set('path',s.path)
      const detail=await scan(s.task)
      if(detail?.sdk?.engineCommand)await preview()
      if(same.length)feedback('result','此入口关联多个房间，请选择已保存配置。')
    }
  }
  function run(work){return async()=>{try{await work()}catch(e){feedback('result',e.message,true)}}}
  addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==parent||e.data?.type!=='nc-select-game')return
    selection=e.data.choice
    if(active===null)selection.start=false
    run(consume)()
  })
  node('kind').onchange=()=>{const k=value('kind');reset();set('kind',k);render()}
  node('config').oninput=e=>{
    if(e.target===node('task')||e.target===node('search'))return
    last=null;node('preview').textContent=''
    if(e.target===node('path')||e.target===node('root')){
      engineFields(false)
      taskKey=null
      node('task').replaceChildren()
      node('summary').textContent=''
    }
    render()
  }
  node('search').oninput=()=>{
    const query=value('search').toLowerCase()
    for(const option of node('task').options)option.hidden=!!option.value&&!option.value.toLowerCase().includes(query)
  }
  node('task').onchange=run(async()=>{
    const task=value('task')
    rememberTask()
    last=null;node('preview').textContent=''
    const draft=taskDrafts.get(keyFor(task))
    if(draft){
      const {raw:r}=draft
      for(const k of ['port','page','ready'])set(k,r[k])
      for(const k of ['args','sources','resources'])set(k,r[k].join('\n'))
      set('name',draft.name);set('tls',r.tls?'1':'')
      controls.roomId.value=draft.roomId;controls.origin.value=draft.origin
      loadMap(r.map)
      selected=null;set('profiles','');node('unlink').hidden=true
      await scan(task,r.forwarding)
      loadMap(r.map)
      set('port',r.port)
      if(draft.revision)await preview()
      return
    }
    selected=null;set('profiles','');node('unlink').hidden=true
    for(const k of ['args','forwarding','sources','resources','page'])set(k,'')
    set('port','8101');set('tls','1');set('ready','ready');loadMap()
    await scan(value('task'))
  })
  node('args').addEventListener('paste',event=>{
    const text=event.clipboardData?.getData('text/plain')?.trim()||''
    if(!/^npm\s+run(?:-script)?\s/.test(text))return
    // Only split an unambiguous argv. Keep the original value if quoting needs a shell.
    const match=text.match(/^npm\s+run(?:-script)?\s+([\w:./-]+)\s+--\s+([^|;&$\x60"'\\\n]+)$/)
    if(!match||match[1]!==value('task')){
      feedback('result','请核对当前任务，复杂命令请将应用参数逐项填写。',true);return
    }
    event.preventDefault()
    const argv=match[2].trim().split(/\s+/)
    let delimiters=1
    while(argv[0]==='--' && delimiters<Number(value('forwarding')||node('task').dataset.count||1)){
      argv.shift();delimiters++
    }
    set('args',argv.join('\n'));last=null;node('preview').textContent=''
    feedback('result','已提取应用参数。请核对重复的端口、证书映射和分隔符。')
  })
  node('script').onchange=run(async()=>{
    if(!value('script'))return
    const r=await call('read-manifest',{raw:input()})
    set('args',r.args.join('\n'));set('name',r.name)
    feedback('result','已导入文件参数，请核对映射后预览。')
  })
  node('export').onclick=run(async()=>{
    if(!confirm('在入口同目录新建 .dsh-nc-scripts.json？已有清单不会被覆盖。'))return
    const r=await call('write-manifest',{raw:input(),name:value('name')})
    await scan(value('task'));set('script',r.id);last=null
    feedback('result','项目脚本清单已新建。请重新预览。')
  })
  node('scan').onclick=run(async()=>{
    const detail=await scan(value('task'))
    if(detail?.sdk?.engineCommand){
      await preview()
      feedback('result','已读取引擎清单，请核对启动预览。')
    }
  })
  node('engine-example').onclick=run(async()=>{
    const {engineRoot:root}=await call('example')
    if(!root)throw Error('当前 DSH 仍在运行旧版插件，请右键 sdk/nc-room.cjs 选择「房间启动」，或重启 DSH 后再试。')
    reset();set('kind','script');set('root',root);set('path','nc-room.cjs');set('name','灯塔接力');render()
    await scan();await preview()
    feedback('result','已填入灯塔接力示例，请核对启动预览。')
  })
  node('example').onclick=run(async()=>{
    const {root}=await call('example'),staticPage=value('kind')==='static',npm=value('kind')==='npm'
    reset();set('root',root);set('path',staticPage?'play/index.html':npm?'package.json':'server.mjs')
    set('resources',staticPage?'star.js\nstar.css':'play/star.js\nplay/star.css');set('page','play/index.html');set('name','星图')
    await scan(npm?'serve:game':undefined);await preview()
  })
  node('tls').onchange=render
  node('profiles').onchange=run(()=>value('profiles')?load(profiles.find(p=>p.id===value('profiles'))):reset())
  node('plan').onclick=run(preview)
  node('verify').onclick=run(async()=>{
    const p=await confirmed()
    const r=await call('verify',p)
    feedback('result',(r.port?'回环端口 '+r.port+' · ':'')+r.resources+' 项资源通过验证，试运行已停止。')
  })
  node('save').onclick=run(async()=>{
    const p=await call('save',await preview())
    showProfiles(await call('list').then(r=>r.items));await load(p)
    feedback('result','配置已保存，尚未运行。')
  })
  node('unlink').onclick=run(async()=>{
    await call('unlink',{id:selected.id});showProfiles((await call('list')).items);reset()
    feedback('result','快捷关联已解除。原配置和票据保留。')
  })
  reset()
  return {
    async update(site,a){
      const key=JSON.stringify([site.activeRevision,a?.subId,a?.devicePub,a?.online])
      active=a?.online?a:null
      if(key===owner)return
      owner=key;reset();room.reset();showProfiles([])
      if(!active){if(selection)selection.start=false;return}
      loading=true
      try{showProfiles((await call('list')).items)}finally{if(owner===key)loading=false}
      await consume()
    },
    async prepare(opts,saved){
      if(opts.mode==='move')return {}
      if(!value('kind'))throw Error('请选择游戏来源。')
      if(value('kind')==='cards'){
        if(saved?.deployment.game)throw Error('此房间使用其他游戏，请选择原配置。')
        return {}
      }
      const p=await confirmed()
      if(saved && (!saved.deployment.game||saved.deployment.buildDigest!==(await call('plan',p)).buildDigest))throw Error('原活动的构建不匹配，请选择原配置或新房间 ID。')
      const profile=selected?.revision===p.revision&&selected?.roomId===opts.roomId?selected:await call('save',p)
      return {profileId:profile.id,profileRevision:p.revision}
    },
    changed(){owner=null}
  }
}

const dialog=node('guide')
el('guide-button').onclick=()=>{
  const choice={kind:value('kind'),path:value('path'),task:value('task')}
  if(window!==parent && document.documentElement.classList.contains('ticket-panel')){
    parent.postMessage({type:'nc-open-guide',choice},location.origin)
    return
  }
  const status=message=>{el('guide-status').textContent=message||'复制后粘贴到 DSH 会话输入框。'}
  status('')
  const editor=mountGuideEditor(el('guide-editor'),choice,status)
  el('guide-copy').onclick=()=>editor.copy()
  dialog.showModal()
}
el('guide-close').onclick=()=>dialog.close()
