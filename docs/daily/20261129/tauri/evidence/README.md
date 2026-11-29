# Tauri v2 P0 E2E 证据索引

采集环境：macOS + `emulator-5554`（Android 36, arm64-v8a）+ `scripts/v2/p2p/p0-host-node.mjs`（真实 account-mesh Mesh 实例）。
手机 App：`com.nightcruising.tauri`（Tauri v2 P0 构建；debug 构建用于联调，release universal 已归档）。

| 文件 | 内容 | 对应用例 |
| --- | --- | --- |
| `e2e-02-tauri-home.png` | Tauri App 首页（Tauri WebView 徽标、四 tab：电台/小游戏/网络/设置） | 基础可用性 |
| `e2e-03-tauri-mesh.png` | 网络页：| 设备 **P0 dsh host (macOS)** `host-p0-mac`；pills：在线 / 已信任 / **已认证** / 链路 open / RTT 3 ms；pairCode 206346；↑1.1KB ↓1.4KB | G0'-D / G0'-E / G0'-F |
| `e2e-04-tauri-mesh-stats.png` | 连通与速率：UDP 监听 0.0.0.0:47831 (10.0.2.16)、RTT 2ms、DataChannel 字节、UDP 字节、信令帧 3/5/0、状态文件路径 | G0'-D / G0'-F |
| `e2e-06-mesh-rate-ui.png` | 速率自测按钮（RPC×10） | G0'-F |
| `e2e-07-mesh-rate-result.png` | **最近自测速率 91.6 KB/s**、实时 DataChannel 669 B/s、DataChannel ↑1.5KB ↓2.6KB、RTT 2ms | G0'-F |
| `e2e-phone-summary.json` / `phone-p2p-state-final.json` | 手机侧权威 state（`p2p-state.json`）：link open、verified true、rttMs 2、pairCode、transfer、统计含 `lastMeasuredBps=93833` | G0'-D/E/F |
| `host-verified-state.json` | host 进程 stdout state JSON：手机 peer `verified:true`、`link:'open'`、`rttMs:2`、`version:'0.2.2-v2-p0'`、observed endpoint 127.0.0.1:61745、pairCode 206346 | G0'-D/E/F |
| `host-peer-events.jsonl` | host peer 事件流（discovered → trusted → link connecting/open） | G0'-D/E |
| `phone-p2p-state.json` | 联调中段快照 | 参考 |
| `phone-nc-p2p.log` | 手机 logcat `[nc-p2p]` 信令收发诊断（只含短 deviceId / kind，无密钥） | G0'-E |
| `e2e-09-release-*.png`（窗口复测后补） | release APK（0.3.0-20261129v2）安装后的 E2E 复测截图 | G0'-K |

说明：
- 两台 App 曾同时在 emulator 上争用 47831/前台，导致过 `Send failed EPERM` 与 host observed 端点陈旧；
  Tauri 侧已补「bind 失败回退临时端口 + announce 报实际端口」，并在 lead 协调下让出模拟器窗口后复测。
- host 侧证据取**我们 host 进程自己的 stdout**（`.toolchain/v2-p2p/host-state.json` 为 shared 文件，多实例互相覆盖，
  不作为权威证据）。
