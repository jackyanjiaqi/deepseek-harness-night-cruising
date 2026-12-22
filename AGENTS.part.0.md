# 对 deepseek-harness 原生项目的修改必须同步到 patches 目录

deepseek-harness 原生项目只读，不允许修改。

如果遇到意外对 deepseek-harness 项目做了修改 则必须同步到 deepseek-harness-night-cruising/patches 目录指定的 项目名/版本号 之下，且同步之后清除原项目保持其提交基线干净。严格禁止不同步就只修改 deepseek-harness 下的原始项目。patches 回放发生在 patches 目录内部，不允许在原生项目本体上做回放动作。

构建 deepseek-harness-night-cruising 产物之前检查 deepseek-harness 原生项目是否有未同步的内容，如果有则做补救式同步。

# 底部栏配置项

如果工程目录是 deepseek-harness-night-cruising 配置项放在 deepseek-harness-night-cruising/bottom-settings.mjs 进行说明。

# 打包前配置版本号

每一次打包前将项目顶层的 package.json 的 version 新增序号或者改变日期，保证能看出来与旧包不同，当日期后面没有v时表示默认v0，打包时可以不展示，只有v1以及以后递增数列才在打包时展示。

# 桌面打包复用 Electron 和公共依赖

- 以下路径均相对 `deepseek-harness-night-cruising/`。在顶层 `package.json` 的 `devDependencies` 中固定桌面端实际锁定的 Electron 精确版本。升级时同步更新 `package-lock.json` 和 `pnpm-lock.yaml`。其他跨构建共用的直接依赖也应声明在共用它们的外层工程，禁止只在临时工程里安装。
- 开发和打包先检查顶层 `node_modules/electron/dist`，核对可执行文件的 Electron 版本、平台和架构。匹配时通过 `DSH_DESKTOP_ELECTRON_DIST` 直接复用，删除旧工程或 ZIP 后也必须能打包。不要在每次打包前清空顶层 `node_modules` 或重跑 `npm ci`。
- 本地没有可用的 Electron 时，先查公共缓存 `.build/electron/<版本号>/`，按平台、架构和 Electron 包内的 SHA-256 校验 ZIP。只有本地无有效副本时才下载到该公共目录，校验后安装到共享依赖目录。禁止在 `.build/harness-<哈希>/` 内单独下载 Electron，禁止把某个旧工作区或手工保留的 ZIP 设为打包前提。
- 使用 `patches/tools/desktop-cache.mjs` 统一管理依赖。工作区通过 pnpm 复用上游已有的 store 和顶层 `node_modules/.cache/desktop/.pnpm`，保留锁文件及完整性校验。工作区源码链接必须指向本次补丁回放结果。Node、Python、wheel 和生产依赖共用外层 `downloads`、pnpm store 和 `pnpm-cache`，公共缓存根目录默认为 `.build`，可用 `DSH_DESKTOP_PACKAGE_CACHE_DIR` 指定绝对路径。
- pnpm 使用全局虚拟存储时，桌面打包器沿实际文件链接收集生产依赖。输出安装包前必须检查 `app.asar` 内所有必需依赖及版本范围，不能让外部 `node_modules` 掩盖漏包。
- 顶层 `package.json` 的 `builtDependencies` 只保留最后一次成功桌面打包的依赖位置。安装包通过检查并写好校验文件后整份替换，不追加历史记录。失败、开发、测试或仅打源码包时不更新。下次打包只将这些路径作为查找提示，遇到失效路径、平台或架构不匹配就跳过。必须尊重显式配置和锁文件，保留版本及文件完整性校验。
- 打包成功后自动清理可再生成的临时工程，手动清理用 `npm run clean:build`。保留公共依赖、缓存和 `dist/` 成品，跳过正在使用、有未保存改动或来源不明的目录。打包失败时保留现场供排查。

# 涉及官方DSH改动优先查看官方文档避免破坏性修改

- [入门](https://deepseek-harness.github.io/deepseek-harness/guide/quickstart)

- [开发](https://deepseek-harness.github.io/deepseek-harness/develop/basic/)

- [参考](https://deepseek-harness.github.io/deepseek-harness/reference/cookbook/adding-a-package)

# 插件命名规则

如果涉及到新建dsh插件，其命名规则有如下三种约定:

## dsh- 前缀

插件必须能独立在 dsh 原版上跑通

## dsh-nc- 前缀

无法独立在 dsh 原版上跑通，只能在 deepseek-harness-night-cruising 异化版本跑通

## dsh-account-mesh- 前缀

依赖 dsh-account-mesh 插件的安装，否则无法跑通

## 严禁未人工验收的代码擅自提交

未明确说明需要 GIT 提交的，完成代码等待人工下一步指令，严谨擅自提交代码。明确要求提交的除外。
