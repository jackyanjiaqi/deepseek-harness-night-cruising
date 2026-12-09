# HANDOFF · mesh-safe-command 实现状态与待办（20261208）

> 给接手人的最短路径：已做什么、卡在哪、怎么收尾。设计见 `docs/sdd/01…10`，追溯见 `impl-trace.md`，逐轮日志见 `dev-log.md`。

> **2026-12-09 更新**：本文件第 1 项「submit seam」已完成——已接入 Host 的 `sessionController.prompt`（`mode: 'queue'`，注入接管，投递失败如实回传）；同时补上发起侧 `mesh_safe_command_remote`（两步：list 取一次性 id / send 只发 id），op 注册改为 `ctx.inject(['accountMesh'])` 迟到接管，报文不再携带正文。测试 81/81，版本 `0.1.0-20261209.4`。当前状态：**准备阶段完成，等待实际发起远端调用**；详情见 `docs/sdd/daily/20261209/dev-log.md`。

## 已落地（可运行、已测试、已提交）

- **host**：`index.js` + `src/`（store/state/library/bindings/drafts/messageid/throttle/audit/gates/quick-reply/protocol/routes/transport）。远程 op：`safe-command/hello|command/list|session/list|session/invoke`。agent tools：`mesh_safe_command_off|untrust`。owner-plane HTTP 路由 `/mesh-safe-command/api/*`。
- **client**：设置面板（启用+阻塞确认/开放集/草稿/会话绑定+会话级编辑/安全策略/案底）、composer 快捷回复下拉（guarded）、斜线发现性。
- **安全**：P1–P12 + gate 管线（10 §3）；transcript-bound（工具/op 不返回机密原文）；机密 store 0700/0600 + 可选 AES-256-GCM（keychain 密钥）；audit 只追加+脱敏+轮转。
- **测试**：39/39（core/host/routes/gates-edge）。`node --test test/`。
- **提交**：`334e6ba` `f24c97d` `92dfcaa` `74b7cee` `80c0c8e`。

## 卡住 / 待办（按优先级）

1. ~~**submit seam（远程 invoke 自动发送）**~~ **已完成（2026-12-09）**：`sessionController.prompt` 就是 host 侧入口，`submit` 默认实现已接上（`mode: 'queue'`、注入接管、失败回传）；不再写 outbox 冒充成功。
2. **真组网联调**（C8 约定后做）：account-mesh 双机 + phone 真机；验证 op 注册/门控/案底/下拉。
3. **styled Modal**：启用确认现为阻塞 `window.confirm`（满足 04 §2.1 阻塞+知晓语义）；polish 换 DSH Modal（shell.overlay，参考 account-mesh TrustRequestHost）。
4. **会话级编辑独立面板**：已有 SessionEditor 内联于绑定区；如需独立入口再加。

## 如何本地跑

```
cd plugins/mesh-safe-command
node --test test/          # 39 测试
node -e "import('./index.js').then(m=>{ /* 见 test/host.test.mjs 的 fakeCtx */ })"
```

bundle 行在自身 `cordis.patch.yml`（id `mesh-safe-command`）；安装用 `plugin_manager.install_bundle` 或 Plugins→Add plugin。

## 不要做

- 不要为 submit 伪造成功（outbox 默认是故意的）。
- 不要改 account-mesh 的只读白名单语义；本插件的 op 走独立扩展点 `registerOps`。
- 不要把机密原文写进 audit / 日志 / op 响应（transcript-bound）。
