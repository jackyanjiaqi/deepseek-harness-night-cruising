# dsh-phone-approval

把一个 **dsh 阻塞式审批**转发到已配对的手机，并把手机上的「同意 / 拒绝」通过**同一条浏览器结算路径**应用回 dsh —— 效果与在桌面点击审批按钮一致（`PendingApproval.answer()`），不加自动同意、不加等待超时、不改 dsh 上游源码。

- 方案与事实依据：[`night-cruising-apps/docs/daily/20261129/v2/research/04-弹窗劫持与通知通道调研.md`](../../../../../night-cruising-apps/docs/daily/20261129/v2/research/04-弹窗劫持与通知通道调研.md)

## 结构

| 半边 | 文件 | 职责 |
|---|---|---|
| Host | `index.js` | root `ctx.on('approval/request', …, { prepend:true })` 观察者：入 relay 后**立即 `next()`**（桌面行为不变）；`next()` 结算时撤手机通知 |
| Host | `src/relay.js` | 无传输依赖、无计时器的状态机：pending / decision / ack、cursor、防重放（一 relay 一决定）、无自动放行路径 |
| Host | `src/pairing.js` | 6 位配对码 → 存 Ed25519 公钥；请求签名校验（时间窗 + 一次性 nonce + 设备撤销），fail-closed |
| Host | `src/phone-server.js` | 插件自有 HTTP 监听（具体 LAN/Tailscale IPv4，**绝不 wildcard**），`/pa/v1/*`：health/pair/state/decision/ping |
| Host | `src/bridge-routes.js` | 浏览器 bridge，挂在 dsh webServer `/phone-approval` 下（同源 + 既有 connection trust） |
| Client | `client.js` | 手写模块 bundle：`shell.overlay` 隐形组件，`props.useSessionStatus` 拿 pending，轮询 bridge，duck-typing 调 `answer()` |
| 自测 | `spike/p0-phone-approval.mjs` | 纯 Node 跑通全闭环 + 伪造/重放/撤销/桌面先答/无自动放行（31/31 PASS） |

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

## 本地自测

```sh
cd plugins/phone-approval
npm run check              # node --check 所有文件
npm test                   # node spike/p0-phone-approval.mjs → 31 PASS
npm run test:acceptance    # node spike/p0-acceptance-injection.mjs → 33 PASS（验收注入单测）
```
