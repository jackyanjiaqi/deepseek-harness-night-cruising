# [Feature] PTC 模式下按实际 Bash 命令识别跨步骤重复，支持在执行前拦截

## Motivation

同一个 Agent 在连续几步里执行相同的 Bash 命令，工作目录、执行参数和输出都没有变化。只要模型改写 `tools.bash` 的 `description`，`repeat-tool-reminder` 就可能一次提醒也不发。希望支持按实际调用识别这种循环，并提供可选的执行前保护。

我在基于 DSH 0.3.0-rc.3 的衍生桌面版中遇到了这个问题。模型在相邻两轮分别执行了 57 次和 69 次相同的只读命令。126 次调用都有独立的响应 ID，退出码均为 0，工具结果完全一致。第一轮由用户中断，用户要求停止重复后，新一轮又执行了同一条命令。这个例子反映的是实际影响，下面的对照实验单独验证上游行为。

### 上游最小复现

在 [`9e7a095561`](https://github.com/deepseek-ai/deepseek-harness/commit/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b) 的干净副本上测试，环境为 macOS arm64、Node.js 26.13.1，提醒阈值为 `[3, 5, 8]`。使用 `MockAdapter` 和测试用 PTC runtime，通过真实的工具管线执行本地 Bash，无需在线模型。

1. 让同一 Agent 在同一轮里分四步调用 `run_code`，每步仅调用一次。外层 `description` 固定为 `Read status`，四步之间不插入用户消息。
2. 第一步的 `code` 如下。实验组后续三步只把 `Check A` 改为 `Check B`、`Check C`、`Check D`。对照组四步都使用 `Check A`。

```js
inspect(await tools.bash({description: "Check A", command: "printf stable"}))
```

3. 在会话事件中统计 Bash 作业和来源为 `repeat-tool-reminder` 的提醒。两组均实测得到以下结果。

| 内层工具说明 | Bash 实际执行 | 标准输出 | 提醒 |
| --- | ---: | --- | --- |
| A → B → C → D | 4 次 | 每次均为 `stable` | 0 次 |
| A → A → A → A | 4 次 | 每次均为 `stable` | 第 3 次后出现 `run_code × 3` |

[当前守卫实现](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/guard/repeat-tool-reminder/src/index.ts#L204-L243) 跳过嵌套调用，按外层工具名和完整参数计数。内层说明属于 `code` 字符串的一部分，改写说明会重置连续计数。现有提醒在执行后触发，两组的四次命令都会运行。

## Behavior

建议保留现有提醒模式，增加一项可选的 Bash 重复保护。

- 在 PTC 派发时读取已解析的 Bash 参数。比较命令、执行主机、工作目录和权限等实际参数，忽略展示用的 `description`。无需解析或改写模型生成的脚本。
- 按 Agent 分别记录完整的前台执行结果。例如连续 3 个独立步骤返回相同的退出码、stdout 和 stderr 时，在第 4 次启动进程前拒绝，向模型返回明确的原因，并提示使用已有结果或换一种操作。
- 区分跨步骤重复和单个脚本内的主动采样。成功等待任务、收到新的用户指令或执行条件变化后允许重新检查。后台、超时、中断或输出被截断的结果不作为相同结果的证据。
- 验收时可以检查第 4 次调用是否产生新的 Bash 作业，并确认模型仍能执行其他命令。

本地原型用无副作用的 `printf` 替代原命令，按原有 126 次调用的说明顺序在同一轮回放。直接调用和 PTC 两条路径均只启动了 3 个 Bash 作业，另外 123 次在执行前被拦截。该实验验证了进程启动次数，模型收到拒绝后的行为仍需单独评估。
