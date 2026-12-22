# 夜间巡航 · Night Cruising

![夜间巡航：骑手穿过跨江大桥驶向夜间都市](docs/images/poster-night-cruising.jpg)

**DeepSeek Harness 的桌面发行版：把自动超时全部关掉，让长任务能过夜跑完；再补一张跨设备的夜航网。**

官网 · [deepseek-harness.partyplay.top](https://deepseek-harness.partyplay.top) ｜ 下载 · [下载页](https://deepseek-harness.partyplay.top/downloads.html) ｜ 插件精选 · [插件精选页](https://deepseek-harness.partyplay.top/plugins.html) ｜ [English](README.en.md)

---

## 这是什么

DeepSeek Harness（dsh）是 agent 跑长任务的工作台。但默认发行里散落着许多自动超时：模型请求有 deadline、流式响应有空闲看门狗、HTTP 连接有建连与响应头期限、工具执行有两分钟预算。任务正在推进，计时器一到就被掐断，只能重来。

夜间巡航是**独立维护的桌面发行工程**，基线锁定 DeepSeek Harness `0.3.0-rc.3`（固定提交 `181d6850adc0aee018af2e4d66def7f42f23e3be`）。它做三件事：

1. **关掉会中断在途工作的自动超时**——只保留你主动取消、真实错误和传输状态变化。模型请求相关的限制被整体移除，而不是调大。
2. **给出一套可调的操作期限**——工具调用、命令、终端、网页抓取、LSP 收尾这些「操作边界」仍可设期限，集中放在工作区底部栏「夜间巡航」里，随时改、立即生效。
3. **补上跨设备能力**——主账号互联、手机审批、文档服务、JLC 压缩，都是配套插件。

登录页与工作区使用夜间巡航主题：深色配色，底部是摩托车穿过跨江大桥驶向夜间都市的全景。点「播放音乐」可循环播放随包提供的合成器音轨。

## 主要特性

| 特性 | 说明 |
| --- | --- |
| 长任务不被打断 | 模型请求、流式空闲等待、HTTP 建连与响应头、MCP 调用等路径的自动中止被移除；只有你取消或真实错误会停 |
| 底部栏统一设置 | 工作区底部一条「夜间巡航」栏，折叠时只显示音乐与超时摘要，展开可分组筛选、恢复默认、保存（写入 `$DSH_HOME/night-cruising/timeouts.json`，无需重启） |
| 多平台产物 | macOS（dmg）、Windows（exe 安装器）、Linux（tar.gz / deb / AppImage）、Android（Tauri / Flutter APK）；桌面产物均带终端入口 `resources/runtime/cli/bin/dsh` |
| 夜间主题 | 深色工作区 + 跨江大桥夜景底图 + 首页音轨，外观偏好已有值时优先沿用你的选择 |
| 配套插件 | 主账号互联、文档服务、手机审批三个可独立安装的插件，见下 |

## 下载

到 [下载页](https://deepseek-harness.partyplay.top/downloads.html) 取最新版本，主入口指向 GitHub Release，同时登记校验文件 `.sha256`。

| 平台 | 产物 | 使用方式 |
| --- | --- | --- |
| macOS arm64 / x64 | `dmg` | 挂载镜像，把应用拖进 Applications |
| Windows x64 | `exe` | 运行 NSIS 安装器 |
| Linux x64 | `tar.gz` / `deb` / `AppImage` | 解压后运行目录中的 `./night-cruising`；或 `sudo apt install ./<文件>.deb`；或给 AppImage 可执行权限后直接运行 |
| Android | `Tauri APK` / `Flutter APK` | 直接安装 APK；两个版本功能一致，Tauri 包体更小、Flutter 交互更完整 |

桌面三平台的产物都带终端入口 `resources/runtime/cli/bin/dsh`。

## 配套插件

以下插件各自独立安装。子账号互联插件可从源码在本机验收。

| 插件 | 做什么 | 安装 |
| --- | --- | --- |
| [dsh-account-mesh](plugins/account-mesh/README.md) | 同账号多台 DSH 只读互联：看远端会话、工作区、文件，WebRTC 直连 + Ed25519 认证 | `dsh-account-mesh@0.3.0-rc.3-20261216.1` |
| [dsh-phone-subaccount-mesh](plugins/phone-subaccount-mesh/README.md) | 子账号独立登录、设备发现、WebRTC 与加密中继。入口在设置的「子账号互联」。 | `dsh-phone-subaccount-mesh@0.3.0-rc.3-20261216.1` |
| [dsh-doc-server](plugins/doc-server/README.md) | 每个会话一个文档服务，任意工作目录变文档站，Markdown / Mermaid / 知识图谱 | `dsh-doc-server@0.3.0-rc.3-20261216.1` |
| [dsh-phone-approval](plugins/phone-approval/README.md) | 把阻塞式审批转发到手机，手机点「同意 / 拒绝」走同一条结算路径 | `dsh-phone-approval@0.3.0-rc.3-20261216.1` |
| [dsh-mesh-safe-command](plugins/mesh-safe-command/README.md) | 互联上的本地指令库：策略门、一次性 messageid、调用案底；互联本身仍只读 | `dsh-mesh-safe-command@0.3.0-rc.3-20261216.1` |
| [dsh-nc-workspace-fs](plugins/nc-workspace-fs/README.md) | 侧栏目录树的文件系统桥：含文件的目录列举、建子目录、删子目录。仅回环，删除带一次性确认令牌 | `dsh-nc-workspace-fs@0.3.0-rc.3-20261216.1` |

六个插件统一以 `0.3.0-rc.3-<日期>.<序号>` 作为完整版本号：主三位版本号与第一个说明版本跟随 DeepSeek Harness（`0.3.0`、`rc.3`），第二个说明版本标识构建（`YYYYMMDD.N`），`engines.dsh` 为 `^0.3.0-rc.3`。

安装请写**精确版本号**（如上表）：`^0.1.0`、`*` 这类范围不会匹配 prerelease 版本，而 `latest` 会随每次发布移动，只写包名可能装到与文档不同的构建。发布后 `latest` 指向最新发布版本，`next` 标签已弃用。

已发布的插件可在 DSH 的 **Plugins → Add plugin** 中填写上表里的精确版本安装；也可用 `plugin_manager` 的 `install_bundle`。已安装旧版时，用插件管理器的版本列表选新版本更新即可。源码验收仍按各插件目录内的本地安装步骤启动。

## 科普视频

中文科普动画（v2，207 秒、16 章），覆盖版本概要、插件精选、JLC 压缩、托管保险柜、手机审批、远端工作区、文档服务、跨夜长任务、多平台与未来规划：

- [横屏 1920×1080](tutorial/video/night-cruising-0.2.2-rc.5-20261129-wide.mp4) · [竖屏 1080×1920](tutorial/video/night-cruising-0.2.2-rc.5-20261129-portrait.mp4)
- [脚本、时间轴与复现说明](tutorial/video/README.md) · 旧版 v1（114 秒）：[night-cruising-intro.mp4](tutorial/video/night-cruising-intro.mp4)

## 版本特性海报

四张竖屏海报，一张只讲一个特性。点击看原图（1080×1920）。

| JLC 压缩 | 托管保险柜 | 手机审批 | 多平台发布 |
| --- | --- | --- | --- |
| [![JLC 压缩](docs/images/posters/poster-01-jlc-compression.jpg)](tutorial/pictures/poster-01-jlc-compression.png) | [![托管保险柜](docs/images/posters/poster-02-vault.jpg)](tutorial/pictures/poster-02-vault.png) | [![手机审批](docs/images/posters/poster-03-phone-approval.jpg)](tutorial/pictures/poster-03-phone-approval.png) | [![多平台发布](docs/images/posters/poster-04-four-platforms.jpg)](tutorial/pictures/poster-04-four-platforms.png) |

海报与文案的生成方式见 [tutorial/pictures/README.md](tutorial/pictures/README.md)。

## 快速开始

需要 Git、Node.js 24、pnpm 11.28.5 以及本机平台的原生编译工具。首次检出后执行一次 `npm ci --prefer-offline`。后续构建复用根目录的 Electron 和外部依赖，按需补齐缺失的运行时资源。

```sh
npm test      # 校验补丁序列与基础检查
npm run dev   # 重新构建后启动开发实例
```

`npm start` 首次启动会补齐构建，并优先复用已安装版的 primary runtime；开发实例的 Electron userData 默认放到 `~/.dsh/dev-desktop-user-data`，避免与已安装版抢单实例锁。

构建、打包、补丁维护、超时策略与官网发布的完整说明见 [工程手册](docs/工程手册.md)。

## 文档

- [docs/工程手册.md](docs/工程手册.md) — 从仓库启动、发行打包、超时行为表、底部栏设置键、补丁维护、官网发布
- [docs/七牛静态站点部署手册.md](docs/七牛静态站点部署手册.md) — 七牛空间、DNS、证书续期与正式发布步骤
- [tutorial/video/README.md](tutorial/video/README.md) — 科普视频脚本、时间轴与复现方式
- [tutorial/pictures/README.md](tutorial/pictures/README.md) — 版本特性海报与文案
- 插件文档：见各插件目录下的 `README.md` 与 `docs/DETAIL.md`

## 上游与致谢

上游是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)，本仓库以补丁序列方式在其上维护差异，不改动上游源码树本身。夜景封面由内置 ImageGen 生成；正式配乐已选定动画《乒乓》原声带中牛尾宪辅（牛尾憲輔）的《Night Cruising》，待取得可随包分发的录音后替换，当前随包的是 20 秒原创合成器循环。

## 许可

MIT
