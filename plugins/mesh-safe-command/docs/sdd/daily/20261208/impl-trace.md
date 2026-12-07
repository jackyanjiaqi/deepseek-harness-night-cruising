# 实现追溯 · 设计文档 → 代码 → 测试（20261208）

> 对照 docs/sdd 01–10，标注已实现 / 部分 / 未实现。测试全量 27/27 过（`node --test test/`）。

## 01 需求

| 需求 | 状态 | 代码 | 测试 |
| --- | --- | --- | --- |
| 本地指令库 增删改 + 全局开关 + 安全提示 | ✅ | src/library.js, index.js(service), src/routes.js, client.js | core(library), host, routes |
| 种子指令 9 条 + 禁用指令(不可修改) | ✅ | src/library.js SEED_COMMANDS / SEED_OFF_COMMAND | core(library seeds+locked) |
| 会话级编辑（首绑跟随全局+复制选中） | ✅ | src/bindings.js ensureFirstBind | core(bindings), host(bound) |
| 指令结构 messageid | ✅ | src/messageid.js, src/protocol.js | core(messageid), host(invoke) |
| 禁用指令 off-command-for-a-while | ✅ | src/gates.js gate10, src/quick-reply.js lockSession | core(gates), host(off lock) |
| 不信任指令 mesh-grant-no-credit | ✅(stub revoke) | src/gates.js gate4.5, src/quick-reply.js untrust | core(gates untrust-domain), host |
| 调用日志案底 | ✅ | src/audit.js, src/store.js | core(audit), host(audit) |
| 会话快捷回复下拉 | ⚠️ guarded | client.js QuickRepliesDock | —(browser) |
| 四个错误码 | ✅ | src/protocol.js ERR | core(gates), host |
| 部署要求两端装插件 | ✅ | src/transport/index.js selectAdapter | — |
| 非 UI 模拟 | ✅ | src/quick-reply.js submit seam | host(outbox) |

## 02 架构

| 项 | 状态 | 代码 |
| --- | --- | --- |
| 分层 + 模块 | ✅ | src/* 与 index.js/client.js 对应 02 §5 |
| mesh 扩展点依赖 | ✅ | src/transport/*（account-mesh registerOps / phone register） |
| ADR A1–A9 | ✅ | 体现在 gates/quick-reply/transport |

## 03 数据模型

| 项 | 状态 | 代码 |
| --- | --- | --- |
| commands/bindings/drafts/state/audit 存储 | ✅ | src/store.js + 各模型 |
| 原子写 + 0700/0600 + 可选加密 | ✅ | src/store.js |
| bindings 继承/独立选中 | ✅ | src/bindings.js |
| 草稿区 + 孤儿迁移 | ✅ | src/drafts.js |
| messageid 生命周期 | ✅ | src/messageid.js |
| 频控/小黑屋 | ✅ | src/throttle.js |
| audit 轮转压缩（03 §6） | ✅ | src/store.js rotateAudit |

## 04 设置界面

| 项 | 状态 | 代码 |
| --- | --- | --- |
| 全局开关 + 安全提示 | ✅ | client.js Panel |
| 全局开放选中集 | ✅ | client.js Panel + /remote-selected |
| 草稿区 UI | ✅ | client.js Panel |
| 安全策略编辑 | ✅ | client.js Panel + /policy/save |
| 案底页 | ✅ | client.js Panel + /audit |
| 会话级编辑视图 | ✅ | client.js SessionEditor + /binding/* 路由 |

## 05 会话交互

| 项 | 状态 | 代码 |
| --- | --- | --- |
| 下拉完整本地集合 | ✅ | client.js QuickRepliesDock |
| 选中仅填入不发送 | ✅(best-effort) | client.js fill() |
| 斜线发现性 | ✅ | client.js commandUi |
| 远端 list/invoke + messageid | ✅ | index.js ops |

## 06 协议

| 项 | 状态 | 代码 |
| --- | --- | --- |
| op 常量 + 帧 + 错误码 | ✅ | src/protocol.js |
| 暗号校验六步 | ✅ | src/messageid.js + index.js handleSessionInvoke |
| 频控/上限 | ✅ | src/throttle.js + gates |
| audit/recent 已删除 | ✅ | 无该 op |

## 07/08 信任/部署

| 项 | 状态 | 代码 |
| --- | --- | --- |
| 信任继承 mesh | ✅ | transport + gates gate0 |
| 两域模型 | ✅(文档) | 10 §1.5；代码以 P12 同域体现 |
| 适配选择/降级 | ✅ | src/transport/index.js NullAdapter |

## 09 测试

| 项 | 状态 |
| --- | --- |
| core 11 + host 8 + routes 1 + gates-edge 6 + command/list 1 = 27 | ✅ 全过 |

## 10 安全

| 项 | 状态 | 代码 |
| --- | --- | --- |
| P1–P12 + gate 管线 | ✅ | src/gates.js |
| transcript-bound（工具/op 不返回原文） | ✅ | index.js tools/ops 只回 id/状态 |
| 加密静态（keychain） | ✅ | src/store.js |
| D4 redaction | ⏸ 拍板不做 | — |

## 未实现 / follow-up

1. 会话下拉 inputActions：已改走 CTX.uiSession（setDraft/insertText）+ 剪贴板回退；真机可达性待联调验证。
2. submit / revokeTrust 真实 seam（DSH 会话发送、account-mesh trust revoke）。
3. ~~会话级编辑的独立 UI 面板~~ 已实现（client.js SessionEditor）。
4. 真组网联调（C8：先实现后统一验证）。