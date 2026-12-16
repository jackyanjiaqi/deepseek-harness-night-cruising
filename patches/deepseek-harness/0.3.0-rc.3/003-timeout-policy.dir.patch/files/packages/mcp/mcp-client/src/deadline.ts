/**
 * MCP operation deadlines.
 *
 * Durations come from the timeout registry (`MCP_CALL` / `MCP_OPERATION`), so
 * the Night Cruising footer and the code share one default. An MCP server that
 * never answers must fail at that budget instead of hanging the turn.
 */
import { McpLocalError } from './diagnostic.ts'
import { resolveTimeout } from '@deepseek-ai/dsh-timeout'

/**
 * Resolve the MCP tool-call timeout handed to the SDK.
 * @returns Milliseconds; the registry default is 60s.
 */
export function mcpTimeoutMs(): number {
  return resolveTimeout('MCP_CALL').ms
}

/**
 * Settle with `promise`, or reject with an `MCP_TIMEOUT` {@link McpLocalError}
 * carrying `timeoutMessage` once the configured MCP operation budget elapses
 * first. The timer never holds the process open, and a non-Error rejection is
 * wrapped so callers always observe an Error.
 * @param promise - operation the deadline bounds.
 * @param remainingMs - caller's own remaining budget; may only shorten the
 *   configured one.
 * @param timeoutMessage - diagnostic carried by the deadline rejection.
 * @returns the operation's value; rejects with the deadline or the operation's failure.
 */
export function withDeadline<T>(promise: Promise<T>, remainingMs: number, timeoutMessage: string): Promise<T> {
  const requested = Number.isFinite(remainingMs) && remainingMs > 0 ? remainingMs : undefined
  const budget = resolveTimeout('MCP_OPERATION', requested).ms
  if (budget <= 0) return promise
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new McpLocalError(timeoutMessage, 'MCP_TIMEOUT'))
    }, budget)
    timer.unref()
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error: unknown) => { clearTimeout(timer); reject(error instanceof Error ? error : new Error(String(error))) },
    )
  })
}
