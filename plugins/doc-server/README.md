# dsh-doc-server · 文档服务

**每个会话一个独立文档服务：把任意工作目录变成可浏览的文档站，就在对话旁边。**

官网 · [deepseek-harness.partyplay.top](https://deepseek-harness.partyplay.top) ｜ 插件精选 · [plugins.html](https://deepseek-harness.partyplay.top/plugins.html) ｜ [English](README.en.md)

![文档服务界面示意](docs/images/doc-service.jpg)

*会话视图里的「文档服务」标签：左侧目录树，右侧渲染好的 Markdown，顶层是 `CATALOG.md` 索引。*

---

## 它解决什么

agent 写了十几份设计文档、几十篇日记、一堆截图，你要读它们时只有两条路：在编辑器里逐个打开，或者让 agent 把内容贴进对话里——后者又长又乱，还会吃掉上下文。

这个插件把「文档」搬进会话：每个会话拥有一个文档服务，把任意工作目录当成根目录起一个本地站点，直接渲染 Markdown、目录树、Mermaid 与目录知识图谱。不用切窗口，不用复制粘贴。

它完整复刻了 `cmd_tools/doc-server` 的实现（同一套 `lib/`、`public/`、`/raw`、`/api/document`、`/graph`），区别只在**根目录、端口和实例改成按会话管理**。

## 关键特性

| 特性 | 说明 |
| --- | --- |
| 会话内标签 | 会话标题右侧的 View 标签里出现「文档服务」，内嵌该会话自己的文档页 |
| 任意工作目录 | 侧边栏文件右键即可「启动目录」「切换目录」，复用同一端口与 URL |
| 文件右键定位 | 未启动时先以会话工作空间根目录启动再定位；文件越界会明确报错 |
| 完整渲染 | Markdown、目录树、预渲染、Mermaid、目录知识图谱，并据此构建 `CATALOG.md` |
| agent 联动 | `doc_server` 工具把文档链接渲染成对话内「在文档服务中打开」按钮 |
| 服务清单 | 设置 → 文档服务 列出全部已启动服务（会话标题、地址、端口、根目录、最后定位），一键跳转 |

## 安装

在 DSH 里打开 **Plugins → Add plugin**，填入：

```
dsh-doc-server@0.3.0-rc.3-20261220.1
```

或者用 `plugin_manager` 的 `install_bundle`，target 填 `dsh-doc-server@0.3.0-rc.3-20261220.1`。安装后刷新页面即可。请写**精确版本号**：不带版本号或写 `@latest` 会装到旧版，`^0.1.0` 这类范围也不会匹配 prerelease 版本。

如果你用的是夜间巡航版，并且希望「右键定位后自动切到文档服务标签」，需要先应用仓库里的会话视图选择补丁（`patches/deepseek-harness/0.2.2-rc.5/011-view-selection.patch`）。没有补丁时，定位与跳转仍会更新 URL，只是需要你手动点一下标签。

## 用起来

1. 打开任意会话，点标题右侧的 **文档服务** 标签。
2. 第一次会问你要用哪个目录作根——默认是会话工作空间根目录。
3. 想换目录：在左侧工作区文件树里右键一个目录 → **切换目录**。
4. 想让 agent 给你一个文件链接：

```
把 docs/DETAIL.md 用文档服务打开给我看
```

agent 会调 `doc_server({ action: "open", file: "docs/DETAIL.md" })`，对话里出现一个可点的卡片。

## 安全边界

- 文档服务**自身没有鉴权**，默认只绑定回环地址 `127.0.0.1`。
- `bindHost: 0.0.0.0` 会把文档暴露到局域网——除非你确实需要且清楚后果，否则不要改。
- iframe 使用独立端口，页面导航只能通过 `postMessage` 回传，插件不读取 iframe DOM。
- 服务实例不跨 DSH 重启持久化；设置页只列当前已启动的服务。

## 配置

在 profile 的 `cordis.patch.yml` 里可选覆盖：

```yaml
- id: doc-server
  config:
    bindHost: 127.0.0.1          # 默认仅回环
    graphFileNames: [CATALOG.md] # 知识图谱入口文件名
    ignoreDirs: [.git, node_modules, dist]
```

## 了解更多

- [docs/DETAIL.md](docs/DETAIL.md) — 打开方式、行为语义、限制与补丁说明

## 许可

MIT

## 与持票游戏共存

同一 DSH 宿主中的新版文档服务和子账号房间会检查目录重叠。已通过普通文档服务公开的目录须先停服，才能发布持票游戏。直播期间不能在同一目录、上级目录或下级目录另开文档服务。此检查不管理外部进程。
