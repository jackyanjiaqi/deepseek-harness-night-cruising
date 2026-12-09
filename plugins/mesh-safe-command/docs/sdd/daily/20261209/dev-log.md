# mesh-safe-command 开发日志 · 20261209

> 承接 20261208 批次。目标：让「远端指令」能从对端真正发起、投递进目标会话，并保持正文不外泄。

## 21:00 状态备注（准备阶段完成，等待实际发起远端调用）

本轮把「远端指令」从协议可调用推进到端到端可用，四处断点全部修掉：

1. **agent 工具定义不符合 Host 契约**
   - 之前三个工具用顶层 `properties`/`required`、没有 `output`，`tools.register` 不接受；本机工具表里一直看不到。
   - 改为 Host 契约：`parameters`（JSON Schema，`additionalProperties:false`）+ `output: { schema, render }`。
2. **op 从未注册（行序问题）**
   - `apply()` 时 `selectAdapter(ctx)` 读 `accountMesh`；但 profile 里 `account-mesh` 是 patch 层显式行，晚于 bundle 层的本插件加载，拿到的永远是 NullAdapter。
   - 改为 `ctx.inject(['accountMesh'], …)` 迟到接管：`accountMesh` 一出现就挂载 4 个 `safe-command/*` op，并把 transport 切成 outbound；同一 mesh 不重复注册。
3. **缺发起侧**
   - 新增 `src/remote-call.js` + agent tool `mesh_safe_command_remote`。
   - 两步 API：`list` 只签发/返回「标题 + 一次性 messageid」；`send` 只收 `messageid`（没有 title、没有正文），执行者不替用户做选择。
   - 用户说文本 → agent 从 list 里选对应 id → 执行者只转发该 id；被调用方用 id 解析自己的指令正文。
4. **submit seam 接到真实会话**
   - `QuickReplyExecutor.submit` 默认实现从「写 outbox」改为 `sessionController.prompt({ requestId, sessionId, mode:'queue', content:[{type:'text'}] })`，`sessionController` 同样按注入接管。
   - `handleSessionInvoke` 改 async：投递成功后才消费 messageid、写审计；缺 seam → `not allowed`，prompt 抛错 → 原样回传（如 `session/not-found`），不再假装成功。

## 报文脱敏（安全策略）

- `session/list` 的 `quickReplies` 只回 `{ id, title }`，去掉 `content`（此前快捷回复正文会随列表回给对端）。
- `session/invoke` 只回 `{ sent, sessionId }`，去掉内部 `commandId`。
- 调用侧 `send` 结果同步去掉 `commandId`。
- 新增测试断言：`session/list`、`session/invoke` 的完整 JSON 里不得出现指令正文（用 `title ≠ text` 的指令 + 带正文的快捷回复构造），正文只在被调用方本地、由 id 解析；调用方只能按标题猜，事后读目标会话才能确认实际发送内容。

## 测试与版本

- `npm test`（`node --test test/*.test.mjs`；Node 24 不再接受目录参数）→ **81/81 通过**；`npm run check` → syntax-ok。
- 关键用例：两步 list/send、title 无法改正文、重放被拒、未知 id 被拒、迟到挂载、缺 seam 诚实失败、prompt 拒绝透传、报文不含正文。
- 版本：`0.1.0-20261209.4`；提交：`362bef4`（发起侧 + 工具契约）、`83baf34`（prompt seam）、`a93a57a`（两步 id API）、`312b10d`（报文脱敏）。

## 本机对外可调（当前配置）

- `enabled: true`，开放集 9 条：继续 / 给我结论 / 按你建议 / 提交产物 / 构建编译 / 启动服务 / 选第一项 / 选中间项 / 最后一项（均 `response` + 一次性码）。
- 无会话绑定 → 未绑定会话走全局开放集；功能类 `off-command-for-a-while` / `mesh-grant-no-credit` 不在开放集，按 `allowKinds` 放行。
- 审计尚无任何远端调用记录。

## 下一步（等实际发起）

- 远端那台仍是旧代码（`index.js` 417 行、版本 `.26`，op 未注册，`hello` 返回 `unknown method`）；需要 `git pull` 到 `312b10d` 并重启。
- 之后由远端执行 `list → send(messageid)`，本机会话收到对应指令正文并开始回复；这一步即为「实际跑通」的验收点。

## 21:55 首次真实发起：失败 → 根因是 submit seam 少了 AbortSignal（已修）

- 实况：本机（`4852f673…da6`）对 `JIAQIdeMac-mini` 的会话 `5a99299b…` 走 `list → send`（"给我结论"，`msg_yHzbC_AxvNTyE5EZ`），返回
  `{ ok:false, stage:'send', code:'internal', message:"Cannot read properties of undefined (reading 'throwIfAborted')" }`。
  目标会话 `nextSeq` 仍为 1473（末项 seq 1472），说明**没有投递**，messageid 也未被消费。
- 根因：Host 的 `SessionController.prompt(request, signal)` 第一句就是 `signal.throwIfAborted()`
  （`packages/api/session-controller/src/index.ts:284`）。插件 submit seam 只传了 `request`，
  第二个位置参数 `signal` 为 `undefined` → TypeError，被协议层归一为 `internal`。
  这正好解释了为什么 81 项测试全绿：测试里的 fake `prompt(request)` 只有一个参数，把契约缺口掩盖了。
- 修复：`submitToSession` 每次投递带一个 `AbortController.signal`（**不设任何超时**，仅在本插件卸载时统一 abort，
  符合「不许给模型请求设超时」）；测试 fake 改为按两参契约校验，单参调用会让 invoke 用例直接失败（已临时回退验证过）。
- 版本 `0.1.0-20261209.5`，测试 81/81。
- 远端仍需 `git pull` + 重启（拿到本次修复）后再 `list → send` 重试；在它重启前，本机发起必然还是同一条 TypeError。

## 22:55 远端对话区分（来源标记 + 审计可回溯）

事故：admin-jysg-2301-SER 的远程指令成功投进本会话后，那条 `user` 消息与我本人输入**形态完全一致**，
我把它当成了人给的选项（「最后一项」），还差点按它去执行四项判断里的最后一项。

根因（Host 侧契约）：`SessionController.prompt` 的 `source` 由 Host 自己算——
`principal` **只**在「非 owner 的 Remote 调用方」时写入，而插件是进程内调用，`ctx.invocation` 为空，
所以 principal 缺省 = 「owner 本人」。`SessionPromptRequest` 也没有 source/principal 字段，
`PrincipalMap` 目前只有 `owner` 一种。结论：不改 Host 核心，就没法在 source 上做区分。

因此这轮做两件事（都不碰 Host 只读白名单、不改 DSH 核心）：

1. **正文首行来源标记**：投递时正文变成
   `[远端指令 · <peerName 或 deviceId>]\n<命令正文>`。
   - 只取 mesh 身份，**不含正文**；单行、去控制字符、去方括号、48 字符封顶，防止对端用设备名注入第二行或伪造标记；
   - 目标会话里人、agent、转录三方都能一眼看出「这不是本人打的字」；
   - 正文在标记之后逐字保留（测试断言 `rest.join('\n') === cmd.text`）。
2. **审计可回溯**：`submitToSession` 自己生成 `requestId` 并返回，invoke 成功行写入
   `requestId`；转录里 `user/message.source.rpcId` 就是同一个 id —— 于是「这条消息是谁发起的」
   可以从会话反查到审计行（peer/commandId/时间）。
   顺带修了一个真 bug：`recordAudit` 读的是 `entry.messageid`，而调用方传的是 `messageId`，
   所以**案底里的 messageId 一直是 null**（现在两种写法都认）。

为什么不用 source 打标（记录取舍）：principal 只能由 Host 的 Remote 网关写入；
插件要么自造 principal kind（Host 序列化/校验不认），要么改核心 —— 两者都越界。

- 版本 `0.1.0-20261209.6`；测试 **83/83**（新增：标记命中 + 正文完整、恶意设备名不可伪造/不可换行、
  审计 requestId 与 prompt requestId 一致）。
- 未提交（等人工验收）。
