# 预发布清单（dsh-account-mesh）

当前目标版本：**`0.2.3-alpha.4-20261210.1`**。清单不再设置 `publishConfig`，`npm publish` 直接落到 `latest`。用户安装一律写精确版本号 `dsh-account-mesh@0.2.3-alpha.4-20261210.1`，不使用 dist-tag（`@next` 不会随发布自动更新，`^0.1.0` 这类范围也不会匹配 prerelease 版本）。

## 1. 发布前必须全绿

```sh
cd plugins/account-mesh

npm run check          # 所有 JS 语法检查
npm test               # Host / Client 离线冒烟（真实 apply、真实路由、真实工具定义）
npm run test:mesh      # 双实例 harness，33 秒跨过所有定时器边界
pnpm build:native      # 仅当本机缺少 native/jlc-<平台>-<架构>.node：本机 cargo 构建 + 冒烟
node scripts/preflight.mjs
```

`preflight` 会校验 `native/` 下每个 `.node` 的文件名与二进制头是否一致（Windows `MZ`、macOS Mach-O、Linux ELF），所以不能把 macOS 产物改名冒充 Windows 产物。原生模块不跨平台，发布多个平台就要在各自系统上各构建一次。

`test:mesh` 会真实建立 WebRTC 连接、做 Ed25519 双向认证、读会话与文件、验证越界拒绝。它跑满 33 秒是**必须**的：之前一次致命的定时器异常只有在 20 秒后才触发。

## 2. 打包产物自检（改用 tarball 而不是工作目录）

`plugin_manager` 安装本地目录是 `link:`，会掩盖「文件没打进包」的问题。发布前用产物验证。

先做一次**不落盘**的清单核对（`files` 白名单 + `.npmignore` 共同决定内容）：

```sh
npm pack --dry-run --json --cache "$PWD/.tmp-npm-cache" > /tmp/pack.json
python3 -c "import json;d=json.load(open('/tmp/pack.json'))[0];print(len(d['files']),d['size'],d['unpackedSize']);print([f['path'] for f in d['files']])"
```

必须满足：

- 出现 `package.json`、`README.md`、`LICENSE`、`cordis.patch.yml`、`index.js`、`client.js`、`src/`、`locale/en.json`、`locale/zh.json`、`docs/`、`icon.svg`、`site-links.json`、`native/README.md` 与 `native/jlc-*.node`；
- **不出现** `.tmp/`、`node_modules/`、`pnpm-lock.yaml`、`spike/`、`scripts/`、`*.tgz`、`.tmp-npm-cache/`（这些由 `.npmignore` 兜住；`spike/` 与 `scripts/` 只在仓库检出目录运行）；
- `native/` 下每个 `.node` 的文件名与二进制头一致（`scripts/preflight.mjs` 已校验）。

`--cache` 指向本地目录是为了绕开 `~/.npm/_cacache` 的权限问题（EPERM）；缓存目录本身也在 `.npmignore` 里。

然后打真实产物并装进临时 profile：

```sh
npm pack  # 生成 dsh-account-mesh-0.2.3-alpha.4-20261210.1.tgz

# 用一个临时 profile 装 tarball，避免污染 desktop profile
mkdir -p ~/.dsh/profiles/mesh-pack
dsh --profile mesh-pack --from-default-profile web --dump-config > /dev/null
dsh plugin --profile mesh-pack add "$PWD/dsh-account-mesh-0.2.3-alpha.4-20261210.1.tgz"
# 把 dsh-account-mesh 加进 ~/.dsh/profiles/mesh-pack/package.json 的 dsh.profile.bundles
dsh --profile mesh-pack --port 59396 --no-open
```

验收点：

- `~/.dsh/account-mesh/mesh.log` 出现 `starting dsh-account-mesh 0.2.3-alpha.4-20261210.1`、`agent tools registered (8)`、`discovery on 47831`、`account ready`；
- 进程存活 **≥ 30 秒**（跨过 5/15/20/30 秒定时器）；
- `curl -o /dev/null -w '%{http_code}' http://127.0.0.1:59396/account-mesh/api/state` 返回 401（路由已挂载，浏览器信任围栏生效）。

收尾：删掉临时 profile 与 `.tgz`。`0.1.0-rc.1` 曾按上述方式验证通过；`rc.25` 的 tarball 验证需在发布前重跑一次（本轮只做了 `--dry-run` 清单核对）。

## 3. 发布

```sh
npm login
npm publish            # 不带 --tag，落到 latest
npm view dsh-account-mesh@0.2.3-alpha.4-20261210.1 version
```

安装方式（用户侧）：

- 界面：**Plugins → Add plugin**，填 `dsh-account-mesh@0.2.3-alpha.4-20261210.1`；
- 或 `plugin_manager install_bundle`，target 为 `dsh-account-mesh@0.2.3-alpha.4-20261210.1`。

安装一律写精确版本号：只写包名或 `@latest` 会装到旧版，`^0.1.0` 这类范围不会匹配 prerelease 版本，标签也不随发布自动更新。已装旧版时用插件管理器的版本列表更新。

## 4. 升级到 latest 的条件

- 至少两台**真实设备**（局域网 / Tailscale）完成一次双向只读读取；
- 断开一方后重连、撤销信任、拒绝对端读取这三条路径实测过；
- 面板在中文与英文下各看一眼，无 `active: false`、无渲染报错；
- 再按第 2 节做一次 tarball 验证。

然后：

```sh
npm dist-tag add dsh-account-mesh@0.2.3-alpha.4-20261210.1 latest
```

## 5. 回滚

```sh
npm deprecate dsh-account-mesh@0.2.3-alpha.4-20261210.1 "reason"
# 或把用户降回上一个版本：
npm install dsh-account-mesh@<previous>
```

Node 包一旦发布不能删除重发同名版本，只能发新版本或 `deprecate`。

## 6. 已知限制（发布说明里要写）

- 只读：没有写入、prompt、shell 或任意命令通道。
- 同账号自动信任默认关闭；开启后已信任设备换钥会自动重绑，而 `accountTag` 可被冒充，请只在你信任局域网时开启。
- 一期只覆盖局域网与 Tailscale tailnet，不含跨公网。
- JLC 原生模块按平台分发（`native/jlc-<平台>-<架构>.node`）。缺少本机产物时该平台只有 JSONL 传输，面板显示「JLC 加速组件不可用」；连接、只读读取与保险柜不受影响。
- 同一 `DSH_HOME` 的两个进程 deviceId 相同，会被视为同一设备而互相忽略。
- 文件读取限制在工作区、会话 cwd 与 `allowRoots` 内，`realpath` 后校验；`$DSH_HOME` 为硬拒绝目录（含插件私钥与保险柜根钥），即使被工作区覆盖也不可读；检查与打开之间的符号链接替换未完全消除。
- MCP 端点在设置 `mcpPort` 时必须同时设置非空 `mcpToken`，否则拒绝启动。
- `mesh.log` 按 5 MB 轮转为 `.1`，日志中的 home 路径、非回环 IP 与命名 secret 会被脱敏。
- 本插件不设请求/连接/空闲期限，只跟随用户取消、真实错误与传输状态；发现层 20 秒只是「在线」判定。

## 6. 已发布记录与两个坑

`0.1.0-rc.27` 是上一轮已发布到 npm 的版本（带面向用户的 README + `README.en.md` + `docs/images/`）。本轮目标版本为 `0.2.3-alpha.4-20261210.1`。

发布时踩到的两点，下次直接注意：

- **npm 11 的 publish 是异步的**：成功时会打印 `Your package is being processed and may take a few minutes to become available.`。此时 registry 的 packument 可能几十秒内仍是旧内容，**不要**据此判断失败。
- **不要在异步处理期间重复 publish 同一个版本**：同一版本号再次 PUT 会得到 `409 Cannot publish over previously staged version`，该版本号基本作废，只能换新版本号（本次 `rc.26`、`doc-server 0.1.1`、`phone-approval rc.8` 就是这样被跳过的）。
- **标签不会随发布自动更新**：`next` 这类 dist-tag 只在显式 `npm dist-tag add` 时才移动，发布新版后 `@next` 仍指向旧版。因此安装文档统一写精确版本号，不依赖任何标签。
