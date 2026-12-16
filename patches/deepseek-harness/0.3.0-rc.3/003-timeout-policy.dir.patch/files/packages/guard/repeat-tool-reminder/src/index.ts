/**
 * Advisory per-agent detector for model-direct repeat calls. It enriches post-execute decisions
 * with logged model context without vetoing or rewriting calls. Configuration
 * and chain semantics live in the package README; rationale lives in the
 * repeat-tool-reminder Agent Note.
 * @module @deepseek-ai/dsh-repeat-tool-reminder
 */

import type { Context } from '@deepseek-ai/cordis'
import { settingNumber } from '@deepseek-ai/dsh-timeout'
import z from '@deepseek-ai/schemastery'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'repeat-tool-reminder': { kind: 'repeat-tool-reminder' } & ContextFormed
  }
}

import type { MessageSource } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { PostToolDecision, ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'

export const name = 'repeat-tool-reminder'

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
  /** `advisory` keeps reminders only; `block` also rejects a call at `blockAfter` (default `advisory`). */
  escalation?: 'advisory' | 'block'
  /** Window occurrence count that turns a call into a block when escalation is `block` (default 40). */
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

/** The reminder and whether this attempt must also reject the call. */
interface Observation {
  readonly reminder: UserMessage
  readonly block: boolean
  /** Model-facing block text; present when {@link block} is true. */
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

/** The model-facing text substituted for a blocked repeated call. */
function blockFeedback(toolName: string, count: number): string {
  return `Blocked repeated tool call: ${toolName} reached ${count} calls in the observation window. `
    + 'This call was not executed. Inspect the previous results and choose a different action, '
    + 'different arguments, or finish the task.'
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
    windowThresholds: number[]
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
    return { enabled, windowSize, windowThresholds, windowThresholdSet: new Set(windowThresholds), repeatEvery, blockAfter, blockEnabled }
  }

  /**
   * Advance the calling agent's chain and window for one model-direct attempt,
   * then return the reminder and block decision. Nested executions neither
   * count nor reset. Counting happens here — in post-execute — because denied
   * calls also flow through this waterfall (`ToolRuntime.execute` routes a deny
   * through the same pipeline), and a model hammering a denied call is exactly
   * the loop worth breaking.
   */
  function observe(exec: ToolExecution, result: Readonly<ToolExecutionResult>): Observation | undefined {
    // A direct `ctx.tools.execute()` caller has no model to remind and no id
    // to key on; only agent-loop calls participate.
    const agent = exec.agent
    if (!agent || exec.parent !== undefined) return undefined
    if (!result.isError && restartPatterns.some(pattern => pattern.test(exec.name))) {
      chains.delete(agent)
      return undefined
    }
    if (!tracked(exec.name)) return undefined
    const live = policy()
    if (!live.enabled) return undefined
    const canonical = canonicalize(exec.arguments)
    const key = JSON.stringify([exec.name, canonical])
    const chain = chains.get(agent) ?? { key: '', count: 0, ring: [], window: new Map<string, number>() }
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
    chains.set(agent, chain)

    const windowCount = chain.window.get(key) ?? 1
    const escalationCount = Math.max(count, windowCount)
    let text: string | undefined
    let block = false
    if (thresholdSet.has(count)) {
      text = count === thresholds[0]
        ? GENTLE_REMINDER
        : detailedReminder(exec.name, count, previewArguments(canonical, argumentsPreviewChars))
    } else if (live.windowThresholdSet.has(windowCount) && windowCount > count) {
      text = windowReminder(exec.name, windowCount, previewArguments(canonical, argumentsPreviewChars))
    } else if (count > maxConsecutive && (count - maxConsecutive) % live.repeatEvery === 0) {
      text = stillReminder(exec.name, count)
    } else if (windowCount > maxConfiguredWindow && (windowCount - maxConfiguredWindow) % live.repeatEvery === 0) {
      text = stillReminder(exec.name, windowCount)
    } else if (live.blockEnabled && escalationCount >= live.blockAfter) {
      text = blockFeedback(exec.name, escalationCount)
      block = true
    }
    if (text === undefined) return undefined
    const reminder = createUserMessage({
      content: [{ type: 'text', text }],
      source: { ...REMINDER_SOURCE, form: 'notice', summary: `${exec.name} × ${escalationCount}` },
    })
    return { reminder, block, ...block ? { feedback: text } : {} }
  }

  // Observe-and-enrich, never veto by default: count first (state advances
  // regardless of the downstream outcome), DELEGATE so a later listener can
  // still block or replace, then fold the reminder onto whatever came back.
  // An explicitly enabled block replaces an accepted call with a rejection
  // while still attaching the reminder as context.
  ctx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    const observation = observe(exec, result)
    const downstream = await next()
    if (observation === undefined) return downstream
    if (observation.block && downstream.kind === 'accept') {
      return {
        kind: 'block',
        feedback: [{ type: 'text', text: observation.feedback ?? 'Repeated tool call blocked' }],
        additionalContexts: prependContext(observation.reminder, downstream.additionalContexts),
      }
    }
    return { ...downstream, additionalContexts: prependContext(observation.reminder, downstream.additionalContexts) }
  })

  // A user interjection changes the context; repetition across it is not a
  // loop. Pure reset hook: always delegates (attaching nothing, vetoing
  // nothing).
  ctx.on('agent/pre-step', ({ agent, messages }, next): Promise<PreStepDecision> => {
    if (messages.some(message => message.source.kind === 'user')) chains.delete(agent)
    return next()
  })
}
