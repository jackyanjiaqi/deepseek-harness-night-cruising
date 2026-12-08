# 文档 vs 实现 核对报告（20261208）

> 逐份文档核对：✅ 已实现 · 🟡 部分 · ⛔ 未实现/挂起。证据为代码位置或测试。

## 01 基于mesh网络的远程指令体系

| 需求 | 状态 | 证据 |
| --- | --- | --- |
| 本地指令库 增删改 | ✅ | client 全局指令 CRUD（/library/save、/library/delete）；src/library.js |
| 默认全局禁用 + 手动打开 + 安全提示 | ✅ | client 启用开关 + window.confirm 复述警示；index setEnabled |
| 初始全局快捷回复可修改 | ✅ | src/library.js SEED_COMMANDS（9 条）+ 可编辑 |
| 会话级编辑由会话内跳转 | 🟡 | dock「绑定/编辑本会话指令」ensure 绑定 + 建设置 tab；但**不自动跳转/打开**设置到该会话编辑视图 |
| 会话标签无法手动创建 | ✅ | 绑定只能由 ensure（会话侧）产生；无手动建绑定 UI |
| 独立禁用 | ✅(按最新意图收敛) | 单一会话开关；force-off 弃用（04 §3.4） |
| 指令结构 {command, messageid} | ✅ | src/protocol.js OP；index handleSessionInvoke |
| 指令id 不固定会过期、随时查询 | ✅ | src/messageid.js TTL + 单次使用 |
| 调用日志案底 | ✅ | src/audit.js 只追加 + 脱敏 |
| 下拉选中"自动发送" | 🟡 文档自相矛盾 | 01 §会话快捷回复说自动发送、§本机能力说本机不发送；实现取**本机不发送、远端 invoke 自动发送** |
| 最后一项"编辑指令"跳转 | 🟡 | 入口在（dock 末项），但不导航到设置编辑视图 |
| 四个错误码 | ✅ | src/protocol.js ERR；gates |
| 部署要求两端装插件 | ✅ | src/transport/index.js 降级 NullAdapter |
| 非 UI 模拟 | ✅ | src/quick-reply.js 走会话发送入口 |

## 02 总体架构与模块划分

| 需求 | 状态 | 证据 |
| --- | --- | --- |
| 分层 + 模块布局 | ✅ | src/* 与 index/client 对应 02 §5 |
| mesh 扩展点（account-mesh registerOps / phone registerCommand） | ✅ | account-mesh/index.js、phone-subaccount-mesh/index.js |
| 适配层选择 + 降级 | ✅ | src/transport/index.js |

## 03 数据模型与持久化

| 需求 | 状态 | 证据 |
| --- | --- | --- |
| commands/bindings/drafts/state/audit 存储 | ✅ | src/store.js + 各模型 |
| 原子写 + 0700/0600 + 可选加密 | ✅ | src/store.js |
| bindings 继承/独立选中/跟随全局 | ✅ | src/bindings.js + index effSessionEnabled |
| 草稿区 + 孤儿迁移 | ✅ | src/drafts.js orphanFromSession |
| messageid 生命周期 | ✅ | src/messageid.js |
| 频控/小黑屋 | ✅ | src/throttle.js |
| audit 脱敏 + 轮转 | ✅ | src/audit.js + store rotateAudit |
| 版本迁移 | ✅ | 03 §8 + 缺省补齐 |

## 04 本地指令库与设置界面

| 需求 | 状态 | 证据 |
| --- | --- | --- |
| 全局开关 + 阻塞确认 | ✅ | client window.confirm |
| 全局开放选中集 + 闭环跟随 | ✅ | index setRemoteSelected/setEnabled + 测试 |
| 全局指令 CRUD | ✅ | client 全局指令区 |
| 草稿区 UI | ✅ | client 草稿区 |
| 绑定列表 + 打开 tab | ✅ | client 绑定区 |
| 安全策略 UI | ✅ | client 策略区 |
| 案底表格 + 过滤 | ✅ | client 案底区 |
| 设置 tabs（全局+会话，可关闭） | ✅ | client SettingsTabs + SegmentedTabs |
| 会话级编辑（开放集/快捷回复/草稿/解绑/独立开关） | ✅ | client SessionEditor |
| 八语言文案 | 🟡 | locale/*.json 存在但 client.js 用内联 TEXT.zh/en，未接 locale 服务 |

## 05 会话快捷回复与对话框交互

| 需求 | 状态 | 证据 |
| --- | --- | --- |
| dock 下拉完整本地集合 | ✅ | client QuickRepliesDock |
| 选中仅填入不发送 | ✅ | fill() 走 inputActions.setDraft/insertText |
| 点空白/Esc 收回 | ✅ | dock useEffect |
| 绑定入口 | ✅ | dock 末项 ensure |
| 斜线功能指令发现 | ✅ | client commandUi.register |
| 远端 list/invoke + messageid | ✅ | index ops |

## 06 远程调用协议与错误语义

| 需求 | 状态 | 证据 |
| --- | --- | --- |
| op 命名 + 帧 + 错误码 | ✅ | src/protocol.js |
| 暗号(messageid)校验 | ✅ | index handleSessionInvoke |
| 频控/上限 | ✅ | throttle + gates |
| audit/recent 已删除 | ✅ | 无该 op |

## 07 安全信任与审计

| 需求 | 状态 | 证据 |
| --- | --- | --- |
| 信任继承 mesh | ✅ | transport + gates gate0 |
| 案底不可抵赖 | ✅ | audit 只追加 |
| revokeTrust seam | ✅ | index → accountMesh.revokeTrust |
| transcript-bound | ✅ | 工具/op 不返回机密原文 |

## 08 部署兼容与降级

| 需求 | 状态 | 证据 |
| --- | --- | --- |
| 两端都装 + 降级 | ✅ | transport NullAdapter |
| 子账号域中转说明 | ✅ | 08 §2.5 文档 |
| 真组网联调 | ⛔ 挂起 | C8 约定后做 |

## 09 测试与验收

| 需求 | 状态 | 证据 |
| --- | --- | --- |
| 单元/集成/边界/一致性测试 | ✅ | test/* 47 host + 7 client |
| 手动验收脚本 | ✅ | HANDOFF |

## 10 安全策略与配置配合

| 需求 | 状态 | 证据 |
| --- | --- | --- |
| P1–P12 + gate 管线 | ✅ | src/gates.js |
| 加密静态 | ✅ | store encryptAtRest |
| D4 远端 redaction | ⛔ 挂起 | 用户拍板不做 |
| 两域模型 | ✅ 文档 | 10 §1.5 |

## 汇总：未实现/部分/挂起

1. 🟡→✅ dock「编辑指令」：ensure 绑定 + 记 pendingSessionTab，设置挂载时自动打开该会话 tab（不强制弹出设置面板）。
2. ✅ 01 矛盾已由需求方修正为「等待手动发送」。
3. ✅ 八语言：client TEXT 补 ja/es/fr/de/ru/pt 并 ctx.locale.register。
4. ⛔ submit 真实 seam：DSH 无 host 会话发送 API，outbox 默认（不伪造）。
5. ⛔ D4 远端 redaction：用户拍板挂起。
6. ⛔ 真组网联调：C8 挂起。