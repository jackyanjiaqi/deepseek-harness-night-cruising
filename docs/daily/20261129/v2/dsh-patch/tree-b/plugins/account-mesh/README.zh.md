# dsh-account-mesh

[English](README.md) | 中文

在登录**同一个 DeepSeek 账号**的 DSH 实例之间建立只读互联，通过局域网（物理局域网 + Tailscale tailnet）上经过认证的 WebRTC 数据通道传输。

- **发现**：UDP 组播/广播，加上对 tailnet 对端的单播探测（`tailscale status --json`），因为组播不跨 Tailscale。
- **握手**：p2play-js 风格的房间 / 确定性发起方 / 在同一 UDP socket 上发送带签名的 `offer`/`answer`/`ice` 分片。
- **认证**：数据通道上的 Ed25519 nonce 挑战，绑定本地信任表。
- **信任**：首次接触默认不自动信任。开启 `autoTrustSameAccount` 时，同账号对端会排队进入阻塞式对话框（信任或拒绝）；否则需显式配对。撤销是持久的（`peers.json` 中的 `revoked`），只有显式配对才能清除，因此 announce/心跳流量永远无法把用户拒绝过的设备重新信任。
- **设备登记（`src/ticket.js`、`src/enroll.js`）**：机主在面板显示一次性 6 位配对码；手机提交配对码 + Ed25519 设备公钥，换取本机签名的**设备委派票**（30 天 `exp`，绑定该 deviceId 与公钥，只含派生 `accountTag`，不含账号 id / token）。持有效票的对端写入信任 `via: 'ticket'`，不再进入人工确认队列；`hello` 设备密钥签名仍是唯一认证。票存 `tickets.json`（0600）；撤销设备会删除它的所有票，票过期后 `isTrusted` 为 false 需重新换票。已是 owner Remote 客户端的手机可用 `POST /account-mesh/api/enroll/direct` 免配对码。
- **可见性**：面板对端子行显示连通**速率**（两次 `/api/state` 的 `transfer` 累计字节差分 ÷ 间隔，2.5 s 轮询，协议零改动）、已认证 `rttMs`，以及 announce 新增可选字段 `dt` 带来的「手机 / 桌面」徽标（老对端无感）。
- **数据面**：只读白名单 —— 会话列表/读取、工作区列表、文件列表/状态/读取。不存在写入、prompt、shell 或任意命令通道。
- **信任请求**：`mesh_peer_pair` 回答一条待确认请求；`mesh_peer_forget` 执行持久撤销，并发送一条带签名的 `revoke` 通知，让同版本对端也撤销本设备。阻塞式对话框位于 frame 级 `shell.overlay` 槽位（`id: account-mesh.trust-request`），并通过 `POST /account-mesh/api/trust-request` 提交 `{deviceId, decision: "trust" | "refuse"}`。
- **传输**：原生 DSH 默认 JSONL；夜间巡航版可在重启后启用可选的 JLC 编解码器。设置页与站点提供的下载/精选链接位于 `transfer` 状态中。

完整能力说明与限制见 [docs/DETAIL.md](docs/DETAIL.md)。

## Agent 工具

`mesh_status`、`mesh_peers`、`mesh_session_list`、`mesh_session_read`、`mesh_session_summary`、`mesh_session_fetch`、`mesh_workspace_list`、`mesh_file_read`、`mesh_peer_pair`、`mesh_peer_forget`。

`mesh_session_fetch` 通过 JLC 二进制块通道把整份会话拉入本地内存，并返回投影后的 transcript。JLC 档案可能缓存在加密的、进程生命周期的**保险柜**中（`vault/*.ncv`，AES-256-GCM，0600）；它不是用户可见的文件存储，DSH 退出时清除。

跨重启的**托管保险柜**已设计但尚未实现：密文留在本机，开柜密钥仍由远端对端派生并按次发放，每开一次前进一代。见 [docs/托管保险柜与本地缓存.md](docs/托管保险柜与本地缓存.md)。

`mesh_session_summary` 分页读完整个远端会话，把 transcript 作为纯文本返回，便于 agent 一次总结一段远端对话。

## MCP 端点（可选）

在插件配置里设置 `mcpPort`，即可通过 MCP streamable-HTTP 传输把同样的只读操作暴露给外部 MCP 客户端：

```yaml
- id: account-mesh
  config:
    mcpPort: 47990
    mcpToken: '<随机值>'  # 设置 mcpPort 时必填
```

端点：`http://127.0.0.1:47990/mcp`（协议 `2025-06-18`）。工具：`mesh_status`、`mesh_peers`、`mesh_session_list`、`mesh_session_read`、`mesh_session_summary`、`mesh_workspace_list`、`mesh_file_read`。不存在写入、prompt、shell 或任意命令工具。

用只含配置的 bundle 从 DSH profile 连接它：

```yaml
- id: account-mesh-mcp
  name: "@deepseek-ai/dsh-mcp-client"
  config:
    serverName: account-mesh
    transport: streamable-http
    url: http://127.0.0.1:47990/mcp
```

之后 `mcp__account-mesh__mesh_session_summary` 可按会话 id 读取远端会话，并返回完整 transcript 供总结。

## 面板

设置 → 同账号互联：状态、传输方式（JSONL / JLC）、设备指纹、发现地址、Tailscale 探测结果、发现通道（含局域网/Tailscale 探测）、本机测试对端开关、对端设备（信任/撤销/重连）。原生 DSH 中传输卡片只显示 JSONL 并链接到夜间巡航版下载页；夜间巡航版显示 `本地到远端 巡航加速中` 或 `本地到远端 重启即出发`，以及站点提供的插件精选链接。

## 本地开发

```sh
pnpm install                       # node-datachannel 针对本平台预编译
node spike/p0-transport.mjs        # 同一进程内的两个 node-datachannel 对端
node spike/p0-mesh.mjs             # 两个 Mesh 实例：发现 → 认证 → 只读 RPC
```

设计说明：本 bundle 遵循发行版的「无超时」约定 —— 没有 RPC、连接或空闲期限；只有调用方取消、真实错误和传输状态变化会结束工作。见 [docs/DETAIL.md](docs/DETAIL.md)。

## 面板速率、设备类型与登记接口（rc.18）

- 对端子行：`↓ {received}/s · ↑ {sent}/s`（两次 `/api/state` 快照差分）；悬停详情增加设备类型、信任来源（`account` / `manual` / `ticket`）、票到期时间与 tagless 标记。
- `POST /account-mesh/api/enroll/pairing`（owner 会话）→ `{code, expiresAt}`；`POST /account-mesh/api/enroll {pairingCode, deviceId, publicKeyPem, name, platform}`（配对码鉴权）→ `{ticket, accountTag, host, expiresAt}`；方案 E 手机用 `POST /account-mesh/api/enroll/direct`（owner 会话）；`POST /account-mesh/api/enroll/ticket/revoke {ticketId}` 撤销单张票；`GET /account-mesh/api/enroll` 查状态。
- 配置：`enrollmentEnabled`（默认 true）、`deviceTicketTtlDays`（默认 30）、`pairingTtlMs`（默认 600000）、`deviceType`（`desktop`）、`requireAccountTag`（P0 调试默认 false；P1 发布 profile 设 true）。
- `serve()` 也计入站 RPC 字节，手机主动调用时 Host 面板的 `peerViews[].transfer` 不再恒为 0，速率可见。

状态存放在 `$DSH_HOME/account-mesh/`（`identity.json`、`peers.json`、`tickets.json`、`mesh.log`，均为 `0600`）。
