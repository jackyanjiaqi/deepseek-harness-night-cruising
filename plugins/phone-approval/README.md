# dsh-phone-approval

把一个 **dsh 阻塞式审批**转发到已配对的手机，并把手机上的「同意 / 拒绝」通过**同一条浏览器结算路径**应用回 dsh —— 效果与在桌面点击审批按钮一致（`PendingApproval.answer()`），不加自动同意、不加等待超时、不改 dsh 上游源码。

- 方案与事实依据：[`night-cruising-apps/docs/daily/20261129/v2/research/04-弹窗劫持与通知通道调研.md`](../../../../../night-cruising-apps/docs/daily/20261129/v2/research/04-弹窗劫持与通知通道调研.md)

## 命名与独立性（rc.7：rc.6 家族改名已回滚）

- 包名 / 展示名：**`dsh-phone-approval`**；cordis bundle row `id: phone-approval`；Host 插件名 `phone-approval`。
- **本插件是独立插件**：不 import/不依赖 account-mesh 的数据面（account-mesh 负责账号/发现/P2P/保险柜；本插件只挂 `approval/request` observer + 自己的手机 HTTP 通道）。关闭/卸载 account-mesh 后，手机审批通道仍可独立工作（health/pair/state/wait/decision/ack 全部由本插件路由提供；见 `night-cruising-apps/scripts/v2/dsh-acceptance/account-mesh-toggle.sh` 与证据 task55）。
- **兼容性（改名不改协议）**：`dataDir` 默认仍 `$DSH_HOME/phone-approval`（已配对手机保留 peers.json，无需重配）；HTTP 路由 `/pa/v1/*`、`/phone-approval/api/*` 不变 → 手机 APK 无需更新；设置页 slot id / locale 命名空间仍是 `phone-approval`。
- rc.6 曾把包名/bundle id 改为 `dsh-account-mesh-phone-approval`；用户决定「不重新命名，改为关闭 account-mesh 实测独立性」，故 rc.7 **回滚命名**（桌面 profile 已用 `phone-approval-rename.sh --rollback` 还原）。

## 结构

| 半边 | 文件 | 职责 |
|---|---|---|
| Host | `index.js` | root `ctx.on('approval/request', …, { prepend:true })` 观察者：入 relay 后**立即 `next()`**（桌面行为不变）；`next()` 结算时撤手机通知 |
| Host | `src/relay.js` | 无传输依赖、无计时器的状态机：pending / decision / ack、cursor、防重放（一 relay 一决定）、无自动放行路径 |
| Host | `src/pairing.js` | 6 位配对码 → 存 Ed25519 公钥；请求签名校验（时间窗 + 一次性 nonce + 设备撤销），fail-closed |
| Host | `src/phone-server.js` | 插件自有 HTTP 监听（**可同时绑 LAN+Tailscale 多个具体 IPv4，同一端口，绝不 wildcard**），`/pa/v1/*`：health/pair/state/decision/ping |
| Host | `src/bridge-routes.js` | 浏览器 bridge，挂在 dsh webServer `/phone-approval` 下（同源 + 既有 connection trust） |
| Client | `client.js` | 手写模块 bundle：`shell.overlay` 隐形组件，`props.useSessionStatus` 拿 pending，轮询 bridge，duck-typing 调 `answer()` |
| 自测 | `spike/p0-phone-approval.mjs` | 纯 Node 跑通全闭环 + 伪造/重放/撤销/桌面先答/无自动放行（61/61 PASS） |

## 端到端流程

```
工具 pipeline → ApprovalService → waterfall approval/request
  ├─ prepend 观察者：relay.observe() → 手机 /pa/v1/state 轮询看到 pending → 手机通知
  ├─ next() → api-remotes → 浏览器 ui-approval 渲染桌面弹窗（原样）
手机 POST /pa/v1/decision（Ed25519 签名）→ relay 入队
  → 浏览器 client.js 轮询 /phone-approval/api/state 拿到 decision
  → 找到 Live PendingApproval → answer('allowed-once'|'rejected')
  → 与桌面点击同一 settle 路径 → ApprovalService 拿到同一 outcome → approval/decided 审计不变
  → client.js POST /api/settled → 手机收到 ack（applied / stale / settled-desktop）→ 撤销通知
桌面先答：观察者 next() 结算 → relay 删 entry + 手机 ack 'settled-desktop'（手机端撤通知）
```

## 安全默认

- 手机通道**默认只在存在 Tailscale(CGNAT)/私有 IPv4 时启用**；只绑具体地址，不绑 `0.0.0.0`；不碰 dsh webServer / 浏览器 cookie / account-mesh data plane。
- 所有手机请求（配对除外）用设备 Ed25519 私钥签名；Host 只认 `peers.json` 里的公钥；重放 nonce、时间窗超限、未配对、已撤销全部 401 fail-closed。
- 可提交的决定只有 `allowed-once | rejected | cancelled`；没有「始终允许」；relay 永远不会自己产生 outcome。
- 配对码 6 位、一次性（配置固定码用于受控部署）；`pairCode` 在插件日志与桌面 bridge `/api/state.pairing.code` 暴露给 owner。
- **无审批等待计时器**：请求 pending 直到桌面或手机作答、或调用方取消；不设模型请求超时/门控（仓库 AGENTS 约束）。认证用的时间窗/nonce TTL 只影响"请求新鲜度"，不结算任何审批。

## 手机端接入

见 `night-cruising-apps/docs/daily/20261129/v2/p3-patch/手机端接入说明.md`（HTTP 契约、签名 canonical 字符串、配对/轮询/决定代码片段、Flutter/Tauri 通知映射）。

## 配置（profile `cordis.patch.yml`）

```yaml
- id: phone-approval
  config:
    enabled: true          # false = 完全卸载，行为零差异
    phoneHost: 100.64.0.5  # 省略 = 自动（Tailscale 优先，其次私有 IPv4；无可用地址则手机通道禁用）
    phonePort: 47920       # 省略 = 47920；0 = 系统分配
    pairCode: '123456'     # 省略 = 生成并写入插件日志
```


## 验收注入（acceptance-only，默认关闭，生产不可开启）

真实 `approval/request` 需要一次 agent turn（`ApprovalService.request()` 在 turn 之外直接抛错，且必须写 `approval/asked` + `approval/decided` 审计对）。隔离 dsh 验收实例没有 agent/模型会话，所以 P3 端到端验收需要一个**测试专用**注入通道：产生一条合成 pending，让真实的手机通道、真实的 relay 状态机和真实的 `answer(outcome)` 调用契约跑起来。

**双重门禁（fail-closed）**：只有同时满足 `config.acceptanceTest: true` **且** 进程环境变量 `PHONE_APPROVAL_ACCEPTANCE=1` 才会启用；只给 profile 配置无法打开（env 不能由 profile 配置设置），门禁关闭时 `/phone-approval/api/acceptance/*` 一律 404，插件行为与 rc.1 完全一致（有真实 dsh 实例上的负向验证）。

| 路由（owner cookie，`connection.requestRejection` 同源围栏） | 作用 |
|---|---|
| `POST /phone-approval/api/acceptance/approval` | body `{tool, call?, reason?}` → `{relayId, pending, mode, real:false, note}`；`timeoutMs > 0` 被 400 拒绝（仓库禁止审批等待超时） |
| `GET /phone-approval/api/acceptance/result/<relayId>` | `{state, outcome, decidedBy, decisionId, audit, realApprovalAudit:false, realPath[], stubPath[]}` |
| `POST /phone-approval/api/acceptance/reset` | 取消所有未决注入（记录为 `cancelled`，**绝不 allow**） |
| `GET /phone-approval/api/acceptance/state` | 注入器状态（enabled/mode/pending） |

**哪段是真的、哪段是桩（不得混淆）**：

- 真的：relay 状态机（observe/decide/ack/cursor、一 relay 一决定、防重放）、手机通道 `/pa/v1/decision`（Ed25519 签名 + 时间窗 + 一次性 nonce）、owner 围栏、手机 ack 语义、浏览器 client 调用的同一个 `answer(outcome)` duck-typing 契约。
- 桩：pending/interaction 对象是合成的（没有 dsh session、没有 agent turn、没有 `PendingApproval` 实例）；settle 由 Host 侧 acceptance answerer 执行（浏览器 client 明确跳过 `synthetic:true` 条目）；**不写任何 dsh session 的 `approval/asked` / `approval/decided` 审计**。result 的 `audit` 全部标 `synthetic:true`、`realApprovalAudit:false`，并同时返回 `realPath`/`stubPath`。

```sh
# 验收实例（scripts/v2/dsh-acceptance/start.sh 会自动带 config + env 双门禁）
bash scripts/v2/dsh-acceptance/approval-inject.sh   # 真实 dsh 实例上 31 项断言 PASS
cd plugins/phone-approval && npm run test:acceptance  # 纯 Node 单测 33 项 PASS
```

没有自动同意/自动拒绝、没有审批等待计时器：注入的 pending 只在手机 decision 或 owner reset 时结算。

## 真实桌面安装（rc.5）与多地址监听、长轮询

- **面板**：设置页「手机审批通道（审批配对码）」section（client bundle 注册 `settings.section`）：顶部**醒目告警条**「6 位码填到手机 App → 通知审批页配对；地址用 phone.listen / tailnet。此码不是『同账号互联』的设备配对码。」；**审批配对码（phone-approval）** 与 **审批通道地址（phone.listen）** 分开显示、各自复制按钮（复制审批码/复制地址）；显示已配对设备（可撤销）。手机端在 Tauri「通知审批」页填 `http://<地址>:47920` + 6 位审批配对码即可配对。
- **多地址监听（rc.3）**：`config.phoneHosts` 可写数组（也兼容逗号分隔字符串/旧 `phoneHost` 单地址）；插件在**同一 `phonePort` 上为每个地址各起一个 listener**，共享 relay/pairing 状态。`/phone-approval/api/state.phone` 返回 `listen`（主地址）与 `listens`（全部地址）；`/pa/v1/health` 返回 `addresses`。未配置时保持旧行为（Tailscale 优先，单地址）。wildcard（0.0.0.0/::）会被拒绝。
- **真实桌面 profile 安装**（`link:` 依赖，可直接跟随本仓更新）：
  ```sh
  bash night-cruising-apps/scripts/v2/dsh-acceptance/desktop-phone-approval.sh status
  bash night-cruising-apps/scripts/v2/dsh-acceptance/desktop-phone-approval.sh install   # 备份 + 依赖 + bundles + config block + 组合树校验
  bash night-cruising-apps/scripts/v2/dsh-acceptance/desktop-phone-approval.sh rollback  # 还原备份 + 移除 link（然后重启 DSH）
  ```
  install 会在 `~/.dsh/profiles/desktop/.desktop-phone-approval-backups/` 留时间戳备份；`dsh --profile desktop --dump-config` 被 CLI 拒绝（桌面 profile 由 Electron 独占管理），脚本改用「复制 profile 到临时 DSH_HOME 的等价 clone」走同一 loader 校验组合树。
- **生效**：插件只在**完全退出并重开 DeepSeek Harness** 后加载；重启后在 设置 → 手机审批通道 看到配对码与 dial 地址。token/配对码不写日志。
- **网络选择**：手机走 Tailscale 用 `100.103.126.56:47920`；同一 Wi-Fi 用 `192.168.5.2:47920`（两个地址同时监听，无需改配置）。

## 长轮询 `GET /pa/v1/wait`（rc.5，省电后台）

手机前台服务在后台**只维持一条挂起请求**，有新审批/ack 时立即返回，避免 1.5s 轮询的空转耗电。

- **鉴权**：与 `/pa/v1/state` 完全相同的 Ed25519 签名（`x-pa-device/x-pa-ts/x-pa-nonce/x-pa-sig`，canonical 覆盖 `GET\n<pathWithQuery>\n<ts>\n<nonce>\nsha256("")`），nonce 防重放；未配对/被撤销返回 401。
- **参数**：`after=<ack cursor>`（同 `/state` 的 `cursor`，首次可 0；正式接法先 `GET /state?after=<本地 cursor>` 合并一次，再进入 wait 循环）、`timeoutMs`（默认 25000，硬上限 30000；>30000 / ≤0 / 非数字 → 400）。
- **返回**：
  - 有新 pending / 新 ack（或本机的 delivered 水位与 requested `after` 不一致，例如重装/清缓存）→ **200**，body 与 `/state` 同结构（`ok/pending/acks/cursor/serverTime`）；
  - 无变化 → 挂起到超时 → **204**（响应头 `x-pa-cursor: <当前 ack cursor>`、`x-pa-wait: timeout`），手机立即用新 `after` 重开下一条，无需 sleep；
  - 同设备已有挂起请求 → 429 `wait-in-flight`；全局 ≥8 条挂起 → 429 `wait-capacity`；撤销设备会立即以 401 `revoked` 结束其挂起请求。
- **事件驱动**：Relay 在 observe/settle/decide/ack 后唤醒等待者，无扫描定时器；挂起不阻塞广播/审批。
- **能力探测**：`GET /pa/v1/health` 返回 `capabilities: { wait: true, maxWaitMs: 30000, defaultWaitMs: 25000 }`；旧插件（rc.4 及以前）没有 `/pa/v1/wait`（404/405/400），客户端应回退 1.5s `/state` 轮询（Tauri v15 已实现）。
- **兼容性**：`/pa/v1/state`、`/pair*`、`/decision`、bridge 路由均不变；wait 是可选增量，不改变审批语义（仍只有手机 decide → 浏览器桥落盘）。
- **电量建议（手机端）**：后台前台服务只挂 1 条 wait + 系统通知；**WebRTC 后台建议暂停/降频，回前台再重连**；若要一直保 P2P 链路可用低频 ping 兜底，但比 wait 更耗电。wait 204 后立即重开即可维持"低频但通信"。

## 本地自测

```sh
cd plugins/phone-approval
npm run check              # node --check 所有文件
npm test                   # node spike/p0-phone-approval.mjs → 31 PASS
npm run test:acceptance    # node spike/p0-acceptance-injection.mjs → 33 PASS（验收注入单测）
```
