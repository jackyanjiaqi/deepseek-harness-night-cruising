/**
 * Timeout registry: the single source of truth for capability budgets.
 *
 * Three modes keep the duration of work and the duration of a wait apart:
 *
 * - `budget` — how long an operation may run. Expiry terminates the work and
 *   may be disabled with `0` (only the caller can cancel it then).
 * - `wait` — how long a caller blocks on work that keeps running. Expiry only
 *   returns the current state, so a `wait` budget must stay finite: it is the
 *   valve that keeps an agent turn from freezing on a stuck command.
 * - `off` — policy: the capability never arms a local timer.
 *
 * Every call site passes its capability `code`; no call site hardcodes a
 * duration. The Night Cruising settings bar is generated from this registry,
 * so defaults cannot drift between the two.
 * @module @deepseek-ai/dsh-timeout/registry
 */

/** Largest delay Node schedules without clamping it to one millisecond. */
export const MAX_TIMER_DELAY_MS = 2_147_483_647

/** See the module comment: what expiry means for one capability. */
export type TimeoutMode = 'budget' | 'wait' | 'off'

/** One capability's timeout policy. */
export interface TimeoutRule {
  /** Capability code passed to `deadline()` / `waitWindow()`. */
  code: string
  /** Settings key shown by the bottom bar; absent for `off` rules. */
  key?: string
  /** Footer group id. */
  group: 'shell' | 'tools' | 'wait' | 'network' | 'services' | 'policy'
  /** Footer row label. */
  label: string
  /** Footer row hint. */
  hint: string
  /** Expiry semantics. */
  mode: TimeoutMode
  /** Upstream module default; the only place a duration is written down. */
  defaultMs: number
  /** Lowest accepted settings value. */
  minMs: number
  /** Highest accepted settings value. */
  maxMs: number
  /** Whether `0` (no local timer) is a legal settings value; `budget` only. */
  allowOff?: boolean
}

/**
 * Every timeout capability in the product, in footer display order.
 *
 * A code that is absent here is not silently disabled: `resolveTimeout()`
 * falls back to the caller's own budget and warns once.
 */
export const TIMEOUT_RULES: readonly TimeoutRule[] = [
  // Shell execution budgets: `0` means "never kill, only the user may".
  {
    code: 'BASH_TIMEOUT', key: 'tool.bash', group: 'shell', mode: 'budget',
    label: '命令执行', hint: '单条 Shell 命令的运行上限；0 表示只受用户取消。',
    defaultMs: 120_000, minMs: 0, maxMs: MAX_TIMER_DELAY_MS, allowOff: true,
  },
  {
    code: 'PERSISTENT_BASH_TIMEOUT', key: 'tool.persistentBash', group: 'shell', mode: 'budget',
    label: '持久终端命令', hint: '持久 Bash/Pwsh 会话的单条命令上限；0 表示只受用户取消。',
    defaultMs: 300_000, minMs: 0, maxMs: MAX_TIMER_DELAY_MS, allowOff: true,
  },
  // The foreground wait is the valve: a stuck command must still return.
  {
    code: 'BASH_FOREGROUND_WAIT', key: 'wait.foreground', group: 'wait', mode: 'wait',
    label: '前台等待', hint: '工具调用等多久后把命令转为后台作业并回到模型；此项不可为 0。',
    defaultMs: 120_000, minMs: 1_000, maxMs: MAX_TIMER_DELAY_MS,
  },
  {
    code: 'TASK_WAIT_TIMEOUT', key: 'wait.job.default', group: 'wait', mode: 'wait',
    label: '作业等待', hint: 'job_output 未指定 timeout_ms 时的等待时长。',
    defaultMs: 30_000, minMs: 1_000, maxMs: 600_000,
  },
  {
    code: 'session/wait-timeout', key: 'wait.session.default', group: 'wait', mode: 'wait',
    label: '会话等待', hint: '远端会话状态等待的默认时长。',
    defaultMs: 30_000, minMs: 1_000, maxMs: 600_000,
  },
  {
    code: 'AGENT_WAIT', key: 'wait.agent.default', group: 'wait', mode: 'wait',
    label: '子智能体等待', hint: 'wait_agent 未指定 timeout_ms 时的等待时长。',
    defaultMs: 30_000, minMs: 10_000, maxMs: 3_600_000,
  },
  // Tool and network budgets.
  {
    code: 'TOOL_TIMEOUT', key: 'tool.call', group: 'tools', mode: 'budget',
    label: '工具调用', hint: '工具声明执行预算的通用上限；0 表示不额外封顶。',
    defaultMs: 0, minMs: 0, maxMs: MAX_TIMER_DELAY_MS, allowOff: true,
  },
  {
    code: 'WORKTREE_TIMEOUT', key: 'tool.worktree', group: 'tools', mode: 'budget',
    label: '工作树操作', hint: '创建、清理工作树的上限；0 表示只受用户取消。',
    defaultMs: 120_000, minMs: 0, maxMs: MAX_TIMER_DELAY_MS, allowOff: true,
  },
  {
    code: 'WEB_FETCH_TIMEOUT', key: 'web.fetch', group: 'network', mode: 'budget',
    label: '网页抓取', hint: '网页抓取请求的上限；0 表示只受用户取消。',
    defaultMs: 30_000, minMs: 0, maxMs: MAX_TIMER_DELAY_MS, allowOff: true,
  },
  {
    code: 'MCP_CALL', key: 'mcp.tool', group: 'network', mode: 'budget',
    label: 'MCP 工具调用', hint: 'MCP tools/call 的上限；0 表示只受用户取消。',
    defaultMs: 60_000, minMs: 0, maxMs: MAX_TIMER_DELAY_MS, allowOff: true,
  },
  {
    code: 'MCP_OPERATION', key: 'mcp.operation', group: 'network', mode: 'budget',
    label: 'MCP 启停/探测', hint: 'MCP 启动、探测、关闭与清理的上限；0 表示只受用户取消。',
    defaultMs: 60_000, minMs: 0, maxMs: MAX_TIMER_DELAY_MS, allowOff: true,
  },
  // Shutdown hygiene: these must stay finite.
  {
    code: 'LSP_SHUTDOWN', key: 'lsp.shutdown', group: 'services', mode: 'budget',
    label: 'LSP 关闭', hint: '语言服务关闭的收尾预算。',
    defaultMs: 10_000, minMs: 1_000, maxMs: 600_000,
  },
  {
    code: 'LSP_CANCEL_GRACE', key: 'lsp.grace', group: 'services', mode: 'budget',
    label: 'LSP 取消宽限', hint: '语言服务取消请求的宽限时间。',
    defaultMs: 5_000, minMs: 1_000, maxMs: 600_000,
  },
]

/** Lookup by capability code. */
const RULES_BY_CODE: ReadonlyMap<string, TimeoutRule> = new Map(TIMEOUT_RULES.map(rule => [rule.code, rule]))

/** Lookup by settings key. */
const RULES_BY_KEY: ReadonlyMap<string, TimeoutRule> = new Map(
  TIMEOUT_RULES.flatMap(rule => rule.key === undefined ? [] : [[rule.key, rule] as const]),
)

/** @param code Capability code. @returns Its rule, or `undefined` when unregistered. */
export function timeoutRule(code: string): TimeoutRule | undefined {
  return RULES_BY_CODE.get(code)
}

/** @param key Settings key. @returns The rule that owns it, or `undefined`. */
export function timeoutRuleByKey(key: string): TimeoutRule | undefined {
  return RULES_BY_KEY.get(key)
}

/** Settings store: every published value, keyed by settings key. */
let values: Readonly<Record<string, number>> = Object.freeze({})

/** Codes already warned about, so an unregistered code logs once. */
const warned = new Set<string>()

/**
 * Publish the complete settings map. Values arrive already validated by the
 * settings surface; this function only takes a defensive copy.
 * @param next Settings key to number.
 */
export function publishSettings(next: Readonly<Record<string, number>>): void {
  const copy: Record<string, number> = {}
  for (const [key, value] of Object.entries(next)) {
    if (Number.isFinite(value) && value >= 0) copy[key] = value
  }
  values = Object.freeze(copy)
}

/**
 * Read one configured number.
 * @param key Settings key.
 * @param fallback Value used when the key is absent.
 * @returns The configured value, or `fallback`.
 */
export function settingNumber(key: string, fallback: number): number {
  const value = values[key]
  return value === undefined ? fallback : value
}

/** @param code Capability code. @returns Whether its rule may be disabled with 0. */
export function timeoutAllowsOff(code: string): boolean {
  return RULES_BY_CODE.get(code)?.allowOff === true
}

/** Effective budget for one capability. */
export interface ResolvedTimeout {
  /** Milliseconds to arm; `0` means arm no local timer. */
  ms: number
  /** Expiry semantics that produced {@link resolved.ms}. */
  mode: TimeoutMode
}

/**
 * Resolve one capability's effective budget.
 *
 * Invariants:
 * - a caller hint may only tighten the configured budget, never widen it;
 * - an unconfigured key falls back to the rule default (never to "disabled");
 * - a `wait` budget is always finite (`minMs`…`maxMs`), because it is the only
 *   thing that ends a blocked agent turn;
 * - an unregistered code keeps the caller's budget and warns once.
 *
 * @param code Capability code.
 * @param requested Caller's own budget; `undefined` or non-positive means none.
 * @returns The effective budget and its mode.
 */
export function resolveTimeout(code: string, requested?: number): ResolvedTimeout {
  const rule = RULES_BY_CODE.get(code)
  const hint = requested !== undefined && Number.isFinite(requested) && requested > 0 ? requested : undefined

  if (rule === undefined) {
    if (!warned.has(code)) {
      warned.add(code)
      console.warn(`[dsh-timeout] unregistered timeout code "${code}"; using the caller's budget`)
    }
    return { ms: hint ?? 0, mode: 'budget' }
  }
  if (rule.mode === 'off') return { ms: 0, mode: 'off' }

  const configured = values[rule.key ?? ''] ?? rule.defaultMs

  if (rule.mode === 'wait') {
    const chosen = hint === undefined ? configured : Math.min(hint, configured)
    if (!(chosen > 0)) {
      throw new Error(`wait timeout "${rule.key}" must stay finite; configure a positive value`)
    }
    return { ms: Math.max(rule.minMs, Math.min(chosen, rule.maxMs)), mode: 'wait' }
  }

  // budget: an explicit 0 is authoritative — the capability runs until the user cancels it
  if (configured === 0) return { ms: 0, mode: 'budget' }
  const chosen = Math.min(hint ?? configured, configured)
  return { ms: Math.max(rule.minMs, Math.min(chosen, rule.maxMs)), mode: 'budget' }
}

/**
 * Validate one candidate settings value against its rule.
 * @param key Settings key.
 * @param value Candidate milliseconds.
 * @returns An error message, or `undefined` when accepted.
 */
export function validateTimeoutSetting(key: string, value: number): string | undefined {
  const rule = RULES_BY_KEY.get(key)
  if (rule === undefined) return undefined
  if (!Number.isFinite(value) || !Number.isInteger(value)) return `${rule.label} 必须是整数毫秒`
  if (rule.mode === 'wait' && value <= 0) return `${rule.label} 不能为 0：等待必须有上限`
  if (!rule.allowOff && value < rule.minMs) return `${rule.label} 不能小于 ${rule.minMs} 毫秒`
  if (value > rule.maxMs) return `${rule.label} 不能大于 ${rule.maxMs} 毫秒`
  return undefined
}
