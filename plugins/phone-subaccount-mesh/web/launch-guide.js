// Shared by the DSH shell modal and the standalone, copy-only ticket page.
export function guideType({kind,path='',task}){
  if(task==='serve:nc')return 'realtime'
  if(/(^|[\\/])nc-room\.cjs$/i.test(path))return 'native'
  if(/\.py$/i.test(path))return 'python'
  if(/\.(?:sh|bash|zsh)$/i.test(path))return 'shell'
  if(kind==='npm'||kind==='cards'||!kind)return 'npm'
  return kind==='static'?'static':'script'
}

export function guideText(k,{path,task}){
  const intro={
    npm:'检查 package.json 的 scripts，追踪'+(task?'任务 '+task:'合适的启动任务')+'、pre/post 和嵌套 npm run。保留原任务，必要时新增 serve:game。用 npm run serve:game -- --host 127.0.0.1 --port 8101 验证，每层检查 -- 参数实际穿透。',
    script:'先确认所选文件是否为 Node.js 服务入口。若是前端模块，请找到实际服务入口或新增独立启动脚本，保留原开发方式。检查 --host 和 --port 的参数解析。',
    shell:'检查 Shell 脚本的解释器和位置参数，使用 exec 和 "$@" 原样转交参数及标准输入。请验证 PORT=8101 生效。',
    python:'检查程序入口和参数约定，验证 --host 127.0.0.1 --port 8101 生效，或明确程序的环境变量、参数顺序。',
    static:'请说明构建命令、静态输出目录、首页和同目录相对资源清单。使用打包后的本地脚本和样式，不访问网络。'
  }[k]
  const engine={
    unity:'Unity 项目从 Dedicated Server 构建提取 C# 权威逻辑，按 SDK 指定的步数在主线程推进。核对配套数据目录和运行库。',
    godot:'Godot 项目使用无界面服务构建，核对 PCK 和场景初始化。将 SDK 事件交给主线程处理，避免额外的独立时钟。',
    unreal:'Unreal Engine 从 Server Target 构建接入，核对地图和 Cook 资源。先审查 NetDriver、复制及监听端口，明确唯一权威数据来源。',
    flutter:'Flutter 项目保留界面渲染，将多人规则移至独立 Dart 服务可执行文件。检查平台依赖和进程输入输出。',
    bevy:'Bevy 项目拆出无渲染权威程序，按指定步数调度 ECS，保存可跨进程恢复的实体标识。',
    native:'检查现有引擎的无界面服务构建、线程模型、日志与数据目录。'
  }[k]
  const context=path?'\n所选文件为 '+path:''
  return (engine||k==='realtime')?[
    '请帮当前多人游戏接入 DSH 子账号签票。先阅读 phone-subaccount-mesh/sdk/README.md、ENGINES.md 和 PROTOCOL.md。只改游戏项目，保留原启动方式。'+context,
    engine?engine+' 使用 node <插件目录>/sdk/install.mjs <游戏根目录> --engine。生成 nc-room.json，指向兼容 JSON Lines 的项目内可执行程序。标准输出只写协议，日志另行输出。用 check-engine.mjs 先验证服务。':'Web 项目通过 node <插件目录>/sdk/install.mjs <游戏根目录> 引入运行时，使用 Node 权威游戏钩子。检查 npm run 的 -- 参数穿透。',
    '实现玩家暂离、恢复、服务端输入判定、分玩家视图与存档。保留游戏自己的准备规则。',
    'Web 服务可选 package.json 的 serve:nc 和 ncRoom，独立引擎使用 nc-room.cjs 与 nc-room.json。二阶段文件行选择「房间启动」。Web 玩家用 NCRoom，移除游戏内的登录和地址栏。公开展示页单独发布。不要自行生成密钥、处理门票或另开 WS 端口。原生客户端适配未落地时请明确列出缺口。',
    '房间大厅到结算全程必须能聊天。可挂载 NCRoom.chat.mount()，也可用 snapshot、follow、send 和 markRead 自绘。公共发言与上线、准备、暂离、恢复、离场系统通知同序可见。输入时避免触发游戏按键。权威端只在真实有效操作后通过 interacted(id) 或引擎响应 actions 报告对应席位。官方须准备前和有效操作后各发送不同消息并收到回传。',
    'Web 游戏需随容器缩放并避免页面滚动。内置聊天室已有全屏工具栏，自绘需用 NCRoom.fullscreen.toggle() 切换并用 onChange 同步按钮。官方需在游戏内分别进入和退出全屏。',
    '验证未持票拒绝、双玩家同步、断线和换线恢复，列出 DSH 填写步骤、邀请官方试玩和审核后签票步骤。不要代我发布、审核或签票。'
  ].join('\n\n'):['请帮当前游戏项目接入 DSH 子账号签票房间。'+context,intro,
    k==='static'?'静态模式由插件记录最近一次输入和次数（game.last 和 game.count）。':
    '只监听指定的回环地址和端口，冲突时退出。HTTPS 从 --cert 和 --key 读取插件独立的临时证书。不要使用房间私钥。读取 stdin 的一行 JSON {token}，所有请求必须验证 Authorization 的 Bearer 凭据，缺少或错误一律 403。GET /ready 返回 {"ready":true,"protocol":"nc-web/v1"}。只提供游戏首页和清单资源。POST /action 接收 {version,game,input}，无副作用地计算并返回 {game}，状态为简单 JSON 对象。',
    '游戏在隔离页面运行。在真实点击中调用 window.ncGame.play("动作")，监听 nc-state 事件，从 event.detail.game 和 version 渲染。禁止依赖外站、动态加载和直接网络连接。参照子账号插件 examples/star。',
    '房主和玩家共用本场权威状态。用 window.ncGame.chat.mount() 接入聊天室，或用同一对象的 snapshot、follow、send 和 markRead 自绘。游戏内持续展示发言和玩家上线、暂离、恢复、离场事件，未接入时宿主聊天测试仅作诊断。',
    '页面随容器缩放，避免页面滚动。内置聊天室已有全屏工具栏，自绘需用 window.ncGame.fullscreen.toggle() 切换并用 onChange 同步按钮。请分别测试进入全屏和退出全屏。',
    '请实际验证后列出签票页要填的根目录、入口、任务、参数映射、依赖、就绪路径和资源清单。只改游戏项目，不代我发布或签票。'].join('\n\n')
}

// The fixed markup contains no user data. Paths and drafts are always written as text.
export function mountGuideEditor(root,choice,notify){
  root.innerHTML=`
    <div class="nc-guide-fields">
      <label>项目类型<select id="guide-kind" data-modal-autofocus><optgroup label="多人实时游戏 SDK">
        <option value="realtime">Web · 实时多人 SDK</option>
        <option value="unity">Unity</option>
        <option value="godot">Godot</option>
        <option value="unreal">Unreal Engine</option>
        <option value="flutter">Flutter / Dart</option>
        <option value="bevy">Bevy</option>
        <option value="native">其他独立引擎</option></optgroup><optgroup label="脚本与网页">
        <option value="npm">npm 前端项目</option>
        <option value="script">Node.js 脚本</option>
        <option value="shell">Shell 脚本</option>
        <option value="static">静态网页</option>
        <option value="python">Python 与其他程序</option></optgroup></select></label>
      <div class="nc-guide-file">所选文件<span></span></div>
    </div>
    <label class="nc-guide-instructions">会话指引 <span>可编辑</span>
      <textarea id="guide-text" spellcheck="false" rows="12"></textarea>
    </label>`
  const file=root.querySelector('.nc-guide-file')
  file.hidden=!choice.path
  if(choice.path){
    file.title=choice.path
    file.querySelector('span').textContent=choice.path.split(/[\\/]/).pop()
  }
  const select=root.querySelector('select'),text=root.querySelector('textarea')
  const drafts=new Map()
  let kind=guideType(choice)
  select.value=kind
  text.value=guideText(kind,choice)
  select.onchange=()=>{
    drafts.set(kind,text.value)
    kind=select.value
    text.value=drafts.get(kind)??guideText(kind,choice)
    text.scrollTop=0
    notify('')
  }
  text.oninput=()=>notify('')
  return {
    get text(){return text.value},
    async copy(){
      if(!text.value.trim())return notify('请先填写指引。')
      try{
        await navigator.clipboard.writeText(text.value)
        notify('已复制指引。')
      }catch{
        text.select()
        notify('指引已选中，请用系统快捷键复制。')
      }
    }
  }
}
