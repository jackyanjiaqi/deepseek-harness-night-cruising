# 插件规范化与 npm 上架准备（2026-12-10）

## 结论

`plugins/` 下六个插件完成清单、元数据、图标与文档的规范化，统一版本号与 `engines.dsh`，具备推到 npmjs 的条件；安装一律使用精确版本号，仓库根 README 的两张插件表同步更新。

## 版本号约定

完整版本号 = `主三位版本号-第一个说明版本.第二个说明版本`：

- 主三位版本号跟随 DeepSeek Harness：`0.2.3`；
- 第一个说明版本 = 上游 prerelease 标识 `alpha.4`；
- 第二个说明版本 = 构建标识 `YYYYMMDD.N`：日期为构建日，`N` 从 `1` 起，只在同一天再次构建时递增；
- 本次六个插件统一为 `0.2.3-alpha.4-20261210.1`；
- `engines.dsh` 统一为 `^0.2.3-alpha.4`（运行中版本带 prerelease 后缀时才能被接受）；
- 安装一律写**精确版本号**，不使用 dist-tag。

### 为什么把序号写成 `.N` 而不是 `vN`

`0.2.3-alpha.4-20261210v1` 虽然能被 semver 接受，但整个 `4-20261210v1` 会解析成**一个** prerelease 标识符，序号不再是独立的一段。写成 `0.2.3-alpha.4-20261210.1` 后 prerelease 段为 `["alpha","4-20261210",1]`，第二个说明版本单独成为一段，排序稳定：

```
0.2.3-alpha.4 < 0.2.3-alpha.4-20261209.2 < 0.2.3-alpha.4-20261210.1 < 0.2.3-alpha.4-20261210.2 < 0.2.3-alpha.4-20261211.1
```

npm 与 semver 都接受这种写法（`npm pack` 产出的文件名即 `<name>-0.2.3-alpha.4-20261210.1.tgz`），`^0.2.3-alpha.4` 覆盖以上全部版本。

## 逐项改动

| 插件 | 版本 | 图标 | locale 元数据 | 说明 |
| --- | --- | --- | --- | --- |
| dsh-account-mesh | 0.2.0-alpha.10 → 0.2.3-alpha.4-20261210.1 | 重绘为 36×36 透明底双节点 | en/zh 已有 | 清单补 repository/bugs/homepage |
| dsh-doc-server | 0.1.2 → 同上 | 重绘为统一笔画 | 8 语言已有 | 新增 LICENSE |
| dsh-phone-approval | 0.1.0-rc.9 → 同上 | 新增手机 + 对勾 | 新增 en/zh | 新增 LICENSE（原为空文件） |
| dsh-mesh-safe-command | 0.1.0-20261209.6 → 同上 | 新增盾牌 + 提示符 | 8 语言补 `meta`（保留 UI 词条） | 新增 README.en.md、LICENSE、安装段 |
| dsh-phone-subaccount-mesh | 0.1.0-20261207.5 → 同上 | 新增双设备互联 | 新增 en/zh | 新增 README.en.md、LICENSE |
| dsh-nc-workspace-fs | 0.1.1 → 同上 | 重绘为统一笔画 | en/zh 补描述 | 新增 README.en.md、LICENSE、安装段 |

清单统一项：`license`、`author`、`keywords`、`repository`、`bugs`、`homepage`、`exports`（`./locale/*.json` 与 `./icon`）、`files`（含 `locale/*.json`、`icon.svg`、`README.en.md`、`LICENSE`）。`publishConfig` 已移除：发布不再指定 dist-tag。

图标统一为 36×36、无底板的描边图形，主色 `#3D6FD8`、辅色 `#7FA7E8`、审批对勾 `#2E9E6B`；Plugin Manager 自己画底板，图标不再自带圆角方块。

## 验证

- `npm run check`：六个插件全部 exit 0；
- `npm test`：doc-server 12、mesh-safe-command 83、nc-workspace-fs 13、phone-approval 61、account-mesh ALL PASS、phone-subaccount-mesh 17，全部通过；
- `npm pack --dry-run`：每个包都含 `package.json`、`README.md`、`README.en.md`、`LICENSE`、`icon.svg`、`locale/en.json`、`locale/zh.json`；
- 图标在浅色与深色底上分别栅格化检查，无裁切、无底板叠影。

## 安装写法（为什么用精确版本）

registry 里已有旧版（如 `dsh-doc-server@0.1.2`），新版的完整版本号是 `0.2.3-alpha.4-20261210.1`。各种写法的实际解析结果：

| 用户输入 | 解析结果 |
| --- | --- |
| `dsh-doc-server` / `@latest` | 发布前指向旧版；发布后 `latest` 指向新版 |
| `dsh-doc-server@next` | 旧版——标签不随发布自动更新（发布后已删除该标签） |
| `dsh-doc-server@^0.1.0` / `*` / `>=0.1.0` | 旧版——semver 范围默认排除 prerelease |
| `dsh-doc-server@0.2.3-alpha.4` | 无此版本 |
| **`dsh-doc-server@0.2.3-alpha.4-20261210.1`** | **新版**（精确版本） |
| `dsh-doc-server@^0.2.3-alpha.4` | 新版（范围带 prerelease 才包含） |

因此所有 README、根 README 插件表与发布说明统一改为精确版本号，`publishConfig` 一并删除。发布后 `latest` 指向本次版本、`next` 删除，裸名安装也能拿到新版，但安装文档仍以精确版本为准，避免再发新版时用户装到上一版。

DSH 侧：首次安装按用户填写的 spec 安装；已装旧版时用插件管理器的版本列表更新——`updateBundle` 一律以 `name@version` 安装并 `--save-exact` 保存，不受标签影响。

## 发布记录（已执行）

2026-12-10 已用官方 registry（`--registry https://registry.npmjs.org/`）发布六个包，全部 `--tag latest`：

| 包 | 发布前 latest | 发布后 latest | 文件数 | engines.dsh |
| --- | --- | --- | --- | --- |
| dsh-account-mesh | 0.1.0-rc.27 | `0.2.3-alpha.4-20261210.1` | 54 | `^0.2.3-alpha.4` |
| dsh-doc-server | 0.1.2 | `0.2.3-alpha.4-20261210.1` | 38 | `^0.2.3-alpha.4` |
| dsh-phone-approval | 0.1.0-rc.9 | `0.2.3-alpha.4-20261210.1` | 22 | `^0.2.3-alpha.4` |
| dsh-mesh-safe-command | 未发布（404） | `0.2.3-alpha.4-20261210.1` | 30 | `^0.2.3-alpha.4` |
| dsh-nc-workspace-fs | 未发布（404） | `0.2.3-alpha.4-20261210.1` | 11 | `^0.2.3-alpha.4` |
| dsh-phone-subaccount-mesh | 未发布（404） | `0.2.3-alpha.4-20261210.1` | 33 | `^0.2.3-alpha.4` |

### 发布过程中的两点发现

- **prerelease 必须显式给标签**：不带 `publishConfig` 时，`npm publish` 对 prerelease 版本报 `You must specify a tag using --tag when publishing a prerelease version`，所以发布命令一律写成 `npm publish --tag latest`。
- **`npm dist-tag rm` 被 403 拒绝**：granular token 只有「read and write access to all packages」，没有删除标签的权限。`next` 无法删除，改为把它指向新版本（`npm dist-tag add <pkg>@<版本> next`），避免 `@next` 停留在旧版。三个新包本来就没有 `next`。
- **发布是异步的**：新包立即出现，已有包的新版本要几十秒才出现在 packument 上；期间重复发布同一版本会得到 403 `You cannot publish over the previously published versions`。

### 最终 dist-tags

```
dsh-account-mesh        latest/next = 0.2.3-alpha.4-20261210.1
dsh-doc-server          latest/next = 0.2.3-alpha.4-20261210.1
dsh-phone-approval      latest/next = 0.2.3-alpha.4-20261210.1
dsh-mesh-safe-command   latest      = 0.2.3-alpha.4-20261210.1
dsh-nc-workspace-fs     latest      = 0.2.3-alpha.4-20261210.1
dsh-phone-subaccount-mesh latest    = 0.2.3-alpha.4-20261210.1
```

裸名安装、`@latest`、`@next` 与精确版本 `@0.2.3-alpha.4-20261210.1` 现在都解析到同一个新版；`^0.2.3-alpha.4` 同样命中。

### 后续发布步骤

```sh
npm login --registry https://registry.npmjs.org/
cd plugins/<name> && npm publish --tag latest --registry https://registry.npmjs.org/ --cache "$(mktemp -d)"
npm dist-tag add <pkg>@<版本> latest --registry https://registry.npmjs.org/
npm view <pkg> dist-tags --registry https://registry.npmjs.org/
```

## 插件精选与索引源更新（已部署）,,- `site/plugin-index.json` 从 3 个插件扩到 6 个，新增 `dsh-phone-subaccount-mesh`、`dsh-mesh-safe-command`、`dsh-nc-workspace-fs`；新增 `workspace` 分类；全部版本改为 `0.2.3-alpha.4-20261210.1`，`engines.dsh` 改为 `^0.2.3-alpha.4`。,- `site/plugins.html`：卡片从 3 张扩到 6 张（另保留 JLC 巡航加速卡），JSON-LD `ItemList` 的 `numberOfItems` 改为 6，标题、描述、keywords 与 noscript 安装示例同步；安装示例不再使用 `@next`。,- 用 DSH 自带的 `@deepseek-ai/dsh-plugin-market-index` 校验器验证本地与线上索引均通过，安装目标解析为 `name@0.2.3-alpha.4-20261210.1`。,- `npm run site:test` 8/8 通过，本地预览确认页面渲染 6 个插件卡片。,- `npm run site:deploy` 发布网站 `0.2.3-alpha.4-20261210.1-20261210-v1`；线上 `plugin-index.json` 与 `plugins.html` 均返回 200，且不含旧版本号或 `@next`。,## 未做

- `next` 标签未能删除：granular token 无删标签权限（403），已改为把 `next` 指向新版；如需彻底移除，换 Automation token 或到 npmjs.com 页面操作；
- 未提交 git：改动留在工作区待审阅；
- `account-mesh/docs` 下的历史开发记录仍随包发布（沿用既有决定），如需瘦身可另起一次清理。