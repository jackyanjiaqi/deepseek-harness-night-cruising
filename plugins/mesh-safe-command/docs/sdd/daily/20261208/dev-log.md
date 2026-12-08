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

## 22:00–23:00 会话页卡片/编辑/草稿/解绑/标题/规则重算 七项修复（验收反馈）

- 会话页卡片：会话 tab 现在渲染与全局一致的条目卡片网格（快捷回复卡片 + 新增卡片），不是只有勾选列表。
- 编辑态：点「编辑」卡片原地进入编辑态（title 输入 + 3 行 content 编辑器，卡片形状不变，品牌色描边）。
- 新增语义：点「新增」在网格里插入一张空卡片；「确定创建/确定保存」走严格校验（title 1–60、text 1–2000、禁控制字符），不通过时在卡片内红字列出原因且不写盘；「保存为草稿」跳过校验，把完整副本 {title,text,kind,boundSessionId} 写入草稿区；已编辑但未确认就取消/切换 → 自动落草稿，不丢数据。
- 草稿区：外层卡片去掉，改为 2 列卡片网格（`msc-cards-2`）；草稿记录保留 kind 与 boundSessionId。
- 解绑：`/binding/delete` 把本会话每张可编辑卡片以完整副本（title+content）迁入全局草稿区（此前只迁 content）。
- 会话 tab 标题：用 shell `useSessions` 的 `byId[sid].displayTitle`，缺失时回退短 id；`title` 属性保留完整 sessionId。
- 跟随规则重算：`saveBinding` 用补丁后的卡片集重算 universe（全局文本指令 ∪ 本会话快捷回复），删除的 id 从选中集剔除，新增项在启用时默认入选，然后一次性重判四条规则；客户端 `saveQuickReplies` 同样在写入时重算。
- 版本标签：标题后 `v0.1.0-20261208.10`（host `/state` 返回插件 package 版本）。
- 另修：tab 关闭按钮由 `<button>` 改为 `role=button` 的 span（tab 本身是 button，嵌套 button 非法 HTML）。
- 测试：host 50/50，client selftest 24 PASS，syntax-ok。bump 0.1.0-20261208.10 并打包。

## 23:00–23:30 解绑跳转 / 草稿双排 / 种子不可删 / 计数不一致 修复（验收反馈）

- 解绑无反应：`onDone` 同时被「保存后刷新」和「解绑后导航」使用，导致保存也会关 tab、解绑却不关。拆成 `onDone`（保存后刷新，空实现）与 `onUnbind`（关闭会话 tab，回全局并重挂载重拉）；解绑后草稿区立即显示迁入卡片。
- 草稿区不是双排：`minmax(340px,1fr)` 在 600px 级面板下退化成单列。改为显式 `repeat(2, minmax(0,1fr))`，仅在 `max-width: 620px` 退单列。
- 种子指令（继续…最后一项 + 禁用指令）改为默认值：`seed:true`，可编辑、不可删除；老数据用 `#backfillSeedFlag` 按标题顺序补标；UI 不给种子卡片「删除」按钮，服务端 `softDelete` 抛 locked。
- 开放集计数 10/9：`state.remoteSelected` 里残留已删除/失效 id。改为「开放集 ∩ 现存文本指令」后展示与判定；服务端 `setRemoteSelected` 过滤到现存 id，`deleteCommand` 同时从全局开放集与所有会话选中集剔除并重判四条规则。
- 测试：host 51/51（含种子补标、删除剔除）、client selftest 25 PASS（含种子不可删、解绑关 tab）。bump 0.1.0-20261208.11 并打包。

## 23:30–23:50 功能性指令不参与四条规则（验收反馈）

- 明确分层：功能性指令（`off-command-for-a-while` / `mesh-grant-no-credit`）**保留在指令库、保留全部功能**，只是不参与「启用 ↔ 开放集」的四条跟随规则。
- 服务端 `isSelectable = hasTextOutput && command === 'response'`，`allTextIds()`（即四条规则的全体）只用它；新增指令的默认入选同样要求 response 类。
- 读写两侧都做净化：`state()` / `binding()` / `bindings()` 返回前剔除不在全体内的 id（含历史遗留的禁用指令 id），因此 `选中数 ≤ 总数` 恒成立，「选满 → 开关开」不会哑火。
- 客户端两处勾选区（全局开放集、会话开放集）同样只列 response 类文本指令。
- 测试：host 52/52（新增用例证明禁用指令留在库里、不进入选择器、不阻塞规则、脏写被剔除）、client 25 PASS。bump 0.1.0-20261208.12。

## 23:50–00:40 按《远程指令体验优化1》核验并实现

- 编辑区展示全部指令：每张卡显示「指令类型」（快捷回复 · 文本输出 / 禁用指令 · 功能 / 不信任指令 · 功能）+ 键（id）+ 呈现区（文本指令显示 content，功能指令显示用法说明）。功能指令只读：无编辑、无删除、无草稿。
- 补「不信任指令」种子（`mesh-grant-no-credit`，固定标签、不可编辑不可删），补齐禁用指令与不信任指令的用法说明文案（8 语言）。
- 编辑区倒序呈现（新→旧）；「新增指令 / 从草稿区创建」移到分区标题下方；新增卡片固定第一位；「从草稿区创建」下拉只列标题尚未在编辑区出现的 command 草稿，选中即以编辑态插入第一位并删除该草稿。
- 草稿改为「编辑态备份」语义：以 `key`（`cmd:<id>` / `qr:<id>` / `new:*`）覆盖保存，记录 `kind/sourceId/sourceSessionId`；编辑中 400ms 自动落草稿；取消 = 删除草稿；确定保存 = 写正式数据后删除草稿；展示卡片的「保存为草稿」按钮已移除，仅编辑态保留。
- 草稿区：合法卡片可 应用/删除，应用后草稿消失（`markApplied` 标记 deleted 并从列表移除）；不合法卡片只给 恢复编辑，不给 应用；草稿卡徽标区分 全局草稿 / 本会话草稿 / 来自会话。
- 解绑再绑定：草稿保留 `sourceSessionId`，`ensureFirstBind` 调 `rebindToSession` 把该会话草稿收回会话组（已删除的除外）。
- 功能指令不进草稿：UI 不提供入口，服务端 `saveDraft` 对功能性 sourceId 直接拒绝。
- 新增选项默认值：新增快捷回复在会话有效启用时默认选中（client 用 `sessionEnabledEffective`，服务端沿用有效开关判定）。
- 输入框快捷入口改为两级：一级优先本会话快捷回复、再全局指令，超过 8 条时末项为「更多 >>」，悬停展开二级菜单；点击外部或 Esc 同时关闭两级。
- 测试：host 54/54（含草稿覆盖/取消/应用/回收、功能指令拒绝）、client 30 PASS（类型徽标、功能卡只读、草稿恢复、两级菜单）。bump 0.1.0-20261208.13。

## 00:40–00:55 空白草稿不保存（文档补充规则）

- 规则：完全空白的草稿不保存；保存空白草稿等同删除草稿，且不出现在草稿区。
- `drafts.save` 在写入前判定 `title.trim()==='' && text.trim()===''` → 直接删除同 key（或同 id）的草稿并返回 null；只要 title / text 任一非空，就是真实草稿（用于「恢复编辑」）。
- `drafts.list` 同时过滤历史遗留的空白记录（视为已删除，`includeDeleted` 时仍可见）。
- 客户端渲染草稿区时同样过滤空白记录，避免旧数据露头；编辑态自动落草稿走同一接口，因此空白编辑不会产生任何草稿卡片。
- 测试：host 56/56（空白=删除、覆盖已有草稿、单字段非空仍保存）、client 31 PASS（空白编辑不产生草稿卡）。bump 0.1.0-20261208.14。

## 00:55–01:10 卡片标题独立成行 + 草稿应用走联动（验收反馈）

- 卡片头拆两行：第一行标题（+ 右侧键），第二行类型徽标；标题不再被徽标/id 挤成省略号。`msc-entry-head` 改为纵向两行，新增 `msc-entry-title-row` / `msc-entry-tags`。
- 草稿「应用」之前直接 `bindings.set` 追加卡券，绕过了跟随规则；现改为把 `saveBinding` 抽成 `saveBindingImpl`，applyDraft 走同一条路径：会话启用则新卡默认入选、全体覆盖则开关跟随开、清空则关。命令类草稿应用同样按「全局启用则默认入选」处理。
- 测试：host 57/57（新增「应用草稿跟随开关」用例：启用→入选且开关保持开；停用→不入选且保持关）、client 32 PASS（卡片头两行结构断言）。bump 0.1.0-20261208.15。

## 01:10–01:30 草稿应用补齐启用状态传播（验收反馈）

- 根因：新建**指令**（编辑区确定创建 / 草稿应用）只更新全局开放集，从不通知各会话选择集；会话处于启用且「已选满」时，universe 多出一条后选择集没覆盖它 → 启用按钮与选项状态脱节。
- 新增 `adoptNewCommand(record)`：新建 response 类指令时，遍历所有「有效启用」的会话，把该 id 加入其 sessionSelected 并重判四条规则（覆盖满 → 开关保持开；未满 → 只加选项）；`saveCommand`（新卡）与 `applyDraft`（命令类草稿）都调用它。
- 草稿应用：quick-reply 草稿走 `saveBindingImpl`（已含默认入选 + 四条规则）；未绑定会话的 quick-reply 草稿不可应用（服务端返回 null，UI 只给删除），避免落到 null 会话。
- 说明：本机 `~/.dsh/profiles/desktop/node_modules/dsh-mesh-safe-command` 是指向工作树的软链，改完 reload 即生效，无需重新安装。
- 测试：host 59/59（新建指令/命令草稿均被启用会话接纳、未绑定草稿拒绝应用）、client 32 PASS。bump 0.1.0-20261208.16。

## 01:30–01:50 会话页签标题单行滚动 + 会话页「从草稿区创建」

- 会话 tab 标题不再换行：`msc-tab-text` 强制 `white-space: nowrap` + `overflow-x: auto`（隐藏滚动条），单行内横向滚动看全；`title` 同时提供完整标题/会话 id 悬浮提示。
- 会话页快捷回复编辑区增加「从草稿区创建」下拉，过滤逻辑与全局一致：只列 `kind=quick-reply` 且标题不在本编辑器卡片集合里的草稿；选中后把该草稿转为编辑态卡片置顶，并删除原草稿。
- 修掉一次误入：把 `pickableQr` 相关代码同时插到了 Panel（该作用域没有 quickReplies），已移除，Panel 仍用自己的命令草稿选择器。
- 测试：client 34 PASS（单行滚动 CSS 断言、会话页草稿选择器存在）、host 59/59。bump 0.1.0-20261208.17。

## 01:50–02:10 会话页签走马灯 + 草稿 diff 保存

- 会话 tab 标题改为走马灯：新增 `TabTitle` 组件，hover 时测量 `scrollWidth - clientWidth`，写入 `--msc-marquee-travel` / `--msc-marquee-duration` 并打 `data-overflow`，由 `@keyframes msc-tab-marquee` 平移播放；短标题不溢出则不播放，始终单行、`title` 保留完整文案。
- 草稿实时保存改为 diff：进入编辑态时记录基线（新增=空、编辑=当前卡值、从草稿恢复=草稿值），只有当前值与基线不同才写草稿；编辑后又改回初始值 → 自动删掉该草稿（不残留）。空白仍不保存。
- 修一次误替换：`qrBase/qrDirty` 被同时插进 Panel，已改为 `cmdBase/cmdDirty`，两个编辑器各自一套基线。
- 测试：client 35 PASS（单行走马灯 CSS/动画断言、diff 断言、空白不产生草稿）、host 59/59。bump 0.1.0-20261208.18。

## 02:10–02:25 长标题全场景单行 + 走马灯

- 抽出共用 `Marquee` 组件（hover/focus 时量 `scrollWidth-clientWidth`，溢出才写 `--msc-marquee-travel/duration` 并打 `data-overflow`，由 `@keyframes msc-marquee-run` 平移），`TabTitle` 成为其薄封装。
- 应用到三处：会话页签标题、条目卡片标题（编辑区与草稿区共用 `entryCard`）、输入栏快捷回复弹层行（`.msc-dock-item` 改 flex + nowrap，标题用 Marquee）。
- 未溢出时不播放动画；`title` 始终保留完整文案；`:focus` 同样触发，便于键盘/聚焦查看。
- 测试：client 36 PASS（卡片与弹层标题均带 `.msc-marquee`、hover/focus 触发规则、nowrap 规则）、host 59/59。bump 0.1.0-20261208.19。

## 02:25–02:40 老数据补「不信任指令」种子

- 根因：种子只在首次运行写入（`data.seeded`），已存在的 profile 不会因为新增种子而补录，所以「不信任指令」在旧库里根本不存在。
- `ensureSeeds` 改为幂等补种：总是 `#addMissingSeeds`（按 title / command 判重）→ `#backfillSeedFlag`，任一变化才落盘；已软删的种子不会被复活。
- 用真实库副本做过演练：`~/.dsh/mesh-safe-command/commands.json` 补入 `mesh-grant-no-credit`（共 11 条），重启/reload 后编辑区即出现「不信任指令 · 功能」说明卡（只读、不可删）。
- 测试：host 60/60（新增用例覆盖「旧库补种一次、重复激活不重复、已删种子不复活」）、client 36 PASS。bump 0.1.0-20261208.20。

## 02:40–02:55 拆分「功能指令说明」区

- 全局页新增独立分区「功能指令说明」（`cardFunctionalDocs`，8 语言）：禁用指令 / 不信任指令以只读说明卡呈现（类型徽标 + 键 + 用法文案），无编辑、无删除、无草稿、不进草稿、不占编辑区位置。
- 「全局指令编辑区」只保留 `command === 'response'` 的可编辑指令，计数与倒序也只算这部分；新增/从草稿区创建仍只作用于编辑区。
- 测试：client 37 PASS（新增断言：功能指令不在编辑区、在说明区、说明区卡片无操作）、host 60/60。bump 0.1.0-20261208.21。

## 02:55–03:10 切换标签立即结束编辑态

- 之前编辑态只存在于当前挂载的组件里，切标签后组件卸载、编辑态「消失但未结算」，回来又是一张编辑卡。
- 两个编辑器各加一份卸载结算：`editRef` 记录当前编辑值与基线，`useEffect(() => () => {...}, [])` 在卸载时判断 diff——有变化就以「保存草稿」结算（写入草稿区），无变化/空白则不写；标签切换、关闭会话 tab、从全局切到会话页都走这条路径。
- 选择「保存草稿」而不是「取消」：已输入内容不丢，且与「取消=清除草稿」的语义保持一致。
- 测试：client 40 PASS（切标签后编辑态渲染消失、空白编辑不落草稿、两个编辑器均有卸载结算）、host 60/60。bump 0.1.0-20261208.22。

## 03:10–03:25 草稿「已结算」标记，修复卡片反复回到编辑态

- 现象：草稿 drf_oSewRDB5 存在，但其对应的编辑区卡片仍渲染为编辑态。
- 根因：切标签时卸载结算写入了草稿，但重新挂载时「自动从草稿恢复编辑态」的逻辑又把同一张草稿读回编辑态，形成「结算→复原」循环。
- 修复：草稿增加 `settled` 字段区分两种来源——
  - `settled:false`（自动实时保存中的编辑）→ 允许下次挂载自动恢复编辑态（崩溃/重载续编）；
  - `settled:true`（切换标签、显式保存草稿等已结算）→ 只作为草稿存在，卡片回到展示态，需要时点「恢复编辑」。
  - 历史草稿没有该字段（如 drf_oSewRDB5）按「已结算」处理，不再自动弹回编辑态。
- 测试：host 61/61（settled 写入/覆盖同 key）、client 41 PASS（恢复只看 settled=false、卸载写 settled=true）。bump 0.1.0-20261208.23。

## 03:25–03:35 开关关闭文案：未启用 → 不启用

- 中文文案 `disabled` 由「未启用」改为「不启用」，全局远端开关与会话开关共用该文案，状态胶囊同步；其他语言保持不变。
- 测试：client 42 PASS（新增断言：关闭态文案为「不启用」且字典中不再出现「未启用」）、host 61/61。bump 0.1.0-20261208.24。

## 03:35–03:50 快捷列表编辑后仍输出旧正文

- 现象：`cmd__kAWEEzg` 已改正文，输入栏快捷菜单点击仍填入旧文本「提交产物」。
- 数据核实：本机库中该指令 text 已是「编写中文 commit 并进行远端提交」，title 仍为「提交产物」——写入没问题，问题在读取端。
- 根因：`QuickRepliesDock` 的条目只在挂载时（依赖 `[sessionId]`）拉一次，composer 常驻不卸载，所以编辑后菜单一直是旧快照。
- 修复：拉取依赖加入 `open`，每次展开菜单都重新拉 `/library` + `/binding`，编辑立即生效；菜单条目仍保留会话私有优先 + 全局其次的顺序。
- 测试：host 62/62（编辑后库读取与 sessionMenu 返回新数据）、client 43 PASS（改库后下次展开即填入新正文）。bump 0.1.0-20261208.25。

## 03:50–04:05 远端调用取「当前正文」的端到端验证

- 核对链路：`session/list` 只把 messageid 与 subject id 绑定，正文不随 code 缓存；`session/invoke` 每次用 `library.get(subject)` 现取 `command.text` 再交给 submit seam。所以编辑后立刻生效。
- 新增端到端用例（走真实 op handler + 注入 submit seam）：列出取 code → 调用得到原文 → 改正文 → 再次列出取新 code → 调用得到新文；两次文本不同，且旧 code 重放返回 `wrong parameters`。
- 测试：host 63/63、client 43 PASS。bump 0.1.0-20261208.26。
