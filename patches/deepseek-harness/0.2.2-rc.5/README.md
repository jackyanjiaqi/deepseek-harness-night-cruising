# 0.2.2-rc.5-fixing：迁移版补丁集

- 基线：`9c2670d3bce5275e0d1610272958121af87787bb`
- 当前共 10 个补丁，包括 1 个资源目录补丁和 9 个代码补丁。
- 旧 19 补丁集迁移时的对照树为 `ecc4cf0e…`。后续改动按 `series` 顺序叠加。
- 运行 `pnpm patch:verify` 可从固定基线验证全部 10 个补丁。

## 1. 结构

| 补丁 | 形式 | 文件数 | 业务 | 吸收的旧补丁 |
| --- | --- | ---: | --- | --- |
| `000-night-cruising-assets` | `.dir.patch` | 4 | 二进制资源（2×jpg、wav、png 图标），整文件存放，不做 diff | 000 010 |
| `001-packaging-and-desktop` | diff | 25 | 打包、Linux 运行时、deb/AppImage、Windows 预检、桌面发布脚本、vitest 配置 | 001 005 007 008 009 014 |
| `002-night-cruising-ui` | diff | 16 | 主题、欢迎页、底部栏前端、视图选择、点击外部关闭、保险柜栏 | 003(主题) 011 013(前端) 016 017 |
| `003-timeout-policy` | diff | 39 | 超时注册表、Shell/Job/MCP/子 agent/会话等待、底部设置存储、守卫、SDK 依赖补丁 | 002 004 006(SDK) 012 015 018 |
| `004-session-titles` | diff | 18 | 标题生成、会话统计（TPS 可信度）、bundle 配置、boot、workflow、SDK server | 003(标题) 004 |
| `005-test-infrastructure` | diff | 184 | `apps/web` e2e 夹具、stress、vitest、Python SDK、脚本夹具 | 006(测试) |
| `006-vault-release-confirm` | diff | 1 | 保险柜释放确认 | 新增 |
| `007-tool-call-default` | diff | 4 | 底部栏「工具调用」默认值 0 → 120s：注册表规则、底栏目录、两份测试 | 新增（迁移后） |
| `008-workspace-session-filter` | diff | 9 | 侧栏会话筛选扩展和「仅显示已关联」 | 新增 |
| `009-plugin-directory-picker` | diff | 13 | 向插件提供 `uiWorkspace.requestDirectoryPick`，使文档服务的「选择目录…」可复用网页或原生选择器 | 接在 008 后 |

每个代码补丁都相对于上一项重放后的源码生成。`008` 和 `009` 共享 5 个 `ui-workspace` 文件，须按顺序重放以保留筛选和目录选择两项能力。二进制资源位于 `000` 的 `files/` 下。

## 2. 升级 DSH 主版本

1. 根 `package.json` 的 `patches-tools.versions` 增加新版本 → 新基线 commit，并切 `patches-tools.version`。
2. 复制本目录为 `patches/deepseek-harness/<新版本>-fixing/`。
3. 资源：把 `000-night-cruising-assets/files/` 覆盖到新树，重建 `meta.json`（`added` 4 项、`before` 留空）。
4. 代码：按 `series` 顺序逐组迁移，以应用前序补丁后的树为起点。按 `manifest.json` 中该组的文件清单导出该步差异：

   ```sh
   git -C <编辑副本> diff --binary --full-index --no-renames \
     <前序补丁完成树> <当前组完成树> -- $(jq -r '.groups["003-timeout-policy"][]' manifest.json)
   ```

5. 运行 `pnpm patch:verify --version <新版本>` 检查整组重放，特别核对跨补丁共用文件上的行为。
6. 文件增删时同步更新 `manifest.json`。

## 3. 约定

- 二进制资源只进 `000-night-cruising-assets.dir.patch`；代码改动一律走普通 diff 补丁，保证可 review、可按业务回滚。
- 运行时超时的唯一真值源是 `packages/util/timeout/src/registry.ts`；新增能力只加一条规则加一行底栏。
- `pnpm check:timeouts` 校验：未注册 code、无界等待、wait 规则缺底栏行。
