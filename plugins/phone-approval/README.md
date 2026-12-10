# dsh-phone-approval · 手机审批

**把 DSH 的阻塞式审批转发到手机，手机上点「同意 / 拒绝」，桌面照常结算。**

官网 · [deepseek-harness.partyplay.top](https://deepseek-harness.partyplay.top) ｜ 插件精选 · [plugins.html](https://deepseek-harness.partyplay.top/plugins.html) ｜ [English](README.en.md)

![手机端审批通道已配对](docs/images/channel-paired.jpg)

*手机端「通知审批」页：审批通道已配对，显示通道地址 `http://192.168.5.2:47920`、插件名 `dsh-phone-approval`、设备 ID、配对时间与 ack 游标。*

---

## 它解决什么

agent 跑长任务时卡在一条审批上：要不要执行这条命令、要不要写这个文件。你在厨房、在地铁上、在另一个房间，桌面上那个弹窗就一直等着。

这个插件把审批转发到你已配对的手机。你点「同意」，它在**同一条浏览器结算路径**上应用回去——效果与在桌面点按钮完全一致（`PendingApproval.answer()`），不是伪造一个结果，也不是打开自动同意。

没配对手机时，插件的行为与没装它一模一样。

## 关键特性

| 特性 | 说明 |
| --- | --- |
| 桌面行为不变 | 观察 `approval/request` 后**立即 `next()`**，桌面弹窗照常出现，两边谁先答谁算 |
| 同一条结算路径 | 手机决定经浏览器 `client.js` 调真实的 `answer()`，与桌面点击同一 settle 路径 |
| 只有三个决定 | `allowed-once` / `rejected` / `cancelled`；**没有「始终允许」** |
| 无自动放行 | relay 永远不会自己产生 outcome；没有审批等待计时器 |
| 签名鉴权 | 每个请求用设备 Ed25519 私钥签名，一次性 nonce 防重放，撤销后 401 fail-closed |
| 只绑具体地址 | 只绑 LAN / Tailscale 的具体 IPv4，绝不 wildcard；不碰 dsh webServer 与 account-mesh |
| 省电长轮询 | `/pa/v1/wait` 后台只挂一条请求，有新审批立即返回，不必 1.5s 空转轮询 |
| 完全独立 | 不依赖 account-mesh；单独关掉 account-mesh 后手机审批照常工作 |

![手机端已授予通知权限](docs/images/channel-permission.jpg)

*同一页面（后续版本）：通知权限已授予（`granted`），ack 游标 48，可「立即轮询」或「解除配对」。手机端收到审批时就靠这条通道取 pending。*

## 安装

在 DSH 里打开 **Plugins → Add plugin**，填入：

```
dsh-phone-approval@0.2.3-alpha.4-20261210.1
```

或者用 `plugin_manager` 的 `install_bundle`，target 填 `dsh-phone-approval@0.2.3-alpha.4-20261210.1`。请写**精确版本号**：不带版本号或写 `@latest` 会装到旧版，`^0.1.0` 这类范围也不会匹配 prerelease 版本。

插件只在**完全退出并重开** DeepSeek Harness 后加载。重启后在 **设置 → 手机审批通道** 能看到配对码与可用地址。

## 用起来

1. 打开 **设置 → 手机审批通道**，记下**审批配对码**（6 位）与**审批通道地址**（形如 `100.64.0.5:47920`）。
2. 手机 App 打开「通知审批」页，填地址 + 配对码，完成配对。
3. 桌面端触发任意需要审批的操作，手机收到通知。
4. 手机点「本次允许」或「拒绝」，桌面那个弹窗同步结算；手机侧收到 ack（applied / stale / settled-desktop）。

> 注意区分三种码：**审批配对码**属于本插件（填到手机「通知审批」页）；**设备配对码（C-2）** 属于 `dsh-account-mesh`（填到手机「设备信任」页）；**手机登录链接**用于手机「DeepSeek 账号」页。三者不能混用。

## 配置

```yaml
- id: phone-approval
  config:
    enabled: true          # false = 完全卸载，行为零差异
    phoneHost: 100.64.0.5  # 省略 = 自动（Tailscale 优先，其次私有 IPv4；都没有则通道禁用）
    phonePort: 47920       # 省略 = 47920；0 = 系统分配
    pairCode: '123456'     # 省略 = 随机生成并写入插件日志
```

需要同时监听多个地址时用 `phoneHosts: ['100.64.0.5', '192.168.5.2']`，同一端口各起一个 listener。wildcard 地址会被拒绝。

## 安全边界

- 手机通道**默认只在存在 Tailscale(CGNAT) 或私有 IPv4 时启用**；只绑具体地址，不绑 `0.0.0.0`。
- 所有手机请求（配对除外）都要设备私钥签名；未配对、已撤销、nonce 重放、时间窗超限全部 401。
- 可提交的决定只有 `allowed-once` / `rejected` / `cancelled`；没有「始终允许」。
- **没有审批等待计时器**：请求一直 pending，直到桌面或手机作答，或调用方取消。
- 验收注入通道默认关闭且双门禁（`config.acceptanceTest` + 环境变量 `PHONE_APPROVAL_ACCEPTANCE=1`），生产不可开启。

## 了解更多

- [docs/DETAIL.md](docs/DETAIL.md) — 结构、端到端流程、路由契约、长轮询、验收注入与手机端接入

## 许可

MIT
