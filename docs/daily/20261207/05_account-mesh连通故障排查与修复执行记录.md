# account-mesh 连通故障排查与修复执行记录

日期为 2026-12-07。用户报告：能 ping 通 100.103.126.56（mac-studio / 网球王子的Mac Studio），对方面板显示在线，但 account-mesh 始终连不上。排查分两层：本机 WebRTC 栈（已修复）与 mac-studio 侧（待处理）。

## 连通性基线（本机 → mac-studio）

| 检查 | 结果 |
| --- | --- |
| ICMP ping | ✓ RTT ~68ms，0 丢包 |
| TCP 11234（MLX Serve） | ✓ HTTP 401，0.13s —— TCP 经 Tailscale 可达 |
| TCP 47831 / 22 | connection refused —— 无监听，但包已到达对端协议栈 |
| tailscale status | mac-studio 在线但**仅经中继**（Relay=hkg，无 direct 路径） |
| 发现通道 UDP 47831 | ✓ 双向：本机能收到 mac-studio 的帧（found peer、lastSeen 持续刷新）；本机启动后 ~70ms 即收到对端响应（与中继 RTT 吻合），说明本机发出的查询能到达对端 |

结论：IP 层与 Tailscale 路径（含中继 UDP）均正常，故障在 WebRTC 数据通道层。

## 根因一（本机，已修复）：node-datachannel 原生模块被双份 dlopen

- account-mesh 与 phone-subaccount-mesh 各自依赖 node-datachannel 0.33.6，node_modules 中是两份独立的 .node 文件（inode 不同）。
- phone-subaccount-mesh 的 `src/rtc.js` 在插件加载时顶层 `await import('node-datachannel')`；account-mesh 的 `src/transport.js` 在首次连接时才延迟 import。因此宿主进程里 phone-subaccount 的副本总是先加载。
- 同一进程 dlopen 第二份原生 addon 时，其 ThreadSafeFunction 被取消（独立复现：`[Error: ThreadSafeCallback cancelled]` + DEP0168 警告），PeerConnection 永久静默：不发 localDescription、不收集 ICE 候选、不绑定任何 socket。account-mesh 表现为链接卡在 `connecting` 且 mesh.log 连 `sent offer` 都没有。
- 时间线：12-07 10:33 phone-subaccount-mesh 的依赖被重装（node-datachannel 自此可加载）；10:34 应用重启后 account-mesh 的 WebRTC 彻底死亡。此前（10:31 会话）单实例尚健康，offer 能发出。
- 修复：[transport.js](../../../plugins/account-mesh/src/transport.js) 与 [rtc.js](../../../plugins/phone-subaccount-mesh/src/rtc.js) 改用 `globalThis[Symbol.for('dsh.node-datachannel')]` 共享同一实例——先登记者注册，后到者复用，进程内永远只 dlopen 一份。
- 验证：双插件模拟脚本（先载 rtc.js 再开 PeerLink）修复后 20ms 出 offer + 3 候选，修复前 `desc=false candidates=0`；phone-subaccount-mesh 测试 17/17 通过；plugin_manager 切换 account-mesh 行触发 HMR 逐出变更模块并按新代码重启，mesh.log 恢复 `sent offer`/ICE/`state connecting` 且 ICE socket（UDP *:51855 等）正常绑定。

## 根因二（mac-studio 侧，待处理）：对端 WebRTC 层无响应

- 自 12-04 20:11（本地）起，mac-studio 对本机**没有回过任何信令帧**（无 offer/answer/ice，mesh.log 全量检索确认），而其发现通道始终活跃（应答查询、持续发帧）。
- 本机的 offer 必然已到达对端：与查询走同一 socket、同一目的地址，查询有应答。对端 mesh 收到信令却不回应，指向其 WebRTC 层已死或丢帧。
- 最可能是 mac-studio 上同样的双份 dlopen 问题（同一 NC 工作区、同样两个插件都装 node-datachannel），时间点与 12-04 晚间的故障起点吻合。
- 已排除：版本不兼容（alpha.1→alpha.9 之间 signaling.js/discovery.js/roomOf/PROTOCOL_VERSION 无 wire 变化）；签名或 room 不匹配（identity.json 自 11-23 未变）；网络路径（发现通道 UDP 双向可达）。
- 处理：把两处修复文件同步到 mac-studio（git 同步或拷贝），重启其 DSH 或切换 account-mesh 插件行；随后在 mac-studio 上查看 `~/.dsh/account-mesh/mesh.log`，应能看到 `received offer from adc121ec…`（本机会话设备 id 前缀），之后链接即可建立。

## 遗留

- mac-studio 的 Tailscale 仅走中继（打洞未成功），RTT ~68ms。不影响本次故障（UDP 经中继可达，12-04 上午曾成功连接），但值得单独优化直连。
- account-mesh 启动日志中的 `mcpPort is set but mcpToken is empty; refusing to start the MCP endpoint`：profile 配置 `mcpPort: 47990` 而 `mcpToken: ''`，MCP 端点未启动，与本次故障无关，需要配 token 或去掉 mcpPort。