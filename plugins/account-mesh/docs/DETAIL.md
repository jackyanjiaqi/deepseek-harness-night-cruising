# 主账号互联（account mesh）

多个 **登录同一 DeepSeek 账号** 的 DSH 实例，在局域网（含 Tailscale 组网）内互相发现，用 Ed25519 身份认证做握手，然后用 WebRTC 数据通道传输，允许各自的 agent **只读**访问对方的会话与工作区。

## 能做什么

ai 侧可用的工具（本地 agent 调用，不会写远端）：

| 工具 | 作用 |
| --- | --- |
| `mesh_status` | 本机账号状态、设备指纹、发现地址、信任表 |
| `mesh_peers` | 同账号对端：在线、连接、延迟、是否已信任 |
| `mesh_session_list` | 远端会话列表（标题、工作目录、时间、live/persisted） |
| `mesh_session_read` | 远端会话消息窗口（user / assistant / tool 调用与结果），按 `nextSeq` 翻页 |
| `mesh_session_index` | 会话紧凑索引：每条投影消息的 seq/角色/字节数与全会话总量，不含 reasoning 正文与工具参数（需对端 ≥ rc.10） |
| `mesh_session_summary` | 分页读完远端会话全部事件，返回纯文本 transcript，便于一次总结整段对话 |
| `mesh_workspace_list` | 远端工作区列表，或某个目录内容 |
| `mesh_file_read` | 远端文本文件按行读取，返回 `hasMore` |
| `mesh_peer_pair` | 显式信任一个已发现设备 |
| `mesh_peer_forget` | 撤销信任并断开 |

设置页「主账号互联」显示状态、传输方式、设备指纹、发现地址、Tailscale 探测结果与对端列表，并提供信任 / 撤销 / 重连。

## 会话数据量与传输缓存（rc.10）

- **数据总量**：`sessions/events` 响应附带 `itemCount` / `totalBytes` / `pageBytes`（整个会话，不是当前窗口）；`sessions/index` 返回紧凑索引（每条消息的 seq/时间/角色/字节），用于在不拉全文的情况下知道一个会话多大。面板把已知总量追加在会话行与工具条上。
- **对端兼容**：旧对端（< rc.10）不支持 `sessions/index` 时，面板静默降级——分页若也没带总量，就只显示会话列表，不报错、不产生 502 噪音。
- **传输缓存**：Host 侧对 `sessions/index` 与 `transcript` 分页做有界缓存（64 索引 / 512 页，LRU）。非强制刷新命中缓存时响应标记 `cached: true, bytes: 0`，不再向对端拉取；「强制刷新」按钮带 `force=1` 绕过缓存，另有 `POST /api/cache/clear`。
- **版本互通**：hello / hello-ack 握手互带插件版本（`v`），`peerViews` 暴露 `version`，面板悬停可见对端插件版本，不再出现“两边不同版却不自知”。
- **传输计数器**：每次完成的 RPC 按请求/响应字节数累计（`transferTotals()`、`peerViews[].transfer`），只做统计，不做任何门控。

## 传输方式与双版本（rc.11）

同一份 `dsh-account-mesh` 同时装入原生 DSH 与夜间巡航版，按 Host 启动环境判定版本：

- **原生 DSH**：本地/展示路径强制 JSONL，设置页只显示 `[JSONL]`、说明和官网下载链接。`POST /api/codec` 返回 409 `edition-requires-night-cruising`。**压缩不受版本限制**：只要装了 `dsh-account-mesh` 且本平台有 JLC 原生模块，peer 传输（手机、远端工作区）始终启用 JLC 压缩，可被 JSONL 拉取也可被 JLC 拉取。
- **夜间巡航版**：启动时若 `codec=auto` 且 `native/` 或 `@dsh/jlc` 可加载，显示 `本地到远端 巡航加速中`；用户在设置页开启但当前进程未加载时显示 `本地到远端 重启即出发`，重启后生效。关闭立即回到 JSONL。
- **rc.21 起：开关只管 dsh 本机/内部**。夜间巡航版**始终加载 peer native 模块**（`getPeerNative()`，与持久化意图无关），`active/desired/mode` 仍按意图反映 dsh 本地/展示路径；`transfer.native()` 先取本地句柄、否则取 peer 句柄。因此 `codec: off` 时手机（peer）仍走 JLC：`sessions/export/prepare` 返回 JLC manifest + `vault` 托管字段，并发起 hosted-vault deposit；不会出现 `jlc-unavailable`。状态新增 `peerMode:'jlc'` / `peerAvailable` / `peerNativeVersion`。
- **rc.25 起：压缩不设版本门控，只有解压/展示开关受限**。`loadPeerNative()`/`getPeerNative()` 不再按 edition 拒绝：原生 DSH 只要本平台有 JLC 产物也会加载 peer 句柄（`peerMode:'jlc'`、`peerAvailable:true`），因此原生 DSH 既能 `sessions/export/prepare` 压缩下发，也能 `mesh_session_fetch` 以 JLC 拉取；`active/desired/mode` 仍为 JSONL，`setEnabled` 仍 409。只有**没有** JLC 产物的 Host 才 `peerAvailable:false`，`TransferManager.native()` 抛 `jlc-unavailable`，`fetchSession` 回退 `fetchJsonl` 分页。
- **版本判定**：优先 `DSH_DISTRIBUTION=night-cruising`（夜间巡航 Host 注入），再回退环境变量、可执行路径和 `$DSH_HOME/night-cruising` 标记。原生 DSH 不设置该标记。
- **设置持久化**：`$DSH_HOME/account-mesh/settings.json` 保存 `codec: auto|off`，不改写 profile。
- **站点链接**：下载/插件精选的 `label`、`url`、`hint` 来自官网同源七牛 OSS 的 `data/account-mesh.json`，由 Host `/account-mesh/api/site-links` 代取并缓存；插件内置 `site-links.json` 作为离线快照，UI 不写死链接文案。
- **状态接口**：`/api/state` 新增 `transfer` 字段；`GET /api/site-links`、`POST /api/codec` 只读/本地设置，不写对端。
- **不热加载**：开启 JLC 只写设置并要求重启；native 模块在 Host 启动时加载，避免运行中切换传输通道。

### 当前范围

rc.16 已实现 napi 绑定、传输方式状态/开关、双版本判定、设置页和站点配置，并接通 `mesh-bin` 的 JLC 块传输与托管保险柜 NCV2：`mesh_session_fetch`/`/account-mesh/api/fetch` 把整份会话拉入内存，按 manifest/block 分块校验；archive + 投影 sidecar 写入用户选择根目录的 `.hdr/.dat`，密钥由远端按代发放；不写明文会话文件。原生 DSH 没有 JLC 时，`fetchJsonl` 按 `sessions/events` 每页 500 项串行拉取，返回可见进度；设置页提示用户可下载夜间巡航版加速。rc.14 同时修复了 >48 KiB RPC 文本分片重组的稀疏数组 bug（长会话挂起的根因）。rc.16 增加托管保险柜、本机目录倒计时审批、删除内容/重设目录、远端撤销和底部栏设置。当前“巡航加速中”表示 native 编解码器已加载；具体会话仍需用户触发拉取，不是所有 RPC 自动走 JLC。

### 托管保险柜（设计，未实现）

rc.13 的保险柜密钥只存在于进程内，重启后只能重拉全量。下一步把“档案只传一次、之后每次只换一把小钥匙”做成独立协议：远端 B 派生并保管根密钥，A 只存 B 能开的密文；再次打开时经已认证通道申请一代一用的开柜票据，A 解密后立即把内容密钥重新包到下一代并提交，旧开柜钥失效。B 不接收密文、不代解密、不返回明文，只对自己创建并绑定 A 设备身份的托管项放行，支持撤销、审计与“确认后放行”的严格模式。

完整设计（容器格式、两阶段提交、崩溃恢复、威胁模型、配置与验收）见：

- [`托管保险柜与本地缓存.md`](./托管保险柜与本地缓存.md)

实现前以该文为准；`vaultMode` / `vaultRelease` / `vaultPassTtlMs` 等配置尚未进入 rc.13 代码。

## 工作方式

1. **发现**：UDP 组播/广播（默认端口 `47831`）覆盖物理网段；Tailscale 不转发组播，所以同时用 `tailscale status --json` 列出 tailnet 在线设备并逐台单播探测。也可用 `staticPeers` 手动指定。
2. **握手**：参考 p2play-js —— 每个设备对生成一个房间，设备 id 字典序小的一方发 offer，SDP/ICE 以带 Ed25519 签名的分片帧直连发送。
3. **认证**：双方在数据通道上互发 nonce，签回对方的 nonce；只有签名与信任表里的公钥一致才放行。已信任设备换了公钥会重新绑定并告警。
4. **首次信任**：默认**不按同账号自动排队**；陌生设备只出现在发现列表，需要用户在面板或 `mesh_peer_pair` 中显式配对。开启 `autoTrustSameAccount` 后，同账号设备才会被排队成一条「待确认」请求，客户端弹出**阻塞式对话框**（`document.body` portal，覆盖整个应用；Escape 与遮罩点击都不能关闭，Tab 只在两个按钮间循环，未命名 modal 作用域会挡住所有应用快捷键），用户必须选「信任这台设备」或「拒绝并撤销」。在你选择之前，该设备的信令一律被丢弃，不会建立任何通道。
   - 对话框挂在 `shell.overlay`（frame 级 list slot，`id: account-mesh.trust-request`），所以无论当前在会话、设置页还是其它面板都会出现，离开设置页也不会消失。
   - 请求列表来自 Host 的 `/account-mesh/api/state` 轮询（2.5s 节奏，只影响显示，不中止任何请求），经 `@deepseek-ai/dsh-client-store` 的快照 store 发布给 overlay host。
5. **撤销是持久的**：`forget` 不再删除条目，而是写入 `revoked: true` + `revokedAt`（`peers.json` 版本 2）。账号规则不会自动恢复被撤销的设备：后续 announce、心跳、信令都被忽略，重启后仍然撤销。只有显式 `pair`（面板「信任」按钮、`mesh_peer_pair` 工具或 `POST /account-mesh/api/pair`）能清除撤销。
   - **撤销通知**：撤销时先向对端发送一条签名 `revoke` 帧，再断开链接。对端收到后把自己的信任条目也标成 `revoked` 并断链，所以两边状态收敛。对端离线时通知丢失，但被撤销的对端每次 announce 都会收到重发的通知，重新上线后即收敛；本机重启后同样靠这条重发补上。
   - **兼容性**：旧版本对端不认识 `revoke` 帧，会忽略它并保留自己的信任条目——此时本地撤销生效、远端读取被 `not-paired` 拒绝，但远端信任表不会自动收敛。要验收「对面也不再信任我」，远端必须升级到同一版本。
6. **只读数据面**：固定 op 白名单（`sessions/list`、`sessions/events`、`workspaces/list`、`files/list`、`files/stat`、`files/read`）。没有写入、prompt、shell 或任意命令通道。

## 与本仓「去除所有超时」设计的关系

本插件按 `deepseek-harness-night-cruising` 的约定设计，不引入任何会中断在途工作的期限：

- 没有 RPC 超时、没有连接超时、没有空闲超时；读取、握手、重连都只由**用户取消（AbortSignal）**、**真实错误**或**传输状态变化**结束。
- 定时器只有周期节奏：发现广播 5s、Tailscale/静态探测 20–30s、心跳 3–5s、账号刷新 15s、重连退避最长 30s。这些不中止任何进行中的请求。
- 发现层的「在线」是存在性判定（20s 内是否收到 announce）；过期只影响列表显示，**不会**断开会话或取消在途读取。
- `tailscale status` 子进程不设命令超时；同一时刻只跑一个探测，避免堆积。
- 工具分页（`limit`/`offset`）与文件行窗口是模型可控的取数参数，语义与内置 `read` 一致，不是截断。

## 限制

- **只读**：不提供把内容写回远端的能力，也不改写远端会话日志。
- **首次信任需要人工确认**：`autoTrustSameAccount` 默认**关闭**；关闭时同账号设备只做发现，不排队、不重绑，只能手动配对。开启后，首次接触会排队一条待确认请求（仍需用户在阻塞对话框里选择），但**已信任设备换钥会自动重绑**——`accountTag` 只能证明对方自称同账号，局域网或 tailnet 内可被冒充，所以默认关闭。
- **撤销不会自动恢复**：被撤销的设备需要用户显式重新信任；这是设计上的持久状态，不是可以靠心跳冲掉的临时标记。
- **范围**：一期只覆盖局域网与 Tailscale tailnet。跨公网需要自建信令与 STUN/TURN，未实现。
- **路径**：文件读取限制在工作区、会话工作目录与 `allowRoots` 内，`realpath` 之后校验；检查与打开之间的符号链接替换（TOCTOU）未完全消除。
- **会话投影**：不含 reasoning 原文与图片字节；图片以占位符出现。
- **未登录**：账号未登录时插件保持 idle，不建立任何通道。
- **单向可达会表现为"离线"**：WebRTC 需要双向可达。如果一台设备能收到对方的包、对方却收不到它的包（常见于 Windows 防火墙拦入站 UDP），面板会显示对端「离线」并给出最后在线时间；需要在被拦的一端放行 DSH 应用（不是只开 47831，ICE 端口是随机的）。
- **受管终端可能无法使用 WebRTC**：公司 EDR（如奇安信天擎）或强制 VPN 会拦截 ICE 的 UDP 流量，表现为「能发现、能交换信令，但连接 31 秒后 failed」。插件侧可尝试 `icePortBegin/icePortEnd` 固定端口段、`iceUdpMux`、`iceTcp`，或在 `iceServers` 配置一个 TURN 服务器（走 TCP/TLS）。受管策略无法关闭时，该环境不适合使用本插件。
- **信任表保留地址**：发现过的对端会把 `address`/`port` 记进 `peers.json`，重启后每 5 秒向该端点单播心跳；地址变化时以新 announce 为准。

## 配置

插件没有 `Config` 导出，所有字段可选，写在 profile 的 `cordis.patch.yml`：

> rc.15 保留 `deviceId` 仅用于同一台机器模拟两端测试；生产留空。`cacheMaxBytes` 是 JLC 内存投影缓存上限，不是模型用量门控。

```yaml
- id: account-mesh
  config:
    autoTrustSameAccount: false
    discoveryPort: 47831
    staticPeers: ['other-host:47831']
    tailscaleProbe: true
    allowRoots: []
    iceServers: []
    debug: true
    localSessionTest: false   # 自动隐藏/显示本机会话（常作为测试）：开启后有在线远端会话时默认隐藏本机会话，否则默认显示；手动点「本机」标签会关闭它
    codec: auto               # auto：夜巡启用 JLC（dsh 本地/展示）；off：dsh 本地/展示用 JSONL（手机 peer 仍固定 JLC）；原生 DSH 始终 JSONL
    distribution: auto        # auto | dsh | night-cruising（测试/强制运维用）
    siteBaseUrl: https://deepseek-harness.partyplay.top
    siteConfigPath: /data/account-mesh.json
    nativeModulePath: ''      # 可选：显式 .node 路径；否则找 @dsh/jlc / native/
    cacheMaxBytes: 268435456  # JLC 已完成会话的内存投影缓存上限（默认 256 MiB）
    vaultEnabled: true         # 加密保险柜（远端 JLC archive，退出清除）
    vaultMaxBytes: 268435456   # 保险柜密文上限（默认 256 MiB）
    deviceId: ''              # 仅测试：同机模拟两端；生产留空
    mcpPort: 47990            # 可选：开启 MCP streamable-HTTP 端点
    mcpToken: '<random>'      # 设置 mcpPort 时必填；空 token 会拒绝启动
```

### MCP 端点（可选）

设置 `mcpPort` 且配置非空 `mcpToken` 后，插件在 `127.0.0.1:<mcpPort>/mcp` 上提供 MCP streamable-HTTP 端点（协议 `2025-06-18`），工具与 agent 工具一一对应且全部只读：`mesh_status`、`mesh_peers`、`mesh_session_list`、`mesh_session_read`、`mesh_session_summary`、`mesh_workspace_list`、`mesh_file_read`。没有写入、prompt、shell 或任意命令工具。

外部 MCP 客户端可在 profile 里用配置型 bundle 接入：

```yaml
- id: account-mesh-mcp
  name: "@deepseek-ai/dsh-mcp-client"
  config:
    serverName: account-mesh
    transport: streamable-http
    url: http://127.0.0.1:47990/mcp
```

接入后可用 `mcp__account-mesh__mesh_session_summary` 按会话 id 读取远端会话全文并总结。

状态与信任表保存在 `$DSH_HOME/account-mesh/`（`peers.json`、`identity.json`、`settings.json`、`mesh.log`，权限 0600）。`settings.json` 只保存 JLC 开关意图（仅影响 dsh 本机/内部；手机固定 JLC），不保存令牌或会话内容。

## 托管保险柜（rc.15）

- `vaultMode: hosted` 默认：A 侧在用户选择的本地根目录保存 `<workspace相对路径>/<hash>.hdr` + `.dat`；B 侧只保存 `root.key` + `ledger.json`，按次发放代次钥匙。
- NCV2：`.dat` 用随机 DEK 加密 archive + 投影 sidecar；`.hdr` 只保存 DEK 的 `K_g` 包裹、depositId、代次、archiveSha。换钥只重写 `.hdr`。
- `sessions/export/prepare` 首次下发 `depositId/K_0`；再次打开走 `vault/open` 取 K_g/K_{g+1} → 本地重包 `.hdr` → `vault/commit`；失败回退完整 JLC。rc.21 起该路径在夜间巡航版始终可用（与 `codec: off` 无关）。

### rc.21：手机固定 JLC，开关不影响 peer（task-42）

- 背景：用户澄清 + lead 读码确认「JLC/JSONL 只在 dsh 之间生效；与手机固定 JLC」。旧实现 `transfer.native()` 只走 `codec.getNative()`，`codec:"off"` → 手机 `sessions/export/prepare` 抛 `jlc-unavailable` → 无 `prepare.vault` → 手机保险柜 0B/重复重拉。
- 实现：`CodecController.getPeerNative()/loadPeerNative()`（NC 版无条件加载，`active` 不变）；`TransferManager.native()` fallback；`/api/state.transfer` 增 `peerMode/peerAvailable/peerNativeVersion`；设置页传输卡注明「手机端固定 JLC，不受开关影响」。
- rc.25 更正：peer 句柄加载不再按 edition 拒绝（压缩不设版本门控），原生 DSH 同样 `peerMode:'jlc'`；`spike/p0-peer-jlc.mjs` 与 `spike/p0-apply.mjs` 断言同步更新。
- 保险柜 0B/重复拉取排查（更正）：对端未提供托管字段（vault 未启用/Host 不支持 hostedVault）、本机保险柜目录不可写或未授权、托管写入失败、本机缓存已删除/首次拉取；**不再把 dsh 的 codec 开关列为原因**。
- 证据：`night-cruising-apps/scripts/v2/dsh-acceptance/evidence/task42-*`（隔离实例 codec off 状态、spike `p0-peer-jlc` 15 PASS，prepare+ledger 实测）。
- 本机（A）决定远端数据目录：`vault/host/root` 校验可写；默认目录失败/不可写时产生带倒计时的待确认项（`vault.approvalTimeout`），到期自动拒绝；`vault/host/open` 直接打开目录；`vault/host/delete` 删除内容后才允许更换目录。
- 本机作为远端（B）可撤销某设备托管（`vault/revoke`），A 下次打开删除本地容器；B 的账本/根密钥保留。过期票据不会触发删除，容器留在本地。
- 底栏“托管保险柜”入口在设置面板显示两个 scope：`远端在本机的托管`（目录/删除/待确认）和 `本机托管到远端的策略`（撤销/释放策略/钥匙 TTL 跳转超时设置）。`vault.approvalTimeout`、`vault.keyTtl` 在夜间巡航底栏“超时设置”中。
- 已实现 X25519 每链路临时密钥和 `K_g/K_{g+1}` 的 linkKey AES-GCM 包裹；`vaultRelease: confirm` 的 releasePending/approve/deny 与底栏确认卡片均已接入。
- `.dat` 成员当前为 archive + projection；未来电台/游戏可使用同对象格式的额外成员，设计见 `docs/托管保险柜与本地缓存.md` §17。

## 连通速率与结构化设备类型（rc.18）

- **面板连通速率（M1）**：设置页对端子行显示 `↓ {received}/s · ↑ {sent}/s`。面板每 2.5 s 轮询一次 `/account-mesh/api/state`，用两次快照的 `transfer.sentBytes/receivedBytes` 差分 ÷ 实际间隔计算；协议零改动。链路重建后计数器归零时该次采样按“未知”处理，不显示负速率；悬停详情同样显示速率。
- **入站流量计数（A1）**：此前只有本机主动 `mesh.call()` 才累计 `transfer`，手机作为调用方时 Host 侧恒为 0。现在 `serve()` 成功回包时同样累计“收到请求字节 / 发出响应字节”，`peerViews[].transfer` 对双向都如实反映。
- **结构化设备类型（M2）**：announce/query 增加可选字段 `dt: "phone" | "desktop"`；接收端写入 `peer.deviceType`，`peerViews[].deviceType` 透出，面板显示「手机 / 桌面」徽标。未带 `dt` 的老对端行为与之前完全一致（`deviceType: null`）。
  - **rc.23 补齐：announce 回填持久化类型**。此前 `deviceType` 只在「设备密钥变更」（account 规则重绑）或「设备委派票」路径写进 `peers.json`；通过**手动配对**（`/api/pair` / 信任请求）信任的设备在配对那一刻若尚未 announce，`deviceType` 就被冻结为 `null`，此后即使正常 announce `dt:'phone'` 也不会更新持久化条目。对端离线时 `peerViews` 走 `peer.deviceType ?? stored?.deviceType ?? null` 兜底，于是该设备**永远显示 `null`**，面板的「过滤移动设备」判据 `deviceType === 'phone'` 对它失效。现在 `onPeer()` 每次 announce 都调用 `trust.rememberDeviceType()`：仅当对端报出合法 `dt` 且与已存值不同时写盘，不触碰绑定、`via`、信任状态或 `expiresAt`；已撤销条目原样不动。因此设备一旦正常 announce，离线视图与移动端过滤即按真实类型判定。
- **tag 缺失（S11）**：`requireAccountTag` 默认 `false`（P0 调试兼容，tagless 对端在状态里标 `tagless: true`）；P1 发布 profile 设为 `true`，缺失 tag 的报文按其它账号丢弃并计数。`state.policy` 暴露当前取值，`channels.tagless` 是放行计数。

## 设备委派票与配对登记（rc.18，方案 C-2）

信任来源扩展为「账号规则 / 人工确认 / 设备票」，握手仍以设备密钥 possession 为唯一认证，票只解决“谁授权这台设备进入”：

- **票结构**（`src/ticket.js`）：`{v:1, kind:"dsh-mesh/device-ticket", id, host:{deviceId,fingerprint}, subject:{deviceId, publicKey, name, platform}, accountTag, iat, exp, sig}`。`sig` 用本机 mesh 身份私钥签 canonical JSON（键排序），验票复用 `verifyBytes`。票只含派生 `accountTag`，**不含明文账号 id、token**；30 天过期（`deviceTicketTtlDays`），只对签发它的 Host 有效。
- **配对码通道**：`POST /account-mesh/api/enroll/pairing`（owner 会话）生成 6 位码，10 分钟、单次使用、错 5 次作废、按来源地址限速；手机 `POST /account-mesh/api/enroll {pairingCode, deviceId, publicKeyPem, name, platform}` 换票（该路由用配对码鉴权，不要求 owner Cookie）。
- **owner 直发通道**：手机已是 owner Remote 客户端（方案 E）时可直接 `POST /account-mesh/api/enroll/direct {deviceId, publicKeyPem, name, platform}`，不需要配对码。
- **自动信任**：对端 announce 后，若本机存在未过期、`accountTag` 匹配、`subject.deviceId`+`publicKey` 与 announce 完全一致的有效票 → `trust.upsert({via:'ticket', ticketId, expiresAt})`，不进入人工确认队列；hello 校验不变，老节点零影响。
- **持久化**：`$DSH_HOME/account-mesh/tickets.json`（0600，tmp+rename）；`peers.json` 升级 `version: 3`，entry 增加 `via/ticketId/expiresAt/deviceType`，旧 v2 文件按 `via:'account'`、无过期读入，回写为 v3。
- **撤销与过期**：`revoked` 仍是硬状态（账号规则与票都不会复活，只有面板显式「信任」可恢复）；撤销设备时同时删除它的全部票；票过期后 `isTrusted` 为 false（仍然显示该设备与到期时间，需重新配对/换票）；`POST /account-mesh/api/enroll/ticket/revoke {ticketId}` 删除单张票并撤销对应信任。
- **状态暴露**：`state.enrollment = {enabled, pairingTtlMs, pairing:{code,createdAt,expiresAt,attemptsLeft}|null, tickets:[{id,deviceId,name,platform,issuedAt,expiresAt,expired,usedAt}], account:{status,ready}, ticketTtlDays}`，`state.policy.requireAccountTag`；`peerViews[]` 增加 `deviceType/tagless/via/ticketId/expiresAt`。
- **记录**：信任、签票、撤销只写 `mesh.log` 一行摘要（设备 id、票 id、来源），不写公钥全文以外的敏感数据，不写配对码。

## 手机登录扫码（rc.19）

设置面板新增「手机登录」卡（方案 E owner 登录），并在 Host 侧提供 owner-only 的 URL 路由：

- **路由**：`GET /account-mesh/api/phone-login`（与其它面板路由同一 owner 围栏，无 cookie 401）。返回 `{ok, url, origin, advertisedUrl, scheme, host, port, loopbackOnly, generatedAt, note}`。
  - `origin = ctx.get('webServer').getOrigin()`；`url = ctx.get('connection').authenticatedUrl(ctx.get('webApp')?.getAdvertisedUrl() ?? origin)`，即优先使用配置的 `web-app.publicUrl`（反代/固定入口），否则用监听 origin。
  - `webServer`/`connection` 服务缺失或监听尚未就绪 → `503` + 中文原因（`web-server-unavailable` / `connection-unavailable` / `web-server-not-listening` / `authenticated-url-failed`）；响应 `Cache-Control: no-store`（沿用 `json()` 助手）。
  - **URL 与 token 绝不写日志**：该路由没有任何 log 调用；`url` 只在 owner-cookie 响应体里出现一次。dsh 自身的启动行仍会打印带 token 的 launch URL（核心行为，非本插件）。
- **回环告警**：当 URL 的 host 是 `127.0.0.0/8`、`::1`、`localhost`、`0.0.0.0` 时返回 `loopbackOnly: true`，`note` 说明手机不可达及修复方式（绑定 LAN/Tailscale 地址，或配置 `web-app.publicUrl` + `connection.trustedHosts`）。桌面 App 当前以 `--host 127.0.0.1 --port 0` 启动，因此桌面默认只出「本机可用」链接；要在桌面场景让手机扫码可用，需要可远程访问的 Web 入口（LAN 绑定的 dsh web 实例 / publicUrl 反代）。
- **面板卡**：「手机登录」卡显示 QR（内联 SVG）、URL 文本、复制链接、刷新按钮与安全说明；有 C-2 配对码时同卡显示配对码 + 复制 + 刷新配对码，没有时可一键生成。QR payload 为**纯 URL**（兼容手机端直接当作登录链接），二维码编码器为 vendored `qrcode-generator 1.4.4`（MIT，单文件内联在 `client.js`，无 npm 依赖；byte 模式 + ECC M + 自动版本）。
- **自测**（`spike/` 与 `scripts/` 不随 npm 包发布，需在仓库检出目录运行）：`node spike/p0-phone-login.mjs`（QR SVG 结构 + 与 npm `qrcode` byte-mode 矩阵对拍（可选依赖）+ `phoneLoginInfo()` 的 200/503/loopback/publicUrl 分支 + 路由在 owner 围栏之后/不写日志的静态断言）；`spike/p0-client.mjs` 渲染卡片（QR SVG/URL/配对码/回环告警）。真实 HTTP 由 `scripts/v2/dsh-acceptance/smoke.sh` 覆盖（含 401、`token=` URL、no-store、URL 真换 cookie、token 不落 mesh.log）。

## 远端工作区会话树（rc.25：子会话折叠 / 自动滑到底端 / 会话筛选 / 单下拉三过滤 / 标题对齐 / 面板缓存）

面板左侧会话树与右侧对话区新增三项交互，全部是**只读展示层**改动，数据面只加一个字段：

- **数据面字段**：`sessions/list` 每条会话新增 `origin: header.origin ?? null`（子 agent 会话为 `'subagent'`）。`parentSessionId` 此前已有。旧版对端不返回 `origin` 时，面板按「中性子会话」处理，不臆造类型。
- **子会话折叠子树**：DSH 的 `parentSession` 即直接创建者；子 agent 会话与 **Agent Teams 共享任务板 teammate** 都是 subagent 会话（teammate 由 subagent 工具创建），故一律按 `parentSessionId` 挂到父会话下，**默认收起**（`expanded['sub:<id>'] === true` 才展开）。只有**存在子会话**的父行，在 hover/focus 时才显示折叠按钮；该按钮位于行**流式内联槽** `.am-tree-inline-actions`（紧接标题、在 meta 前），与「复制会话 ID」按钮**并排**。
  - **零宽收缩，不覆盖文字**：`.am-tree-inline-actions` 静止时 `max-width: 0; overflow: hidden; margin-left: 0`，hover/focus 时 `max-width: 44px; margin-left: 6px`（120ms 过渡），按钮本身同步 `opacity: 0/1`。宽度（不是绝对定位）驱动显隐，所以标题与 meta 在静止时占满整行、悬停时 meta 向左让位，按钮绝不压在标题上；此前的 `padding-right: 58px` 与绝对定位 `.am-subtree-toggle` 规则已移除。
  - **与复制按钮同款**：折叠按钮复用 `styles.copyButton + styles.copyIconButton`（同「复制会话 ID」的紧凑图标按钮），`className: 'am-copy am-subtree-toggle'`，图标取文本字形 `open ? '▾' : '▸'`（与复制按钮的 `⧉` 字形一致，**不自行绘制 SVG**；DSH 自身 `JsonBlock` 也用同一对字形）。旧的 `FoldIcon` 与 `styles.subtreeToggle` 已删除。
  - 子行缩进一格、可继续折叠更深；跨 cwd 的子会话仍挂到父行；父会话不在列表中的「孤儿子会话」按普通会话行显示，不会消失。父行 meta 与折叠按钮 `aria-label` 显示**整棵子树后代数**；hover 显示「子会话: 会话 ID: <父 id>」与「会话 ID: 子agent」。
- **自动滑到底端**：右侧对话/轨迹区新增开关，**默认开启**；每个**新打开**会话在 transcript 返回后**立即**滚到容器最底端（`node.scrollTop = node.scrollHeight`，作用于 `overflow:auto` 容器，不用 window）。
  - **不用平滑滚动**：`behavior:'smooth'` 会让 `scrollTop` 从 0 动画穿过整条对话，读起来像先滚到顶部；改为瞬时跳转，一次落到最后一条。
  - **再次滚动**：`lastScrolledAtRef = { sessionId, at: items.length }` 记账；新会话（id 变化）或**「加载更多」追加后 items 增长**都会再滚一次，读者不被滞留在旧底部。同一会话无新增条目不滚；开关重新打开时立即滚一次。
- **会话筛选**：树 pane 顶部筛选栏 = 文本输入（会话标题 / 会话 ID / 对端设备名，大小写不敏感包含匹配；命中设备名时放行该设备全部**主**会话）+ 日期桶（全部 / 今天 / 最近 3 天 / 最近 7 天；今天=**本地**日历 00:00 起）+ **一个「过滤 · N」下拉**（N=当前生效的开关数，内含三个默认勾选的开关）+ 清除筛选 + 命中数。
  - **日期只筛主会话**（`parentSessionId` 为空），子会话不受日期筛选；文本作用于全部会话行。
  - **命中子会话时保留宿主链**：文本查询命中子会话（含孙会话）时，`buildWorkspaceTree` 的 `matchesBelow()` 会沿 `parentSessionId` 往上把每一级祖先拉回来当宿主行，渲染出正常的 **设备 → 工作空间 → 主会话 → 子会话** 层级；宿主行自动展开到命中项（`forceOpen`），用户手动折叠（`expanded['sub:<id>'] === false`）仍然优先。非命中的兄弟子会话与无关主会话照旧不出现。日期桶单独生效时不提升：窗口外的主会话仍整行隐藏，其子会话随之隐藏。
  - **空节点逐级隐藏**（默认勾选）：`visibleWorkspaces` 返回 `entry.tree.length > 0` 的工作空间，`shownPeers` 再丢弃「无存活工作空间」的设备，因此筛选结果为空的工作空间与其设备**逐级隐藏**，不占空间；设备计数与命中数只按存活设备/工作空间统计。取消勾选则所有 peer 与 workspace 节点都保留、各自显示计数（含 0），便于看出哪台设备确实没有会话。
  - **「没有匹配的会话」文案规则**：取消勾选时**任何情况下都不显示**该文案（节点还在，只是计数为 0）；仅在**勾选且所有设备都被隐藏**（`verifiedPeers.length > 0 && shownPeers.length === 0`）时显示一次。工作空间级/设备级的中途「没有匹配」文案已全部移除；「没有在线且已认证的对端」空态仍独立存在。
  - **移动端过滤**（默认勾选）：设备列表只丢弃显式 `deviceType === 'phone'` 的对端（在线与离线块一并丢弃），桌面设备照常显示；`deviceType` 为空（旧版插件对端）**不丢**，避免老对端凭空消失。数据来自 `/api/tree` 已有的 `deviceType`，无数据面改动。
  - **离线设备过滤**（默认勾选）：`shownPeers` 只保留 `online === true` 的对端，已信任但从未连上（`online: false`）的设备不再单独成块。
  - **一行不折行 + 「…」更多列表**：筛选栏 `flexWrap: nowrap`，查询框 `flex: 1 1 72px` 先收缩；pane 宽度 < 520px 时把四个日期桶与「清除筛选」收进 `…` 触发按钮（`aria-label` 为「更多」）下的右对齐列表，宽度 ≥ 520px 时日期桶回到行内、`…` 只在有可清除筛选时出现。列表项用 `✓` 标出当前日期桶，选中即关闭菜单。
  - **三个开关收进一个下拉列表**：筛选栏只留一个 `「过滤 · N」` 触发按钮（`aria-expanded`/`aria-controls` 的 disclosure 语义，N=生效开关数），点开才是三个勾选项。菜单 `role="group"`、`display:none` 关闭而**不卸载**，因此每个开关的标签、`aria-label` 与勾选状态始终在树中；点菜单外或按 **Escape** 关闭（`pointerdown`/`keydown` 均用 capture 阶段，行内点击处理无法吞掉关闭）。菜单**右对齐到 pane 右缘**（筛选栏是定位上下文，`right: 0`），触发按钮换行后也不会向右溢出。
  - **面板标题左对齐**：`.am-panel-head` 的 `padding-inline-start` 取树 pane 的内缩（pane 8px + pane head 10px = **18px**），「远端工作区」与下方「会话」标题起点一致；macOS 上改为 `calc(var(--dsh-frame-leading-clearance, 0px) + 18px)`，红绿灯 clearance 叠加而不是把内缩清零。
  - **裁决**：窗口外的主会话**整行隐藏**（其子会话随之隐藏），不做「宿主豁免」，以免「今天」标签下出现窗口外父行。
- **自测**（`spike/` 不随 npm 包发布，需在仓库检出目录运行）：`spike/p0-client.mjs`（折叠默认隐藏/展开/按钮并排且仅父行、按钮零宽收缩 CSS 与复制按钮同款字形、hover 关系行、自动滚动开关默认开启 + 瞬时跳转 + 加载更多追加再滚、三个筛选维度 + 只筛主会话 + 子会话命中保留宿主链并自动展开（手动折叠优先）+ 空节点逐级隐藏/取消勾选保留 + 「没有匹配的会话」文案规则 + 移动端/离线过滤勾选与取消 + 三开关单下拉的触发计数/关闭态不卸载/打开态 + 面板标题 18px 对齐）；`spike/p0-v2.mjs`（`sessions/list` 透传 `parentSessionId`/`origin`）。
- **版本号**：rc.25（`package.json`）。面板设置页标题徽标与对端卡片显示 `state.version` / hello `v`。
- **面板缓存（rc.25）**：DSH 同一时刻只渲染一个 main 面板，切到别的视图会卸载本组件。`panelCache`（模块级）保存 tree / selection / transcript / transcriptFor / expanded / view / treeWidth / sessionTotals / 5 个筛选状态 / autoScroll / scrollTop，`useCachedState()` 让这些 state 在重挂载时直接取缓存：切回即还原列表、选中会话、对话内容、折叠状态、分栏宽度、筛选条件与滚动位置。重挂载时若已有 cached tree 则**跳过**立即请求（等 15s 轮询刷新）；若缓存的 transcript 正属于当前会话则**不再请求**（换会话、`强制刷新`、`加载更多` 仍会请求）。页面刷新仍从空开始。
- **生效方式**：`client.js` 是直服源码（`clientModules` 的 `clientPath`），`client-hmr` 按 bundle 统计轮询，编辑后**刷新页面**生效；
  版本号在 Host 模块导入时读取（`index.js` 顶层 `readVersion()`），HMR 不监视包内 `package.json`，故新版本需**把 `account-mesh` 行关闭再开启**（HMR 重激活）或**重启 DSH**。

### 会话界面表格与窗口拖拽（0.3.0-rc.3）

- **Markdown 表格**：对话与轨迹中的助手文本支持 GFM 表格（表头、分隔行、左/中/右对齐、行内粗体/代码/链接、`\|` 转义与行内代码中的管道）；表格外层横向滚动，窄屏不撑破对话区。`renderMarkdown` 能识别与段落相邻且无空行的表格，表格行遇到空行或其他块级语法结束。
- **macOS 窗口拖拽**：远端工作区面板头 `.am-panel-head` 标记 `data-window-drag`，由 ui-web 的唯一 drag 规则转换为窗口拖拽区；头部按钮由 base.css 自动排除，顶部/左侧红绿灯 clearance 规则保持不变。
- **自测**：`spike/p0-client.mjs` 覆盖表格渲染（含对齐、转义管道、行内代码管道）与面板头拖拽标记。

## 本机会话、本机标签与关联本机会话（0.3.0-rc.3）

- **本机会话正式化**：Host 始终把当前 DSH 实例的会话作为本地对端（`deviceId: 'local-test'`、`source: 'local'`、`deviceType: 'local'`、显示名「本机会话」）加入远端工作区树，不再只在测试模式且无真实对端时出现；`/api/tree`、`/api/peers`、`/api/transcript` 均可读取本机会话，与真实远端对端并存。
- **「本机」标签**：设备类型／状态分组新增 `local`。标签状态同时受标签选中/过滤与设置项「自动隐藏/显示本机会话(常作为测试)」影响：设置勾选时，若存在物理在线的远端会话（按未筛选的原始对端判断），本机默认隐藏；若没有，则本机默认显示。手动点击「本机」标签改变显隐会立即取消该设置并保留手动状态；精确会话筛选模式除外。
- **精确模式**：`会话id,会话id,..`（以及 `peer/sessionId`）输入格式自带隐藏的精确语义；精确筛选忽略本机与其他会隐藏会话的标签设置，保证拼接的会话全部可筛出。
- **跳到本机会话**：本机会话行在「复制会话 ID」按钮旁提供「跳到本机会话」按钮；DSH 补丁 `014-session-reveal.patch` 为 `uiWorkspace` 增加 `revealSession(sessionId)`，打开对应会话、展开左侧会话栏分组、滚动并聚焦会话行；宿主没有该 API 时回退 `openSession`。
- **关联本机会话**：本机标签显示且本机会话可见时，关联选择器可选本机会话；与被关联本地会话相同的会话在选择框禁用且不参与全选。关联条目记录 `local: true`；关联选项包含本机会话时，输入框 chip 文案改为「关联会话 · N」，全为远端会话时保持「关联远端会话 · N」，全为本机会话时为「关联本机会话 · N」。
- **关联文本三态与工具读取**：输入框发送文本按条目来源区分：全远端保持「关联远端会话 [peer/session] … 使用 `mesh_session_fetch` 工具调取远端会话信息」；混合为「关联会话：远端会话 …；本机会话 [sessionId] …（peer 填 local-test；local-test 是当前 DSH 实例，不是远端设备）」；全本地为「关联本机会话 [sessionId] …（peer 填 local-test；…无需调用 mesh_peers 或 mesh_session_list）」。`mesh.call` 与 `fetchSession` 为 `local-test` 增加只读 DataPlane 分支，使 `mesh_session_fetch` 及 list/read/summary/index 可直接读取本机会话；`mesh_peer_pair`/`mesh_peer_forget` 仍拒绝 `local-test`。
- **跳到关联会话**：本机关联条目以裸 `sessionId` 加入逗号精确列表，远端条目保持 `peer/sessionId`；跳转不再改写标签设置，精确模式屏蔽隐藏标签。
- **输入框已有文本时的 chip 编辑**：编辑 chip、取消勾选、点击输入框左侧的关联开关时，只替换或删除 `account-mesh` 的 chip 段；已有文本、其他引用 chip 和引用块保持原位（偏移按删除/替换长度重算），不再整框清空。实现读取 shell 的 `draftSnapshot`（回退 `InputState.draft` + `occurrences`），不使用不存在的 `clipboardText` 字段。
- **自测**：`spike/p0-client.mjs` 覆盖本机标签跟随、手动关闭自动隐藏、精确筛选绕过标签、跳到本机会话、关联自身禁用与 chip 文案；`spike/p0-apply.mjs` 覆盖本机会话始终可用并与真实对端并存。

## 面板与本地接口

设置 → 主账号互联：状态、传输方式（JSONL / JLC）、设备指纹、发现地址、Tailscale 探测结果、发现通道（含局域网 / Tailscale 探测）、自动隐藏/显示本机会话开关、对端设备（信任 / 撤销 / 重连）。原生 DSH 中传输卡片只显示 JSONL 并链接到夜间巡航版下载页；夜间巡航版显示 `本地到远端 巡航加速中` 或 `本地到远端 重启即出发`、站点插件精选链接，并注明手机端与远端工作区传输固定为 JLC 压缩、不受该开关影响。

### 面板速率、设备类型与登记接口（rc.18）

- 对端子行：`↓ {received}/s · ↑ {sent}/s`（两次 `/api/state` 快照的 `transfer` 累计字节差分 ÷ 实际间隔，2.5 s 轮询）；悬停详情增加设备类型、信任来源（`account` / `manual` / `ticket`）、票到期时间与 tagless 标记。
- `POST /account-mesh/api/enroll/pairing`（owner 会话）→ `{code, expiresAt}`；`POST /account-mesh/api/enroll {pairingCode, deviceId, publicKeyPem, name, platform}`（配对码鉴权）→ `{ticket, accountTag, host, expiresAt}`；方案 E 手机用 `POST /account-mesh/api/enroll/direct`（owner 会话）；`POST /account-mesh/api/enroll/ticket/revoke {ticketId}` 撤销单张票；`GET /account-mesh/api/enroll` 查状态。
- 配置：`enrollmentEnabled`（默认 true）、`deviceTicketTtlDays`（默认 30）、`pairingTtlMs`（默认 600000）、`deviceType`（`desktop`）、`requireAccountTag`（P0 调试默认 false；P1 发布 profile 设 true）。
- `serve()` 也计入入站 RPC 字节，手机主动调用时 Host 面板的 `peerViews[].transfer` 不再恒为 0，速率可见。

### 三组凭证口径（task-39）

- **手机登录链接（owner URL）**：用于手机 **网络页 → DeepSeek 账号**；QR payload 是纯 URL，不是 6 位码。
- **设备配对码（C-2）**：用于手机 **网络页 → 设备信任**，把手机加入 mesh。
- **审批配对码（phone-approval）**：属于 `dsh-phone-approval` 插件的「通知审批」页，与本插件的两种码都不是同一个东西。

## 会话数据新鲜度（cache freshness）

远端会话会持续增长，任何缓存都必须随对端变化失效，否则面板/Tool 会一直显示旧一天的对话。

- **JLC 归档缓存（Host 内存/vault）**：拉取前先通过 `sessions/export/stat` 取对端会话产物的指纹（持久化文件的大小 + mtime，无文件时用事件数与最后 seq），只有指纹与缓存记录一致才命中缓存；指纹变化立即重新拉取并按新指纹记录。对端不支持该 op 时退化为原行为。
- **面板页面缓存（HTTP 层）**：索引与 transcript 页缓存带 15 秒 TTL，`force=1` 直接绕过；重新打开同一会话时前端先用缓存重绘，同时后台 `force` 重新校验（stale-while-revalidate）。
- 验证：`spike/cache-freshness.mjs`（改指纹后必须重新拉取并看到新对话）、`spike/cache-ttl.mjs`（页面缓存过期与重开校验）。
