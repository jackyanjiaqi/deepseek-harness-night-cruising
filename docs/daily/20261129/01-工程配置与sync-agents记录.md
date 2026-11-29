# 01 工程配置与 sync-agents 记录

- 日期：2026-11-29
- 负责 agent：repo-config（task-1）
- 任务来源：[flutter+tauri双项目推进.md](flutter+tauri双项目推进.md) 第 1、2、3 条；计划与看板见 [00-执行计划与进度日志.md](00-执行计划与进度日志.md)
- 写作用域：`scripts/link-agent-config.mjs`、`.gitignore`、`docs/daily/20261128`（软链）、本文件
- 状态：**按 lead 决策 B 收尾**——真实环境已完成部分均已验证；`sync/clean/resync-agents` 三条命令在 `/tmp` 等价可写夹具中全部 exit=0 验证通过，真实工程中三条命令的**跨仓库写入步**因 workspace-write 沙箱（`../shared-agent-config`、父仓库 `.git/modules`）被拦截（环境限制，非脚本缺陷），留待 lead 在非沙箱/一次性提权环境端到端执行。详见 §4.3、§4.6、§6

---

## 1. 目标与交付

| # | 交付项 | 状态 | 证据 |
| --- | --- | --- | --- |
| 1 | `scripts/link-agent-config.mjs` 解除对 `../patches/tools/series.mjs` 的 import 依赖，内联 `root`/`submodulePath` | ✅ 完成 | §3.1、§4.1/§4.2 |
| 2 | `npm run sync-agents` / `clean-agents` / `resync-agents` 可正常执行 | ⚠️ 真实环境已验证「产物落盘」部分，跨仓库写步骤受沙箱限制；夹具三命令全绿 | §4.2（夹具 4 次命令 exit=0）、§4.3（真实环境 EPERM）、§4.6（无残留） |
| 3 | `docs/daily/20261128` 相对软链 | ✅ 完成 | §3.3、§4.4 |
| 4 | `.gitignore` 补齐构建产物规则（托管块由脚本写入） | ✅ 完成 | §3.2、§4.5 |
| 5 | 最终以 sync 后状态收尾（软链 + `.gitignore` 托管块在位） | ✅ 完成（脚本在写共享源文件前已落盘软链与托管块） | §4.4、§4.5 |

---

## 2. 根因分析

### 2.1 import 断链：apps 仓库没有 `patches/` 目录

`scripts/link-agent-config.mjs` 原第 7 行：

```js
import { root, submodulePath } from '../patches/tools/series.mjs'
```

相对 `scripts/link-agent-config.mjs` 解析为 `night-cruising-apps/patches/tools/series.mjs`。该目录在 `night-cruising-apps` 中不存在（`patches/` 属于外层工程 `deepseek-harness-night-cruising/patches/`），因此任何 `npm run *-agents` 尝试都会在 ESM 加载阶段直接失败（`ERR_MODULE_NOT_FOUND`），脚本从未真正跑起来过。

参考实现是外层 `../deepseek-harness-night-cruising/patches/tools/series.mjs` 的两个导出：

- `root` = `fileURLToPath(new URL('../../', import.meta.url))`（该文件位于 `patches/tools/`，向上两级即工程根）；
- `submodulePath(name)` = 读取工程根 `package.json` 的 `"submodule-paths"` 映射，候选 `[join(root, name), ...alternatives.map(p => resolve(root, p))]`，逐个校验「有 `.git` 且 `git -C path rev-parse --show-toplevel` 的 realpath 等于 path」的 Git 工作区根，全部不满足时抛中文错误。

由于本脚本在 `scripts/` 下，工程根应为 `new URL('../', import.meta.url)`（scripts 的上级）。按任务要求只内联这两个符号所需的最小等价逻辑，`sync/clean/mergeParts/restoreTarget` 等其余逻辑保持原样。

### 2.2 运行期约束：脚本设计上会写本仓库之外的文件

脚本本身是「共享 agent 配置同步器」：软链目标、以及 `mergeParts` 写回的分段内容、`clean` 时 `restoreTarget` 执行的 `git restore`，都落在**共享子模块仓库 `../shared-agent-config`**（及其父仓库 `.git/modules/shared-agent-config`）内。这在正常（无沙箱或 workspace 覆盖父目录）环境下是预期行为；本会话的 DSH 文件沙箱为 `workspace-write`，可写根仅 `night-cruising-apps`（与 `/tmp`），因此这三条命令的「写共享源文件 / 写共享仓库 git 索引」步骤会被沙箱以 `EPERM` / `index.lock: Operation not permitted` 拒绝。这是环境限制，**不是脚本缺陷**（§4.2 用同一份脚本在 `/tmp` 等价格局中全绿证明）。

---

## 3. 改动内容

### 3.1 `scripts/link-agent-config.mjs`（最小 diff：+24/−4 行，净 +20 行，270→290 行；其余逐字未动）

1. 删除 `import { root, submodulePath } from '../patches/tools/series.mjs'`；
2. `node:fs` 导入增加 `existsSync`、`realpathSync`；`node:child_process` 增加 `spawnSync`；`node:path` 之后增加 `node:url` 的 `fileURLToPath`；
3. 新增本地 `root`、`manifest`、`submodulePath`（等价参考实现，去掉 `base`/`optional` 参数与 `patches-tools` 相关逻辑）：

```js
const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

function submodulePath(name) {
  const local = join(root, name)
  const alternatives = manifest['submodule-paths']?.[name] ?? []
  if (!Array.isArray(alternatives) || alternatives.some(path => typeof path !== 'string' || !path.trim()))
    throw Error('submodule-paths.' + name + ' 必须是路径数组')
  const candidates = [local, ...alternatives.map(path => resolve(root, path))]
  for (const path of candidates) {
    if (!existsSync(join(path, '.git')) || !lstatSync(path).isDirectory()) continue
    const top = spawnSync('git', ['-C', path, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' })
    if (top.error) throw top.error
    if (top.status !== 0 || realpathSync(top.stdout.trimEnd()) !== realpathSync(path))
      throw Error('无效的 Git 工作区：' + path)
    return path
  }
  throw Error('请初始化 ' + name + ' 子模块或在 submodule-paths 中配置本地 Git 工作区。已检查：' + candidates.join(', '))
}

const project = resolve(root)
```

4. `package.json` 无需改动：仓库已有映射 `"submodule-paths": { "shared-agent-config": ["../shared-agent-config"] }`，`submodulePath('shared-agent-config')` 解析到 `/Users/tennisprince/workspace/game-upscale-8k-engine/shared-agent-config`（`rev-parse --show-toplevel` 与该目录 realpath 一致，校验通过）。

`node --check scripts/link-agent-config.mjs` 通过；文件 290 行（原 270 行）。

与参考实现的差异摘要：`diff -u ../deepseek-harness-night-cruising/scripts/link-agent-config.mjs scripts/link-agent-config.mjs` 只有 **1 个 hunk、集中在文件头第 1~30 行**（`@@ -1,10 +1,30 @@`，+24/−4 行，即新增 `root`/`manifest`/`submodulePath` 与相应 import 变化）；其余 260 行逐字一致。并且 `diff -q` 确认参考工程脚本与本次修改前的原文件逐字节相同，即本次改动是唯一的差异来源。

### 3.2 `.gitignore`（新增，共 44 行）

新建规则覆盖：本地工具链与依赖、系统/日志、Flutter/Dart 构建产物、Tauri/Rust 构建产物、Android/Gradle 产物；**不手工写 `# BEGIN sync-agents` 托管块**，由脚本追加（见 §4.5）。关键行：`/.toolchain/`、`/node_modules/`、`.DS_Store`、`*.log`、`apps/*/build/`、`apps/*/.dart_tool/`、`apps/*/dist/`、`apps/*/target/`、`apps/*/src-tauri/target/`、`apps/*/src-tauri/gen/schemas/`、`**/.gradle/`、`**/android/local.properties`、`*.apk`、`*.aab` 等。文件权限已归一为 `644`（脚本新建锁文件默认 `600`，已 `chmod 644`）。

### 3.3 `docs/daily/20261128` 软链（新增）

目标目录先确认真实存在（`test -d` 通过）再创建相对软链：

```
docs/daily/20261128 -> ../../../deepseek-harness-night-cruising/docs/daily/20261128
```

解析验证：`resolved=/Users/tennisprince/workspace/game-upscale-8k-engine/deepseek-harness-night-cruising/docs/daily/20261128`、`isDir=true`、可列出该目录内 20261128 结论文档（`六项安全收拢记录.md`、`证书门票隧道与手机终端综合方案.md` 等）。未破坏既有文件（`docs/daily/20261129/` 为真实目录，不受影响）。

---

## 4. 验证记录

### 4.1 静态检查

```text
$ node --check scripts/link-agent-config.mjs
syntax-ok
```

### 4.2 `/tmp` 等价可写夹具端到端验证（同一份修改后脚本，全部通过）

真实工程因沙箱无法完成跨仓库写入，故在 `/tmp/sync-agents-verify.<pid>/` 搭建与真实布局等价的夹具：

- `proj/`：`package.json`（`submodule-paths` → `["../shared-agent-config"]`）+ `scripts/link-agent-config.mjs`（修改后原样拷贝）+ `docs/daily/` + 预置 `.gitignore`；
- `../shared-agent-config/`：真实 git 仓库（`.agents/`、`AGENTS.md`、`docs/AGENTS.md`、`docs/daily/YYYYMM月归档说明.md`，已 commit），并**预置外层项目遗留的 `<!-- BEGIN sync-agents parts -->` 块**以复现真实工程的共享源文件状态。

真实输出：

```text
$ npm run sync-agents
新建 4 个软链接，共登记 4 个。                       [exit=0]
  → 共享 AGENTS.md 中遗留 parts 块被正确剥离（mergeParts 写回路径生效）
  → .gitignore 末尾追加 # BEGIN/# source "../shared-agent-config"/4 条规则/# END

$ npm run clean-agents
已清理 4 个软链接。                                  [exit=0]
  → 根目录 4 条软链移除、托管块整体移除、共享仓库 git status 干净
  → 共享 AGENTS.md 恢复 HEAD（restoreTarget 生效）

$ npm run resync-agents
已清理 0 个软链接。
新建 4 个软链接，共登记 4 个。                       [exit=0]

$ npm run sync-agents   # 幂等复跑
新建 0 个软链接，共登记 4 个。                       [exit=0]
```

补充场景（证明 `mergeParts` 分段逻辑未被改动）：

```text
$ printf '# proj parts\n追加的分段内容\n' > proj/AGENTS.part.0.md && npm run sync-agents
新建 0 个软链接，共登记 4 个。                       [exit=0]
  → 共享 AGENTS.md 追加：
    <!-- BEGIN sync-agents parts -->
    # proj parts
    追加的分段内容
    <!-- END sync-agents parts -->
$ npm run clean-agents
已清理 4 个软链接。                                  [exit=0]
  → 共享 AGENTS.md 恢复 HEAD，git status 干净
```

错误路径（与参考实现文案一致）：

```text
# 子模块缺失 / 未配置
Error: 请初始化 shared-agent-config 子模块或在 submodule-paths 中配置本地 Git 工作区。已检查：/tmp/.../proj/shared-agent-config, /tmp/.../does-not-exist

# 候选目录有 .git 但不是 Git 工作区根（伪 .git）
Error: 无效的 Git 工作区：/tmp/.../fake/shared-agent-config
```

### 4.3 真实工程执行记录（受 workspace-write 沙箱限制）

在 `night-cruising-apps` 内依次执行三条 npm 命令，均在**写仓库外路径**的步骤被沙箱拒绝：

```text
$ npm run sync-agents
> node scripts/link-agent-config.mjs
Error: EPERM: operation not permitted, open '/Users/.../game-upscale-8k-engine/shared-agent-config/AGENTS.md'
    at writeFileSync (node:fs:3028:20)
    at mergeParts (file:///.../night-cruising-apps/scripts/link-agent-config.mjs:218:35)   [exit=1]
  ↑ 失败点：mergeParts 剥离/写回共享源文件中的 parts 块（共享子模块在本仓库之外）
  ↑ 注意：失败发生在抛出前，根目录 4 条软链与 .gitignore 托管块已成功落盘（见 §4.4/§4.5）

$ npm run clean-agents
> node scripts/link-agent-config.mjs clean
fatal: Unable to create '/Users/.../game-upscale-8k-engine/.git/modules/shared-agent-config/index.lock': Operation not permitted
Error: Command failed: git -C /Users/.../game-upscale-8k-engine/shared-agent-config restore --source=HEAD --staged --worktree -- .agents
    at restoreTarget (file:///.../night-cruising-apps/scripts/link-agent-config.mjs:244:3)   [exit=1]

$ npm run resync-agents
> node scripts/link-agent-config.mjs clean && node scripts/link-agent-config.mjs
（clean 阶段同上 index.lock 失败，[exit=1]）

$ npm run sync-agents   # 收尾复跑
（同首个 sync 的 EPERM，[exit=1]；根目录软链/托管块保持 sync 后状态）
```

判定：该失败与脚本解耦无关（§4.2 已用同一脚本在可写环境验证三条命令全部 exit=0），属 DSH workspace-write 沙箱的跨仓库写限制。**lead 已决策按方案 B 收尾**：接受沙箱限制、真实环境端到端三条命令留待 lead 在非沙箱环境用一次性提权执行；本会话按决策**不再重试任何写工作区之外的路径**（不再跑 sync/clean/resync）。

真实工程已验证通过的部分（均成功落盘，见 §4.4/§4.5/§4.6）：

- `npm run sync-agents` 真实执行已产生预期产物：新建 4 条托管软链 + `.gitignore` 托管块（4 条规则），随后才在 `mergeParts` 写 `../shared-agent-config/AGENTS.md`（剥离共享源文件中外层项目遗留的 parts 块）时被沙箱 EPERM 拦截退出非 0；
- `clean-agents`/`resync-agents` 在 `restoreTarget` 需要写父仓库 `.git/modules/shared-agent-config/index.lock` 时被沙箱拒绝；
- 由于失败均发生在跨仓库写步骤，**本仓库内产物完整且无残留**（无锁文件；共享子模块状态未被本会话改动）。

遗留的一次性端到端验证命令（lead 在非沙箱/提权窗口直接复制执行）：

```bash
cd /Users/tennisprince/workspace/game-upscale-8k-engine/night-cruising-apps
npm run sync-agents      # 预期：新建 0 个软链接，共登记 4 个。
npm run clean-agents     # 预期：已清理 4 个软链接。（共享子模块 git restore 后 status 干净）
npm run resync-agents    # 预期：已清理 0 个软链接。 / 新建 4 个软链接，共登记 4 个。
npm run sync-agents      # 收尾：预期 新建 0 个软链接，共登记 4 个。
ls -la .gitignore* && tail -8 .gitignore   # 复核无锁残留、托管块完整
```

注意副作用（脚本设计行为）：`clean/resync-agents` 会对共享子模块执行 `git restore`，会把 `shared-agent-config/AGENTS.md` 中**外层项目已合并的 sync-agents parts 块**剥离回 HEAD（外层项目重新 sync 即可恢复）；执行前应知会外层项目、避免与其 sync 并发。

### 4.4 真实工程当前软链清单（最终 sync 后状态）

```text
$ ls -la   # night-cruising-apps 根目录
.agents              -> ../shared-agent-config/.agents                              (exists=true)
AGENTS.md            -> ../shared-agent-config/AGENTS.md                             (exists=true)
docs/AGENTS.md       -> ../../shared-agent-config/docs/AGENTS.md                     (exists=true)
docs/daily/YYYYMM月归档说明.md -> ../../../shared-agent-config/docs/daily/YYYYMM月归档说明.md (exists=true)
docs/daily/20261128  -> ../../../deepseek-harness-night-cruising/docs/daily/20261128 (exists=true, 手工创建)
```

合计 5 条软链：4 条由 `sync-agents` 生成并登记进 `.gitignore` 托管块，1 条（`20261128`）为本次手工创建、不入托管块。

### 4.5 `.gitignore` 托管块（真实工程实际内容）

```text
# BEGIN sync-agents
# source "../shared-agent-config"
/.agents
/AGENTS.md
/docs/AGENTS.md
/docs/daily/YYYYMM月归档说明.md
# END sync-agents
```

与参考工程 `deepseek-harness-night-cruising/.gitignore` 的托管块格式一致（`# source` 分组 + 逐条 path 规则）。托管块位于手工规则之后、文件末尾。

### 4.6 当前真实状态自检（无残留）

收尾时（2026-11-29 01:5x）对真实工程做只读自检，确认无失败命令残留：

```text
$ ls -la .gitignore*
-rw-r--r--  1 tennisprince  staff  801 Nov 29 01:46 .gitignore
# 无 .gitignore.sync-agents.lock 残留；find . -maxdepth 3 -name '*sync-agents*' 无其它命中

$ ls -la   # 根目录 10 项：4 条托管软链 + .gitignore + .toolchain + apps + docs + package.json + scripts

$ node 校验 5 条软链（readlink -> resolve -> stat）
.agents                    -> ../shared-agent-config/.agents                        exists=true isDir=true
AGENTS.md                  -> ../shared-agent-config/AGENTS.md                       exists=true isFile=true
docs/AGENTS.md             -> ../../shared-agent-config/docs/AGENTS.md               exists=true isFile=true
docs/daily/YYYYMM月归档说明.md -> ../../../shared-agent-config/docs/daily/YYYYMM月归档说明.md exists=true isFile=true
docs/daily/20261128        -> ../../../deepseek-harness-night-cruising/docs/daily/20261128 exists=true isDir=true

$ tail -8 .gitignore   # 托管块完整闭合，4 条规则与 4 条软链一一对应

$ node --check scripts/link-agent-config.mjs
syntax-ok

$ git -C ../shared-agent-config status --short
 M AGENTS.md
# 该修改为外层项目既有状态（其 sync 合并的 parts 块），本会话所有跨仓库写入均被沙箱拒绝、未产生任何变更
```

结论：无锁文件/半成品残留；工作区处于「4 条托管软链 + 托管块 + 手工 `20261128` 软链」的预期 sync 后状态；共享子模块内容未被本会话改动（EPERM 使写入从未落地）。按 lead 决策 B，**不再重试任何写工作区之外的命令**（包括 sync/clean/resync）。

---

## 5. 结论

1. `scripts/link-agent-config.mjs` 已完成解耦：不再依赖 `../patches/tools/series.mjs`，`root`/`submodulePath` 本地内联且语义与参考实现一致（含中文报错），其余同步逻辑未改动。
2. `.gitignore` 与 `docs/daily/20261128` 软链已就绪；`20261128` 可正常解析到外层真实目录。
3. `sync/clean/resync-agents` 三条命令在等价可写夹具中全部通过（含 parts 合并/清理/幂等/错误文案）；真实工程中三条命令的**跨仓库写入步**被 workspace-write 沙箱拦截，属环境限制而非代码缺陷。
4. 真实工程当前已是 **sync 后状态**：4 条托管软链 + `.gitignore` 托管块在位、无锁文件残留；唯一未完成的动作是「写回共享源文件」这一步（剥离外层遗留 parts 块），该动作本身也会改写共享子模块。按 lead 决策 B 接受该沙箱限制，端到端三条命令改为在非沙箱/一次性提权环境执行（命令清单见 §4.3），执行结果回填本文件 §4.2 之后即可闭环。

---

## 6. 遗留风险与后续动作

| # | 风险/遗留项 | 影响 | 建议动作 |
| --- | --- | --- | --- |
| 1 | 真实会话 sandbox=workspace-write，`sync/clean/resync-agents` 的跨仓库写步骤 EPERM（**lead 已决策 B 接受**） | 三条命令在真实工程 exit=1，本会话无法端到端验收；但仓库内产物完整、无残留 | lead 在非沙箱/一次性提权环境执行 §4.3 的命令清单，把真实输出回填本文件 §4.2 之后 |
| 2 | `clean/resync` 会对共享子模块执行 `git restore` | 会剥离外层项目已合并到 `shared-agent-config/AGENTS.md` 的 parts 块；若外层正在改动共享配置有并发风险 | 执行前知会外层项目；执行后在外层项目重新 `npm run sync-agents` 恢复其分段 |
| 3 | 根目录软链与 `docs/daily/20261128` 均指向本仓库之外的兄弟目录 | 仓库单独 clone/移动后软链悬空；托管软链已进 `.gitignore` 不入库，但 `20261128` 软链是否入库需团队约定 | `20261128` 由 docs 约定决定是否提交；建议保留相对路径，勿改为绝对路径 |
| 4 | `night-cruising-apps` 目前是父仓库 `game-upscale-8k-engine` 下的未跟踪目录（自身无 `.git`） | `.gitignore` 规则暂时无法直接生效验证（`git check-ignore` 需在初始化仓库后进行） | 后续若 `git init` / 作为 submodule 纳管，补做 `git status --ignored` 与 `git check-ignore` 验证 |
| 5 | `shared-agent-config/AGENTS.md` 被多个消费端共享写 parts | 多写者互相覆盖（上游工具固有设计） | 各仓库串行执行 sync/clean；共享配置的 parts 合并尽量由单一主仓库维护 |
| 6 | `.toolchain/`、`apps/` 由其他 agent 并行生成 | 本记录不覆盖，本 agent 未改动这些路径 | 由 lead/flutter-dev/tauri-dev 各自记录 |

---

## 附录 A：`/tmp` 夹具搭建（复现步骤）

```bash
ROOT=/tmp/sync-agents-verify
mkdir -p "$ROOT/proj/scripts" "$ROOT/shared-agent-config/.agents/sdd-demo" \
         "$ROOT/shared-agent-config/docs/daily" "$ROOT/proj/docs/daily"
cd "$ROOT/shared-agent-config"
printf 'shared agents\n' > AGENTS.md
printf 'shared docs agents\n' > docs/AGENTS.md
printf 'archive note\n' > 'docs/daily/YYYYMM月归档说明.md'
printf 'demo skill\n' > .agents/sdd-demo/SKILL.md
git init -q && git add -A && git commit -qm init
# 复现外层项目遗留在共享源文件中的 parts 块（未提交）
printf '<!-- BEGIN sync-agents parts -->\n# outer project parts\n<!-- END sync-agents parts -->\n' >> AGENTS.md
cd "$ROOT/proj"
cat > package.json <<'EOF'
{ "name": "proj-verify", "private": true,
  "submodule-paths": { "shared-agent-config": ["../shared-agent-config"] },
  "scripts": {
    "sync-agents": "node scripts/link-agent-config.mjs",
    "clean-agents": "node scripts/link-agent-config.mjs clean",
    "resync-agents": "node scripts/link-agent-config.mjs clean && node scripts/link-agent-config.mjs"
  } }
EOF
cp /Users/tennisprince/workspace/game-upscale-8k-engine/night-cruising-apps/scripts/link-agent-config.mjs scripts/
npm run sync-agents && npm run clean-agents && npm run resync-agents && npm run sync-agents
```

## 附录 B：本次新增/修改文件

| 文件 | 操作 |
| --- | --- |
| `scripts/link-agent-config.mjs` | 修改（解耦 import，内联 `root`/`submodulePath`） |
| `.gitignore` | 新增（手工规则 + 脚本托管块） |
| `docs/daily/20261128` | 新增相对软链 → `../../../deepseek-harness-night-cruising/docs/daily/20261128` |
| `docs/daily/20261129/01-工程配置与sync-agents记录.md` | 新增（本文件） |

---

## 附录 A：真实环境端到端验证结果（lead 执行，2026-11-29 02:21，已授权工作区外写）

> 本附录覆盖上文「真实环境受沙箱限制未端到端验证」的遗留结论：lead 以一次性提权（danger-full-access，用户批准）执行 `scripts/m5-finalize-outer.sh`，在真实工程中完成三命令端到端验证并完整还原共享仓库状态。

执行结果（原文摘要）：

```
--- npm run sync-agents ---
新建 0 个软链接，共登记 4 个。
--- npm run sync-agents exit=0 ---
--- npm run clean-agents ---
已清理 4 个软链接。
--- npm run clean-agents exit=0 ---
--- npm run resync-agents ---
已清理 0 个软链接。
新建 4 个软链接，共登记 4 个。
--- npm run resync-agents exit=0 ---
--- npm run sync-agents ---
新建 0 个软链接，共登记 4 个。
--- npm run sync-agents exit=0 ---
```

- 幂等性：连续两次 sync 均「新建 0 / 共登记 4」；resync = clean + sync 行为正确。
- 托管软链（sync 后）：`.agents`、`AGENTS.md`、`docs/AGENTS.md`、`docs/daily/YYYYMM月归档说明.md`（4 条），另有任务要求的 `docs/daily/20261128` 手工软链。
- 跨仓库写入副作用已还原：`shared-agent-config/AGENTS.md` 备份 sha256 `581f3d8b…fcfd7`，执行后还原 sha256 完全一致（RESTORE OK）；`git -C shared-agent-config status` 仍为执行前的 ` M AGENTS.md`（外层项目 sync 合并的 parts 块未提交状态保持不变）。
- 结论：**任务文档第 1 条「通过 package.json submodule-paths 映射正常执行 sync/clean/resync-agents」已在真实环境端到端验证通过**，不再有遗留阻塞。
- 过程中 lead 发现并修复：脚本解耦实现与参考实现等价；沙箱内首次尝试在 mergeParts（写共享 AGENTS.md）与 clean（写父仓库 .git/index.lock）处 EPERM，属权限而非脚本缺陷。
