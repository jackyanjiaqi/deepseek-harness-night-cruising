# 子账号验收记录

本目录按用例关联证据。自动检查记录工作目录、命令、版本、退出状态及观察结果。人工场景用同一订单、权益、场次、设备短指纹串起双方记录，保存脱敏截图、回执和恢复前后差异。用例尚未执行时在[执行表](../spec-plan.md)列为待验。此处不保存可登录凭据、私钥、领票码或手机号。

## 2026-12-04 本地运行

| 范围 | 命令或验证入口 | 观察结果 |
| --- | --- | --- |
| 文档门 | NC 根目录运行 `node scripts/check-links.mjs`，四工程首版分别与根 `b1df9c0ad` 及子模块 `896aa1c` 的 blob 比较 | 26 篇正文逐字节相同。08 验收与原评审链接可达。检查器另列首次提交已存在的 3 个历史引用。 |
| 后端 B0/M0 | 在隔离 PostgreSQL 17.12 运行迁移 CLI、`npm test` 和实际 HTTP 进程 | 两个进程迁移只应用一次，重复执行返回空列表，失败 DDL 连同版本记录一起回滚。3 项通过、0 跳过。同一进程的数据库健康状态随停机与重启返回 200 → 503 → 200。[后端记录](../../../../../../deepseek-harness-nc-subaccount-backend/docs/daily/20261204/spec-plan.md) |
| 早期手机 P0（旧构建） | Flutter widget、Tauri Chromium 与 Rust 测试；同一 Android 36 ARM64 模拟器离线安装并启动两个签名 APK | Flutter 150 通过、4 个需联机设备的既有用例跳过。Rust 59 通过。Chromium 点击 10 个导航入口并校验 10 个票码样本。两端均从模拟器抽屉进入门票页，保留各两张截图。[手机记录](../../../../../../night-cruising-apps/docs/daily/20261204/spec-plan.md) |
| NC 补丁基线 | NC 根目录执行 `pnpm patch:verify`，核对父仓库 gitlink、准备目录 HEAD 与 Git tree | 9 个补丁重放通过。DSH 基线 `9c2670d3bce5275e0d1610272958121af87787bb`，合成树 `78c2184f4068f2cd2e4588b0e7cae3584dbd2efd`。 |
| NC 顶层既有回归 E1 | 实施业务代码前后两次在 NC 根目录使用 Node 26.13.1 执行 `npm test` | 3 项通过、2 项失败、1 项 Windows 专属检查跳过。第一项假定上游 gitlink 在 NC 内，当前 gitlink 位于父仓库。第二项传入该 Node 版本已移除的 `--experimental-transform-types`。使用 DSH 自带的 Node 24.21.0 重跑后，还观察到该断言以未登记操作码 `test` 设置 1 ms 等待并期待不触发，与当前补丁实现不符。补丁源码的 timeout 专项 26/27 通过，剩下 1 项同样涉及未登记的操作码。E1 保持待修。 |

S01–S15、M6 及 H-M1/H-M2 的完整签收尚待平台账号/结算、房主实际入场、实体设备和跨公网证据。真机门要求蜂窝与宽带两端的回执，模拟器和双 Host 回环结果记在各自的本地阶段。

## 独立子账号实现复验

- 两个临时 DSH 配置分别安装同一 npm tarball；配置转储中仅有本次子账号插件，无主账号网络插件。匿名打开管理面被拒，房主与玩家使用各自平台账户和设备键。邀请待接受时无法发消息，接受后双方核对相同消息 ID 和明文；分别经加密中继、WebRTC DataChannel 到达。移除联系人后拒绝继续发送，退出重登复用原设备指纹。[复验脚本](../../../../../plugins/phone-subaccount-mesh/test/stock-host.py)
- Chrome 全新配置实际操作注册、设备签名、登录态刷新、设备/门票/账本、退出、错误密码拒绝和同设备重登。[浏览器脚本](../../../../../../deepseek-harness-nc-subaccount-backend/scripts/check-web.mjs)
- 另外用临时 TLS 证书建立真实 HTTPS/WSS，客户端校验证书后实收加密中继及直连消息。应用帧使用 X25519 和 AES-GCM。异地运营商和 TURN 尚待实测。以上证据仅覆盖列出的动作。

- 第三份 DSH 配置同时安装两个网络插件。子账号第二台设备收到专用测试消息后，主账号网络的设备视图里没有该子账号或消息，主账号的配对库与测试前逐字节一致。整个控制实验在新的临时 profile 内运行。[三实例测试入口](../../../../../../deepseek-harness-nc-subaccount-backend/scripts/check-stock-mesh.mjs)
- 实际 PostgreSQL 从 010 升级到 011 后，已有账号并发登记第 2、3 台设备均成功。撤销原设备后，该设备断线，另外两台仍可访问账号，同机其他账号也可继续使用。中断信令后插件自动换用新的链路密钥恢复通信。[设备与重连用例](../../../../../../deepseek-harness-nc-subaccount-backend/scripts/check-pretest.mjs)
- Android 36 上子账号 C 实际接受 B 的零元预验邀请，确认订单、签署房主挑战并绑定本机设备，退票后 UI 和数据库分别看到一笔购买与一笔退回。领取失败与错误口令均未当作游戏入场。本地截图位于[票面绑定](../../../../../../night-cruising-apps/docs/daily/20261204/evidence/android-emulator/tauri-pretest-bound.png)和[退回记录](../../../../../../night-cruising-apps/docs/daily/20261204/evidence/android-emulator/tauri-pretest-refund.png)。

- 在本机安装的 DSH 0.2.2-rc.5 的全新配置中，Chrome 通过设置面板打开「子账号互联」，进入自己的管理页并读取配置的平台地址。[设置入口浏览器用例](../../../../../plugins/phone-subaccount-mesh/test/settings-page.mjs)

## 原生 DSH 与社区版的四种安装组合

此前「本机安装的 DSH」来自夜间巡航社区版。此次原生宿主使用 npm 官方包 `@deepseek-ai/dsh@0.2.2-rc.5`，社区宿主使用已安装的 Night Cruising `0.2.2-rc.5.20261204.3`。子账号包为 `0.1.0-20261204.2`，主账号对照包为 `dsh-account-mesh@0.2.0-alpha.1`。Chrome 实际打开每个宿主的 Web 界面，还用发行版特有的页脚核对两端 Web 资源。四个本机进程各用临时 DSH_HOME。[宿主与协议测试](../../../../../plugins/phone-subaccount-mesh/test/stock-host.py) · [浏览器测试](../../../../../plugins/phone-subaccount-mesh/test/settings-page.mjs)

| 宿主 | 插件安装 | 实际观察 |
| --- | --- | --- |
| 原生 | 单装子账号 | 宿主设置内嵌页、同窗口独立页均可打开。与社区版单装端互认后，同一条消息在收发两端的 ID 和内容一致，分别验证 WSS 中继与 WebRTC 直连。 |
| 社区版 | 单装子账号 | 独立登录、发现与收包。撤销联系人后发送被拒。退出后重登沿用原设备。 |
| 原生 | 先装主账号、再装子账号 | 浏览器可切换至主账号面板。社区版发来的子账号消息到达，主账号视图与配对库中未出现子账号。移除主账号插件并重启后，原子账号设备仍能收包。 |
| 社区版 | 先装子账号、再装主账号 | 子账号包以省略原生可选依赖的方式安装。原生 DSH 能识别对方仅支持中继。两端使用中继送达，页面隐藏直连操作。移除主账号插件并重启后沿用原设备收包。 |

两项共存用例均以普通子账号尝试签票，平台返回 `403 issuer-required`。主账号配对文件的存在性和字节内容与各自测试前相同。四格集成用例退出码为 0，插件单测 10/10，后端含 PostgreSQL 的单测 3/3，设备撤销、重连和定向零元预验脚本均通过。[复验命令](../../../../../plugins/phone-subaccount-mesh/README.md)

### 同一子账号的默认设备信任

- Chrome 与 DSH 登录同一子账号后自动建立 WebRTC 直连并双向收发。网页单方取消信任，已有直连关闭，DSH 的加密中继发送被拒；对端无法恢复网页的拒绝。网页恢复后自动重连。[Web 与 DSH 复验](../../../../../../deepseek-harness-nc-subaccount-backend/scripts/check-web.mjs)
- 三个设备的 PostgreSQL 测试覆盖双向分别拒绝、重新登录仍受限、第三台正常，以及双方各自恢复后的重新发现。[设备对与 Android 复验](../../../../../../deepseek-harness-nc-subaccount-backend/scripts/check-pretest.mjs)
- Android 36 模拟器上的 Flutter、Tauri 分别通过本机后端与 DSH 双向收发加密消息。原生与社区 DSH 的共存矩阵验证了自动直连和仅中继两种能力。跨公网 NAT 仍待蜂窝、宽带现场验证。
