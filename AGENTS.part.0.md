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
