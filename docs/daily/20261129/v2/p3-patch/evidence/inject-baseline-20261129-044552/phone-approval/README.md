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

## 本地自测

```sh
cd plugins/phone-approval
npm run check   # node --check 所有文件
npm test        # node spike/p0-phone-approval.mjs → 31 PASS
```
