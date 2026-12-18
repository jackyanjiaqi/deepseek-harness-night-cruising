# dsh-account-mesh · 主账号互联

**让登录同一个 DeepSeek 账号的多台 DSH 互相看见：会话、工作区、文件，只读互通。**

官网 · [deepseek-harness.partyplay.top](https://deepseek-harness.partyplay.top) ｜ 插件精选 · [plugins.html](https://deepseek-harness.partyplay.top/plugins.html) ｜ [English](README.en.md)

![手机端设备与信任（P2P）卡](docs/images/peer-trust.jpg)

*手机端「设备与信任（P2P）」：对端在线、已信任、已认证，链路 open、RTT 2 ms，并附累计上下行字节（↑1.7 KB / ↓2.8 KB）。*

---

## 它解决什么

你在公司台式机上跑着一段长会话，回到家打开笔记本，想接着让另一个 agent 参考那边的上下文——过去只能复制粘贴，或者把整个仓库同步一遍。

装上这个插件，两台机器登录同一账号后：

- 笔记本上的 agent 可以直接 `mesh_session_list` 看到台式机的会话列表，`mesh_session_read` 读窗口，`mesh_session_summary` 一次读完并总结；
- 也可以 `mesh_workspace_list` 看那边的目录，`mesh_file_read` 读文本文件；
- 全程**只读**。没有写入、没有 prompt、没有 shell、没有任何任意命令通道。

不需要中继服务器，也不上传任何东西到云：两台机器在局域网或 Tailscale 组网上**直连**，用 WebRTC 数据通道传输，握手阶段用 Ed25519 设备密钥做认证。

## 关键特性

| 特性 | 说明 |
| --- | --- |
| 只读白名单 | 固定 op 白名单，不存在写入 / prompt / shell / 任意命令路径 |
| 设备身份 | Ed25519 设备密钥；数据通道上做 nonce 挑战，绑定本地信任表 |
| 首次信任不自动放行 | 陌生设备只出现在发现列表；开启同账号自动排队后会弹**阻塞式对话框**要你亲自选 |
| 撤销持久生效 | `revoked` 写盘，心跳与 announce 冲不掉；只有显式重新配对能恢复 |
| 双通道组网 | UDP 组播覆盖物理网段 + `tailscale status` 单播探测覆盖 tailnet（组播不跨 Tailscale） |
| 无超时设计 | 没有 RPC / 连接 / 空闲期限，只有你主动取消、真实错误或链路状态变化会结束工作 |
| 可选的 MCP 端点 | 配 `mcpPort` 后，同一套只读工具以 MCP streamable-HTTP 暴露给外部客户端 |
| 关联会话（含本机） | 本地会话可关联远端会话或本机会话；「本机」标签跟随在线远端会话与自动隐藏设置；输入框自动填入 chip，全远端显示「关联远端会话」，混合显示「关联会话」，全本机显示「关联本机会话」；输入文本按远端/本机分组并指导模型用 `mesh_session_fetch`（本机 `peer` 填 `local-test`）读取；本机会话可一键跳到左侧会话栏（需 Night Cruising 宿主补丁） |

![手机端 DeepSeek 账号卡（方案 E · owner Remote）](docs/images/account-owner-remote.jpg)

*手机端「DeepSeek 账号」卡（方案 E · owner Remote）：粘贴带 launch token 的 URL 即可读取账号并接入 mesh；面板里另给出二维码，扫码即可。*

## 安装

在 DSH 里打开 **Plugins → Add plugin**，填入：

```
dsh-account-mesh@0.3.0-rc.3-20261216.1
```

或者用 `plugin_manager` 的 `install_bundle`，target 同样填 `dsh-account-mesh@0.3.0-rc.3-20261216.1`。请写**精确版本号**：不带版本号或写 `@latest` 会装到旧版，`^0.1.0` 这类范围也不会匹配 prerelease 版本。

两个平台的原生加速模块随包安装（`native/` 里按平台命名），宿主只加载与本机匹配的那一个。缺少本机产物时会自动退回 JSONL 分段传输，连接与保险柜不受影响。

## 用起来

1. 两台（或多台）设备都装好插件，**登录同一个 DeepSeek 账号**，必要时重启 DSH。
2. 打开 **设置 → 主账号互联**，确认「发现地址」里能看到局域网 / Tailscale 地址。
3. 对端出现在设备列表后，点「信任」完成配对；或在 agent 里调 `mesh_peer_pair`。
4. 让 agent 干活：

```
帮我看看另一台机器上最近的会话，挑一个讲讲进展
```

agent 会自己调 `mesh_peers` → `mesh_session_list` → `mesh_session_summary`。

## agent 工具

`mesh_status`、`mesh_peers`、`mesh_session_list`、`mesh_session_read`、`mesh_session_index`、`mesh_session_summary`、`mesh_session_fetch`、`mesh_workspace_list`、`mesh_file_read`、`mesh_peer_pair`、`mesh_peer_forget`。

其中 `mesh_session_fetch` 走 JLC 二进制块通道把整份会话拉进本地内存并返回投影 transcript；`mesh_session_summary` 分页读完整个远端会话，返回纯文本，适合一次总结一段远端对话。

## 托管保险柜

手机端打开一个远端会话时，走的是「热开柜 → 未命中则 JLC 块拉取 → 自动托管」：档案只传一次，之后每次只换一把小钥匙，密文留在本机，开柜密钥由远端按代发放。

![手机端保险柜页](docs/images/vault-waiting.jpg)

*手机端保险柜页（尚未发现已信任设备时的空态）：页面明示选择会话后的自动流程，并等待 dsh 设备接入。*

## 安全边界（请读一遍）

- **只读**：不提供把内容写回远端的能力，也不改写远端会话日志。
- **首次信任要你点头**：`autoTrustSameAccount` 默认关闭。同账号只是一个自称的 tag，局域网内可被冒充，所以默认要求人工确认。
- **撤销不会自己恢复**：被撤销的设备必须显式重新信任。
- **范围限局域网与 tailnet**：跨公网需要自建信令与 STUN/TURN，当前未实现。
- **文件读取限域**：限制在工作区、会话工作目录与 `allowRoots` 内，`realpath` 之后校验（TOCTOU 未完全消除）。
- **受管终端可能不可用**：公司 EDR 或强制 VPN 会拦 ICE 的 UDP，表现为「能发现、能交换信令，但连接超时 failed」。
- **状态文件**：`$DSH_HOME/account-mesh/` 下 `identity.json`、`peers.json`、`tickets.json`、`mesh.log`，权限均为 `0600`。

## 了解更多

- [docs/DETAIL.md](docs/DETAIL.md) — 完整能力、接口、配置项、限制与版本变更
- [docs/托管保险柜与本地缓存.md](docs/托管保险柜与本地缓存.md) — 托管保险柜协议设计
- [docs/JSONL会话数据压缩.md](docs/JSONL会话数据压缩.md) — JLC 压缩容器格式
- [docs/RELEASE.md](docs/RELEASE.md) — 发布前检查清单

设计上遵循发行版的「无超时」约定：不设任何会中断在途工作的期限，只由调用方取消、真实错误和传输状态变化结束工作。

## 许可

MIT
