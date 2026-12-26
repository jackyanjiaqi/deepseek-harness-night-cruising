# 子账号签票 SDK · 主播接入指南

如果你在替主播改造已有游戏，先找到**谁决定游戏结果**，再决定从哪里接入。命中、分数、碰撞、回合、胜负在房主的权威模拟中计算。输入设备、渲染器和游戏引擎都可以替换。DSH 与平台处理身份、验票、访问授权和故障换线。

本目录是 0.3.0 开发版。服务端可接 Node 模块或独立进程。玩家端已实现 Web 播放器。原生端口约定、各引擎适配建议和已验证范围见 [协议](PROTOCOL.md)。原生游戏客户端仍需要对应的受信播放器或启动器。

先读 [二阶段入口与各引擎启动方式](ENGINES.md)。本 SDK 和钢潮前线 v4 属于官方子账号签票第三阶段。

## 送审前先核对两份清单

- **游戏作者和接入 Agent** 用 [SDK 能力与 API 清单](API.md)逐项标明接入位置、SDK 代接项、运行阶段和诊断证据。
- **官方验收 Agent** 用 [签票房间验收与打回清单](ACCEPTANCE.md)执行，复制[逐项记录表](ACCEPTANCE.csv)填写结果。任一适用项未接入、在游戏期间无法唤醒或实际无效都应打回。环境阻塞时暂停放行。官方 O 另行核对平台证据并作决定。

## 必接能力 · 房间公共聊天室

**每个接入签票房间的游戏客户端都必须提供聊天室。下面两种展示方式任选一种。** 同一房间的不同客户端可以各选一种，所有人收发同一个公共频道的消息。

| 选择 | 游戏开发者要做什么 | 适用情况 |
| --- | --- | --- |
| A · SDK 内置界面 | 在房间会话上挂载对应平台 SDK 提供的悬浮球或浮动窗。由组件处理消息展示、输入、未读提醒与重连 | 希望直接使用标准聊天室 |
| B · 游戏自绘界面 | 接入 SDK 的房间聊天接口，用游戏自己的样式实现发言、接收、发送结果、未读提醒和连接状态。已有聊天系统可增加「房间」频道 | 希望复用游戏的界面、输入方式和布局 |

从进入签票房间到离开，玩家和房主都能随时看发言、打开聊天。即使尚未按下「开始」或「准备」，聊天室也应可用。切换场景、全屏和结算都不能遮住入口。收起后仍要提示新消息。游戏自己的队伍频道、私聊可并存，不能代替房间公共频道。

**启动后自动选择测试入口。** SDK 根据内置组件挂载或游戏侧 `chat.follow` 订阅识别接入方式。两者都未接入时，DSH 在本场游戏旁显示「聊天测试」，供房主验证消息往返。已接入时直接用游戏里的聊天室测试，DSH 不重复提供按钮。无需预先发言。宿主测试通过只说明房间通信正常，三期仍须完成游戏内接入与官方验签。详见[启动探测](PROTOCOL.md#启动探测与聊天测试入口)。

**聊天室也是房间日志。** 两种界面都要展示公共发言和房间服务生成的上线、掉线暂离、原席恢复、正式离场等通知。系统通知与玩家发言在视觉上应能区分。即使玩家从未发言，房主也能在「聊天室历史」查到他的上线和下线。记录由房间服务生成，游戏无需自行推断在线状态或另建日志服务。

房主可授权监控 Agent [读取历史并跟踪后续事件](PROTOCOL.md#agent-监控与验收)。自绘客户端只接收本场允许公开的内容。房主归档及其查询权限不交给游戏。详见[聊天室日志与房主历史](PROTOCOL.md#聊天室日志与房主历史)。

**当前实现与前提。** Web 端使用匹配的签票插件、账号中心和已执行 028、029 迁移的数据库。三期实时游戏在发布配置的 `ncRoom.chat` 或 `nc-room.json` 的 `chat` 里选择 `{"mode":"builtin","presentation":"bubble"}` 或 `{"mode":"custom"}`。内置模式在页面就绪时挂载，也可以在游戏入口调用下面的第一种写法。独立进程只处理权威状态，聊天由受信宿主与 Web 客户端传递。

```js
// 方案 A，挂载一次，返回的句柄能 open、collapse、dispose
const panel = NCRoom.chat.mount({presentation: 'bubble'})
```

```js
// 方案 B，参见 demo/index.html。view 是游戏自己的 UI，使用文本节点展示昵称与正文。
const chat = NCRoom.chat
const state = chat.snapshot()
state.events.forEach(e => view.append(e))
const stop = chat.follow({after: state.cursor}, e => {
  if (e.type === 'chat.message') view.message(e.actor.displayName, e.data.text, e.eventId)
  else view.notice(e.type, e.data.member?.displayName, e.eventId)
}, status => view.status(status))
view.onRead(() => chat.markRead({through: chat.snapshot().cursor}))
view.onSend(async draft => {
  // 重试沿用本条草稿的 id，编辑正文时换新 id。收到广播后按 eventId 合并。
  try { view.confirm(await chat.send({clientMessageId: draft.id, text: draft.text})) }
  catch (err) { view.unconfirmed(err.code) }
})
view.onExitRoom(stop)
```

在游戏启动时接入，切换场景不要中断订阅。`member.online`、`member.ready`、`member.suspended`、`member.resumed`、`member.left` 分别展示上线、已准备、掉线暂离、原席恢复、正式离场。房间换线和恢复也作为系统通知。不要从消息正文猜测系统身份。二期 `nc-web/v1` 可直接用 `window.ncGame.chat`，参见 `examples/star/play/star.js`。二期无需安装实时游戏 SDK。

第一次试用可直接在 DSH 工作区右键 [nc-room.cjs](nc-room.cjs) 选择「房间启动」。随包的[灯塔接力示例](ENGINES.md#用随包示例验证独立进程)带有完整清单、独立引擎进程和试玩页面，免安装、无需 npm。接入自己的游戏时，安装器仅复制运行库和所选启动器，项目清单和游戏内容由开发者维护。

## 必接能力 · Web 游戏全屏

全屏填满当前宿主窗口或手机可用视口。窗口和设备方向变化时，游戏根节点应跟随父容器，用 `ResizeObserver` 更新画布分辨率。不要另开窗口、跳转到游戏地址或调用浏览器原生全屏替代本接口。让游戏本身保持单屏，消息列表可独立滚动。

内置聊天室展开后，工具栏已有「全屏」「退出全屏」。自绘聊天室必须放置可见的双向切换按钮。二期页面用 `window.ncGame.fullscreen`，三期 Web 适配器使用同一桥接对象。

```js
const display = window.NCRoom.fullscreen
const button = document.querySelector('#screen')
const unsubscribe = display.onChange(active => {
  button.textContent = active ? '退出全屏' : '全屏'
  button.setAttribute('aria-pressed', String(active))
})
button.onclick = async () => {
  try { await display.toggle() }
  catch { view.notice('请在房间连接正常后重试全屏切换') }
}
// 真正离开游戏时调用 unsubscribe()
```

`active` 是宿主已确认的状态。`enter()`、`exit()`、`toggle()` 在真实按钮事件中调用，返回 Promise，成功时得到实际状态。`onChange` 注册时立即回调。切换尚未完成时不要重复提交。外层紧急退出、Esc、手机返回和掉线也会同步状态。进入和退出均不重启游戏、不重复核销、不传递新凭据。

**官方验签**　使用 O 的审核票进入新发布的 Web 房间。通过游戏内的工具栏进入全屏，缩放窗口，仍能聊天。再通过同一游戏工具栏退出，等待「全屏验签通过」。只进入、用宿主退出、改 CSS 或只从 B 端操作均无法完成此项。三期还须完成两次聊天验签和一次有效游戏操作。详见[全屏协议](PROTOCOL.md#web-全屏与访问控制)。

## 1. 选择接法

| 现有项目 | 改造位置 | 运行时 |
| --- | --- | --- |
| 已有 Node 多人服 | 保留数值、规则和地图，把连接事件与游戏生命周期拆开 | `host.cjs` |
| 独立服务端或引擎无界面构建 | 给权威进程增加 JSON Lines 命令循环，或者在引擎外加一层本机桥接 | `host.cjs` 和 `engine.cjs` |
| 只有本地单机逻辑 | 先把可同步规则抽到房主端，再定义输入与各玩家可见的状态 | 选上述一种服务端 |
| Web 游戏界面 | 加载 `vendor/player.js`，替换手工输房间地址、用户名、登录及 WS 重试 | `window.NCRoom` |

公开宣传页可以单独以 HTTP(S) 发布，链接至平台账号中心。仅公开明确允许查看的内容。不要把根目录、玩家包、后台接口、存档、设备私钥或账号令牌放进静态站点。原生包可以另行安装，知道地址或拿到包都不能代替验票。

## 2. 安装和声明构建

使用 Node 22.19 或更高版本。将下列命令的路径换成真实路径。安装器将运行时放入游戏目录下的 `vendor`。`--engine` 还会在游戏根目录放入 `nc-room.cjs`，发现不同内容会停下，不覆盖现有文件。

```sh
node "$SDK/install.mjs" "$GAME"
# 独立服务进程改用以下命令
node "$SDK/install.mjs" "$GAME" --engine
```

独立进程可直接在 `nc-room.cjs` 旁配置 [nc-room.json](ENGINES.md)，从文件行选择「房间启动」，无需 npm。以下介绍另一条 Web 示例路径。保留原来入口，在游戏根目录 `package.json` 合并这些字段。`resources` 仅列出允许交给玩家的静态资源。`sources` 列出影响裁定的脚本、规则、数据、依赖及可执行文件，用于计算构建摘要，不能把密钥放入清单。

```json
{
  "scripts": { "serve:nc": "node server/room.cjs" },
  "ncRoom": {
    "protocol": "nc-realtime/v1",
    "task": "serve:nc",
    "page": "index.html",
    "resources": ["vendor/player.js", "play.js", "game.css"],
    "sources": ["server/room.cjs", "server/match.cjs", "vendor/host.cjs"]
  }
}
```

将实际用到的资源打包成可以离线加载的脚本、样式和图片。当前 Web 打包器使用资源白名单，不支持任意网络请求、运行时下载或通用引擎的 WASM 资源。独立引擎服务另把 `vendor/engine.cjs`、引擎程序及运行数据写进 `sources`。

```js
// server/room.cjs
const {serve}=require('../vendor/host.cjs')
serve(require('./match.cjs')).catch(error=>{
  console.error(error.message)
  process.exitCode=1
})
```

`serve:nc` 由插件通过 npm 启动。插件负责 `--host`、`--port`、参数穿透和一次性本机授权。不要把本机服务令牌传给浏览器或引擎进程，也不要把控制台的预览地址当成玩家入口。直接执行这个任务会因缺少 DSH 启动参数或凭据而失败。

## 3. 写权威游戏钩子

下面的例子只演示左右移动。玩家只能提交方向，房主服务决定移动速度、时间和最终坐标。游戏自行决定大厅、分局、角色权限和进度管理。同一活动共用一个权威服务和一份进度，SDK 不应在房主打开游戏时再次调用 `create`。房主参与时引擎使用 `owner` 标识，不产生官方或玩家的入场证据。

```js
// server/match.cjs
module.exports={
  capacity:8, stepHz:30,
  create(saved){
    const positions=saved?.positions ?? new Map()
    const directions=new Map(), moved=new Set()
    return {
      ready(id){ if(!positions.has(id)) positions.set(id,0) },
      suspend(id){ directions.delete(id) },
      input(id,sample){
        const d=sample?.direction
        directions.set(id,d===1||d===-1?d:0)
      },
      step(dt){
        for(const [id,d] of directions){
          positions.set(id,positions.get(id)+d*dt*4)
          if(d) moved.add(id)
        }
      },
      interacted(id){ return moved.delete(id) },
      view(id){ return {x:positions.get(id)} },
      save(){ return {positions} }
    }
  }
}
```

- `join(id,name,resume)` 在上线与回到原座时触发。用 SDK 的座位标识作为游戏角色键。昵称可能相同，玩家输入里的身份字段不可信。
- `ready(id,name)` 只执行首次准备。多人到齐、队伍、选角及再来一局都由游戏定义。无需准备的游戏可设 `autoReady:true`，但官方审核仍需产生平台认可的真实交互。当前建议保留一个“进入游戏”按钮供签名验证。
- `input(id,sample)` 取得最新输入样本。空值表示松开操作。此接口适用于方向与按键状态，不能保证每一次瞬时按键都到达。涉及扣费、交易或物品消费的操作不能靠连续采样实现。
- `step(dt)` 使用固定秒数。可在 `snapshot()` 计算共享数据，再由 `view(id,common)` 逐人裁剪。不要把其他玩家的隐藏信息交给客户端过滤。
- `suspend(id)` 要停移动、停射击、释放操作，不删除角色。`save()` 保存完整权威状态，包括恢复必需的时钟、计分、物体、随机数状态和资源。不要写入控制器、连接和进程句柄。

## 4. 绑定 Web 玩家界面

在页面中按顺序加载 `vendor/player.js`、游戏脚本。页面中加入 `#ready`、`#status`、`#players`、`#x`。下面的示例用方向键移动。玩家资料来自通过验证的座位。真实项目应在暂离时保留最后一帧并停止本地预测。

```js
const room=window.NCRoom
const el=id=>document.getElementById(id)
let direction=0
room.on('status',phase=>{
  el('ready').disabled=!['connected','retry-ready'].includes(phase)
  el('status').textContent=phase==='reconnecting'?'正在重连，已暂停操作':phase
  if(phase!=='playing')direction=0
})
room.on('players',list=>{
  el('players').replaceChildren(...list.map(p=>{
    const row=document.createElement('div')
    if(p.avatar){
      const face=document.createElement('img')
      face.width=face.height=28
      face.src=p.avatar
      row.append(face)
    }
    row.append(p.name,p.me?'（我）':'',p.online?' 在线':' 暂离')
    return row
  }))
})
el('ready').onclick=()=>room.ready()
room.on('state',({view})=>{el('x').textContent=view.x.toFixed(2)})
addEventListener('keydown',e=>{direction=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0})
addEventListener('keyup',()=>{direction=0})
addEventListener('blur',()=>{direction=0})
setInterval(()=>room.input({direction}),50)
```

## 5. 从启动到正式签票

1. 在 DSH「子账号签票」选对房主身份。需要让 Agent 修改游戏时，打开「启动指南 → 多人实时游戏 SDK」，把说明填入当前会话输入框。检查内容后由你发送。
2. Web 选择「npm 任务」，填项目根目录和 `package.json`，点「检测入口」，选 `serve:nc`。独立服务可选「本机脚本」，入口填 `nc-room.cjs`，点「检测入口」。确认自动识别首页、资源、源文件、`HTTP · 仅回环` 与 `ready`。本机端口留给插件管理的进程，房间对外使用独立 HTTPS 地址。
3. 点「预览配置」，检查实际命令及 `--` 穿透。点「验证启动」检查端口、就绪、清单和未授权访问拒绝。验证结束后测试进程会退出。
4. 填入房间 ID 和配置名称，核对对外地址，点「保存并发布」。房主从本场查看游戏并按角色权限参与。面板切换不能另开实例或清空进度。旧版本若只能进入另一个试玩局，记录为未满足同场要求。
5. SDK 房间自动关联本场，核对房间 ID 和签发身份后，选择「定向预验邀请」发给官方账号。官方按现行流程接受、领票、绑定、进入、实际操作并审核。若审核被拒，先修正原因，并使用相应构建重新走审核。
6. 审核通过后，按同一正式部署签发布告板免费票。玩家在自己的设备领取、绑定、持票进入。请让另一名玩家验证双向同步。保留平台对不同发放方式的原有规则。

## 6. 交付给主播之前

记录每个客户端选用的聊天方式和实际验证结果。请官方审核员以本人的持票身份在正式房间发送一条临时测试消息，确认自己和房主都收到房间服务返回的同一条消息。进入对局后再发一条不同的消息。没有开始页的游戏可在两个不同的运行时点测试。仅看到本地气泡不能判定验签通过。游戏有效操作由 Node 玩法的 `interacted(id)` 或独立引擎 `advance` 返回的 `actions: [id]` 确认。只准备、重复发同一句或由 B 操作均不能替代 O 的第二次验签。

验证游客直连被拒、两席独立控制、头像缺省、断线清空按键、恢复旧角色、原活动故障换线、旧设备失权、损坏存档拒绝恢复。核对房主和持票者在同一活动中看到相同的已提交变化，房主不能代替官方产生审核证据。将结果和未测环境交代清楚。未获授权不要替主播开放公网、发票、审核或修改已发布活动。
