# P3 spike：research-04 §G 前 4 条可行性验证（dsh 0.2.2-rc.5，真实运行库）

- 日期：2026-11-29（P3 / task-20）
- 目的：在实现 `plugins/phone-approval/` 前，先用**与运行中 dsh 完全同版本的真实运行库**验证 research-04 §G 的 4 个未知项，避免插件写完才发现机制不可行。
- 环境：macOS，已安装 DSH app（`/Applications/DeepSeek Harness.app`，`app.asar` 内 `dsh/node_modules` 340 个包）。
- 方法：不另装包、不改父工程；用 Electron run-as-node 的 asar 文件系统把 `@deepseek-ai/cordis@4.1.0`、`@deepseek-ai/dsh-scope@0.2.2-rc.5`（及其传递依赖）抽到 `/tmp`，跑可执行断言；其余条目做源码级判定并给行号。
- 复现：

```sh
ELECTRON_RUN_AS_NODE=1 "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" \
  docs/daily/20261129/v2/p3-patch/spike/prepare-libs.cjs /tmp/pa-spike/lib/node_modules
cp docs/daily/20261129/v2/p3-patch/spike/spike1-scope-dispatch.mjs /tmp/pa-spike/lib/
cd /tmp/pa-spike/lib && node spike1-scope-dispatch.mjs
```

---

## 结论总表

| # | 问题（research-04 §G） | 结论 | 级别 |
|---|---|---|---|
| G.1 | root 级 `ctx.on('approval/request')` 能否收到 agent-scoped 分发？`prepend` 是否先于 api-remotes 转发器？`next()` 委托是否保持下游语义？ | **能；能；保持**。真实 cordis+dsh-scope 断言 **9/9 PASS** | 【运行证据】 |
| G.2 | 审批结算后 `req.signal` 是否 abort？观察者能否靠 signal 清理？ | **不 abort**。`ApprovalService` 只把 signal 当输入（aborted→cancelled），结算不会中止调用方 signal；观察者应改用 `next().finally(...)` 或 `approval/decided` 会话事件清理 | 【源码事实】 |
| G.3 | `shell.overlay`（root slot）里能否用 `useSessionStatus` 拿 pending 实例？ | **能且是官方契约**：`GlobalStandardProps` 显式声明 `useSessionStatus`（root slot 组件直接作为 props 拿到）；已有 root-slot 组件用 React hook 的先例 | 【源码事实】 |
| G.4 | 手写 client bundle 能否 `require` `ui-approval` 的 `PendingApproval` 类做 `instanceof`？ | **不建议依赖**：`require` 只解析 seed 词/materialized/boot-graph 行，跨包类引用脆弱；改为 **duck-typing**（`kind==='approval'` + `typeof answer==='function'`） | 【源码事实 + 决策】 |

---

## G.1 root 监听 / prepend / next 委托（**运行证据，9/9 PASS**）

脚本：`spike1-scope-dispatch.mjs`（使用 `@deepseek-ai/cordis@4.1.0` + `@deepseek-ai/dsh-scope@0.2.2-rc.5`，与 dsh rc.5 同版本）。

实测输出：

```
PASS untagged root listener receives agent-scoped waterfall dispatch :: seen=1
PASS prepend listener runs before normal listener :: order=rootPrepended>root>agentA>fallback
PASS matching agent-scoped listener receives its own dispatch :: seen=1
PASS other agent-scoped listener does NOT receive dispatch :: seen=0
PASS next() delegation reaches fallback and returns its outcome :: outcome=allowed-once
PASS dispatch key tag read via scopeOf
PASS descendant-scope listener is excluded from ancestor dispatch :: order=rootPrepended>root>agentA
PASS no answerer -> fallback unavailable (fail-closed)
PASS observer(next) does not change downstream outcome :: outcome=rejected

RESULT 9/9 PASS
```

机制依据（源码）：
- `packages/core/scope/src/index.ts:196-230`：`scopeTarget(base, key)` 的 filter —— **未打 scope tag 的监听器全局放行**；打了 tag 的监听器只在「dispatch key 或其祖先」时放行（注释原文："a listener owned by an enclosing scope receives every descendant scope's events, which is what lets one standing composition observe each of the agents composed under it"）；子 scope 监听器收不到祖先 dispatch。
- `vendor/cordis/src/events.ts:246-260` `waterfall`：监听器按注册顺序 outermost-first，`next()` 进入下一个；`events.ts:141-152` `register` 用 `options.prepend ? 'unshift' : 'push'`，`events.ts:190-205` `_resolve` 用 `filter.call(thisArg, hook.ctx)` 过滤。
- 生产代码先例（root 注册 + 自己过滤 agent）：`packages/sdk/server/src/server.ts:123`、`packages/acp/acp/src/index.ts:158`。

**对插件的直接结论**：
1. Host 插件可以在 root 上 `ctx.on('approval/request', observer, { prepend: true })` 收到**所有** agent 的审批；
2. **必须 prepend**：api-remotes 的转发监听器是普通注册（`packages/api/remotes/src/index.ts:52-88`），若观察者排在它之后，浏览器先回答时观察者根本不会被调用；
3. 观察者写法（不改桌面语义）：
   ```js
   ctx.on('approval/request', (req, next) => {
     const relay = startRelay(req)          // 同步入表 + 异步下发手机
     return next().finally(() => finishRelay(relay))  // 透传下游 outcome
   }, { prepend: true })
   ```
   `next()` 的下游 outcome 就是桌面/浏览器作答结果；`finally` 在结算时清理并通知手机撤销。

## G.2 结算不 abort signal（**源码事实**）

- 审批请求的 signal 来自工具执行：`packages/core/tools/src/pipeline.ts:457-464` `approval.request({ ..., signal: exec.signal })`；`exec.signal` 是调用方（turn/step）的取消信号（同文件 `:125,152,163` 的 `callerSignal`/fused signal）。
- `packages/interaction/user-approval/src/index.ts:288-330` `decide()`：只在**进来时**看 `signal.aborted`，并注册 abort 监听把请求结算为 `cancelled`；**没有任何 `controller.abort()` / `signal` 中止路径**，正常结算（allowed/rejected）不会 abort 它。
- 因此观察者不能依赖 signal abort 做「桌面已答→撤销手机通知」；改用 G.1 的 `next().finally()`（透传下游结果，结算即触发），必要时叠加 `ctx.on('session/event')` 里 `approval/decided`（`packages/sdk/server/src/server.ts:158` 同款用法）做兜底。
- 同时确认：**dsh 没有给审批加任何自动超时**（wait 只由调用方取消结束），与仓库 AGENTS「不设模型请求超时」一致；插件也不得加自动同意/自动拒绝计时器。

## G.3 shell.overlay 里 useSessionStatus 可用（**源码事实**）

- `packages/client/ui-session/src/client/index.ts:155-165`：在 `declare module '@deepseek-ai/dsh-client-ui-slots'` 里给 **`GlobalStandardProps`** 增加 `useSessions / useSessionStatus / useSessionRetainInfo / useSessionAccess`。`GlobalStandardProps` 是**框架全局 props**（与具体 session 无关），`shell.overlay` 是 root-scope slot → 其组件按该契约拿到 `useSessionStatus`，无需 SessionProvider。
- `SessionStatus.pendingInteraction` 是每会话最高优先级待处理交互（`ui-session/src/client/index.ts:59-67`），运行期对象就是 `PendingApproval`/`PendingQuestion` 实例。
- root-slot 组件使用 React hook 的先例：account-mesh 的 `TrustRequestHost` 用 `React.useState/useEffect` 并注册在 `shell.overlay`（`plugins/account-mesh/client.js:1388-1415,2057-2067`）。
- 实现方式：`ctx.slots.register({ name:'shell.overlay', id:'phone-approval.bridge' }, BridgeHost)`，组件 `render` 返回 `null`；用 `props.useSessionStatus(list => ...)` 取 pending 列表，做 relayId ↔ pending 的关联。

## G.4 client bundle 的 require 规则 → 用 duck-typing（**源码事实 + 决策**）

- 手写 bundle 通过 `window.__ModuleLoader__.load({id, factory(require){...}})` 注册；`require(spec)` 解析顺序 = **平台 seed 词 → 已 materialize 的模块 → 已注册 factory**，否则抛错（`packages/client/modules/src/client/system.ts:326-345`）；`require.async(spec)` 走 `import()`，要求 boot graph 行存在（同文件 `:347-400`）。
- 平台 seed 是 shell 单例（react/react-dom/`@deepseek-ai/dsh-client-store` 等，account-mesh 只用了这三个，见 `plugins/account-mesh/client.js:1-12`）。
- **跨包拿 `PendingApproval` 类做 `instanceof` 需要额外依赖 ui-approval 的 client 行/导出，属于脆弱耦合**（版本漂移、加载顺序、bundle 纯度门都会踩）。→ 决策：**duck-typing**：
  ```js
  const isApproval = x => x && x.kind === 'approval' && typeof x.answer === 'function'
  const isQuestion = x => x && x.kind === 'question' && typeof x.answer === 'function'
  ```
  `PendingApproval.answer(outcome)` / `PendingQuestion.answer({answers})` 都是类公开方法（`ui-approval/src/client/contract/slots.ts:146-152`、`ui-user-questions/src/client/contract/slots.ts:528-546`），鸭子类型判定足够。

---

## 对实现的锁定结论

1. Host 观察者：root + `{prepend:true}` + `next().finally()` 透传（**不替换**桌面应答者）。
2. 清理不用 signal abort；用 `next()` 结算 + `approval/decided` 兜底。
3. Client 用 `shell.overlay` 隐形组件 + `props.useSessionStatus` + duck-typing `answer()`。
4. 不跨包 import 具体类；不新增 forwarded event；不改 dsh 上游。
5. 剩余待验证（需真机/联调，不阻塞实现）：`useSessionStatus` 的 hook 在 root slot 的真实渲染行为（P0 用真实 dsh 实例复验）、多会话并发 pending 的可见性、Android 后台通知。
