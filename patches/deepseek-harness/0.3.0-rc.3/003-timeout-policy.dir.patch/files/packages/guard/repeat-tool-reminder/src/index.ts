/**
 * Per-agent repeat detection. Decide denials before dispatch, attach notices to
 * the logged result, and compare only completed foreground Bash outcomes.
 * @module @deepseek-ai/dsh-repeat-tool-reminder
 */

import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { settingNumber } from '@deepseek-ai/dsh-timeout'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'repeat-tool-reminder': { kind: 'repeat-tool-reminder' } & ContextFormed
  }
}

import type { MessageSource } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import { RUN_CODE_NAME, type PostToolDecision, type ToolExecution, type ToolExecutionResult, type ToolExecutionToken } from '@deepseek-ai/dsh-tools'

export const name = 'repeat-tool-reminder'
export const inject = ['tools']

/**
 * Plugin config, validated by the same-named schemastery schema plus the
 * load-time checks in `apply` (misconfiguration fails loud: an empty
 * `thresholds` list, a non-integer, a value below 2, or a duplicate throws at
 * plugin load, never a silent fall-back). `include`/`exclude`/`restartCountAfter` entries are
 * `*`-wildcard predicates over tool names at call time, not references to
 * registry entries — a pattern matching no currently registered tool is valid
 * (`exclude: [mcp_*]` must stay legal in a deployment that loads no MCP tools).
 */
export interface Config {
  /** Consecutive-repeat counts that trigger a reminder (default `[3, 5, 8]`). */
  thresholds?: number[]
  /** Tool-name patterns to track; empty means every tool is tracked. */
  include?: string[]
  /** Tool-name patterns transparent to the chain (neither count nor reset). */
  exclude?: string[]
  /**
   * Tool-name patterns whose successful calls end the chain without counting,
   * such as waits and job reads that observe changing state, so repeating them
   * or repeating a call between them is not reported. Matched before
   * `include`/`exclude`; a failed call is counted like any other call.
   */
  restartCountAfter?: string[]
  /**
   * Maximum characters of canonical arguments quoted in the DETAILED reminder
   * (default 500). Large payloads (a `write` body, a long command) would
   * otherwise ride into the next request unbounded — precisely in a loop
   * scenario; the cap bounds the reminder, never the detection (the chain key
   * always compares the FULL canonical string).
   */
  argumentsPreviewChars?: number
  /** Window of recent tracked calls used for non-consecutive repetition (default 24). */
  windowSize?: number
  /** Window occurrence counts that trigger a window reminder (default `[8, 16, 32]`). */
  windowThresholds?: number[]
  /** After the largest threshold, remind again every N calls (default 20). */
  repeatEvery?: number
  /** Signature-only policy. The separate unchanged Bash result check is controlled by the footer. */
  escalation?: 'advisory' | 'block'
  /** Consecutive or window count that denies dispatch in block mode (default 40). */
  blockAfter?: number
}

export const Config: z<Config> = z.object({
  thresholds: z.array(z.number()).default([3, 5, 8]),
  include: z.array(z.string()).default([]),
  exclude: z.array(z.string()).default([]),
  restartCountAfter: z.array(z.string()).default([]),
  argumentsPreviewChars: z.number().default(500),
  windowSize: z.number().default(24),
  windowThresholds: z.array(z.number()).default([8, 16, 32]),
  repeatEvery: z.number().default(20),
  escalation: z.union(['advisory', 'block'] as const).default('advisory'),
  blockAfter: z.number().default(40),
})

/**
 * The `{kind:'repeat-tool-reminder'}` producer source stamped on every reminder
 * this guard injects — the label is load-bearing (an unlabeled context would
 * render as a user prompt in derived history).
 */
const REMINDER_SOURCE: MessageSource = { kind: 'repeat-tool-reminder' }

/**
 * The gentle first-threshold reminder. Keyed to `thresholds[0]`, not a literal
 * count, so a custom first threshold keeps the gentle-then-detailed escalation.
 */
const GENTLE_REMINDER =
  'You are repeating the exact same tool call with identical arguments. '
  + 'Carefully analyze the previous result before calling again: if the task is '
  + 'not complete, try a different approach or different arguments instead of '
  + 'repeating the call.'

/** The detailed later-threshold reminder naming the tool, the run length, and the canonical arguments. */
function detailedReminder(toolName: string, count: number, canonicalArguments: string): string {
  return 'Repeated tool call detected:\n'
    + `- tool: ${toolName}\n`
    + `- consecutive_calls: ${count}\n`
    + `- arguments: ${canonicalArguments}\n`
    + 'The repeated calls are not making progress. Do not call this tool with '
    + 'these exact arguments again. Inspect the latest result and choose a '
    + 'different action, different arguments, or finish the task if enough '
    + 'evidence has been gathered.'
}

/**
 * Deep key-sort of a parsed-JSON value so two argument objects that differ
 * only in property order canonicalize identically. Arguments reach the guard
 * as the loop's `JSON.parse` output (or its raw-string fallback for malformed
 * argument JSON), so JSON's value domain is the whole input domain — no
 * bigint, cycle, or `undefined` handling exists because no input path can
 * produce them.
 */
function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonValue)
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortJsonValue(record[key])
    }
    return sorted
  }
  return value
}

/** Canonical string form of a call's arguments: deep key-sort, then stringify. */
function canonicalize(argumentsValue: unknown): string {
  return JSON.stringify(sortJsonValue(argumentsValue))
}

/** Compile one `*`-wildcard pattern to an anchored RegExp (every other regex metacharacter is matched literally). */
function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[|\\{}()[\]^$+?.]/g, String.raw`\$&`)
  return new RegExp(`^${escaped.replaceAll('*', '.*')}$`)
}

/**
 * Head-truncate the canonical arguments for quoting in the detailed reminder,
 * marking how much was omitted. Bounds only the model-visible text — the
 * chain key always uses the full canonical string.
 */
function previewArguments(canonical: string, cap: number): string {
  if (canonical.length <= cap) return canonical
  return `${canonical.slice(0, cap)}… (+${canonical.length - cap} more chars)`
}

/** Validate one positive integer count and return it. */
function validateCount(value: number, name: string, minimum: number): number {
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`repeat-tool-reminder: invalid ${name} ${value} — must be an integer >= ${minimum}`)
  }
  return value
}

/** Validate a window threshold list: non-empty, unique, integers >= 2, ascending. */
function validateWindowThresholds(values: number[]): number[] {
  if (values.length === 0) throw new Error('repeat-tool-reminder: `windowThresholds` must not be empty')
  for (const value of values) validateCount(value, 'window threshold', 2)
  if (new Set(values).size !== values.length) throw new Error('repeat-tool-reminder: `windowThresholds` must not contain duplicates')
  return [...values].sort((a, b) => a - b)
}

/**
 * Validate `thresholds` per the fail-loud contract and return them sorted
 * ascending (the escalation rule reads `thresholds[0]` as the gentle tier, so
 * order is normalized here, once).
 */
function validateThresholds(values: number[]): number[] {
  if (values.length === 0) {
    throw new Error('repeat-tool-reminder: `thresholds` must not be empty')
  }
  for (const value of values) {
    if (!Number.isInteger(value) || value < 2) {
      throw new Error(`repeat-tool-reminder: invalid threshold ${value} — every threshold must be an integer >= 2`)
    }
  }
  if (new Set(values).size !== values.length) {
    throw new Error('repeat-tool-reminder: `thresholds` must not contain duplicates')
  }
  return [...values].sort((a, b) => a - b)
}

/**
 * Prepend the guard's reminder while preserving every downstream context's
 * source and metadata.
 */
function prependContext(ours: UserMessage, theirs: UserMessage[] | undefined): UserMessage[] {
  return [ours, ...theirs ?? []]
}

/** One agent's repeat state: the consecutive run plus a sliding window over recent calls. */
interface Chain {
  /** Last tracked call's identity key. */
  key: string
  /** Consecutive run length for {@link key}. */
  count: number
  /** Recent identity keys, oldest first; length is capped by the window size. */
  ring: string[]
  /** Identity key to its occurrence count inside {@link ring}. */
  window: Map<string, number>
}

// Keep presentation labels out of executable identities. In particular, never
// rewrite the source text of a program or strip fields inside a command.
function executionArguments(exec: ToolExecution): string {
  const args = exec.arguments
  if ((exec.name === 'bash' || exec.name === RUN_CODE_NAME) && typeof args === 'object' && args !== null && !Array.isArray(args)) {
    return canonicalize(Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'description')))
  }
  return canonicalize(args)
}

function completeStream(stream: unknown): boolean {
  return typeof stream === 'object' && stream !== null && 'text' in stream && typeof stream.text === 'string'
    && 'truncated' in stream && stream.truncated === false
}

/** Retain a digest of the complete canonical result, never a second copy of command output. */
function foregroundDigest(result: ToolExecutionResult): string | undefined {
  const value = result.value
  if (typeof value !== 'object' || value === null || !('kind' in value) || value.kind !== 'foreground'
    || !('exitCode' in value) || typeof value.exitCode !== 'number' || 'stopped' in value
    || !('timedOut' in value) || value.timedOut !== false || !('aborted' in value) || value.aborted !== false
    || !('stdout' in value) || !completeStream(value.stdout) || !('stderr' in value) || !completeStream(value.stderr)) return undefined
  return createHash('sha256').update(canonicalize(value)).digest('hex')
}

interface BashHistory {
  key: string
  digest: string
  owner: ToolExecutionToken
  count: number
}

/** The invocation token correlates preparation, nested PTC bindings and finalization. */
interface Attempt {
  readonly name: string
  /** Absent on a program that only carries tracked bindings. */
  readonly key?: string
  delegated: boolean
  notice?: Observation
}

interface Observation {
  readonly reminder: UserMessage
  /** Only present when the pre-dispatch guard issued a denial. */
  readonly feedback?: string
}

/** The window-repeat reminder: same signature seen repeatedly, not necessarily consecutively. */
function windowReminder(toolName: string, count: number, canonicalArguments: string): string {
  return 'Repeated tool call detected in the observation window:\n'
    + `- tool: ${toolName}\n`
    + `- calls_in_window: ${count}\n`
    + `- arguments: ${canonicalArguments}\n`
    + 'The same call keeps appearing without new information. Do not repeat it; '
    + 'inspect the latest result and choose a different action or finish the task.'
}

/** The periodic "still repeating" reminder after every threshold has been passed. */
function stillReminder(toolName: string, count: number): string {
  return `Still repeating ${toolName}: ${count} tracked calls in the observation window. `
    + 'The loop has not produced new information. Change the arguments, change the approach, or finish.'
}

function blockFeedback(toolName: string, reason: string): string {
  return `Blocked repeated tool call: ${toolName} was not executed. ${reason} `
    + 'Use the previous result to answer the user now. If essential information is missing, '
    + 'identify it or take a different action. Do not retry this operation.'
}

/**
 * Install the guard's listeners.
 * @param ctx - plugin context; listeners are scoped to it and disposed with it.
 * @param config - validated {@link Config}; thresholds are re-checked fail-loud here.
 */
export function apply(ctx: Context, config: Config): void {
  // schemastery's .default() guarantees the fields are set after validation.
  const thresholds = validateThresholds(config.thresholds as number[])
  const thresholdSet = new Set(thresholds)
  const maxConsecutive = thresholds[thresholds.length - 1] as number
  const configuredWindowThresholds = validateWindowThresholds(config.windowThresholds as number[])
  const maxConfiguredWindow = configuredWindowThresholds[configuredWindowThresholds.length - 1] as number
  const configuredWindowSize = validateCount(config.windowSize as number, 'windowSize', 4)
  const configuredRepeatEvery = validateCount(config.repeatEvery as number, 'repeatEvery', 1)
  const configuredBlockAfter = validateCount(config.blockAfter as number, 'blockAfter', 1)
  const configuredEscalation = config.escalation as 'advisory' | 'block'
  const includePatterns = (config.include as string[]).map(wildcardToRegExp)
  const excludePatterns = (config.exclude as string[]).map(wildcardToRegExp)
  const restartPatterns = (config.restartCountAfter as string[]).map(wildcardToRegExp)
  const argumentsPreviewChars = config.argumentsPreviewChars as number
  if (!Number.isInteger(argumentsPreviewChars) || argumentsPreviewChars < 1) {
    throw new Error(`repeat-tool-reminder: invalid argumentsPreviewChars ${argumentsPreviewChars} — must be an integer >= 1`)
  }

  const chains = new WeakMap<Agent, Chain>()
  // A program and its bindings are two different streams. Putting both into
  // the same window would make every Bash repeat look like A/B alternation.
  const nestedBash = new WeakMap<Agent, Chain>()
  const bash = new WeakMap<Agent, BashHistory>()
  const attempts = new WeakMap<ToolExecutionToken, Attempt>()

  function reset(agent: Agent): void {
    chains.delete(agent)
    nestedBash.delete(agent)
    bash.delete(agent)
  }

  /** Whether a tool participates in the chain (untracked calls are transparent: they neither count nor reset). */
  function tracked(toolName: string): boolean {
    if (includePatterns.length > 0 && !includePatterns.some(pattern => pattern.test(toolName))) return false
    return !excludePatterns.some(pattern => pattern.test(toolName))
  }

  /**
   * Read the live window policy. The bottom settings bar owns these values, so
   * a save applies to the next call without restarting the Host.
   */
  function policy(): {
    enabled: boolean
    windowSize: number
    unchangedBash: number
    windowThresholdSet: Set<number>
    repeatEvery: number
    blockAfter: number
    blockEnabled: boolean
  } {
    const enabled = settingNumber('guard.repeat.enabled', 1) !== 0
    const windowSize = Math.max(4, Math.floor(settingNumber('guard.repeat.window', configuredWindowSize)))
    const windowThreshold = Math.floor(settingNumber('guard.repeat.windowThreshold', 0))
    const windowThresholds = windowThreshold >= 2
      ? [windowThreshold, windowThreshold * 2, windowThreshold * 4]
      : configuredWindowThresholds
    const repeatEvery = Math.max(1, Math.floor(settingNumber('guard.repeat.every', configuredRepeatEvery)))
    const blockAfter = Math.max(1, Math.floor(settingNumber('guard.repeat.blockAfter', configuredBlockAfter)))
    const blockEnabled = configuredEscalation === 'block' || settingNumber('guard.repeat.block', 0) !== 0
    const unchangedBash = Math.floor(settingNumber('guard.repeat.unchangedBash', 3))
    return { enabled, windowSize, unchangedBash, windowThresholdSet: new Set(windowThresholds), repeatEvery, blockAfter, blockEnabled }
  }

  /** Count an attempt exactly once, including attempts refused by another policy. */
  function observe(exec: ToolExecution, agent: Agent, canDeny: boolean): Attempt | undefined {
    const parent = exec.parent && attempts.get(exec.parent.token)
    if (exec.parent && parent?.name !== RUN_CODE_NAME) return
    const live = policy()
    if (!live.enabled) {
      reset(agent)
      return
    }
    if (!tracked(exec.name)) {
      // An include list may select Bash alone. Keep the enclosing token for
      // correlation unless the entire program was explicitly excluded.
      if (exec.name === RUN_CODE_NAME && !excludePatterns.some(pattern => pattern.test(exec.name))) {
        attempts.set(exec.token, { name: exec.name, delegated: false })
      }
      return
    }
    if (parent && exec.name !== 'bash') {
      bash.delete(agent)
      nestedBash.delete(agent)
      return
    }
    if (parent) parent.delegated = true
    const history = parent ? nestedBash : chains
    const canonical = executionArguments(exec)
    const key = JSON.stringify([exec.name, exec.host?.id, exec.host?.cwd, canonical])
    const attempt: Attempt = { name: exec.name, key, delegated: false }
    attempts.set(exec.token, attempt)
    const chain = history.get(agent) ?? { key: '', count: 0, ring: [], window: new Map<string, number>() }
    const count = chain.key === key ? chain.count + 1 : 1
    chain.key = key
    chain.count = count
    chain.ring.push(key)
    chain.window.set(key, (chain.window.get(key) ?? 0) + 1)
    while (chain.ring.length > live.windowSize) {
      const dropped = chain.ring.shift() as string
      const left = (chain.window.get(dropped) ?? 1) - 1
      if (left <= 0) chain.window.delete(dropped)
      else chain.window.set(dropped, left)
    }
    history.set(agent, chain)

    const windowCount = chain.window.get(key) ?? 1
    const escalationCount = Math.max(count, windowCount)
    const previous = bash.get(agent)
    let text: string | undefined
    let feedback: string | undefined
    if (canDeny && exec.name === 'bash' && live.unchangedBash > 0 && previous?.key === key
      && previous.owner !== exec.parent?.token && previous.count >= live.unchangedBash) {
      feedback = blockFeedback(exec.name, `The last ${previous.count} completed executions produced identical results.`)
    } else if (canDeny && live.blockEnabled && escalationCount >= live.blockAfter) {
      feedback = blockFeedback(exec.name, `This operation has been requested ${escalationCount} times.`)
    }
    if (feedback !== undefined) {
      text = feedback
    } else if (thresholdSet.has(count)) {
      text = count === thresholds[0]
        ? GENTLE_REMINDER
        : detailedReminder(exec.name, count, previewArguments(canonical, argumentsPreviewChars))
    } else if (live.windowThresholdSet.has(windowCount) && windowCount > count) {
      text = windowReminder(exec.name, windowCount, previewArguments(canonical, argumentsPreviewChars))
    } else if (count > maxConsecutive && (count - maxConsecutive) % live.repeatEvery === 0) {
      text = stillReminder(exec.name, count)
    } else if (windowCount > maxConfiguredWindow && (windowCount - maxConfiguredWindow) % live.repeatEvery === 0) {
      text = stillReminder(exec.name, windowCount)
    }
    if (text === undefined) return attempt
    const reminder = createUserMessage({
      content: [{ type: 'text', text }],
      source: { ...REMINDER_SOURCE, form: 'notice', summary: `${exec.name} × ${escalationCount}` },
    })
    attempt.notice = { reminder, ...feedback === undefined ? {} : { feedback } }
    return attempt
  }

  function restarts(exec: ToolExecution): boolean {
    return restartPatterns.some(pattern => pattern.test(exec.name))
  }

  // Guards run after permission checks and before the tool body. Reserve the
  // signature here so a parallel batch cannot pass the same threshold twice.
  ctx.tools.guard((exec) => {
    if (!exec.agent || restarts(exec)) return
    const feedback = observe(exec, exec.agent, true)?.notice?.feedback
    if (feedback) return { reason: feedback, info: { name: 'RepeatedToolCallError', code: 'REPEATED_TOOL_CALL' } }
  })

  ctx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    const downstream = await next()
    const agent = exec.agent
    if (!agent) return downstream
    if (restarts(exec) && !result.isError && downstream.kind === 'accept') {
      reset(agent)
      return downstream
    }
    // A pre-execute denial skips guards but still reaches post-execute. Keep
    // the policy's original error and count the attempt for reminders only.
    const attempt = attempts.get(exec.token) ?? observe(exec, agent, false)
    if (!attempt?.notice || attempt.delegated) return downstream
    return { ...downstream, additionalContexts: prependContext(attempt.notice.reminder, downstream.additionalContexts) }
  })

  ctx.on('tools/result', (exec, result) => {
    const agent = exec.agent
    const attempt = attempts.get(exec.token)
    if (!agent || !attempt?.key || attempt.delegated || attempt.notice?.feedback) return
    if (!exec.parent) nestedBash.delete(agent)
    if (exec.name !== 'bash' || settingNumber('guard.repeat.unchangedBash', 3) === 0) {
      bash.delete(agent)
      return
    }
    const digest = foregroundDigest(result)
    if (digest === undefined) {
      bash.delete(agent)
      return
    }
    const previous = bash.get(agent)
    // A scripted loop can intentionally sample the same command many times.
    // Count it once per model call, even if several bindings finish in a row.
    const owner = exec.parent?.token ?? exec.token
    const same = previous?.key === attempt.key && previous.digest === digest
    const count = same ? previous.count + Number(previous.owner !== owner) : 1
    bash.set(agent, { key: attempt.key, digest, owner, count })
  })

  ctx.on('agent/pre-step', async ({ agent }, next) => {
    const decision = await next()
    if (decision.kind === 'enter' && decision.messages.some(message => message.source.kind === 'user')) reset(agent)
    return decision
  })
}
