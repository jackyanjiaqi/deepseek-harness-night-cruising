// Assistant timing readings used by session statistics.

import type {
  AssistantMessageNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'

/** Mirrors `@deepseek-ai/dsh-llm`'s threshold; a client bundle may not import that package as a value. */
const MIN_MEASURABLE_DECODE_MS = 50

/** One assistant step's derivable latency facts; null marks an unrecorded part. */
export interface StepReading {
  /** step/start → first token delta, in ms. */
  ttftMs: number | null
  /** First token delta → final message, in ms. */
  decodeMs: number | null
  /** Provider-reported completion tokens. */
  outputTokens: number | null
}

interface UsageLike {
  outputTokens?: number
}

type AssistantNode = AssistantMessageNode

function usageOutputTokens(usage: unknown): number | null {
  if (typeof usage !== 'object' || usage === null) return null
  const value = (usage as UsageLike).outputTokens
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * Read one assistant node's TTFT, decode wall time, and output tokens.
 * @param node - A settled assistant node.
 * @returns Per-part readings with `null` for unrecorded values.
 */
export function assistantStepReading(node: AssistantNode): StepReading {
  const timing = node.timing
  const ttftMs = timing !== undefined && timing.stepStartTime !== null && timing.firstTokenTime !== null
    ? Math.max(0, timing.firstTokenTime - timing.stepStartTime)
    : null
  const rawDecodeMs = timing !== undefined && timing.firstTokenTime !== null
    ? Math.max(0, timing.completedTime - timing.firstTokenTime)
    : null
  // Below the threshold the provider emitted one burst, so the window measures
  // nothing; report it as unrecorded instead of as an absurd rate.
  const decodeMs = rawDecodeMs !== null && rawDecodeMs >= MIN_MEASURABLE_DECODE_MS ? rawDecodeMs : null
  return { ttftMs, decodeMs, outputTokens: usageOutputTokens(node.usage) }
}
