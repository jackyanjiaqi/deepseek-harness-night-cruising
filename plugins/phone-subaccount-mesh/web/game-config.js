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
function describe(s){
  node('summary').textContent=[s.kind+' · '+value('path')+(s.hint?' 第 '+s.hint+' 行':''),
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
  }
  async function preview(){
    const raw=input()
    const result=await call('plan',{raw})
    if(JSON.stringify(input())!==JSON.stringify(raw))throw Error('入口已变化，请重新检测。')
    if(kindOf(result.summary.kind)!==value('kind'))throw Error('入口类型不匹配，请点击检测入口。')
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
    if(selection.guide){
      const {kind,path,task}=selection;selection=null
      guide(/\.py$/i.test(path)?'python':/\.(?:sh|bash|zsh)$/i.test(path)?'shell':kindOf(kind),path,task);return
    }
    if(!active||loading)return
    const s=selection,actor=owner;selection=null
    if(active.room){el('live-room').scrollIntoView();feedback('result','当前身份已在发布，已保留运行中的房间。');return}
    const same=profiles.filter(p=>p.linked && p.raw.root===s.root && p.raw.path===s.path.slice(s.root.replace(/\/$/,'').length+1) && (p.raw.task||'')===(s.task||''))
    if(same.length===1){
      const unchanged=await load(same[0])
      if(unchanged&&s.start&&actor===owner&&selected===same[0])room.requestSubmit()
    }else{
      reset();set('root',s.root);set('path',s.path);await scan(s.task)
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
  node('scan').onclick=run(()=>scan(value('task')))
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
function guide(kind,path,task){
  if(kind)setGuide(kind)
  function setGuide(k){el('guide-kind').value=k}
  const k=el('guide-kind').value
  const intro={
    npm:'检查 '+(path||'package.json')+' 的 scripts，追踪 '+(task||'dev')+' 及 pre/post 和嵌套 npm run。保留原任务，必要时新增 serve:game。用 npm run serve:game -- --host 127.0.0.1 --port 8101 验证，每层检查 -- 参数实际穿透。',
    script:'检查 '+(path||'server.mjs')+' 的参数解析，用 node server.mjs --host 127.0.0.1 --port 8101 验证。保留现有开发入口。',
    shell:'检查 '+(path||'start.sh')+' 的解释器和位置参数，使用 exec 和 "$@" 原样转交参数及标准输入。请验证 PORT=8101 生效。',
    python:'检查 '+(path||'app.py')+' 的参数约定。用 python3 app.py --host 127.0.0.1 --port 8101 验证，或明确程序的环境变量、参数顺序。',
    static:'请说明构建命令、静态输出目录、首页 '+(path||'index.html')+' 和同目录相对资源清单。使用打包后的本地脚本和样式，不访问网络。'
  }[k]
  el('guide-text').value=['请帮当前游戏项目接入 DSH 子账号签票房间。',intro,
    k==='static'?'静态模式由插件记录最近一次输入和次数（game.last 和 game.count）。':
    '只监听指定的回环地址和端口，冲突时退出。HTTPS 从 --cert 和 --key 读取插件独立的临时证书。不要使用房间私钥。读取 stdin 的一行 JSON {token}，所有请求必须验证 Authorization 的 Bearer 凭据，缺少或错误一律 403。GET /ready 返回 {"ready":true,"protocol":"nc-web/v1"}。只提供游戏首页和清单资源。POST /action 接收 {version,game,input}，无副作用地计算并返回 {game}，状态为简单 JSON 对象。',
    '游戏在隔离页面运行。在真实点击中调用 window.ncGame.play("动作")，监听 nc-state 事件，从 event.detail.game 和 version 渲染。禁止依赖外站、动态加载和直接网络连接。参照子账号插件 examples/star。',
    '请实际验证后列出签票页要填的根目录、入口、任务、参数映射、依赖、就绪路径和资源清单。只改游戏项目，不代我发布或签票。'].join('\n\n')
  el('guide-status').textContent=''
  if(!dialog.open)dialog.showModal()
}
el('guide-kind').onchange=()=>guide()
el('guide-button').onclick=()=>guide(value('kind')==='cards'?'npm':value('kind')||'npm',value('path'),value('task'))
el('guide-close').onclick=()=>dialog.close()
el('guide-copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(el('guide-text').value);el('guide-status').textContent='已复制。'}
  catch{el('guide-text').select();el('guide-status').textContent='请按系统复制快捷键。'}
}
el('guide-insert').onclick=()=>{
  if(parent===window){el('guide-status').textContent='独立页面没有当前会话，请复制后粘贴。';return}
  parent.postMessage({type:'nc-insert-guide',text:el('guide-text').value},location.origin)
}
addEventListener('message',e=>{
  if(e.source!==parent||e.origin!==location.origin||e.data?.type!=='nc-insert-result')return
  if(e.data.ok)dialog.close()
  else el('guide-status').textContent='当前会话输入框不可用，请使用复制。'
})
