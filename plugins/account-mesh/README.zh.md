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
- **传输**：原生 DSH 默认 JSONL；夜间巡航版可在重启后启用可选的 JLC 编解码器。**该 JLC/JSONL 开关只影响 dsh 本机/内部（dsh↔dsh）的传输与展示路径；peer 传输（手机、远端工作区）固定使用 JLC，不受此开关影响**（rc.21：夜间巡航版即使持久化意图为 `off` 也会加载 peer native 模块）。**压缩不设版本门控**（rc.25）：只要装了 `dsh-account-mesh` 且本平台有 JLC 产物，原生 DSH 也会加载 peer 句柄，既能压缩下发也能以 JLC 拉取；只有本地展示开关仍限夜间巡航版。设置页与站点提供的下载/精选链接位于 `transfer` 状态中。

完整能力说明与限制见 [docs/DETAIL.md](docs/DETAIL.md)。

## Agent 工具

`mesh_status`、`mesh_peers`、`mesh_session_list`、`mesh_session_read`、`mesh_session_summary`、`mesh_session_fetch`、`mesh_workspace_list`、`mesh_file_read`、`mesh_peer_pair`、`mesh_peer_forget`。

`mesh_session_fetch` 通过 JLC 二进制块通道把整份会话拉入本地内存，并返回投影后的 transcript。peer 路径（`sessions/export/prepare` + blocks）在任一版本、任一 codec 意图下只要本平台有 JLC 产物就始终为 JLC；只要有 `hostedVault` 就会生成托管字段/落盘容器，与本地 codec 意图无关。JLC 档案可能缓存在加密的、进程生命周期的**保险柜**中（`vault/*.ncv`，AES-256-GCM，0600）；它不是用户可见的文件存储，DSH 退出时清除。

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

设置 → 同账号互联：状态、传输方式（JSONL / JLC）、设备指纹、发现地址、Tailscale 探测结果、发现通道（含局域网/Tailscale 探测）、本机测试对端开关、对端设备（信任/撤销/重连）。原生 DSH 中传输卡片只显示 JSONL 并链接到夜间巡航版下载页；夜间巡航版显示 `本地到远端 巡航加速中` 或 `本地到远端 重启即出发`、站点插件精选链接，并注明手机端传输固定为 JLC、不受该开关影响。

## 本地开发

`spike/` 与 `scripts/` 不随 npm 包发布（见 `.npmignore`），需在仓库检出目录下运行：

```sh
pnpm install                       # node-datachannel 针对本平台预编译
node spike/p0-transport.mjs        # 同一进程内的两个 node-datachannel 对端
node spike/p0-mesh.mjs             # 两个 Mesh 实例：发现 → 认证 → 只读 RPC
node scripts/preflight.mjs         # 发布闸门：exports、文档、locale、原生二进制
```

设计说明：本 bundle 遵循发行版的「无超时」约定 —— 没有 RPC、连接或空闲期限；只有调用方取消、真实错误和传输状态变化会结束工作。见 [docs/DETAIL.md](docs/DETAIL.md)。

## 面板速率、设备类型与登记接口（rc.18）

- 对端子行：`↓ {received}/s · ↑ {sent}/s`（两次 `/api/state` 快照差分）；悬停详情增加设备类型、信任来源（`account` / `manual` / `ticket`）、票到期时间与 tagless 标记。
- `POST /account-mesh/api/enroll/pairing`（owner 会话）→ `{code, expiresAt}`；`POST /account-mesh/api/enroll {pairingCode, deviceId, publicKeyPem, name, platform}`（配对码鉴权）→ `{ticket, accountTag, host, expiresAt}`；方案 E 手机用 `POST /account-mesh/api/enroll/direct`（owner 会话）；`POST /account-mesh/api/enroll/ticket/revoke {ticketId}` 撤销单张票；`GET /account-mesh/api/enroll` 查状态。
- 配置：`enrollmentEnabled`（默认 true）、`deviceTicketTtlDays`（默认 30）、`pairingTtlMs`（默认 600000）、`deviceType`（`desktop`）、`requireAccountTag`（P0 调试默认 false；P1 发布 profile 设 true）。
- `serve()` 也计入站 RPC 字节，手机主动调用时 Host 面板的 `peerViews[].transfer` 不再恒为 0，速率可见。

## 手机登录链接 / 扫码卡与 C-2 设备配对码（rc.20）

设置面板「手机登录链接（owner URL）」卡用于方案 E 的手机 owner 登录（手机端在**网络页 → DeepSeek 账号**粘贴此链接，不是 6 位码）：Host 把带本进程 launch token 的 Web URL 交给面板渲染二维码与可复制链接；旁边显示 C-2 配对码，登录后可用它把手机加入 mesh。

- Host 路由：`GET /account-mesh/api/phone-login`（仅 owner cookie）→ `{ok, url, origin, advertisedUrl, scheme, host, port, loopbackOnly, generatedAt, note}`；`url = connection.authenticatedUrl(advertisedUrl ?? webServer.getOrigin())`（配置了 `web-app.publicUrl` 时优先使用）；响应 `Cache-Control: no-store`，**URL/token 绝不写日志**。
- 监听在 `127.0.0.1`/`::1` 时返回 `loopbackOnly: true` 与可达性警告（Desktop app 目前以 `--host 127.0.0.1 --port 0` 启动，手机无法拨号）：需要绑定 LAN/Tailscale 地址（`dsh web --host <LAN-IP>`），或用手机可达的 `publicUrl` 反代并把该 authority 加进 `connection.trustedHosts`。
- 二维码 payload 是纯 URL（不包 JSON）；编码器内联 vendor 进 `client.js`（qrcode-generator 1.4.4，MIT），不新增 npm 依赖。
- **三组凭证口径（task-39）**：「手机登录链接（owner URL）」用于手机**网络页 → DeepSeek 账号**；「设备配对码（C-2）」用于手机**网络页 → 设备信任**（不是「通知审批」页的审批配对码）。


## 远端工作区会话树（rc.25：子会话折叠 / 自动滑到底端 / 会话筛选 / 单下拉三过滤 / 标题对齐 / 面板缓存）

面板左侧会话树与右侧对话区新增三项只读展示交互；数据面仅在 `sessions/list` 增加 `origin` 字段：

- **子会话折叠子树**：子 agent 会话与 Agent Teams 共享任务板 teammate 都是 subagent 会话，按 `parentSessionId` 挂到父会话下，**默认收起**；只有存在子会话的父行在 hover/focus 时显示折叠按钮，与「复制会话 ID」并排。按钮位于行**流式内联槽** `.am-tree-inline-actions`，静止时**收缩为零宽**（`max-width: 0`）不覆盖标题，悬停/聚焦时展开到 `44px`；样式与字形沿用紧凑复制按钮（`▸`/`▾` 文本字形，不自绘 SVG）。跨 cwd 的子会话仍挂父行，孤儿会话按普通行保留。
- **自动滑到底端**：开关**默认开启**，每个新打开会话在 transcript 返回后**瞬时**跳到最底（`scrollTop = scrollHeight`，不用平滑滚动以免先「滚到顶部」）；「加载更多」追加后再滚一次，读者留在新底部。
- **会话筛选**：按会话标题 / 会话 ID / 对端设备名 + 日期（全部 / 今天 / 最近 3 天 / 最近 7 天）；日期只筛主会话，子会话不受影响；窗口外主会话整行隐藏。**命中子会话时**沿父链把主会话一并带回并自动展开，形成 设备 → 工作空间 → 主会话 → 子会话 的层级。
- **筛选栏始终一行**：放不下时日期桶与「清除筛选」收进 `…` 更多列表（下拉右对齐到 pane 右缘）；pane 拉宽到 520px 以上日期桶回到行内。
- **一个「过滤 · N」下拉装下三个开关（均默认勾选）**：`隐藏无会话的设备-工作空间`、`过滤移动设备`、`过滤离线设备`。触发按钮显示当前生效数，点外部或按 `Escape` 关闭；菜单关闭时只隐藏、不卸载，勾选状态与无障碍标签始终在树中。
- **「没有匹配的会话」文案规则**：三个开关的取消组合下**任何情况下都不显示**；仅在「隐藏无会话节点」勾选且所有设备都被隐藏时显示一次。
- **「过滤移动设备」**：`deviceType === 'phone'` 的对端从设备列表移除；未上报类型的旧版对端照常显示，不会凭空消失。
- **「过滤离线设备」**：只保留在线对端，已信任但从未连上的设备不再单独成块。
- **标题对齐**：面板标题「远端工作区」与下方「会话」标题同为 18px 左内缩（macOS 上叠加红绿灯 clearance）。
- **切走再切回不重请求**：面板状态缓存在模块级（列表、选中会话、对话内容、折叠、分栏宽度、筛选、滚动位置），切回立即还原；有缓存时跳过挂载后的首次请求，只等后台轮询刷新。
- 生效：`client.js` 刷新页面即生效；**版本号需把 `account-mesh` 行关闭再开启**（HMR 重激活）或重启 DSH。

状态存放在 `$DSH_HOME/account-mesh/`（`identity.json`、`peers.json`、`tickets.json`、`mesh.log`，均为 `0600`）。
