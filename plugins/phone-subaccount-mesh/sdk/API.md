# 官方子账号签票 SDK 能力与 API 清单

适用版本 **0.3.0** · 2026-12-24 · 给游戏作者、接入 Agent 和 SDK 维护者。提交房间前按[签票房间 Agent 验收与打回清单](ACCEPTANCE.md)逐项核对。这里定义交付内容和责任边界，实际结果由每次发布单独记录。

**每项 API 都要有结论。** 每个编号是一组可追溯的接口、回调或平台责任，逐项填写[验收记录表](ACCEPTANCE.csv)。遇到多种事件或操作要分开记录。接入方需同时说明由谁接入、在什么场景唤醒、怎样从另一个观察点确认生效。只找到函数名、收到了 Promise、看到配置声明，均不足以通过。

## 一、先确定本游戏采用的路径

| 选择维度 | 采用的路径 | 必查范围 |
| --- | --- | --- |
| 二期简单 Web | 静态页面，或本机动作服务 `nc-web/v1`。星图是示例 | 按适用条件核对 P、W、C、F、L、A。静态页由插件执行动作规则，服务版另验 API-W04。无需安装三期运行库 |
| 三期实时 Web | `nc-realtime/v1`，房主权威服务与受信 Web 播放器 | 按适用条件核对 P、W、R、H、C、F、L、A。独立进程再验 E。钢潮 v4 验真实多人，灯塔只对照自绘与进程接口 |
| 聊天界面 | 每种客户端选内置或自绘。同房不同端可以不同 | 两条路径均验收发、未读、系统事件、焦点、全屏和恢复。内置由组件承担，自绘由游戏承担。未接入时的宿主测试不算通过 |
| 宿主 | NC Desktop 房主、DSH Web 房主、账号中心持票端、手机 Web 容器 | 按申报支持的端逐个记录。WebView 与 iframe 分开验。模拟视口不等于手机真机 |
| 原生引擎 | Unity、Godot、Unreal、Flutter、Bevy 等 | 可用独立权威进程搭配 Web 客户端。原生玩家端的启动器、签名、组件和绑定仍待实现。不能用进程联调结果申报原生全链路通过 |

**必接**要求游戏交付真实调用或实现。**内置代接**要求验证 SDK 或宿主实际执行及效果，游戏不重复实现。**条件**须记录选择依据，只有条件不成立时才可填不适用。**诊断**由受信测试环境单独触发，游戏若声明提供该能力还须验证产品入口。不能用“目前没写”解释不适用。不同路径调用同一底层能力时，每个入口保留自己的测试结果。

## 二、交付物和启动入口

| 编号 | SDK 应提供的内容 | 谁负责和怎样使用 | 对应用例 |
| --- | --- | --- | --- |
| API-P01 | [安装器](install.mjs)、[接入指南](README.md)、[引擎指南](ENGINES.md)、[协议](PROTOCOL.md)、本清单与验收表 | 发布 SDK 时核对实际分发文件。`node install.mjs <游戏目录>` 放置 `vendor/host.cjs` 和 `vendor/player.js`。`--engine` 另加引擎适配器与根目录启动器。已有不同内容不得静默覆盖 | ROOM-001 |
| API-P02 | 游戏声明、入口、参数、资源、构建依赖 | 游戏作者提供。Web 可用工作区文件行或 `package.json` 的指定脚本，核对 `npm run <任务> -- --host … --port …` 实际参数。实时游戏采用 `ncRoom` 或 `nc-room.json`。DSH「房间启动」负责检测、预览、验证、保存并发布 | ROOM-002 |
| API-P03 | [玩家适配器](player.js)、[房主运行库](host.cjs)、[引擎适配器](engine.cjs)、[独立入口](nc-room.cjs) | SDK 按路径交付。房主运行库与引擎代码属于服务端。只把玩家脚本和已审核的页面资源纳入玩家清单。插件的连接管理、验票逻辑和私钥均不复制给游戏 | ROOM-001 |
| API-P04 | [灯塔样例](demo/index.html)、[进程自检](check-engine.mjs)、[示例引擎](example-engine.py) | SDK 提供联调参照。自检覆盖进程协议和恢复。游戏作者仍需提交真实场景清单、可观察的有效操作及每端接入位置 | ROOM-004、ROOM-041 |
| API-P05 | 本机就绪和资源读取 | 发布端传入回环地址、端口、标准输入启动凭据。服务检查 Bearer 后才允许 `GET /ready` 与清单内的 `GET /资源路径`。声明的协议、容量、占用与实际一致。静态路径由插件托管 | ROOM-003 |

## 三、Web 桥与玩家 API

`window.ncGame` 在已授权游戏文档内初始化。`player.js` 在同一文档提供 `window.NCRoom`。宿主和游戏通过受限消息通信。游戏不能直接操作父页面、拿平台令牌或选择未经授权的房间。

| 编号 | 接口 | 适用与有效表现 | 对应用例 |
| --- | --- | --- | --- |
| API-W01 | `window.ncGame` 的初始化 | Web 内置代接。确认本次文档有桥，旧窗口消息无效。公开宣传页没有桥时不能进入受保护的多人模式 | ROOM-012、ROOM-013 |
| API-W02 | `ncGame.subscribe(fn)` 与返回的取消函数 | 适配器和聊天模块代接。正确实例接收控制消息，注销后没有新回调。三期优先用 `NCRoom.on` | ROOM-013 |
| API-W03 | `ncGame.play(input)` | 二期必接。真实点击只提交一次动作，外层带上当前版本。三期的准备动作由 API-R06 转交，游戏无需重复发出 | ROOM-014、ROOM-015 |
| API-W04 | `POST /action` | 二期服务必接。对 `version/game/input` 计算新状态，收到相同输入不得提前产生重复外部副作用。静态模式用插件状态规则。三期该路径由 SDK 处理准备 | ROOM-014 |
| API-W05 | `nc-state` 事件与 `event.detail` | 二期必接，按已确认的 `game/version` 渲染，房主和持票玩家看到同一结果。三期只在使用该桥接事件时检查，实时画面以 API-R03 为准 | ROOM-014 |
| API-W06 | `ncGame.input(sample)` | 三期由 API-R07 代接。只传操作意图，不能决定席位、得分或最终位置 | ROOM-017 |
| API-W07 | `ncGame.requestFull()` | 三期由 API-R08 代接。补齐权威状态，不能改变游戏进度 | ROOM-019 |
| API-R01 | `NCRoom.on('status', fn)` | 实时必接。显示连接、可准备、可重试准备、运行、重连。重连时暂停输入，保留画面并给出状态 | ROOM-015、ROOM-022、ROOM-043 |
| API-R02 | `NCRoom.on('players', fn)` | 实时必接。按不透明席位标识区分本人、同名成员、在线与准备状态。显示昵称，支持头像迟到、为空和更新 | ROOM-010、ROOM-016、ROOM-022 |
| API-R03 | `NCRoom.on('state', fn)` | 实时必接。使用 `self/match/tick/full/view`。首帧重建，增量合并后渲染本人有权看到的视图。切线后的首个完整状态校正旧画面 | ROOM-018、ROOM-022、ROOM-043 |
| API-R04 | `NCRoom.on('latency', fn)` | 玩家链路诊断。核对实际往返毫秒值。声明延迟展示时还要核对 HUD。房主本机视图不要求伪造远端往返 | ROOM-020、ROOM-022 |
| API-R05 | `NCRoom.on` 返回的取消函数 | 每种已订阅事件分别查重与注销。场景切换可复用常驻对象，实例销毁后不得继续驱动新实例 | ROOM-022 |
| API-R06 | `NCRoom.ready()` | 实时 Web 准备入口。真实点击，仅在 `connected` 或 `retry-ready` 生效。游戏可另设大厅或开局规则。准备本身不能充当有效玩法操作 | ROOM-015 |
| API-R07 | `NCRoom.input(sample)` | 实时必接。只在 `playing` 提交输入。聊天时不串键，暂停、断线及失权后旧输入不能继续生效 | ROOM-017 |
| API-R08 | `NCRoom.resync()` | 实时诊断。运行中请求一次全量并观察 `full`，不重复创建角色。另验丢失增量基准时自动补全。自动补全记录不能代替手动 API 检查 | ROOM-019 |
| API-R09 | `NCRoom.verifiedRoomKey()` | 连接诊断。持票端已验证时读取 `publicKeySpki/certHash/epoch/version`，未验证或断线时为空。换线后与新票面一致。房主本机视图可以为空，游戏不可提供替代信任根 | ROOM-021、ROOM-044 |

## 四、公共聊天室与全屏

表中 `chat` 和 `fullscreen` 指二期 `ncGame` 或三期 `NCRoom` 的同名属性。`chat.fullscreen` 也指向同一全屏对象。游戏必须提供完整可用的聊天和双向全屏路径，不能只登记接入方式。

| 编号 | 接口或事件 | 适用与有效表现 | 对应用例 |
| --- | --- | --- | --- |
| API-C01 | `chat.mount({presentation})` | 内置路径直接调用或由 `chat.mode=builtin` 在就绪时代接。`bubble` 与 `window` 按发布配置验证。重复挂载只有一个实例 | ROOM-024、ROOM-025、ROOM-031 |
| API-C02 | `handle.open()` | 内置组件。能唤起房间聊天，打开后输入只用于聊天 | ROOM-024 |
| API-C03 | `handle.collapse()` | 内置组件。收起后恢复玩法操作，入口仍可见，新消息有提醒 | ROOM-024、ROOM-027 |
| API-C04 | `handle.dispose()` | 内置组件销毁。移除视图和监听，重新挂载后每条消息只显示一次 | ROOM-025 |
| API-C05 | `chat.snapshot()` | 自绘初始化或恢复时读 `phase/events/members/cursor/unread`。核对当前房间与遗漏边界。内置路径由组件读取内部状态 | ROOM-026 |
| API-C06 | `chat.follow({after}, onEvent, onStatus)` | 自绘必接。验证存量衔接、实时事件和状态两个回调。内置组件走内部订阅。不能只返回空回调 | ROOM-026、ROOM-031 |
| API-C07 | `follow` 返回的取消函数 | 自绘解绑。确认离房或销毁后不收旧事件，重建视图后不重复消费 | ROOM-026、ROOM-046 |
| API-C08 | `chat.markRead({through})` | 自绘按实际阅读位置确认，更新未读。内置由组件打开时处理。未展示的新事件不能被旧游标清除 | ROOM-027 |
| API-C09 | `chat.send({text, clientMessageId})` | 两种路径均验。显示发送中、确认与失败。按同一标识重试，区分发送收据、本人收到房间广播和已读。不得自填发言身份 | ROOM-028、ROOM-029、ROOM-031、ROOM-050 |
| API-C10 | `chat.getChatIntegration()` | 实例诊断。`none/builtin/custom` 反映未接入、已挂载或已注册自绘订阅。必须再验证 UI 与运行效果 | ROOM-023、ROOM-025 |
| API-C11 | `chat.onChatIntegrationChanged(fn)` 与取消函数 | 诊断。订阅后观察模式实际变化，注销后停止收到变更 | ROOM-023 |
| API-C12 | 宿主 `getChatIntegration()` | DSH 面板读取 `activityId/epoch/launchId/mode` 或空值。`checking` 仅代表初始化。`none` 时显示「聊天测试」，完成接入后隐藏 | ROOM-023 |
| API-C13 | 宿主 `onChatIntegrationChanged(fn)` 与取消函数 | 检查延迟接入、切账号、换房、重开与旧实例迟到通知。宿主与游戏侧同名接口的返回结构不同 | ROOM-023 |
| API-C14 | `chat.message` | 本人、其他玩家和房主收到同一公共消息，按 `eventId` 和序号合并，昵称正文按文本展示 | ROOM-028、ROOM-029、ROOM-030、ROOM-031 |
| API-C15 | `member.online`、`member.ready` | 入场和准备各记一项。准备仅在存在对应动作时触发。未发言的玩家也要出现 | ROOM-030、ROOM-031 |
| API-C16 | `member.suspended`、`member.resumed`、`member.left` | 分别核对暂离、原席恢复、正式离场。旧连接关闭不能覆盖新连接状态 | ROOM-030、ROOM-031、ROOM-043、ROOM-046 |
| API-C17 | `room.migrating`、`room.restored`、缺口提示 | 核对适用的房间通知和补读。`history.gap` 是房主历史记录，玩家端只显示允许公开的状态，不下发内部审计信息 | ROOM-044、ROOM-048 |
| API-F01 | `fullscreen.active` | 读取宿主确认值。不得靠按钮自己的布尔变量推断实际布局 | ROOM-032、ROOM-033、ROOM-034 |
| API-F02 | `fullscreen.enter()` | 独立进入入口。真实点击后填满当前宿主视口，聊天与游戏仍可操作 | ROOM-032、ROOM-051 |
| API-F03 | `fullscreen.exit()` | 独立退出入口。真实点击后恢复布局、输入和进度，保持原连接和座位 | ROOM-032、ROOM-051 |
| API-F04 | `fullscreen.toggle()` | 双向切换入口。进入与退出分别真实点击。内置及灯塔示例走此路径 | ROOM-032、ROOM-051 |
| API-F05 | `fullscreen.onChange(fn)` 与取消函数 | 挂载时立即同步，切换、Esc、外层退出、手机返回或断线时更新按钮。解除后不再回调 | ROOM-032、ROOM-033、ROOM-034、ROOM-043 |

**全屏等价调用**　游戏可选 API-F04 或 API-F02 加 API-F03。未直接使用的公开方法在 SDK 诊断中分别测试，不要求放三套按钮。自绘界面仍须同步状态。宿主退出只用于应急，无法替代 O 从游戏内双向切换。

## 五、房主运行库、权威玩法和独立引擎

Node 玩法实现适配器。独立引擎通过 E 组完成对应语义，由适配器代接 Node 钩子。`?` 表示当前运行库允许省略该钩子，若游戏依赖它或承诺对应功能，仍须提供运行证据。

| 编号 | 接口或字段 | 适用与有效表现 | 对应用例 |
| --- | --- | --- | --- |
| API-H01 | `serve(adapter, root, gameManifest)`、`protocol` | 房主入口。校验启动参数、协议与启动授权后才提供本机服务。房主进入已发布的同一场 | ROOM-003、ROOM-035 |
| API-H02 | `createRoom(adapter, options)`、`room.init` | 运行库创建或恢复权威局并等待初始化。存档缺失、损坏或构建不符时不得假装恢复成功 | ROOM-035、ROOM-039 |
| API-H03 | `room.capacity`、`room.occupied()` | 容量包括已保留席位。区分房主仅观察和实际参战。原席恢复不重复占位 | ROOM-036 |
| API-H04 | `POST /live`、`room.update(players, now)` | 实时批次处理。接受唯一席位，返回 `match/tick/roster/views/actions`。冲突或失败不能发布半批结果 | ROOM-037、ROOM-042 |
| API-H05 | `room.close()`、`game.close?()` | 关闭服务时检查释放进程和资源。暂离单个玩家不得关闭全场 | ROOM-035 |
| API-H06 | `adapter.create(saved)`、`capacity/stepHz/autoReady` | 玩法区分新局与恢复，核对配置和实际推进。声明自动准备时检查真实入场、操作证据与审核顺序，不得跳过聊天要求 | ROOM-035、ROOM-039 |
| API-H07 | `game.init?({match,tick,stepHz,capacity})` | 配置异步初始化时，成功前不得报告可服务。失败不能开空局 | ROOM-035 |
| API-H08 | `game.join?(id,name,resume)` | 初次加入和恢复分别检查。若使用其他钩子维护角色，需证明相同席位只产生一个角色 | ROOM-036、ROOM-043 |
| API-H09 | `game.ready(id,name)` | 首次准备才创建或激活角色。重复准备和网络恢复不重置角色 | ROOM-015 |
| API-H10 | `game.input(id,sample)` | 校验、限幅、清除过期或空输入。以外层席位判定归属 | ROOM-017 |
| API-H11 | `game.step(dt)` | 按固定步长推进。其他玩家在线时可继续，全部已准备玩家离线时停止推进，恢复不追算断线时长 | ROOM-037 |
| API-H12 | `game.suspend(id)` | 暂离释放输入，保留可恢复的权威角色和进度 | ROOM-037、ROOM-043 |
| API-H13 | `game.flush?({match,tick,steps,roster})` | 有批处理或独立进程时，等待本批完成，零步仍处理事件 | ROOM-037、ROOM-042 |
| API-H14 | `game.snapshot?()` | 共享快照只计算本批公共部分，不把私有存档当作公共视图 | ROOM-038 |
| API-H15 | `game.view(id,common)` | 逐席位返回获准视图。未准备者不得提前获得对局控制权 | ROOM-018、ROOM-038 |
| API-H16 | `game.save()` | 在发出结果前持久化可恢复状态。重启后核对局、逻辑步、角色、进度 | ROOM-039 |
| API-H17 | `game.interacted(id)` | 审核必需。只有权威判定接受的本席有效动作才返回真。下一批不能沿用此前动作。准备、聊天、心跳和其他人的操作均不计 | ROOM-040、ROOM-050 |
| API-E01 | `engine({executable,args,capacity,stepHz,…})` | 独立进程路径。按清单通过独立管道启动，参数保持边界，日志不得污染标准输出 | ROOM-041 |
| API-E02 | JSON Lines `init` | `v=1`、`seq` 匹配。新局 `state:null`，恢复传入原局和状态，返回可再次初始化的非空状态 | ROOM-041 |
| API-E03 | JSON Lines `advance` | 核对 `steps/tick/roster/events/inputs`。分别验证 `join/ready/suspend/resume`。一次批次只推进一次，响应 `tick/state/views` 一致 | ROOM-042 |
| API-E04 | `advance.actions` | 只列本批真正操作成功的席位，适配器转交 API-H17。错序、缺视图、进程退出等异常必须暴露，不能误放行 | ROOM-040、ROOM-042、ROOM-050 |

## 六、宿主与平台必须提供的保证

这些能力由 DSH、播放器和平台共同提供。游戏只消费结果。验收 Agent 通过授权的界面、测试夹具和脱敏记录核对，禁止让游戏自行保存令牌、票号、私钥、可复用授权或自行构造官方回执。

| 编号 | 内置流程或接口 | 运行期约束 | 对应用例 |
| --- | --- | --- | --- |
| API-L01 | `/host/rooms/registered`、`open`、`heartbeat`、`close` | 绑定发布账号、设备、房间、活动、部署代次、构建、清单、证书和相应网络。外层连通不能代替内层授权 | ROOM-007、ROOM-044 |
| API-L02 | `/account/tickets/room`、房间 `/hello`、`/account/tickets/room-pass` | 玩家验证最新票面、票期、设备、房间与握手，再由受信端取得入场许可。未授权直访不得拿到受保护资源 | ROOM-007、ROOM-008、ROOM-045 |
| API-L03 | 房间 `/frame`、`/host/rooms/check` | 入场、核销、原席恢复、动作与访问复核。入场提交前失败保留票权，回包丢失先查原席。通过后校验资源清单和每份内容 | ROOM-008、ROOM-009、ROOM-036、ROOM-043 |
| API-L04 | `/account/tickets/preload`、房间 `/preload` | 仅启用预载时。缓存密文，未验票不解密、不占席、不核销 | ROOM-011 |
| API-L05 | `nc-live-v1` DataChannel | 三期受信信令和直接数据通道。单调输入序号、全量与增量、背压恢复、头像与延迟。游戏不另开绕过授权的 WS 或登录入口 | ROOM-018 |
| API-L06 | `/account/room-notices`、`/account/room-updates` 和更新确认 | 原配置恢复与平台批准的故障换线。核对在线、离线、未核销三类票。重新验房后才恢复旧视图和输入 | ROOM-021、ROOM-044 |
| API-L07 | 换绑、退款、撤权、会话失效、`/account/games/leave` | 原设备不得继续控制或取资源。失权终止后清除内容。正式离场和断线分开记账，按票权决定能否返回 | ROOM-010、ROOM-045、ROOM-046 |
| API-L08 | `/host/rooms/owner-action`、房主实时参与通道 | 同一活动、同一权威状态。B 观察不占玩家席位，参与不得代 O 生成证据。旧面板不得控制新身份或代次 | ROOM-005、ROOM-006、ROOM-036 |
| API-L09 | `/official/chat/begin`、`/official/chat/receipt` | 三期新发布。O 本人准备前收到第一次房间回传，真实操作后以不同正文完成第二次。核对房间签名和审核设备回执 | ROOM-040、ROOM-050、ROOM-052 |
| API-L10 | `/official/fullscreen/begin`、`/official/fullscreen/receipt` | 新发布 Web 游戏。核对同一审核票、访问、设备、发布与聊天室模式下的游戏内双向切换 | ROOM-034、ROOM-051、ROOM-052 |
| API-L11 | `/official/reviews` 与审核后的签票入口 | O 对匹配的当前邀请及发布作决定。Agent 检查不通过则退回。现有服务端只核验已实现的审批证据，未自动覆盖本表所有行 | ROOM-052、ROOM-053、ROOM-054 |
| API-L12 | 沙箱与尺寸生命周期 | 新版 NC Desktop 的房主游戏使用独立临时 webview。Web、手机及无专用桥接的宿主使用沙箱 iframe。可伸缩，无容器套叠滚动。关闭、失权、切账号后清理旧实例 | ROOM-007、ROOM-012、ROOM-033、ROOM-045 |
| API-L13 | `/mesh/contacts`、`/host/pretest-offers`、`/account/pretest-offers`、`/orders` 与设备绑定 | B 使用已发布的本场签发定向预验邀请，由受邀 O 在审核端处理联系人关系、领取、绑定和持票进入。活动、代次与构建必须一致，游戏不另做账号登录 | ROOM-006 |
| API-L14 | `/account/issued-tickets`、玩家票夹与我的游戏 | 受信端核对签发、持有、绑定、首次进入、返回和退款。一个账号同房两张票分别对应自己的席位、访问和权限 | ROOM-006、ROOM-010、ROOM-053 |

## 七、房主历史与 Agent 只读接口

| 编号 | 接口 | 验证要求 | 对应用例 |
| --- | --- | --- | --- |
| API-A01 | 房主聊天室历史、授权和撤权 | 同活动持久化发言与被动事件。权限按本次登录、身份、活动和读取范围授予。玩家脚本没有监管接口 | ROOM-028、ROOM-030、ROOM-047、ROOM-048 |
| API-A02 | `room_events_query` | 按活动、时间、席位和类型翻页，核对上界、游标、缺口与正文脱敏 | ROOM-047、ROOM-048 |
| API-A03 | `room_events_follow` | 断点追赶，处理完成后用 `nextCursor` 作为 `after` 确认，验证 `stop:true`、撤权和重读去重 | ROOM-047、ROOM-049 |
| API-A04 | `room_event_context` | 以当前活动中的 `eventId` 读取前后文。跨活动拒绝，正文遵循原权限 | ROOM-047、ROOM-048 |
| API-A05 | `room_presence_get` | 分辨在线、暂离、已离场和数据未知。最后记录不能当作实时在线证明 | ROOM-047、ROOM-049 |

读取事件需要 `room.events.read`，正文另需 `room.chat.read`，成员查询需 `room.presence.read`。监控工具只读，玩家昵称和聊天正文只当数据处理。官方验收 Agent 使用单独的验收记录和评审身份，不能因为拥有监控权限就代替 O 签署审批。

## 八、版本边界

- 当前清单列出对外接入面、关键宿主接口与验收依赖。私有消息封包和内部函数不作为游戏 API。若新增公开方法、事件、参数分支或运行端，须补对应编号、可复现场景、失败判定及证据，不得默认为已覆盖。
- `none` 时 DSH 提供「聊天测试」，仅用于诊断。`builtin/custom` 是接入信号，无法证明当前场景仍然可唤起。旧内置纸牌只作未接入对照，历史审核结果不追溯改判。
- 审核以本次声明的客户端和构建为单位。Web SDK 当前不涵盖整机丢失后的跨主机存档接管，也未交付各原生游戏引擎的玩家 SDK。
