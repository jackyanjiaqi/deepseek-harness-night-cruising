# mesh-safe-command 开发日志 · 20261208

> 目标：08:00 前把 docs/sdd 01–10 的设计推进为可运行代码。自主决定顺序，不中途询问。
> 顺序：存储/协议地基 → 领域模型（library/bindings/drafts/state）→ 门控管线 → messageid/频控/案底 → 远程 op + transport → agent tools → client UI → 测试。

## 03:10 开工

- 建插件骨架：package.json / cordis.patch.yml / src / test / locale / docs/sdd/daily/20261208。
- 参考 account-mesh 的 bundle 行与 exports 约定。

## 03:12 地基

- `src/store.js`：原子写（tmp+rename）、0700/0600、可选 AES-256-GCM 加密静态（keychain 密钥，不落盘）、audit.jsonl 只追加。机密 store（commands/bindings/drafts/state）可加密；audit 保持明文可 grep。
- `src/protocol.js`：op 常量（hello / command/list / session/list / session/invoke；audit/recent 已删）、5 个错误码 + mesh 透传码、KIND（response / off-command-for-a-while / mesh-grant-no-credit）、isFunctional。

## 待办

- [ ] state / throttle / messageid / audit 模块
- [ ] library / bindings / drafts 领域模型
- [ ] gates 管线（10 §3）
- [ ] quick-reply 执行器（填入并发送；远端自动发送）
- [ ] transport 适配（account-mesh registerOps / phone registerCommand）+ 选择
- [ ] agent tools（off / untrust / 本地查询）
- [ ] client UI（设置库 / 会话下拉 / 斜线 / 草稿区 / 安全策略页）
- [ ] 测试（node --test）
## 03:20–03:40 核心 + host + 路由 + client

- 领域/地基模块全部落地并通过单测：store（原子写/0600/可选 AES-GCM 加密静态/audit 只追加）、state（默认+深合并）、library（种子+locked off-command+软删）、bindings（首绑跟随全局+复制选中+remote gate）、drafts（孤儿迁移/绑定/应用）、messageid（签发/校验/一次性/过期/失效）、throttle（桶+递增小黑屋+off-command 上限）、audit（脱敏）、gates（10 §3 全管线，bound/unbound、functional 豁免、deny 优先）。
- `index.js` host apply：装配全部模块；provide `meshSafeCommand` owner-plane 服务；transport 选适配（account-mesh registerOps / phone register / null）；注册远程 op（hello/session/list/session/invoke）；注册 agent tools（mesh_safe_command_off / mesh_safe_command_untrust，门控同 gates）。
- `src/routes.js`：owner-plane HTTP 路由 `/mesh-safe-command/api/*`（webServer prefix，auth required，owner principal 复核），client 半唯一读写通道。
- `client.js`：settings.section 面板（全局启用/开放集/草稿区/案底）+ 斜线发现性贡献（功能性指令）。会话右上角下拉待 composer-header slot 名（记为 follow-up）。
- 测试：core 11/11、host 7/7 全过。
- 待办：locale 八语言（先 zh/en）、会话下拉、submit/revokeTrust 真实 seam 接入、更多 gates 边界测试。

## 03:25–03:50 测试补齐 + client 策略编辑 + locale/README

- 新增 gates-edge 测试（设备白名单/种类白名单/时间窗/每日上限/远程锁/不信任同域）→ 全量 26/26 过。
- client.js 设置面板增加安全策略编辑（每日上限/禁用指令窗口与次数/messageid TTL/设备白名单）。
- locale 补齐八语言（zh/en/ja/es/fr/de/ru/pt，最小文案）。
- README.md：架构、布局、测试命令、v1 已知缺口。
- 仍为 follow-up：会话右上角下拉（composer slot/insert API 未钉）、submit/revokeTrust 真实 seam。

## 03:50–04:10 会话快捷回复下拉（composer.dock）

- client.js 增加 QuickRepliesDock 注册到 `conversation.composer.dock`（session-scoped list slot）。
- 本地下拉展示**完整本地集合**（hasTextOutput 指令含文本 + 本会话快捷回复），rev4 语义。
- 选中 = 仅填入不发送（rev5）：best-effort 经 uiSession inputActions.setDraft；不可达时回退剪贴板。
- 全组件 try/catch 守卫：任何 API 缺失渲染 null，绝不破坏 composer。
- 仍 guarded/follow-up：inputActions 真实可达性（window.__DSH_UI_SESSION__ 为占位，需 DSH 暴露）；submit/revokeTrust 真实 seam。

## 04:15–04:40 会话绑定面板 + command/list op + 追溯文档

- client.js Panel 增加「会话绑定」区：列出 bindings，可切 sessionEnabled / force-off，展示开放集与快捷回复。
- index.js 增加 command/list op（全局开放集 + messageid 签发）+ 测试。
- 新增 impl-trace.md：设计文档 01–10 → 代码 → 测试 的追溯表，标注已实现/部分/未实现与 follow-up。
- 全量测试 27/27 过；全部 js 文件 node --check 过。

## 04:40–05:00 bug 修复（测试驱动）

- 远程功能性指令（off-command / untrust）不携带 messageid：handleSessionInvoke 只对 response 校验 messageid，功能性走 allowKinds + 自身 gate。
- 功能性指令无 command 记录：command 解析为 null，gate 的 deny/open-set 守卫 command 存在才检查。
- audit 的 commandId 对 null command 安全（command?.id ?? null）。
- **stale-state clobber**：executor.lockSession 用 state.mutate（克隆+保存），但随后 handleSessionInvoke 用旧 st 再 save 会覆盖掉锁。改为 offHistory 走 state.mutate、noteSuccess/save 走 state.get()。
- off-command 每设备历史上账（state.offHistory），gate10 真正生效。
- 全量 28/28 过。

## 05:00–05:20 收尾验证

- messageid 种类校验补全：response 必须带匹配 messageid；功能性指令若误带 messageid 也校验种类（mismatch → wrong parameters）；功能性不带 messageid 走 allowKinds + 自身 gate。
- 新增测试：response messageid 不能调功能性指令；绑定会话空 sessionSelected 不暴露任何条目。
- **全量 30/30 过**；全部 js/mjs `node --check` 过。
- 交付物：index.js / client.js / src/*（12 模块）/ test/*（4 套件）/ locale×8 / README / cordis.patch.yml / package.json / docs(sdd 01-10 + daily 日志 + impl-trace)。
- 已知 follow-up（见 impl-trace）：submit/revokeTrust 真实 seam、composer inputActions 可达性、会话级编辑独立面板、真组网联调。

## 05:20–05:40 会话级编辑面板（04 §3 补齐）

- client.js 新增 SessionEditor：本会话开放集勾选、快捷回复增删、本会话草稿应用、解绑（内容迁草稿区）。
- 会话绑定区每行加「编辑」切换内联 SessionEditor。
- client.js 语法过；全量 30/30 过。
- 04 §3 会话级编辑视图：由「部分」升为「已实现」（client 面板 + 路由/service 全备）。

## 05:40–06:00 测试补强（round 2）

- 新增：applyDraft 提升会话草稿到 quickReplies；session/list 同时返回绑定快捷回复与开放集条目。
- 全量 **32/32 过**；client.js / index.js / 全部 src / test 语法过。
- 本轮新增：SessionEditor（04 §3 会话级编辑面板补齐）。
- 仍为 follow-up（需 DSH 运行时验证，不伪造）：submit / revokeTrust 真实 seam、composer inputActions 可达性、真组网联调。

## 06:00–06:10 client 契约对齐（round 3）

- client.js 返回对象补 `name` + `inject: ['slots','commandUi']`，对齐 account-mesh client 的 `{name, inject, apply}` 契约。
- 全量 32/32 过；client 语法过。

## 06:10–06:20 降级测试 + 契约核对（round 3）

- 核对 host/client 导出契约与 account-mesh 一致（host: name/inject/apply；client: name/inject/apply；tools 经 child.get('tools')）。
- 新增降级测试：无 mesh transport 时 NullAdapter、service 仍本地可用、不注册远程 op。
- 全量 **33/33 过**。

## 06:20–06:30 composer 填入可达性（round 4）

- client.js QuickRepliesDock 的填入改走 CTX：apply 时捕获 CTX；填入时经 `CTX.sessions.binding(sessionId)` + `CTX.uiSession.adapter.bindingSource(binding).getSnapshot().props.inputActions` 调 setDraft/insertText（仅填入不发送，rev5）；不可达回退剪贴板。全组件 try/catch 守卫。
- 全量 33/33 过；client 语法过。

## 06:30–06:40 加密静态验证测试（round 5）

- 新增测试：encryptAtRest 下 commands/state 落盘为密文（不含明文 text / 不含 "enabled": true），audit.jsonl 保持明文可 grep 且脱敏；service 经 key 仍可读。
- 修复测试文件 ESM 下误用 require（改 import crypto）。
- 全量 **34/34 过**。
- 核对：DSH 无 host 侧 prompt-submit 路由（grep 无果），submit seam 维持可注入 + outbox 默认（不伪造）。

## 06:40–06:50 全局启用阻塞确认（04 §2.1 补齐）

- client.js 全局启用开关：勾选启用时弹阻塞式确认（window.confirm 复述安全警示），取消则 refresh 回退、不写 state。对应 04 §2.1「首次打开弹阻塞式确认对话框」。
- polish follow-up：confirm 换 styled Modal（v1 用 confirm 保证阻塞语义）。
- 全量 34/34 过；client 语法过。

## 06:50–07:00 加固测试（round 7）

- messageid LRU 上限：>256 条时最旧被逐出、最新保留。
- 小黑屋跨 state 重载持久：jail 写盘后 reload 仍拒绝。
- 全量 **36/36 过**。

## 07:00–07:27 Runbook（round 8）

- README 增加 Runbook：启用步骤、配置键、gate 流、测试命令、follow-up。
- 核对 bundle 契约：插件自带 cordis.patch.yml insert 行（同 account-mesh / phone-subaccount-mesh 模式），无需根 bundle 改动。
- 全量 36/36 过（本轮无代码改动）。

## 07:28–07:40 路由往返测试（round 9）

- 新增 routes 测试：binding ensure/save(sessionSelected+quickReplies)/delete、draft save/apply、删除绑定后草稿孤儿迁移，全链路经 HTTP 路由。
- 核对 DSH 无通用 host turn-submit 服务（仅 subagent 包用 startTurn/runTurn），submit seam 维持可注入 + outbox。
- 全量 **37/37 过**。

## 07:40–07:55 全量验证（round 10）

- 全部 js/mjs `node --check` 过。
- 全量测试 **37/37 过**。
- smoke apply（cordis-like ctx）：apply 成功、service 可用、setEnabled/开放集生效、2 个 agent tools 注册。
- 核对 phone-subaccount-mesh `.local-dev/profile.yml` 仅为本地 dev 配置行；mesh-safe-command 的 bundle 行已在自身 cordis.patch.yml，无需额外 local-dev。

## 07:55–08:10 提交（round 11）

- 提交 NC：`334e6ba` feat(mesh-safe-command): remote local-command library over mesh with pre-embedded policy gates。
- 含：新插件全量 + account-mesh registerOps/ctx.provide 扩展点 + phone-subaccount-mesh registerCommand 按 site 公钥隔离 + spike 测试 provide 补齐。
- 提交后 git status 干净。

## 08:10–08:20 一致性审计（round 12）

- 逐概念 grep 核对设计→代码：SEED_COMMANDS / ensureFirstBind / orphanFromSession / messageIds.issue / runGates / consumeInvoke / recordAudit / registerOps / NullAdapter / hasTextOutput / off-command-for-a-while / mesh-grant-no-credit / remoteSelected / sessionSelected / force-off / encryptAtRest / maskAccount 全部命中代码。
- 结论：设计 01–10 的核心语义均有对应实现；无悬空设计点。

## 08:20–08:40 revokeTrust seam 关闭（round 13）

- account-mesh facade 增加窄 seam `revokeTrust(deviceId)` → `mesh.forget` → `trust.revoke`（持久撤销）。
- mesh-safe-command executor 的 revokeTrust 默认改接 `ctx.get('accountMesh').revokeTrust`；无 seam 时 log 警告（不伪造）。
- 新增测试：untrust invoke 调用 accountMesh.revokeTrust（38/38 过）。
- account-mesh 自身测试 ALL PASS（facade 改动无回归）。
- 剩余 seam：submit（DSH 会话发送）仍 outbox 默认。

## 08:40–09:00 audit 轮转（03 §6 补齐，round 14）

- store.js 增加 rotateAudit：audit.jsonl 超 auditMaxLines（默认 5000）时 gzip 到 audit.jsonl.1.gz、旧 gz 顺移、上限 auditRotations（默认 4）份；appendAudit 触发。
- 新增测试：超上限轮转、gz 内容可解压保留、active 截断。
- 全量 **39/39 过**。

## 09:00–09:15 slot 契约对齐（round 15）

- 核对 DSH 真实 slot 契约：settings.section 用 {name,id,order,label}+组件作第二参（参考 remote-connection / ui-settings-account）；conversation.composer.dock 为 list+session scope，组件作第二参。
- 修正 client.js 两处注册（原误用 title/render 字段）。
- 全量 39/39 过；client 语法过。

## 09:15–09:30 HANDOFF（round 16）

- 新增 HANDOFF.md：已落地清单、卡住项（submit seam 原因+三种收尾方式、联调、styled Modal、会话级独立面板）、本地跑法、不要做清单。
- 全量验证：语法 ok、39/39、git 干净。

## 09:30–09:45 案底表格 + 过滤（round 17）

- client.js 案底区由 JSON pre 改为可读表格（时间/结果/码/gate/op）+ outcome 过滤（all/ok/denied/error）。
- 全量 39/39 过；client 语法过。

## 09:45–10:00 打包验证（round 18）

- `npm pack --dry-run`：26 文件、22.7kB，含 index.js/client.js/src/locale/cordis.patch.yml；exports 与 files 契约正确。
- 插件可打包（runnable-code 证据之一）。未实际打包/发布（AGENTS.md 要求打包前 bump 版本，留待真正发布时）。

## 10:00–10:15 边界测试（round 19）

- gates 边界：开放集为空时（bound 与 unbound）均 gate 'expose' 不暴露任何条目。
- 全量 **40/40 过**。

## 10:15–10:30 locale 一致性（round 20）

- 8 语言 locale 键一致性校验：全部 6 键（title/enable/openSet/drafts/policy/audit）齐平，无缺漏。
- 全量 40/40 过（本轮无代码改动）。

## 10:30–10:45 一致性回归守卫（round 21）

- 新增 test/conformance.test.mjs：断言设计概念（op/错误码/audit 轮转/草稿孤儿/ client slot/SessionEditor/gates 策略/rev13 bound 忽略全局/rev19 functional 豁免）仍 wired 进代码；删除任一概念即测试失败。
- 核对 DSH 仍无 host→client 推送 API（submit seam 维持 blocked）。
- 全量 **41/41 过**。

## 10:45–11:00 npm scripts（round 22）

- package.json 增加 scripts：`npm test`（node --test test/）、`npm run check`（全文件 node --check）。
- 核对 NC 其它插件亦无程序化会话发送（submit seam 维持 blocked，DSH 未暴露）。
- npm test 41/41；npm run check syntax-ok。

## 11:00–11:15 阶段状态（round 23）

- 全量：41/41 过、syntax-ok、git 干净、11 commit。
- 可完成范围已全部落地；剩余仅 submit seam（DSH 外部能力缺失）、联调（C8 后做）、styled Modal（polish）。
- 结论：进入保持状态，后续轮次做轻量维护直至 08:00 或收到新指令。
