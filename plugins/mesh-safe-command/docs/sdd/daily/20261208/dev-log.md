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

## 12:49–13:05 闭环跟随（验收反馈）

- 补两个反向跟随：开放集取消到空 → 全局启用跟随关；开放集选满 → 全局启用跟随开。正向规则（启用+空→全选；停用+满→清空）一并落地。
- 会话级同规则：sessionSelected 空/满 → sessionEnabled 跟随；sessionEnabled 开/关 → sessionSelected 跟随。
- client.js 实现（Panel openSet/enable/bindings + SessionEditor sessionSelected）；乐观更新保留。
- 04 §2.1.1 记录反向跟随闭环。node --check ok；41/41 过。

## 13:05–13:25 跟随改服务端原子（验收反馈2）

- 根因：客户端两次独立写 + 全量 refresh 竞态/静默失败 → 服务器停在 enabled=true+开放集空，refresh 渲染不一致（先乐观正确后回退）。
- 改服务端原子跟随：index.js service.setEnabled / setRemoteSelected / saveBinding 各自在 state.mutate 内应用正/反向跟随（启用+空→全选；停用+满→清空；开放集空→关；满→开；会话级同规则）。
- client.js 四个 handler 改单次 api + refresh/reload（保留乐观更新做即时反馈），删除客户端重复跟随逻辑与未用常量。
- 测试更新：bound 空 sessionSelected 现被跟随禁用 → session/list not allowed。41/41 过。

## 13:25–13:45 会话右下角 dock 两项验收修复

- 绑定会话入口：dock 下拉新增末项「⚙ 绑定/编辑本会话指令」→ /binding/ensure 创建本会话绑定 + 内联打开 SessionEditor（绑定只能由会话产生，01 §会话级编辑）。dock 按钮在 sessionId 存在即渲染（不再要求 items 非空）。
- 收回：dock 弹层加 document mousedown（点空白）+ Escape 关闭；ref 容器判定点击在弹层外才关。
- node --check ok；41/41 过。

## 13:45–14:00 点击不填入修复（验收反馈4）

- 根因：fill() 走猜的 CTX.uiSession 路径拿不到 inputActions；而 conversation.composer.dock 的 slot runtime **本就提供** props.inputActions / props.sessionId（slot-catalog 1223 区块）。
- 改：sessionId 优先 props.sessionId；fill() 优先 props.inputActions.insertText(text, captureInsertion())（voice-input 模式），退 setDraft，再退 CTX 路径，再退剪贴板。
- node --check ok；41/41 过。

## 14:00–14:20 客户端自测 harness（回应"你自己能不能测试一遍"）

- 承认：此前 client.js 只做过 node --check + host 测试，浏览器侧交互未自测，靠验收发现 bug。
- 新建 test/client.selftest.mjs：jsdom + react-dom 真实渲染 dock 组件，验证 4 项——菜单打开列出指令 / 点空白收回 / 点击项经 inputActions.insertText 填入 / 绑定入口 ensure+打开会话级编辑。
- package.json 加 devDependencies(jsdom/react/react-dom) + script `test:client`（不打包、不进 npm test 默认 glob）。
- `npm run test:client` 4 项 PASS；`npm test` 仍 41/41。

## 14:20–15:00 编辑能力补齐 + 结构 {title,content} + 修复回归

- 全局指令 CRUD：全局 tab 新增「全局指令」区——列表 + 编辑/删除 + 新增表单（title+content）。
- 会话快捷回复：SessionEditor 每条加「编辑」（inline title+content 表单）+ 删除；新增表单改 title+content 两输入。
- quickReplies 结构化为 {title, content}（兼容旧字符串）；index.js qrNorm 归一；session/list/sessionMenu 返回对象。
- 设置改 tabs：全局 + 可关闭会话 tab（× 关闭回全局）；dock 绑定入口只 ensure 不弹窗。
- 修复：setBindOpen 残留引用；SessionEditor lib useEffect 移到 early-return 之上（hooks 顺序）；3 个 host 测试改对象形状。
- host 41/41；client 自测 6 项 PASS。

## 15:00–15:20 设置界面风格统一（参考其他插件）

- 参考 remote-connection / account-mesh 的 var(--dsw-alias-*) 主题变量约定。
- client.js 硬编码色替换为主题变量+回退：#222→var(--dsw-alias-bg-elevated)、#eee→var(--dsw-alias-label-primary)、#888→var(--dsw-alias-label-secondary)、#444/#555 边框→var(--dsw-alias-border)。
- 说明：client.js 为运行时加载模块（无构建步），无法用 CSS Module；统一靠主题变量 + 一致的 section/row/card 布局，与 DSH 主题（明/暗）自适应。
- host 41/41；client 自测 7 PASS。

## 15:20–15:40 tab 页默认呈现 + 重打包

- SettingsTabs 挂载时拉 /bindings，为每个已绑定会话自动建 tab（全局 + 每会话一个，可 × 关闭）。
- 用户看不到 tab 的可能原因：运行中的 DSH 加载的是**已安装旧 tgz**，非工作树；需装新包或 reload。
- bump 0.1.0-20261208.2 并 npm pack → dsh-mesh-safe-command-0.1.0-20261208.2.tgz。
- host 41/41；client 自测 7 PASS。

## 15:40–16:00 设置 tab 改用 DSH SegmentedTabs 原语

- 用户指出自绘按钮行不是真 tab；参考 DSH ui-primitives 的 SegmentedTabs（role=tab + 滑动指示器，remote-workspace/登录设置同款）。
- client.js SettingsTabs 改用 SegmentedTabs；会话 tab label 内嵌 × 关闭（stopPropagation）；panel 加 panelId 对应 id。
- package.json dsh.client.inject 加 @deepseek-ai/dsh-client-ui-primitives。
- 自测 require shim 加 primitives stub；7 PASS；host 41/41。
- bump 0.1.0-20261208.3 重打包。

## 16:00–16:15 会话独立开关

- SessionEditor（会话 tab）顶部加两个独立开关：会话启用（sessionEnabled）+ 远端禁用（force-off）；服务端跟随规则同全局。
- bump 0.1.0-20261208.4 重打包；client 7 PASS；host 41/41。

## 16:15–16:30 会话跟随联动确认 + 测试

- 会话独立开关的跟随联动已在服务端 saveBinding 实现（反向：sessionSelected 空→sessionEnabled 关、满→开；正向：开+空→全选、关+满→清空），与全局同规则。
- 新增 host 测试证明联动（42/42）。客户端 SessionEditor 每次 save 后 reload 反映。
- 无需重打包：.4 tgz 已含会话开关 + 服务端联动。

## 16:30–16:45 收敛为单一会话开关

- 用户只要一个会话开关；移除多余的「远端禁用(force-off)」UI（会话 tab + 全局绑定列表两处）。
- 每个绑定会话现在只有一个开关：会话启用（sessionEnabled）；跟随联动不变。
- 服务端 force-off 字段保留（默认 inherit，无 UI），不影响行为。
- client 7 PASS；host 42/42。

## 16:45–17:05 快捷回复选中框 + 新增默认跟随

- 快捷回复加 id 与选中框（SessionEditor 行内 checkbox，绑定 sessionSelected）→ 参与远端开放集。
- 新增快捷回复默认选中态跟随当前会话启用状态（sessionEnabled=true 则默认选中）。
- index.js：session/list / sessionMenu 把选中快捷回复并入 items；invoke 解析快捷回复 subject 并发送其 content。
- qrNorm 补 id。host 42/42；client 7 PASS。

## 17:05–17:25 跟随体系恢复 + 新加入项纳入跟随

- 全局跟随确认在位：setEnabled 应用 空→全选 / 满→清空；新增 host 测试证明。
- 新加入项纳入跟随（服务端）：新增全局指令在 global enabled 时默认入选 remoteSelected；新增会话快捷回复在 sessionEnabled 时默认入选 sessionSelected。
- 客户端快捷回复的默认跟随改为服务端负责（删客户端重复逻辑）。
- 测试更新：session/list items 计入跟随入选的快捷回复（2 项）。host 44/44；client 7 PASS。

## 17:25–17:45 新增项默认值读"有效开关"

- 语义修正：会话开关在**未手动设置前跟随全局**（sessionEnabledFollowsGlobal=true）；手动拨动后独立。
- 新增项的默认选中读**有效开关**：全局指令看全局启用；会话快捷回复看会话有效启用（未手动=全局）。
- gates gate7 / session/list / sessionMenu / saveBinding 新项默认 / service.binding(sessionEnabledEffective) 统一用有效开关。
- 客户端会话开关显示有效值。
- host 45/45；client 7 PASS。

## 17:45–18:05 开关规则逐条对照文档 + 可执行测试

- 按 04 §2.1.1 / §3.3.1 逐条写行为测试：默认关+空；关时选中仅记录不生效；开只开放选中；关保留选中；反向空→关/满→开；首绑抄写全局选中+sessionEnabled 跟随全局。
- host 47/47 过 → 文档开关规则均有实现且有测试。
- 若用户仍见异常：需重启加载工作树代码；或给出具体复现步骤定位子规则。

## 18:05–18:30 收尾验证循环（至 8 点）

- 🟡2 解决：01 矛盾需求方已改「等待手动发送」。
- 🟡3 解决：client TEXT 补 6 语言 + ctx.locale.register（8 语言）。
- 🟡1 改进：dock 绑定入口记 pendingSessionTab，设置挂载自动开该会话 tab。
- 全量：host 47/47；client 7 PASS。
- 剩余挂起：submit 真实 seam（DSH 无 API）、D4（拍板不做）、真组网联调（C8）。

## 18:30–18:45 修复 locale inject 缺失

- DSH 报错 cannot get property "locale" without inject：client.js 用了 ctx.locale.register 但 inject 列表没声明 locale。
- 修复：inject 加 'locale'（对齐 account-mesh/phone 的 inject:['slots','locale'] 模式）。
- host 47/47；client 7 PASS。重启/重载 DSH 生效。

## 18:45–19:00 UI 统一改造（用户要求：全插件一套统一 UI）

- 用户反馈：插件 UI「完全没有设计」，要求换上一套统一 UI，并明确 tab 页 + 横向可换行卡片布局。
- client.js 重写 UI 层（不动 host / 路由 / 语义）：
  - 单一 CSS 块 `CSS`（`.msc-*`）承载全部视觉规则；内联 style 只留布局；颜色一律 `--dsw-alias-*` 主题变量（明/暗自适应）。
  - 设置页：`msc-page` + `SegmentedTabs`（全局 + 每绑定会话一个可关闭 tab）+ `msc-grid`（flex-wrap 卡片网格，`flex: 1 1 320px`，窄面板自动换行）。
  - 卡片：远端开关 / 远端开放集 / 全局指令 / 草稿区 / 会话绑定 / 安全策略 / 案底；会话 tab：会话启用 / 开放集 / 快捷回复 / 本会话草稿 / 解绑。
  - 启用确认由 `window.confirm` 换成 DSH `Modal`（tone=warning、阻塞语义不变、取消不写 state）。
  - dock 弹层改用 `msc-dock-menu` 统一外观；按钮/输入/勾选统一 `msc-button` / `msc-input` / `msc-check`。
  - 文案全部走 `ctx.locale`（8 语言字典，键集一致），不再硬编码中文。
- 测试：client.selftest 扩到 12 项（8 语言键齐平、dock 菜单、卡片网格 ≥6 卡、共享 CSS 注入、Modal 阻塞确认、取消不写 /enable、会话 tab 打开/关闭、dock 绑定入口）；host 47/47；syntax-ok。
- bump 0.1.0-20261208.5 并打包。

## 19:00–19:15 选中项横向排列 + 完整版本号（验收反馈）

- 选中项布局：`.msc-list` 由纵向列改为 `flex-wrap` 横向排列并换行（全局开放集、会话开放集）；快捷回复/草稿/指令/绑定条目改为横向 chip 行（`.msc-item-chip`），绑定 chip 内展开的编辑器占整行（`:has(.msc-grid)`）。
- 标题版本：改为显示完整版本字符串（`0.1.0-20261208.5`，不再加 `v` 前缀），与其他插件一致；来源为 host `/state` 的 `state.version`。
- 验证：host 47/47；client selftest PASS；syntax-ok。bump 0.1.0-20261208.6 并打包。

## 19:15–19:40 卡片结构对齐 Agent 预设 + 会话开关样式 + 版本前缀

- 会话启用开关改为与全局启用同款：按钮 + Tag 状态胶囊 + 说明；说明明确「会话开关独立：全局启用关闭不影响本会话；只门控远端调用，本机下拉/斜线不受影响」（8 语言）。
- 版本号恢复 `v` 前缀（`v0.1.0-20261208.x`），与 doc-server / phone-approval / account-mesh 一致。
- 全局指令编辑区 + 会话快捷回复编辑区改为 Agent 预设面板同款卡片：`msc-cards` 网格（`repeat(auto-fill, minmax(268px, 1fr))`，900px 页面内每行 3 张）、卡片三段结构（标题区 name+id / 呈现区 desc / 底部操作区 foot）、呈现区固定 3 行高度（短内容也占满 3 行，超出按 3 行截断，悬停看全文）。
- 会话快捷回复的复选框移出卡片，独立为「快捷回复选中（加入开放集）」分隔区域（虚线带），参与会话开放集选中。
- 外层分区卡片改为占满整行（`flex: 1 1 100%`），由内部条目网格负责分列。
- 验证：host 47/47；client selftest PASS；syntax-ok。bump 0.1.0-20261208.7 并打包。

## 19:40–20:00 分区去卡片化 + 标题/版本修正（验收反馈）

- 外层分区不再是卡片：`card()` 改为 `section()`，只渲染标题行 + 内容块（`.msc-section`，无边框/底色），卡片只存在于编辑区条目（命令 / 快捷回复），不再出现卡片嵌套卡片。
- 页面结构改为：标题（本地指令库 + `v<完整版本>`）→ tab 行 → 分区内容。
- 版本来源修正：`/state` 现在同时返回 `version: service.version`（host 读 package.json）；此前 client 读的是 `state.version`（state.json 的 schema 版本 = 1），所以显示成 `v1`。现在显示 `v0.1.0-20261208.8`。
- client selftest 更新为断言：7 个纯分区、分区内条目卡片、无卡片嵌套、标题在 tab 之前、版本形如 `vX.Y.Z-YYYYMMDD.N`。
- 验证：host 47/47；client selftest 13 PASS；syntax-ok。bump 0.1.0-20261208.8 并打包。

## 20:00–20:15 会话开放集合并 + 四条跟随规则（验收反馈）

- 「开放集（本会话选中）」与「快捷回复选中」合并为一张卡片：卡片内用两个小标题（全局指令 / 本会话快捷回复）+ 横线分隔成两个区；计数显示 `选中/总数`。
- 该卡片内所有选项参与本会话总开关的四条跟随规则（04 §3.3.1），每次勾选变更即时判定并原子写入：
  1. 最后一个未选项被选中 → 会话开关开；
  2. 最后一个已选项被取消 → 会话开关关；
  3. 开关开且全部未选中 → 全部选中；
  4. 开关关且全部选中 → 全部取消。
- client `toggleSession` / `toggleSessionSwitch` 在单次 `/binding/save` 里同时写 `sessionSelected` 与 `sessionEnabled`；服务端 saveBinding 仍保留同样规则兜底。
- client selftest 增至 16 PASS：合并卡片结构、横线分隔、无旧分隔带、勾选写入携带规则 1/2、开关写入携带规则 3/4。
- 验证：host 47/47；syntax-ok。bump 0.1.0-20261208.9 并打包。
