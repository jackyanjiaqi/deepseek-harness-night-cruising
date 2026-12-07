# dsh-nc-workspace-fs · 工作区文件系统桥

Night Cruising 侧栏目录树需要三件 DSH 没有开放给浏览器的事：列出含文件的目录、在建好的目录下建子目录、删除子目录。本插件把这三件事做成**仅回环**的同源路由，官方包一行不改。

| 路由 | 方法 | 用途 |
| --- | --- | --- |
| `/nc-ws-fs/api/health` | GET | 能力探测，返回 `{ ok, version }` |
| `/nc-ws-fs/api/list?root=&path=` | GET | 列目录项，**含文件**。返回 `{ name, path, type: 'file'\|'directory'\|'other', size? }[]`，目录在前、同类按名排序 |
| `/nc-ws-fs/api/mkdir` | POST | `{ root, path, name }` 建子目录 |
| `/nc-ws-fs/api/remove` | POST | `{ root, path, confirm?, token? }` 删目录（递归） |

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
dsh plugin add dsh-nc-workspace-fs@next
```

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