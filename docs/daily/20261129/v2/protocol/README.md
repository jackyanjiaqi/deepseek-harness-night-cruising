# v2 P0-A 协议真值与联调工具

本目录是 v2「手机端接入 dsh-account-mesh P2P」的**协议真值层**：可执行的 Node 假手机、dsh 侧测试宿主、三端共用的黄金样本。

| 产物 | 位置 | 作用 |
|---|---|---|
| Node 假手机 | `scripts/v2/p2p/p0-phone-node.mjs` | 手写手机侧协议实现（UDP + 信令 + WebRTC + Ed25519 hello），断言 P0-A 七条 |
| dsh 测试宿主 | `scripts/v2/p2p/p0-host-node.mjs` | 真实 Mesh 实例 + 固定测试身份 + UDP 监听 + JSON 状态输出，给 Flutter/Tauri 联调 |
| 黄金样本生成/对拍 | `scripts/v2/p2p/vectors-node.mjs` | `--generate` 生成 `vectors/*.json`；`--verify` 对拍（37 项） |
| 共享工具 | `scripts/v2/p2p/lib/common.mjs` | 路径、假 DSH 服务上下文、端口探测、LAN IP、状态快照 |
| 黄金样本 | `vectors/*.json`（13 个文件） | announce/query、sig 分片与签名原文、hello/hello-ack、rpc、ping/pong、revoke、JLCB 二进制帧 |
| 实现注意 | [`实现注意.md`](./实现注意.md) | 逐字节契约、常量、错误处理、**已知缺口 A1/A2**、待验证项 |
| 跑通记录 | [`跑通记录.md`](./跑通记录.md) | 本机实际运行输出与复现命令 |

所有运行期写入都在 `<repo>/.toolchain/v2-p2p/`（DSH_HOME、日志、host-state.json），**不写 `$HOME`、不写父工程**；父工程 `../deepseek-harness-night-cruising/plugins/account-mesh` 只读引用。

---

## 1. 三条命令

```sh
source .toolchain/env.sh          # 必须：node/python 等工具链；HOME 重定向到 .toolchain/home

# ① 协议真值（七组断言，约 20s）
node scripts/v2/p2p/p0-phone-node.mjs

# ② dsh 侧测试宿主（给移动端联调，常驻）
node scripts/v2/p2p/p0-host-node.mjs                     # 自动选端口；stdout 输出 JSON 行
node scripts/v2/p2p/p0-host-node.mjs --port 47832        # 指定端口
node scripts/v2/p2p/p0-host-node.mjs --state             # 只输出一次状态后退出

# ③ 黄金样本（生成后自动对拍）
node scripts/v2/p2p/vectors-node.mjs --generate
node scripts/v2/p2p/vectors-node.mjs --verify             # 默认动作
```

## 2. 端口与地址（重要）

- 协议默认发现端口是 **47831**。但**本机（macOS）上正在运行的 DSH app 已经占用 UDP 47831**；两个 `SO_REUSEADDR` socket 共用同一端口时，单播回包会被投递到另一个进程。`p0-host-node.mjs` 已实现自动避让：`--auto-port 1`（默认）会从 47831 起找到空闲端口，并在 `type=ready` 的 `host.portFallback` 里说明；手机端**以 ready JSON 的 `host.port` 为准**。
- 联调地址（以本机实测为例）：LAN `192.168.5.2`、端口取 ready JSON；Android 模拟器把 host 当作 `10.0.2.2`（同端口）。
- `p0-phone-node.mjs` 默认用测试端口 **47832**（可用 `--port` / `P2P_TEST_PORT` 覆盖），避免与真实 DSH 抢 47831。

## 3. host 给 Flutter/Tauri 的接口

stdout 每行一个 JSON：

| type | 内容 |
|---|---|
| `ready` | `host.{lanIp,port,requestedPort,portFallback,deviceId,name,fingerprint,publicKeyPem,accountTag,testUserId,protocol,product,version,signalEndpoint}` + `tips` + `paths` |
| `peer` | 事件：`discovered / trusted / untrusted / verified / unverified / link / revoked / unrevoked / lost` |
| `state` | 全量快照（默认每 2s）：`peers[].{deviceId,name,source,address,online,trusted,revoked,pendingTrust,verified,link,rttMs,fingerprint,pairCode,version,transfer,trustedAt,lastSeenAt,announced,observed}`、`channels`、`pendingTrust`、`transferTotals`、`observedEndpoints`、`signalEndpoint` |
| `command` | stdin 命令的执行结果 |
| `stopped` | 退出 |

stdin 命令：`state`、`pair <deviceId|shortId|name>`、`forget <deviceId>`、`reconnect <deviceId>`、`probe <addr:port> [lan|tailnet]`、`quit`。
启动参数：`--port`、`--interval`、`--auto-port 0`、`--auto-pair 0`、`--pair`、`--forget`、`--signal-endpoint auto|observed|announced`、`--state`、`--state-file`。
状态文件：`.toolchain/v2-p2p/host-state.json`（原子写，移动端可直接读，避免解析 stdout）。

### 3.1 观察端点 / 模拟器 NAT 模式（`--signal-endpoint`）

Android 模拟器（QEMU user-mode NAT）对 host 是对称 NAT：手机→host 的 UDP 能到 host，但 host 看到的源地址/源端口是 NAT 映射。host 若按 announce 里的 `port` 发 offer/answer/ice，会被 NAT 挡掉。

- host 会从**收到的每一条该 peer 的 UDP 报文**记录 `observed = {address, port, at, via}`；
- `--signal-endpoint auto`（默认）：当 `observed.address` 是本机地址且 `observed.port != peer.announced.port` 时，把信令改发 observed 端点（真实 LAN/Tailscale 不会满足该条件，行为不变）；
- `observed` / `announced`：强制指定；
- state JSON 同时输出 `peers[].announced` 与 `peers[].observed`；
- 实现方式是**测试宿主专用包装层**（包装 `mesh.sendSignal` 与 `discovery.handleMessage`，发完立刻还原 peer 字段），生产 dsh 代码与协议语义零改动。

> ⚠️ 诚实的预期：observed 模式能让 host→手机 的 **offer/answer/ice 信令送达**，但 ICE 连通性检查是**双向**的，host 仍到不了手机 announce 的私网候选 → **纯模拟器上 DataChannel/hello/RTT 预期仍失败**。模拟器可验收：discovery / tag / 分片重组 / Ed25519 签名 / answer 产出；完整 E2E 需要真机同 LAN 或 Tailscale（详见 `实现注意.md` §5）。

## 4. 移动端对接顺序（建议）

1. **UDP 发现**：绑定 `0.0.0.0:<本地端口>`，向 host 的 `lanIp:port`（模拟器 `10.0.2.2:port`）发 `query`/`announce`（样本见 `vectors/announce.json`、`vectors/query.json`）；收到 host 的 announce 后记录其 `dev/pk/port`。
2. **校验**：`v=1`、`product=dsh-account-mesh`、`tag` 与 dsh 的 `accountTag` 一致；`pk` 是 base64url 的 **PEM SPKI 文本**。
3. **等信任**：host 默认 `auto-pair` 开启（发现即信任）；要复现真实流程用 `--auto-pair 0` 再 `pair`/`forget`。未信任时 host 丢弃信令。
4. **信令**：host 是逻辑发起方（`deviceId` 字典序小的发 offer），手机按 `vectors/signal-offer.json` 验签后回 `answer`（`vectors/signal-answer.json`），随后持续发 `ice`。
5. **DataChannel**：三个 label 必须齐 `mesh-rpc`(ordered) / `mesh-ping`(unordered, maxRetransmits 0) / `mesh-bin`(ordered)；`mesh-rpc` 打开后双方各自发 `hello`（`vectors/hello.json`）。
6. **心跳**：收到 `{t:'ping',at}` 在 `mesh-rpc` 上回 `{op:'pong',at}`（`vectors/ping-pong.json`），host 侧才会出现 `rttMs`。
7. **RPC**：`{id,op,params}` → `{id,ok,result|err}`（`vectors/rpc.json`）。
8. **撤销**：收到 `kind=revoke` 的签名信令后本地置 revoked 并断链（`vectors/revoke.json`）。

## 5. 三端单测怎么用 fixtures

- 统一入口 `vectors/inputs.json`：固定 userId/accountTag/room/deviceId/端口/nonce/分片参数、两把 Ed25519 公钥指纹、pairCode。
- `vectors/keys.json`：固定测试密钥（仅测试）；Ed25519 签名确定性 → 样本可重复生成（`--generate` 后 `--verify` 会逐字节比对 13 个文件）。
- 每个 sig 样本都带 `signedBytes`（签名原文），Rust/Dart 只需按它验签即可，不必自己推导拼接顺序。
- `mesh-bin-block.json` 给出 JLCB 帧的 hex/base64 与布局，可直接做二进制解析单测。

## 6. 验收命令（CI 可跑）

```sh
source .toolchain/env.sh
node scripts/v2/p2p/p0-phone-node.mjs      # 期望最后一行 ALL PASS（18 项）
node scripts/v2/p2p/p0-host-node.mjs --state | tail -1   # 期望 type=state 且 state.status=ready
node scripts/v2/p2p/vectors-node.mjs       # 期望 VECTORS ALL PASS（37 项）
```
