# 对 deepseek-harness 原生项目的修改必须同步到 patches 目录

deepseek-harness 原生项目只读，不允许修改。

如果遇到意外对 deepseek-harness 项目做了修改 则必须同步到 deepseek-harness-night-cruising/patches 目录指定的 项目名/版本号 之下，且同步之后清除原项目保持其提交基线干净。严格禁止不同步就只修改 deepseek-harness 下的原始项目。patches 回放发生在 patches 目录内部，不允许在原生项目本体上做回放动作。

构建 deepseek-harness-night-cruising 产物之前检查 deepseek-harness 原生项目是否有未同步的内容，如果有则做补救式同步。

# 底部栏配置项

如果工程目录是 deepseek-harness-night-cruising 配置项放在 deepseek-harness-night-cruising/bottom-settings.mjs 进行说明。

# 打包前配置版本号

每一次打包前将项目顶层的 package.json 的 version 新增序号或者改变日期，保证能看出来与旧包不同，当日期后面没有v时表示默认v0，打包时可以不展示，只有v1以及以后递增数列才在打包时展示。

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
