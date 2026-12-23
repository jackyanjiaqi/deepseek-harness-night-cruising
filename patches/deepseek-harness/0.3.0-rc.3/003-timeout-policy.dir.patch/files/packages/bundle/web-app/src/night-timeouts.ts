/**
 * Night Cruising timeout settings: the browser footer's one editable store for
 * every operation timeout the host exposes. The store persists to
 * `$DSH_HOME/night-cruising/timeouts.json`, publishes values to
 * `@deepseek-ai/dsh-timeout` for capability code lookups, and serves the
 * catalog plus current values over an authenticated same-origin route.
 *
 * Model request timeouts are intentionally absent: the desktop policy keeps
 * model requests uncancellable except by the caller. Adding a plugin timeout
 * means adding one catalog entry and mapping its capability code in
 * `@deepseek-ai/dsh-timeout`; the footer renders any number of entries.
 *
 * @module @deepseek-ai/dsh-web-app/night-timeouts
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { configureTimeouts, TIMEOUT_RULES, validateTimeoutSetting } from '@deepseek-ai/dsh-timeout'

/** Exact same-origin route the footer reads and writes. */
export const NIGHT_TIMEOUT_ROUTE = '/night-cruising/timeouts'

/** Largest accepted request body; the catalog is a few kilobytes at most. */
const MAX_BODY_BYTES = 64 * 1024

/** Milliseconds in one day; every editable value stays a whole millisecond. */
const DAY_MS = 86_400_000

/** One editable timeout row. */
export interface TimeoutEntry {
  /** Settings key consumed by `timeoutSetting()` and the code map. */
  key: string
  /** Chinese footer label. */
  label: string
  /** Optional one-line explanation. */
  hint?: string
  /** Default milliseconds; the footer offers "恢复默认". */
  defaultMs: number
  /** Lowest accepted value. */
  minMs: number
  /** Highest accepted value, at or below Node's timer ceiling. */
  maxMs: number
  /** Display/input unit; absent means milliseconds. */
  unit?: 'ms' | 'count'
  /** `0` is a legal value here: it disables the local timer (no limit). */
  allowOff?: boolean
  /** `true` renders the row read-only (policy-owned values). */
  locked?: boolean
}

/** One visual section of the footer panel. */
export interface TimeoutGroup {
  /** Stable group id. */
  id: string
  /** Chinese section heading. */
  label: string
  /** Optional section explanation. */
  hint?: string
  /** Rows in display order. */
  entries: readonly TimeoutEntry[]
}

/**
 * Catalog shown in the footer. Only capability codes that actually consult the
 * store are listed; a future plugin adds its row here and its code mapping in
 * `@deepseek-ai/dsh-timeout`.
 */
const RAW_GROUPS: readonly TimeoutGroup[] = [
  {
    id: 'waits',
    label: '等待与轮询',
    hint: '到期只返回当前状态，不终止在途任务。',
    entries: [
      { key: 'wait.foreground', label: '前台等待', hint: '工具调用等多久后把命令转为后台作业并回到模型；等待必须有上限。', defaultMs: 120_000, minMs: 1_000, maxMs: DAY_MS },
      { key: 'wait.job.default', label: '作业等待', hint: 'job_output 未指定 timeout_ms 时的等待时长。', defaultMs: 30_000, minMs: 1_000, maxMs: 600_000 },
      { key: 'wait.job.max', label: '作业等待上限', hint: '单次 job_output 等待的硬上限。', defaultMs: 600_000, minMs: 1_000, maxMs: DAY_MS },
      { key: 'wait.agent.default', label: '子智能体等待', hint: 'wait_agent 未指定 timeout_ms 时的等待时长。', defaultMs: 30_000, minMs: 10_000, maxMs: 3_600_000 },
      { key: 'wait.agent.max', label: '子智能体等待上限', hint: 'wait_agent 允许指定的最大等待时长。', defaultMs: 3_600_000, minMs: 10_000, maxMs: DAY_MS },
      { key: 'wait.session.default', label: '会话等待', hint: '远端会话状态等待的默认时长。', defaultMs: 30_000, minMs: 1_000, maxMs: 600_000 },
    ],
  },
  {
    id: 'tools',
    label: '工具执行',
    hint: '0 表示不限制，只保留用户主动取消。',
    entries: [
      { key: 'tool.call', label: '工具调用', hint: '工具声明的执行预算上限。', defaultMs: 0, minMs: 0, maxMs: DAY_MS },
      { key: 'tool.bash', label: '命令执行', hint: '单条 Shell 命令的运行上限。', defaultMs: 0, minMs: 0, maxMs: DAY_MS },
      { key: 'tool.persistentBash', label: '持久终端命令', hint: '持久 Bash/Pwsh 会话的单条命令上限。', defaultMs: 0, minMs: 0, maxMs: DAY_MS },
      { key: 'tool.worktree', label: '工作树操作', hint: '创建、清理工作树的上限。', defaultMs: 0, minMs: 0, maxMs: DAY_MS },
      { key: 'web.fetch', label: '网页抓取', hint: '网页抓取请求的上限。', defaultMs: 0, minMs: 0, maxMs: DAY_MS },
    ],
  },
  {
    id: 'services',
    label: '服务维护',
    hint: '关闭与取消的收尾预算，避免退出时无限等待。',
    entries: [
      { key: 'lsp.shutdown', label: 'LSP 关闭', defaultMs: 10_000, minMs: 1_000, maxMs: 600_000 },
      { key: 'lsp.grace', label: 'LSP 取消宽限', defaultMs: 5_000, minMs: 1_000, maxMs: 600_000 },
      { key: 'mcp.operation', label: 'MCP 启停/探测', hint: 'MCP 启动、探测、关闭与清理的上限。', defaultMs: 0, minMs: 0, maxMs: DAY_MS },
      { key: 'mcp.tool', label: 'MCP 工具调用', hint: 'MCP tools/call 的上限。', defaultMs: 0, minMs: 0, maxMs: DAY_MS },
    ],
  },
  {
    id: 'vault',
    label: '托管保险柜',
    hint: '目录选择与开柜票据的计时；到期自动拒绝本次申请，不终止在途模型请求。',
    entries: [
      { key: 'vault.approvalTimeout', label: '目录选择等待', hint: '本机用户手动选择保险柜目录的倒计时；到期自动拒绝本次申请。', defaultMs: 60_000, minMs: 5_000, maxMs: 600_000 },
      { key: 'vault.keyTtl', label: '开柜钥匙有效期', hint: '远端数据所有者签发的开柜票据有效期；到期后需要重新申请。', defaultMs: 600_000, minMs: 10_000, maxMs: 86_400_000 },
    ],
  },
  {
    id: 'observability',
    label: '运行观测',
    hint: '长跑任务的可见性阈值；0 表示立即可见。',
    entries: [
      { key: 'job.status.afterMs', label: '状态时长阈值', hint: '作业运行/静默超过该时长后，状态行附带 running / idle。', defaultMs: 300_000, minMs: 0, maxMs: DAY_MS },
      { key: 'workflow.progress.interval', label: '子智能体心跳', hint: 'workflow 子智能体刷新 job progress 的最小间隔。', defaultMs: 60_000, minMs: 1_000, maxMs: 600_000 },
    ],
  },
  {
    id: 'guard',
    label: '重复调用守卫',
    hint: '前台 Bash 结果不变时默认拦截重复命令。按调用签名阻断需单独开启。',
    entries: [
      { key: 'guard.repeat.enabled', label: '启用守卫', hint: '0 关闭所有重复提醒和拦截，1 启用守卫。', defaultMs: 1, minMs: 0, maxMs: 1, unit: 'count' },
      { key: 'guard.repeat.unchangedBash', label: 'Bash 结果不变次数', hint: '前台命令及执行参数相同，完整结果连续 N 次一致时，在下次执行前拦截。忽略工具说明。设为 0 关闭此项。', defaultMs: 3, minMs: 0, maxMs: 10_000, unit: 'count' },
      { key: 'guard.repeat.window', label: '观察窗口', hint: '最近 N 次跟踪调用。', defaultMs: 24, minMs: 4, maxMs: 10_000, unit: 'count' },
      { key: 'guard.repeat.windowThreshold', label: '窗口阈值', hint: '同签名在窗口内出现 N 次时提醒；后续按 N×2、N×4 升级。', defaultMs: 8, minMs: 2, maxMs: 10_000, unit: 'count' },
      { key: 'guard.repeat.every', label: '重复提醒间隔', hint: '超过最大阈值后，每 +N 次再提醒。', defaultMs: 20, minMs: 1, maxMs: 10_000, unit: 'count' },
      { key: 'guard.repeat.block', label: '重复阻断', hint: '按调用签名计数，0 仅提醒，1 达到阈值时阻断。此项不影响 Bash 结果检查。', defaultMs: 0, minMs: 0, maxMs: 1, unit: 'count' },
      { key: 'guard.repeat.blockAfter', label: '阻断阈值', hint: '窗口/连续计数达到 N 时阻断（仅在重复阻断启用时生效）。', defaultMs: 40, minMs: 1, maxMs: 100_000, unit: 'count' },
    ],
  },
  {
    id: 'policy',
    label: '模型请求',
    hint: '仓库政策：模型请求不设应用层超时，只保留用户主动取消。',
    entries: [
      { key: 'llm.request', label: '请求超时', hint: '固定为不限制，不可编辑。', defaultMs: 0, minMs: 0, maxMs: 0, locked: true },
    ],
  },
]

/**
 * Registry rules keyed by settings key. The footer owns presentation; the
 * registry owns every duration, so the two cannot drift apart.
 */
const REGISTRY_BY_KEY: ReadonlyMap<string, (typeof TIMEOUT_RULES)[number]> = new Map(
  TIMEOUT_RULES.flatMap(rule => rule.key === undefined ? [] : [[rule.key, rule] as const]),
)

/** Catalog with every registered row's bounds replaced by its registry rule. */
export const NIGHT_TIMEOUT_GROUPS: readonly TimeoutGroup[] = RAW_GROUPS.map(group => ({
  ...group,
  entries: group.entries.map((entry) => {
    const rule = REGISTRY_BY_KEY.get(entry.key)
    if (rule === undefined) return entry
    return {
      ...entry,
      defaultMs: rule.defaultMs,
      minMs: rule.minMs,
      maxMs: rule.maxMs,
      ...rule.allowOff === true ? { allowOff: true } : {},
    }
  }),
}))

/** Every catalog entry in display order. */
const ENTRIES: readonly TimeoutEntry[] = NIGHT_TIMEOUT_GROUPS.flatMap(group => group.entries)

/** Default values keyed by settings key. */
export const NIGHT_TIMEOUT_DEFAULTS: Readonly<Record<string, number>> = Object.fromEntries(
  ENTRIES.map(entry => [entry.key, entry.defaultMs]),
)

/**
 * Directory holding the persisted bar settings.
 *
 * @returns Absolute `night-cruising` directory under the active DSH home.
 */
function settingsDirectory(): string {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'night-cruising')
}

/** Absolute path of the persisted values file. */
export function nightTimeoutSettingsPath(): string {
  return join(settingsDirectory(), 'timeouts.json')
}

/**
 * Keep only whole, non-negative milliseconds inside Node's timer ceiling.
 *
 * @param value - Candidate from JSON or the footer request.
 * @returns The sanitized value, or `undefined` when it is unusable.
 */
function sanitize(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

/**
 * Merge persisted values over the catalog defaults.
 *
 * @param stored - Parsed `values` object, already known to be a record.
 * @returns Catalog-shaped values with every default filled in.
 */
function mergeDefaults(stored: Readonly<Record<string, unknown>>): Record<string, number> {
  const values: Record<string, number> = { ...NIGHT_TIMEOUT_DEFAULTS }
  for (const [key, raw] of Object.entries(stored)) {
    const value = sanitize(raw)
    if (value !== undefined) values[key] = value
  }
  return values
}

/**
 * Read the persisted bar values; a missing or malformed file reads as empty.
 *
 * @returns Catalog-shaped values, never throwing for storage problems.
 */
export async function readNightTimeouts(): Promise<Record<string, number>> {
  try {
    const text = await readFile(nightTimeoutSettingsPath(), 'utf8')
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return mergeDefaults({})
    const values = (parsed as { values?: unknown }).values
    if (typeof values !== 'object' || values === null || Array.isArray(values)) return mergeDefaults({})
    return mergeDefaults(values as Record<string, unknown>)
  } catch {
    return mergeDefaults({})
  }
}

/**
 * Validate one submitted value against its catalog row.
 *
 * @param entry - Catalog row that owns the key.
 * @param value - Submitted duration or count.
 * @returns An error message, or `undefined` when accepted.
 */
function validateValue(entry: TimeoutEntry, value: number): string | undefined {
  if (entry.locked) return `${entry.label} 由仓库政策固定，不可修改`
  if (entry.unit === 'count') {
    if (!Number.isSafeInteger(value) || value < entry.minMs || value > entry.maxMs) {
      return `${entry.label} 必须是 ${entry.minMs} 到 ${entry.maxMs} 之间的整数`
    }
    return undefined
  }
  if (!Number.isSafeInteger(value)) return `${entry.label} 必须是整数毫秒`
  const registryProblem = validateTimeoutSetting(entry.key, value)
  if (registryProblem !== undefined) return registryProblem
  if (value < entry.minMs) return `${entry.label} 不能小于 ${entry.minMs} 毫秒`
  if (value > entry.maxMs) return `${entry.label} 不能大于 ${entry.maxMs} 毫秒`
  if (entry.key === 'wait.agent.max' && value < (NIGHT_TIMEOUT_DEFAULTS['wait.agent.default'] ?? 0)) {
    return '子智能体等待上限不能小于默认等待'
  }
  return undefined
}

/**
 * Persist the complete values map atomically.
 *
 * @param values - Sanitized catalog values.
 * @returns Resolves after the replacement file is in place.
 */
async function writeNightTimeouts(values: Readonly<Record<string, number>>): Promise<void> {
  const target = nightTimeoutSettingsPath()
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.${String(process.pid)}.tmp`
  await writeFile(temporary, `${JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), values }, null, 2)}\n`, 'utf8')
  await rename(temporary, target)
}

/** Read a request body with the catalog's small size ceiling. */
async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer | string>) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    size += buffer.length
    if (size > MAX_BODY_BYTES) throw new Error('请求体过大')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** Write one JSON response with the footer's no-store policy. */
function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

/**
 * Answer the footer route: GET returns the catalog and values, PUT validates
 * and persists one complete values map.
 */
export async function handleNightTimeoutsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  admit: (req: IncomingMessage) => { readonly rejection: 401 | 403 } | { readonly peer: unknown },
): Promise<void> {
  const admission = admit(req)
  if ('rejection' in admission) {
    res.writeHead(admission.rejection)
    res.end(admission.rejection === 401 ? 'unauthorized' : 'forbidden')
    return
  }
  if (req.method === 'GET') {
    sendJson(res, 200, {
      route: NIGHT_TIMEOUT_ROUTE,
      groups: NIGHT_TIMEOUT_GROUPS,
      values: await readNightTimeouts(),
    })
    return
  }
  if (req.method !== 'PUT') {
    res.writeHead(405, { allow: 'GET, PUT' })
    res.end()
    return
  }
  let submitted: unknown
  try {
    submitted = JSON.parse(await readBody(req))
  } catch (error: unknown) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : '请求体不是 JSON' })
    return
  }
  if (typeof submitted !== 'object' || submitted === null || Array.isArray(submitted)) {
    sendJson(res, 400, { error: '请求体必须是对象' })
    return
  }
  const raw = (submitted as { values?: unknown }).values
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    sendJson(res, 400, { error: '缺少 values 对象' })
    return
  }
  const values = await readNightTimeouts()
  for (const entry of ENTRIES) {
    const candidate = (raw as Record<string, unknown>)[entry.key]
    if (candidate === undefined) continue
    const value = sanitize(candidate)
    if (value === undefined) {
      sendJson(res, 400, { error: entry.unit === 'count' ? `${entry.label} 必须是非负整数` : `${entry.label} 必须是整数毫秒` })
      return
    }
    if (entry.locked) {
      // Clients echo the whole current map; a policy row sent back unchanged is
      // not an edit. Only an actual change is refused.
      if (value === (values[entry.key] ?? entry.defaultMs)) continue
      sendJson(res, 400, { error: `${entry.label} 由仓库政策固定，不可修改` })
      return
    }
    const problem = validateValue(entry, value)
    if (problem !== undefined) {
      sendJson(res, 400, { error: problem })
      return
    }
    values[entry.key] = value
  }
  if ((values['guard.repeat.windowThreshold'] ?? 0) > (values['guard.repeat.window'] ?? 0)) {
    sendJson(res, 400, { error: '重复守卫的窗口阈值不能大于观察窗口' })
    return
  }
  await writeNightTimeouts(values)
  configureTimeouts(values)
  sendJson(res, 200, { ok: true, groups: NIGHT_TIMEOUT_GROUPS, values })
}

/**
 * Load persisted values, publish them to the timeout library, and claim the
 * footer route. The route requires the same browser admission as `/api`.
 *
 * @param ctx - Web-app context with `webServer` and `connection` available.
 */
export function installNightTimeouts(ctx: Context): void {
  // Publish before any job/subagent plugin resolves its defaults. A save from
  // the footer republishes synchronously in `handle`.
  configureTimeouts(NIGHT_TIMEOUT_DEFAULTS)
  void readNightTimeouts().then((values) => { configureTimeouts(values) }, () => {})
  ctx.inject(['connection'], (connectionCtx) => {
    connectionCtx.effect(() => connectionCtx.webServer.register({
      kind: 'exact',
      path: NIGHT_TIMEOUT_ROUTE,
      handler: (req, res) => handleNightTimeoutsRequest(req, res, request => connectionCtx.connection.admit(request)),
    }), 'web-app: Night Cruising timeout settings')
  })
}
