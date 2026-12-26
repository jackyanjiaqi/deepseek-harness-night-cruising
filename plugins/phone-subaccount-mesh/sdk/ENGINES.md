# 二阶段文件行如何启动第三阶段多人服务

先区分两台设备的动作。房主 B 从 DSH 工作区启动权威服务并发布房间。玩家 C 在受信入口验票后启动本地客户端。运行引擎编辑器、安装包或游戏客户端，都不能替房主完成发布。

## 选择入口

| 工作区文件行 | 右键菜单 | 适用范围 |
| --- | --- | --- |
| 游戏现有的开发脚本或普通可执行程序 | 脚本启动 | 本机调试、构建、检查。没有平台签票上下文 |
| `package.json` | 房间启动 → `serve:nc` | Web 示例和主动选择 npm 封装的其他游戏 |
| `nc-room.cjs` | 房间启动 | 无需 npm 的独立权威进程。当前由 Node 运行 SDK 入口 |
| 项目内任一受支持脚本 | 启动指南 | 选择引擎并编辑提示词，点「填入输入框」，由主播决定是否发送 |

文件行菜单依赖带二阶段文件行能力的宿主、目录插件和子账号插件。菜单不可用时，从「子账号签票 → 游戏来源」选「npm 任务」或「本机脚本」，填工作区和相对路径后点「检测入口」。两条路径都进入同一个发布检查。

**首次启动**会展示要执行的文件、实际参数和清单。房主选择本地端口、房间 ID 与对外 HTTPS 地址，检查「预览配置 → 验证启动 → 保存并发布」。再次从文件行选择房间启动，只有唯一关联、身份一致并且构建和参数未变时才能直接恢复。配置失配、关联多个活动或目录越界都不能静默启动新房间。

## 各客户端的聊天室接入

**每个客户端必须二选一。** 使用该平台 SDK 的内置悬浮球或浮动窗，或者调用相同的房间聊天接口，自行实现界面。前者由 SDK 负责界面行为，后者由游戏负责布局和交互。两者均须通过[公共聊天室验收](PROTOCOL.md#房间公共聊天室)。以下是组件应挂载的位置建议，0.3.0 已提供 Web 组件及自绘接口。以下原生挂载点供适配时参考，尚无随包发布的原生界面库。

| 玩家客户端 | 内置组件建议位置 | 自绘时如何保留会话 |
| --- | --- | --- |
| Web | 受信播放器的全屏容器内，覆盖游戏画面 | 自绘工具栏须调用 `NCRoom.fullscreen.toggle()`，订阅 `onChange` 同步状态。切换视图时不重复订阅 |
| Unity | 跨场景保留的 Canvas | 用常驻对象接收事件，各场景绑定自己的聊天面板 |
| Godot | 独立于关卡的 CanvasLayer | 由 Autoload 持有订阅，场景节点只负责显示 |
| Unreal | 本地玩家的视口浮层 | 由本地玩家子系统持有订阅，切换地图后重新绑定控件 |
| Flutter | 根 Overlay | 在页面路由之外保存会话，当前页面读取房间消息 |
| Bevy | 独立于玩法状态的 UI 层 | 用房间级资源保存消息，切换状态时继续接收事件 |

各引擎由玩家端 SDK 在视图初始化后报告[聊天室接入状态](PROTOCOL.md#启动探测与聊天测试入口)。内置组件挂载或游戏侧自绘订阅完成后使用游戏内聊天室测试。未接入时 DSH 提供「聊天测试」。独立游戏服务进程的就绪信号不能代替客户端接入结果。

接入位置由玩家客户端决定。无界面的房主服务无需渲染组件。进入房间后即可聊天，不能等比赛开局才初始化。离开对局但仍在游戏大厅时保留聊天，离开签票房间时解除订阅。

两种界面都要按房间事件类型分别展示发言与上下线通知。自绘时依据受信来源标记系统通知，不能按昵称或正文前缀判断。游戏场景销毁、引擎暂停和界面收起不影响[房主侧日志与历史查询](PROTOCOL.md#聊天室日志与房主历史)。

## 用随包示例验证独立进程

直接右键本目录的 [nc-room.cjs](nc-room.cjs) 选择「房间启动」。插件从同目录的 [nc-room.json](nc-room.json) 读取 8 个席位、每秒 30 步、引擎命令 `demo/beacon.cjs --nc-stdio`、游戏首页和资源清单。选择「验证启动」前可调整回环端口。仅发布 [灯塔接力页面](demo/index.html) 和 `player.js` 两项玩家资源，服务端脚本和清单都留在房主机。

填写未使用的房间 ID 后保存并发布。同场设计要求房主打开本场，按游戏权限准备入场并点亮下一盏，查看当前活动的权威进度。灯塔使用自绘「海岸电台」，首次发言前确认 DSH 隐藏聊天测试按钮。用「海岸电台」工具栏双向切换全屏，核对准备、点灯和发言不受遮挡。有效点灯后引擎在 `advance` 响应的 `actions` 中返回本次实际完成操作的席位 ID。中断后从原入口重新启动，检查原房间地址。此示例用独立 Node 子进程演示引擎协议，不需要 npm，尚未覆盖各原生引擎构建。

若要单独检查进程，在本目录运行 `node check-engine.mjs ./demo/beacon.cjs --nc-stdio`。脚本需保留可执行权限。示例目录内的 `vendor` 文件只转接到本目录的运行库。给自己的游戏接入时，使用安装器复制实际运行库，并编写游戏自己的清单。直接复制示例清单会引用示例专属程序和页面。

## Web 和钢潮前线 v4

在 `package.json` 声明 `scripts["serve:nc"]` 和 `ncRoom`，参见 [接入指南](README.md)。默认命令示例为 `npm run serve:nc -- --host 127.0.0.1 --port 8101`。DSH 传入启动授权并检查真实进程与回环端口。嵌套 npm 时在预览里逐层核对 `--`。`npm run garden` 只启动公开大厅。浏览器无法用大厅 URL 或房间 IP 取得正式座位。

## Unity、Godot、Unreal、Flutter、Bevy 的共用入口

为房主操作系统提前构建一份权威程序，放进发布工作区。程序已经完成 [JSON Lines 适配](PROTOCOL.md) 时可以直接作为 `engine.executable`。如果程序会往标准输出写日志、默认监听其他端口、使用引擎内建网络复制或自行推进时间，要先加适配层。单靠改文件名或加命令参数无法完成这些改造。

```sh
node "$SDK/install.mjs" "$GAME" --engine
cd "$GAME"
node "$SDK/check-engine.mjs" ./bin/MyGameServer --nc-stdio
```

安装器放入 `nc-room.cjs` 和 `vendor` 下的运行时，不覆盖不同内容的文件。自测命令只在游戏已实现这个参数时使用。下列 `nc-room.json` 示例由游戏项目维护，放在 `nc-room.cjs` 同一目录。可执行文件必须位于该目录之内，不能通过符号链接跳到外部。`executable` 和 `args` 分开写，路径含空格也不需要额外套一层引号。

```json
{
  "protocol": "nc-realtime/v1",
  "engine": {
    "executable": "bin/MyGameServer",
    "args": ["--nc-stdio"],
    "capacity": 16,
    "stepHz": 30
  },
  "page": "play/index.html",
  "resources": ["vendor/player.js", "play/game.js", "play/game.css"],
  "sources": ["data/rules.json"]
}
```

启动链为 `DSH → node nc-room.cjs --host 127.0.0.1 --port 8101 → bin/MyGameServer --nc-stdio`。第一段参数归 SDK。第二段参数归引擎。子进程以项目目录为工作目录，使用匿名管道，标准输入输出只承载协议。引擎不能读到 SDK 的本机服务令牌。该方式无需创建 `package.json`，也不需要 npm 参数分隔符。

DSH 自动计入入口、引擎可执行程序、`nc-room.json`、SDK 服务端库和声明的玩家资源。影响判定的地图、数据、动态库和附属程序需显式列入 `sources`，当前按文件列出。`resources` 只列对玩家可见的内容。当前正式发布仍要求可用的 Web 播放页，不能用空白页或假的准备按钮充当原生试玩。

## 各引擎如何准备这一份程序

下表使用示例文件名，按实际构建替换。`--nc-stdio` 是项目自定义的协议入口。引擎未实现该选项时应删除或换成真实适配程序参数。示例中的独立程序均需由项目构建，并未随 SDK 附送。

| 引擎 | `engine.executable` 与 `args` 示例 | 游戏 Agent 需要完成的工作 |
| --- | --- | --- |
| [Unity Dedicated Server](https://docs.unity.com/en-us/engine/6000.0/manual/platform-specific/dedicated-server/build) | `bin/HarborServer`，`["--nc-stdio"]` | 编译目标平台服务构建。将协议输入放入 C# 主线程队列，按指定步数推进。保留对应数据目录和运行库。把日志转到独立文件 |
| [Godot](https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_dedicated_servers.html) | `bin/HarborGodot`，`["--headless","--","--nc-stdio"]` | 导出服务构建并带上实际 PCK。`--headless` 关闭界面，后续自定义参数交给游戏。启动输出需要隔离。场景和存档准备完再回复 init |
| [Unreal Engine](https://dev.epicgames.com/documentation/en-us/unreal-engine/setting-up-dedicated-servers-in-unreal-engine) | `bin/HarborBridge`，`["--nc-stdio"]` | 适配 Server Target 和 Cook 资源。桥接程序负责引擎进程、日志、状态与退出清理。若仍依赖原有 NetDriver 侦听和复制，需要改造或新增传输适配，不能把原服务直接当作已接通 |
| Flutter / [独立 Dart 服务](https://dart.dev/tools/dart-compile) | `bin/harbor_dart`，`[]` | 将规则从 Flutter 界面分离。纯 Dart 项目可按依赖条件用 `dart compile exe bin/server.dart -o bin/harbor_dart`。由服务循环读取 JSON Lines。Flutter 客户端另接平台原生绑定 |
| [Bevy 无渲染示例](https://github.com/bevyengine/bevy/blob/main/examples/app/headless.rs) | `bin/harbor_bevy`，`["--nc-stdio"]` | 构建独立 Rust 服务，按 SDK 步数执行 ECS 调度。用稳定游戏 ID 存档，把运行期 Entity 映射留在进程内 |

平台适配以房主机器为准。Windows 可执行文件一般是 `.exe`，macOS 要选实际程序文件，Linux 要有执行权限。当前 DSH 的监听检查依赖 `lsof` 和进程组，本机仅在 macOS 做过集成验证。Windows 需要单独落实进程树管理和监听归属检查。

## 哪些操作需要房主

房主选发布身份、程序、房间、对外地址、时段、发放方式和受邀者，并确认签发。程序变更、故障换线、中断直播及异常的站点信任变化需要明确处理。平台自动核对签名、当前会话与设备、票据权限和活动代次。SDK 房间在「签发门票」中自动关联本场。证书指纹及两个摘要收在「部署摘要」中，正常签发不要求抄写或确认这些值。

验收独立引擎时，除了运行 `check-engine.mjs`，还需检查程序声明的真实输入输出、角色恢复、地图和分数、无额外服务监听、退出无残留。各引擎工具链和纯原生播放器需要逐项实测，通用参考进程通过不能代替这些结果。
