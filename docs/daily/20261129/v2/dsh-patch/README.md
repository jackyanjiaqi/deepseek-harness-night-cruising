# v2 dsh 侧 P0 改动（account-mesh rc.18）— 应用与验证记录

> 范围：跨工程改动 `../deepseek-harness-night-cruising/plugins/account-mesh`（M1 面板连通速率、M2 手机 peer 结构化标识、C-2 设备委派票/配对登记、M3 tag 策略、A1 入站计数、A2 多分片信令修复、A4 并发 refresh 去重）。
> 状态：**已应用**到父工程**工作树**（未 git commit，按团队纪律）；**已复核**语法/自测/真实 dsh 隔离实例。应用时间 2026-11-29 04:33:27（第二次重放，最终态）；收尾复核 2026-11-29 04:5x。
> 关联：[02-跨工程变更记录](../02-跨工程变更记录.md) C1、[00-第二版开发计划](../00-第二版开发计划.md) §12.3、[验收计划](../01-第二版验收计划.md) §14、验收实例 [scripts/v2/dsh-acceptance/README.md](../../../../../scripts/v2/dsh-acceptance/README.md)。

## 1. 目录内容

| 路径 | 用途 |
| --- | --- |
| `patch/account-mesh-v2.patch` | 最终 unified diff（1994 行，111,099 B；`diff -ruN tree-a tree-b` 生成，a/b 为 `plugins/account-mesh` 相对路径） |
| `apply.sh` | 一键应用：记录父工程基线 → `git apply --check` → 备份被改文件 → 应用 → `node --check` → 跑 4 个 spike；证据写 `evidence/`，`.last-backup` 记录本次 stamp |
| `rollback.sh` | 一键回滚：优先 `git apply -R`（已 reverse-check OK），失败则用 `evidence/backup-<stamp>/` 精确还原；删除 3 个新增文件 |
| `staging/account-mesh/` | 生成 patch 前的完整目标文件（含 LICENSE/icon/pnpm-lock 等未改文件，仅为生成 diff 的树） |
| `tree-a/`、`tree-b/` | 生成 patch 的「改前 / 改后」两棵树（只含本插件） |
| `evidence/` | 应用证据（基线/diffstat/自测日志/备份）与收尾复核证据（见 §4、§5） |
| `files/`、`scripts/` | 预留（本补丁为完整文件树 diff，不需要逐文件暂存） |

## 2. 变更清单

父工程基线：`HEAD = 5a90fbb feat: 托管保险柜的二期实现 fix: 六项安全收拢 doc: 证书门票子账号手机端保险柜归一化方案调研`。
最终 diffstat（**13 文件 +607 / −21**）：

| ID | 文件 | 变更摘要 | 行数 |
| --- | --- | --- | --- |
| M1 | `plugins/account-mesh/client.js` | peer 行连通速率（两次 `/api/state` 的 `transfer.sentBytes/receivedBytes` 差分 ÷ 间隔，2.5s 轮询，协议零改动）；设备类型/信任来源/票到期/tagless 徽标与悬停详情；设备配对卡（生成/刷新/取消配对码、票列表/撤销） | +185/−2 |
| M1/A1 | `src/mesh.js` | `serve()` 应答计入「收到请求字节 / 发出响应字节」（手机作调用方时 Host 面板不再恒 0）；`peerViews()` 透出 `transfer`；C-2 票信任分支、票/配对状态、撤销设备时删票、账号切换清票；A4 `refreshAccount()` 单飞共享（并发 refresh 不再起两个 discovery socket） | +200/−? |
| M2 | `src/discovery.js` | announce 增可选 `dt: 'phone'\|'desktop'`；接收端 `peer.deviceType`；`requireAccountTag`（缺失 tag 默认放行但计 `taglessReplies`，P1 收紧后丢弃并计入 otherAccounts）；`channels.tagless/requireAccountTag` 暴露 | +28 |
| C-2 | `src/ticket.js`（新增） | ED25519 设备委派票：`{v:1, kind:'dsh-mesh/device-ticket', id, host, subject, accountTag, iat, exp, sig}`，canonical JSON 签名/验签、tamper/过期/跨 Host/跨账号校验、`validForPeer`、`tickets.json` 0600 tmp+rename、票不含明文账号 id/token | 258 行 |
| C-2 | `src/enroll.js`（新增） | 6 位配对码（10 分钟、单次、错 5 次作废、来源地址限速）、`POST /account-mesh/api/enroll` 换票并写 trust、owner 直发（方案 E）、撤销设备不可重入；不做自动信任之外的放行 | 263 行 |
| C-2 | `src/trust.js` | entry 增 `via/ticketId/expiresAt/deviceType`；`peers.json` `version: 2 → 3`（旧 v2 按 `via:'account'` 无过期读入，回写 v3）；`isTrusted()` 支持票过期；revoked 仍是硬状态 | +35/−? |
| C-2 | `src/routes.js` | 注册 enroll 路由：配对码换票在 owner cookie 围栏**之前**（手机尚无会话，配对码即凭据）、其余 enroll 状态/发码/直发/撤票仍 owner-only；`enrollmentResponse` 只回票/accountTag/host，不含 token/账号 id | +82/−? |
| M3/S11 | `cordis.patch.yml` | 新增配置注释与默认：`requireAccountTag: false`（P0 调试）、`deviceType: desktop`、`enrollmentEnabled: true`、`deviceTicketTtlDays: 30`、`pairingTtlMs: 600000` | +10 |
| A2 | `src/signaling.js` | 多分片 SignalInbox 用稀疏数组 `every` 判齐套会 TypeError（>700B 信令丢帧）→ 已填槽计数 | +7/−2 |
| C-2 | `src/permissions.js` | 受管敏感文件清单加 `tickets.json` | +1 |
| | `package.json` | 版本 `0.1.0-rc.17 → rc.18`；新增 `npm run test:v2` | +4/−1 |
| 文档 | `README.md` / `README.zh.md` / `docs/DETAIL.md` | 面板速率、设备类型、票/配对、配置与路由说明 | +11/+11/+20 |
| 测试 | `spike/p0-client.mjs` | client bundle 渲染用例补 M1/M2/票/配对卡断言（116/116 PASS） | +31/−? |
| 测试 | `spike/p0-v2.mjs`（新增） | rc.18 纯 Node 自测：票/trust v3/配对码/A2 多分片/announce dt/requireAccountTag + 两个真实 Mesh 实例（C-2 端到端、A1 入站计数、M1 速率公式、M3 状态） | 382 行，77 PASS |
| | `plugins/phone-approval/` | **非本补丁**：C2 已应用的新插件（04:32），本记录的 diffstat 不含；验收实例一并加载 | — |

> 说明：`git diff --stat -- plugins/account-mesh` 显示 13 文件 +607/−21；新增的 `src/ticket.js`、`src/enroll.js`、`spike/p0-v2.mjs` 是未跟踪文件，不计入 diffstat（大小 11,051 / 10,184 / 26,246 B）。

## 3. 应用记录

| 项 | 值 |
| --- | --- |
| 应用方式 | 工作区生成 patch（`tree-a/tree-b` + `diff -ruN`）→ 父工程**工作树**直接 `git apply`（沙箱 danger-full-access，无提权步骤）；不 commit |
| 第一次应用 | 2026-11-29 04:31:45（`.last-backup = 20261129-043145`）：13 文件 **+590/−19**，p0-v2 76 PASS；证据 `evidence/{baseline-status,applied-diffstat,selftest-*}-20261129-043145.*` |
| 最终重放 | 2026-11-29 04:33:27（`.last-backup = 20261129-043327`）：补入 A4 并发 refresh 去重（`src/mesh.js` +19），13 文件 **+607/−21**，p0-v2 77 PASS；`apply.sh` 先删旧副本再 apply，保证 patch 与工作树一致；证据 `evidence/*-20261129-043327.*` |
| 应用前基线（最终重放） | `git status --short` = `?? docs/daily/20261129/`（v1 同步的既有未跟踪目录）+ 上一轮已落盘的 `?? plugins/account-mesh/spike/p0-v2.mjs`、`?? src/enroll.js`、`?? src/ticket.js`、`?? plugins/phone-approval/`；`git diff --stat` 为空；HEAD `5a90fbb` |
| 应用后预期状态 | 仅 `plugins/account-mesh/` 13 个 ` M` + 上述 `??` 项；**无其它工程/文件改动**；`.tmp/` 由父工程 `.gitignore` 忽略 |
| 备份 | `evidence/backup-20261129-043327/`：12 个被改文件 + 3 个新增文件的 `.created` 副本 |

## 4. 收尾复核（2026-11-29 04:38–04:40，审计证据 `evidence/audit-20261129-043812/`）

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 父工程状态 | `git -C ../deepseek-harness-night-cruising status --short && git diff --stat` | 仅 account-mesh 13 文件 +607/−21 + ticket/enroll/p0-v2 新增 + 既有未跟踪 `docs/daily/20261129/`、`plugins/phone-approval/`；**无无关改动** |
| 语法 | `node --check index.js client.js src/*.js`（25 文件） | 全 PASS（`evidence/audit-.../check.log`） |
| 插件自检 | `cd plugins/account-mesh && npm run check`（rc.18） | exit 0 |
| 自测 p0-v2 | `node spike/p0-v2.mjs` | **77 PASS / 0 FAIL / ALL PASS** |
| 回归 p0-client | `node spike/p0-client.mjs` | **116 PASS / 0 FAIL / ALL PASS** |
| 回归 p0-apply | `node spike/p0-apply.mjs` | **50 PASS / 0 FAIL / ALL PASS** |
| 回归 p0-security | `node spike/p0-security.mjs` | **16 PASS / 0 FAIL / ALL PASS** |
| 回滚就绪 | `git -C ../deepseek-harness-night-cruising apply --check -R patch/account-mesh-v2.patch` | **REVERSE-CHECK OK**（工作树与 patch 完全一致，可一键回滚） |
| 真实 dsh 实例 | `scripts/v2/dsh-acceptance/`（隔离 DSH_HOME，`dsh 0.2.2-rc.5`） | 实例加载 **account-mesh rc.18 + phone-approval rc.1**；`smoke.sh` **32/32 PASS**；`phone-probe.sh`（Node 假手机 ↔ 真实 dsh Host）**19/19 PASS**；`/phone-approval/api/state` 无 cookie **401** → 有 cookie **200**；证据 `evidence/acceptance-20261129-043907/` |

复核证据目录：
- `evidence/audit-20261129-043812/`：`check.log`、`p0-v2.log`、`p0-client.log`、`p0-apply.log`、`p0-security.log`、`stamp.txt`
- `evidence/acceptance-20261129-043907/`：`restart-{stop,start,status,smoke,phone-probe}.log`、`launch-final.log`、`bridge-and-channel-evidence.txt`、`mesh-final.log`、`relay-final.log`、`state-final.json`、`accept-patch-final.yml`
- 应用期证据：`evidence/*-20261129-043145.*`、`evidence/*-20261129-043327.*`、`evidence/backup-20261129-043327/`

## 5. 回滚方式

```sh
# 一键回滚（推荐；优先反转 diff，失败则用备份精确还原；自动删 3 个新增文件并校验）
bash docs/daily/20261129/v2/dsh-patch/rollback.sh

# 等价手工：反转最终 patch + 删除新增文件
git -C ../deepseek-harness-night-cruising apply -R docs/daily/20261129/v2/dsh-patch/patch/account-mesh-v2.patch
rm -f ../deepseek-harness-night-cruising/plugins/account-mesh/{src/ticket.js,src/enroll.js,spike/p0-v2.mjs}

# 校验：版本应回到 rc.17，工作树该目录无 diff
node -p "require('../deepseek-harness-night-cruising/plugins/account-mesh/package.json').version"
git -C ../deepseek-harness-night-cruising status --short -- plugins/account-mesh
```

回滚不影响 `plugins/phone-approval/`（C2 独立应用，另有 `p3-patch/rollback.sh`）。**注意**：发票/登记写入的 `$DSH_HOME/account-mesh/tickets.json` 与 v3 `peers.json` 在回滚后成为孤儿数据，仅测试实例会受影响；真实 profile 回滚前建议先备份/清理该目录。

## 6. 验收实例（真实 dsh）

完整命令、登录步骤、trustedHosts、端口避让与限制见 [`scripts/v2/dsh-acceptance/README.md`](../../../../../scripts/v2/dsh-acceptance/README.md)。摘要：

```sh
bash scripts/v2/dsh-acceptance/start.sh    # 隔离 DSH_HOME，加载 account-mesh rc.18 + phone-approval，输出 launch token URL
bash scripts/v2/dsh-acceptance/status.sh   # 版本/账号/发现/策略/票/bridge 健康
bash scripts/v2/dsh-acceptance/smoke.sh    # [A] 32 项（owner 围栏、C-2 换票、撤销红线、0600、bridge）
bash scripts/v2/dsh-acceptance/phone-probe.sh  # [A] 19 项真 Host ↔ Node 假手机（发现/建链/hello/rtt/数据面/M1/A1/撤销）
bash scripts/v2/dsh-acceptance/stop.sh
```

已验证输出要点：`version 0.1.0-rc.18`、`policy requireAccountTag=false deviceType=desktop`、`enrollment enabled=true`、`discovery udp 47832`、bridge `HTTP 200`、phone channel `listening on http://100.103.126.56:47920 (pairing required)`。

## 7. 遗留与已知限制

1. **未 git commit**（团队纪律）：改动以父工程工作树形式存在；`git -C ../deepseek-harness-night-cruising stash`/checkout 会丢失，需保留 `evidence/backup-20261129-043327/` 或重放 patch。
2. **P1 收紧未启用**：`requireAccountTag` 默认仍为 `false`（P0 调试兼容）；P1 发布 profile 需设 `true`。`deviceType` 默认 `desktop`，手机端需自行 announce `dt`。
3. **手机端契约未在本仓实现**：配对码换票/`dt` 字段需 Flutter/Tauri 按 [research 02](../research/02-账户登录身份与设备委派票调研.md) §C.3 与 `docs/DETAIL.md` 实现；票只在本 Host 内有效（P1 先单 Host，多 Host 票同步未做）。
4. **真实账号登录 [H]**：验收实例默认为 acceptance-only fake-account 桩（account 状态恒 ready，隔离 home 无真实会话/保险柜数据）；`V2_ACCEPT_REAL_ACCOUNT=1` 需用户在本机浏览器打开 launch token URL 登录 DeepSeek 账号（[H]），主账号 token 不出用户 home。
5. **面板观感 [H]**：真实 dsh 面板的速率/徽标/配对卡渲染已由 `spike/p0-client.mjs` 的 DOM 文本断言覆盖，但真实 Web UI 截图/人工确认仍为 [H]（验收计划 G0'-F/G0'-J）。
6. **P3 写路径未做**：受控写 op（overlay/approval 白名单，M5）按计划留给 P3；本次仍为只读数据面。
7. **A3/S11 仅是「可配置」**：tagless 放行是 P0 逃逸口，发布前必须切 `requireAccountTag: true` 并验收 `otherAccounts` 计数（验收计划 S11）。
8. **phone-approval 非本补丁**：`plugins/phone-approval/` 由 C2（`p3-patch/`）应用，验收实例只是加载它；其 47920 监听绑定本机具体 LAN/tailnet IP，端口被占时可 `V2_ACCEPT_PHONE_APPROVAL=0`。
