# dsh-nc-workspace-fs · 工作区文件系统桥

Night Cruising 侧栏目录树需要三件 DSH 没有开放给浏览器的事：列出含文件的目录、在建好的目录下建子目录、删除子目录。本插件把这三件事做成**仅回环**的同源路由，官方包一行不改。

| 路由 | 方法 | 用途 |
| --- | --- | --- |
| `/nc-ws-fs/api/health` | GET | 能力探测，返回 `{ ok, version }` |
| `/nc-ws-fs/api/list?root=&path=` | GET | 列目录项，**含文件**。返回 `{ name, path, type: 'file'\|'directory'\|'other', size? }[]`，目录在前、同类按名排序 |
| `/nc-ws-fs/api/mkdir` | POST | `{ root, path, name }` 建子目录 |
| `/nc-ws-fs/api/remove` | POST | `{ root, path, confirm?, token? }` 删目录（递归） |

## 安装

在 DSH 里打开 **Plugins → Add plugin**，填入 `dsh-nc-workspace-fs@0.3.0-rc.3-20261220.1`；或用 `plugin_manager` 的 `install_bundle`，target 同上。请写**精确版本号**：不带版本号或写 `@latest` 会装到旧版，`^0.1.0` 这类范围也不会匹配 prerelease 版本。

目录树的客户端半边随 Night Cruising 补丁提供（`010-workspace-directory-tree` 与 `012-workspace-directory-fs`）。原版 DSH 上路由可用，但没有人调用。

## 目录树看起来是空的

客户端桥在探测失败时**静默降级**：没装本插件时 `available()` 返回 false，目录菜单隐藏动作，统一树只剩工作区行。按顺序查：

1. 插件已安装并启用；
2. `GET /nc-ws-fs/api/health` 返回 `{ ok: true, version }`；
3. 该目录确实在磁盘上。

本桥不读忽略文件，`.gitignore` 不是原因。

## 为什么需要它

DSH 0.2.3 现有的浏览器可达能力都差一截：

| 命名空间 | 差在哪 |
| --- | --- |
| `directoryPicker.list` | 只返回**子目录**，没有文件（`packages/host/directory-picker-browse` 显式跳过非目录） |
| `workspaceFiles.list` | 含文件，但要求由 **sessionId** 派生的 scope，且 confined 到工作区根 |
| `desktopFiles` | 只打开与显示，不写不删 |
| `ctx.fs` | 能力齐全，但它是 Host 内部服务，不是 Remote 命名空间，客户端够不着 |

所以本插件走 NC 既有的「插件自有 `webServer` 路由」路径（`dsh-doc-server` 已验证），而不是去扩官方 Remote 命名空间。

## 安全模型（如实陈述）

**允许根随请求一起传来**，所以「包含性检查」能挡住的是**路径越出它声明的根**（含符号链接子目录逃逸），并**不能**证明调用者有权使用那个根。真正起作用的三道控制是：

1. **默认只绑回环**。`cordis.patch.yml` 里 `bindHost: 127.0.0.1`。这些路由能删目录，且服务自身没有认证；绑到非回环地址等于把目录删除暴露到网络。要那么做，前面必须有一层会认证的反向代理。
2. **每个请求都过浏览器准入检查**（`ctx.get('connection')?.requestRejection`），与 `dsh-doc-server` 同一条路径。
3. **非空删除必须出示一次性确认令牌**。客户端先不带 `confirm` 发一次，拿到 `{ needsConfirm: true, entryCount, token, expiresIn }`；UI 二次确认后带 `{ confirm: true, token }` 重发。令牌 120 秒过期、用一次即废；令牌失效或过期时路由**重新发一个挑战**而不是报错，慢速确认因此能自愈；但**完全不带令牌**的 `confirm: true` 请求仍是协议错误，返回 400。

此外：只接受绝对路径；`root` 与 `path` 都先 `fs.realpath` 再比较，符号链接指向根外一律 403；拒绝删除文件系统根目录；`name` 不允许包含路径分隔符；列表上限 5000 项。

## 配置

行没有 Config 导出，每个字段都可选并在激活时读默认值，所以部分覆盖永远不会让行校验失败。

```yaml
- id: nc-workspace-fs
  config:
    bindHost: 127.0.0.1
```

## 安装

```sh
dsh plugin add dsh-nc-workspace-fs@0.3.0-rc.3-20261220.1
```

## 在「设置 → 插件」里怎么认

本插件是底层通道，没有自己的面板，所以它的「身份」全靠包元数据：

| 位置 | 值 |
| --- | --- |
| 标题 | `locale/zh.json` / `locale/en.json` 的 `meta.title`：工作区目录桥 / Workspace Directory Bridge |
| 一句话描述 | 同文件的 `meta.description` |
| 详情页 | `meta.detail` → [`docs/DETAIL.md`](docs/DETAIL.md) |
| 图标 | `icon.svg` |

## 缺了它会怎样（重要）

客户端桥（NC 补丁 012 的 `workspace-fs.ts`）探测失败时**静默降级**：目录菜单隐藏动作、统一树只剩工作区行——**不报错、不提示**。

于是「某个目录在左侧栏看不到」会被误判成渲染 bug、忽略规则、或工作区没登记。正确排查顺序是：

1. 本插件是否已安装并启用；
2. `GET /nc-ws-fs/api/health` 是否返回 `{ ok: true, version }`；
3. 该目录是否真的在磁盘上。

**不要从 `.gitignore` 查起**：本桥不读忽略文件，`node_modules` 之类也会照常列出。

## 测试

```sh
cd plugins/nc-workspace-fs
npm test     # node --test test/*.test.mjs，13 个用例
npm run check
```

用例覆盖：版本读取、浏览器准入拒绝、含文件的列表与排序、相对路径/缺失根/根外路径拒绝、符号链接逃逸拒绝、mkdir 与非法名字、空目录免令牌删除、非空删除的挑战-确认-令牌一次性、无令牌的 confirm 拒绝、拒绝根目录与非目录、未知路由、注销。

## 已知边界

- 允许根由调用方声明，见上文安全模型。要让包含性成为真正的授权边界，需要把 Night Cruising 的工作目录注册表从浏览器本地搬到 Host 侧；那会改动官方 workspace 控制器，本轮没做。
- 没有文件写入、移动、重命名。脚本落盘（`.dsh-nc-scripts.json` 与可执行脚本）是后续需求，未包含在本轮。
- 只在 NC 异化版上有意义：消费方是 NC 补丁 011 引入的 `workingDirectory` 菜单族。原版 DSH 上路由可用，但没有界面会调用它。

## 本机文件行启动

NC 宿主补丁 019 在 `ncDirectoryFile` 右键菜单提供脚本启动。仅对本机所有者的工作目录列表签发目录授权。菜单预览参数后，经一次性确认才运行，停用插件会回收脚本进程组。刷新列表可重新读取 package.json 任务。普通文件单击、会话附件以及远端工作区不包含执行操作。

安装子账号插件后增加「启动指南」和「房间启动」。独立启动只供本地开发，不登记房间。请先停止同目录的普通服务，再在签票页验证脚本。独立脚本可能按项目设置对外监听，启动前请检查前后置任务和绑定地址。
