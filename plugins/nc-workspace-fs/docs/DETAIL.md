# 工作区目录桥（dsh-nc-workspace-fs）

> 一句话：**左侧栏「完整目录树」的底层通道**。它不是可选装饰——少装它，目录树会退化成只有工作区，而且界面上不会有任何提示。

## 它补的是哪个洞

Night Cruising 把左侧栏改成了「统一树」：工作区（Workspace）与磁盘目录混排，目录可以折叠展开、建子目录、删子目录。这套交互的客户端在 NC 补丁里：

- `patches/deepseek-harness/<版本>/010-workspace-directory-tree.dir.patch` —— 统一树本身；
- `patches/.../012-workspace-directory-fs.dir.patch` —— 客户端 `workspace-fs.ts` 桥，只认 `/nc-ws-fs` 前缀。

DSH 官方没有把这三件事开放给浏览器（`directoryPicker.list` 只给子目录、`workspaceFiles.list` 要求 session 作用域且限制在工作区根、`ctx.fs` 是 Host 内部服务），所以由本插件用**同源回环路由**补上，官方包一行不改。

## 缺了它会怎样（这就是「难搞」的来源）

客户端的桥在探测失败时**静默降级**：`available()` 返回 false，目录菜单隐藏动作、统一树只剩工作区行。表现是：

- 新建的目录、`git` 里没有登记的目录、`plan/` 这类目录**完全不出现**；
- 没有任何报错、没有任何提示，`Settings → Plugins` 里也只有一个没名字的包。

**排查顺序**：先确认本插件已安装且启用 → 再 `GET /nc-ws-fs/api/health` 是否 `{ ok: true, version }` → 再看该目录是否真的在磁盘上。不要从 `.gitignore` 开始查：本桥不读忽略文件。

## 路由

| 路由 | 方法 | 用途 |
| --- | --- | --- |
| `/nc-ws-fs/api/health` | GET | 能力探测，返回 `{ ok, version }` |
| `/nc-ws-fs/api/list?root=&path=` | GET | 列目录项（含文件），目录在前、同类按名排序 |
| `/nc-ws-fs/api/mkdir` | POST | `{ root, path, name }` |
| `/nc-ws-fs/api/remove` | POST | `{ root, path, confirm?, token? }`，非空目录需一次性确认令牌 |

## 安全模型（如实陈述）

根目录由调用方随请求声明，包含性检查只能挡住「越出所声明的根」，不能证明调用者有权使用那个根。真正起作用的是三道控制：

1. **默认只绑回环**（`bindHost: 127.0.0.1`）——这些路由能删目录，且服务自身没有认证；
2. **每个请求都过浏览器准入检查**（`connection.requestRejection`）；
3. **非空删除需一次性确认令牌**（120 秒过期、用一次即废）。

## 配置

```yaml
- id: nc-workspace-fs
  config:
    bindHost: 127.0.0.1
    maxRemoveDepth: 8
```

## 已知边界

- 没有写入/移动/重命名；
- 只在 NC 异化版上有消费方，原版 DSH 上路由可用但没人调用；
- 想让包含性成为真正的授权边界，需要把工作目录注册表搬到 Host 侧（会动官方 workspace 控制器），本轮未做。
