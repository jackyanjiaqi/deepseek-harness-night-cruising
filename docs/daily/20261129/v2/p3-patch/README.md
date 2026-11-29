# P3 / task-20：phone-approval 插件交付包（spike + 插件 + 接入契约 + 证据）

- 日期：2026-11-29
- 任务：`task-20`（负责人：research-popup）；上游定稿：[v2 计划 §13](../00-第二版开发计划.md)、[验收计划 §15](../01-第二版验收计划.md)、[research-04](../research/04-弹窗劫持与通知通道调研.md)
- 目标：纯插件实现「dsh 审批 → 手机通知 → 手机同意/拒绝 → dsh 同效果（桌面弹窗关闭 + 同一 outcome + 同一 `approval/decided` 审计）」，**零 dsh 上游改动**、不碰 account-mesh data plane、无自动同意、无审批等待超时。
- 状态：**插件已应用父工程** `../deepseek-harness-night-cruising/plugins/phone-approval/`（2026-11-29 04:32 由 lead 执行 apply.sh；详见 `02-跨工程变更记录.md` C2），插件自测 **31/31 PASS**、真实 dsh 实例加载/bridge 401→200 已验证。**04:4x 追加 P3 验收注入（rc.1→rc.2，task-26）**：见 [`验收注入.md`](验收注入.md)。

## 1. 产物

| 产物 | 位置 | 说明 |
|---|---|---|
| spike 结论（§G 前 4 条） | [`spike/README.md`](spike/README.md) | G.1 运行证据 9/9 PASS；G.2-G.4 源码事实 + 决策；含复现脚本 |
| 插件完整文件 | [`plugin/phone-approval/`](plugin/phone-approval/) | Host 入口 + 手写 client.js + relay/pairing/phone-server/bridge-routes + cordis.patch.yml + README |
| 插件自测（纯 Node，31 断言） | [`plugin/phone-approval/spike/p0-phone-approval.mjs`](plugin/phone-approval/spike/p0-phone-approval.mjs) | 全闭环 + 伪造/重放/撤销/桌面先答/无自动放行；`evidence/p0-self-test.log` |
| 应用/回滚脚本 | [`apply.sh`](apply.sh) / [`rollback.sh`](rollback.sh) | 应用前后自动记录 git 基线/diff/自测 |
| 手机端接入契约 | [`手机端接入说明.md`](手机端接入说明.md) | HTTP 端点、Ed25519 签名 canonical、轮询/决定流程、Flutter/Tauri 通知映射、验收点 |
| 设计说明 | [`01-插件设计.md`](01-插件设计.md) | 架构、零回归论证、安全边界、协议、已知限制 |
| P3 验收注入（task-26） | [`验收注入.md`](验收注入.md) | test-only 合成 pending 注入（双门禁、默认关闭、生产不可开启）；真实 relay/手机通道/answer 契约 vs 桩的明确边界；真实 dsh 实例 E2E 31/31；rc.1→rc.2 |
| 证据 | [`evidence/`](evidence/) | git 基线、真实 dsh 启动日志、bridge 实测、自测日志 |

## 2. 自测结果（纯 Node，不依赖 dsh 实例）

`node spike/p0-phone-approval.mjs` → **31/31 PASS**（完整输出 `evidence/p0-self-test.log`）。覆盖：
配对码（固定码策略/生成码一次性）、未签名 401、伪造签名 401、重放 nonce 401、撤销 401、非白名单决定 400、
一次 relay 只接受一个决定（重复→stale）、**客户端真实代码**（fake ModuleLoader + fake React）把决定应用到 `PendingApproval.answer()`
并向 Host 上报 applied、手机收到 applied ack、桌面先答→`settled-desktop` ack + 迟到决定 stale、未知 relay 不产生审批、
**无自动放行**（无人作答时 pending 一直保留）、bridge 撤销设备。

## 3. 真实 dsh 实例验证（加载 + 路由 + 认证围栏）

用已安装 DSH app 的 CLI 起一次性实例（`DSH_HOME=/tmp` 隔离，不碰本机真实 DSH 数据）：

```sh
DSH_HOME=/tmp/pa-spike/home3 dsh web --patch /tmp/pa-spike/abs-patch.yml --host 127.0.0.1 --port 64700 --no-open
```

实测（`evidence/dsh-host-boot.log`、`evidence/boot-relay.log`、`evidence/bridge-state-with-cookie.json`）：

- 插件被真实 dsh 0.2.2-rc.5 web profile 加载：`starting dsh-phone-approval 0.1.0-rc.1`、数据目录与 `relay.log`（0600）建立；
- 手机通道在具体地址监听：`phone channel listening on http://127.0.0.1:<port> (pairing required)`；
- 浏览器 bridge 走 dsh webServer 同源 + 既有 cookie 围栏：
  - 带浏览器 token/cookie `GET /phone-approval/api/state` → **200**，返回 `pending/decisions/pairing.code/phone.listen`；
  - 不带 cookie → **401 `{"error":"unauthorized"}`**（证明没有绕过 connection 信任）；
- `--dump-config` 接受 `cordis.patch.yml` bundle 行（`id: phone-approval, name: dsh-phone-approval`）。

> 说明：真实审批事件闭环（G3'-B）仍需在验收实例触发一次工具审批（需要模型/会话），见 §5 待验项；插件侧事件观察路径已由 spike G.1 的 cordis+dsh-scope 运行断言与官方应答者先例支撑。

## 4. 父工程应用状态（本会话受限，待有权限会话执行）

- 写前基线（`evidence/git-baseline.txt`）：
  - `git status --short` = `?? docs/daily/20261129/`（他人未跟踪文件，禁止混入）
  - `git diff --stat` = 空；HEAD = `5a90fbb`
- 应用尝试（`evidence/git-after-apply-blocked.txt`）：本会话（子 agent）沙箱策略固定为 workspace-write，对 `../deepseek-harness-night-cruising` 写入返回 `Operation not permitted`（`touch` 探针同样被拒），因此**未写入父工程**，父工程 git 状态保持不变。
- 应用方式（有权限会话）：
  ```sh
  sh docs/daily/20261129/v2/p3-patch/apply.sh      # 复制 + 记录 git 基线/diff + npm run check + npm test
  sh docs/daily/20261129/v2/p3-patch/rollback.sh   # 回滚：删除新增目录
  ```
- 应用目标：`../deepseek-harness-night-cruising/plugins/phone-approval/`（与 account-mesh 同打包通道：后续需 `dist/dsh-phone-approval-<version>.tgz` + sha256 + `site/plugins.html` 条目，属于打包任务）。
- profile 装配（应用后）：在 NC profile 的 `cordis.patch.yml` 增加行（见插件 `cordis.patch.yml` 注释；`enabled:false` 可整体卸载）。

## 5. 待办 / 未验证（交给后续任务）

| # | 事项 | 归属 |
|---|---|---|
| 1 | 父工程实际应用 + `apply.sh` 证据回填 02-C2 | 有父工程写权限的会话（lead / dsh-dev） |
| 2 | 在验收实例触发真实工具审批，验证「桌面弹窗关闭 + `approval/decided` + 工具执行」三条件（G3'-B） | 验收任务（需模型/会话） |
| 3 | 手机端（Flutter 先、Tauri 后）按 `手机端接入说明.md` 实现通知/审批页/签名客户端 | flutter-dev / tauri-dev |
| 4 | `user-questions/request`（含计划评审）手机作答（协议需携带 `answers`） | P1 |
| 5 | account-mesh 信任请求手机化（进程内代调 trust/refuse，不新增 data-plane op） | P1 |
| 6 | 与 V2-2 phone-link（WebRTC）合流、dsh 面板显示手机 peer/待处理数（P1/P2）；当前 bridge `/api/state.phone` 已预留 listen 信息 | P2 |
| 7 | 打包：dist tgz + sha256 + site 插件页 + 版本号（打包前按 AGENTS 升 version） | 打包任务 |

## 6. 约束核对

- ✅ 未改 dsh 上游源码；未用 patches；未改 account-mesh（只读参考其 route/slot 范式）。
- ✅ 无模型请求超时/输出上限/用量门控；审批等待无计时器、无自动同意（自测「无自动放行」覆盖）。
- ✅ 手机未连接时：观察者仅 `next()` 透传，桌面行为零差异；插件 `enabled:false` 时完全不注册。
- ✅ 父工程写入前形成完整文件/设计/自测，应用/回滚脚本化；应用前后 git 基线/diff 记录在 `evidence/`。
- ✅ 不 git commit；父工程未跟踪的 `docs/daily/20261129/` 未触碰。
