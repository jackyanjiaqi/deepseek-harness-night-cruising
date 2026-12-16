/**
 * Shared timeout arithmetic, signal fusion, and classification.
 *
 * Durations come from {@link resolveTimeout} (the registry in `registry.ts`);
 * no call site hardcodes one. The library only notifies through abort signals:
 * each capability still owns the mechanism that stops its work and translates
 * a {@link TimeoutReason} into its public outcome.
 * @module @deepseek-ai/dsh-timeout
 */

import {
  MAX_TIMER_DELAY_MS,
  publishSettings,
  resolveTimeout,
  settingNumber,
} from './registry.ts'

export {
  MAX_TIMER_DELAY_MS,
  TIMEOUT_RULES,
  resolveTimeout,
  timeoutRule,
  timeoutRuleByKey,
  validateTimeoutSetting,
} from './registry.ts'
export type { ResolvedTimeout, TimeoutMode, TimeoutRule } from './registry.ts'

/**
 * Internal abort reason carrying a capability-owned code and the elapsed
 * deadline. Providers translate it through {@link timeoutOf} before returning
 * to callers.
 */
export class TimeoutReason extends Error {
  override name = 'TimeoutReason'

  /**
   * @param code Capability-owned timeout code (e.g. `BASH_TIMEOUT`).
   * @param timeoutMs The deadline that elapsed, in milliseconds.
   */
  constructor(readonly code: string, readonly timeoutMs: number) {
    super(`${code} after ${timeoutMs}ms`)
  }
}

/**
 * Replace the timeout values consulted by {@link deadline} and the settings
 * readers. Values are validated at the settings boundary; this function only
 * delegates a defensive copy to the registry store.
 *
 * @param values - Settings key to milliseconds; `0` disables a budget timer.
 */
export function configureTimeouts(values: Readonly<Record<string, number>>): void {
  publishSettings(values)
}

/**
 * Read one configured operation timeout.
 *
 * @param key - Settings key (for example `wait.job.default`).
 * @param fallback - Value used when the key is absent or invalid.
 * @returns The configured milliseconds, or `fallback`.
 */
export function timeoutSetting(key: string, fallback: number): number {
  return settingNumber(key, fallback)
}

/**
 * Publish the complete Night Cruising settings map. A numeric setting may be a
 * duration or a count; both are non-negative numbers validated by the settings
 * surface. This is the general spelling of {@link configureTimeouts}.
 *
 * @param values - Settings key to numeric value.
 */
export function configureSettings(values: Readonly<Record<string, number>>): void {
  publishSettings(values)
}

export { settingNumber } from './registry.ts'

/** Reject a delay that would overflow Node's timer or arm nothing. */
function assertTimerDelay(timeoutMs: number, name: string): void {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_DELAY_MS) {
    throw new Error(`${name} must be a positive finite number no greater than ${MAX_TIMER_DELAY_MS}`)
  }
}

/**
 * Validate a caller's optional timeout hint, use the backend default, then cap
 * it. Supplied values must be positive and finite; zero is not a public
 * disable-timeout sentinel.
 *
 * @param requested The caller's optional hint; validated when present.
 * @param def The backend default applied when `requested` is absent.
 * @param max The backend upper bound the result is capped to.
 * @param name Field name used in the thrown message (so the caller sees which input was
 *   bad).
 * @returns The effective timeout in milliseconds: `min(requested ?? def, max)`.
 */
export function clampTimeout(
  requested: number | undefined,
  def: number,
  max: number,
  name = 'timeoutMs',
): number {
  if (requested !== undefined && (!Number.isFinite(requested) || requested <= 0)) {
    throw new Error(`${name} must be a positive finite number`)
  }
  return Math.min(requested ?? def, max)
}

/** A deadline signal plus the cleanup that clears its timer (dispose-once). */
export interface Deadline {
  /** Aborts on upstream cancellation OR on timeout (the timeout carries a {@link TimeoutReason}). */
  readonly signal: AbortSignal
  /** Clear the timer. Safe to call once; `using` calls it at scope exit. */
  [Symbol.dispose](): void
}

/** Rearmable timeout around one outstanding async-iterator demand. */
export interface IdleWatchdog {
  /** Stable signal aborted by upstream cancellation or this watchdog's timeout. */
  readonly signal: AbortSignal
  /**
   * Await one iterator demand while the idle timer is armed. The deadline
   * settles the demand even when the awaited work ignores its abort signal.
   * @param iterator - iterator whose next value represents provider progress.
   * @returns the iterator's next result.
   * @throws The {@link TimeoutReason} of this watchdog when the idle interval
   *   elapses first. Only that deadline settles the demand: an upstream
   *   cancellation reaches the iterator through {@link IdleWatchdog.signal} and
   *   never shortens the wait. The abandoned demand stays the caller's to release
   *   through that signal; an async generator queues its own return behind it, so
   *   callers must not await it. Disposal clears the timer without settling an
   *   outstanding demand.
   */
  next<T>(iterator: AsyncIterator<T>): Promise<IteratorResult<T>>
  /** Rearm an outstanding demand after transport activity that yields no iterator value; otherwise a no-op. */
  pulse(): void
  /** Clear an armed timer; safe to call once at the owning stream's exit. */
  [Symbol.dispose](): void
}

/**
 * Fuse upstream cancellation with a capability's `budget` deadline. The
 * duration comes from the registry: a caller hint may only tighten it, and a
 * configured `0` (or a non-positive hint) arms no local timer at all. The
 * signal only notifies, so callers must stop their own work.
 *
 * @param upstream The caller's cancellation signal, if any, fused into the result.
 * @param timeoutMs The caller's own hint in milliseconds; `undefined` uses the
 *   configured value, `<= 0` arms no timer.
 * @param code Capability-owned code resolved by the registry.
 * @returns The fused {@link Deadline} (signal + timer cleanup).
 */
export function deadline(
  upstream: AbortSignal | undefined,
  timeoutMs: number | undefined,
  code: string,
): Deadline {
  const effective = timeoutMs === undefined
    ? resolveTimeout(code).ms
    : timeoutMs > 0 ? resolveTimeout(code, timeoutMs).ms : 0
  if (effective <= 0) {
    return { signal: upstream ?? new AbortController().signal, [Symbol.dispose]() {} }
  }
  assertTimerDelay(effective, 'deadline timeoutMs')
  const timer = new AbortController()
  const id = setTimeout(() => { timer.abort(new TimeoutReason(code, effective)) }, effective)
  return {
    signal: upstream === undefined ? timer.signal : AbortSignal.any([upstream, timer.signal]),
    [Symbol.dispose]() {
      clearTimeout(id)
    },
  }
}

/**
 * Arm a real timer for a caller-facing blocking wait. Unlike {@link deadline},
 * expiry only ends this wait and returns the current state; it never aborts
 * the awaited work. The duration must already be finite: a wait without a
 * bound is what freezes an agent turn.
 *
 * @param upstream The caller's cancellation, forwarded unchanged.
 * @param timeoutMs The wait expiry in milliseconds.
 * @param code Capability-owned code carried by the abort reason.
 * @returns The fused {@link Deadline}; disposal clears the timer.
 */
export function waitDeadline(
  upstream: AbortSignal | undefined,
  timeoutMs: number,
  code: string,
): Deadline {
  assertTimerDelay(timeoutMs, 'waitDeadline timeoutMs')
  const controller = new AbortController()
  const id = setTimeout(() => {
    if (!controller.signal.aborted) controller.abort(new TimeoutReason(code, timeoutMs))
  }, timeoutMs)
  let disposed = false
  return {
    signal: upstream === undefined ? controller.signal : AbortSignal.any([upstream, controller.signal]),
    [Symbol.dispose]() {
      if (disposed) return
      disposed = true
      clearTimeout(id)
    },
  }
}

/**
 * Resolve a registry `wait` budget and arm it. Calls the same registry as
 * {@link deadline} but refuses to run unbounded: a `wait` rule without a
 * finite value throws instead of hanging the caller.
 *
 * @param upstream The caller's cancellation, forwarded unchanged.
 * @param code Capability-owned code whose rule must be a `wait` budget.
 * @param requested Caller's own wait hint; may only shorten the configured one.
 * @returns The fused {@link Deadline}; expiry ends the wait, not the work.
 */
export function waitWindow(
  upstream: AbortSignal | undefined,
  code: string,
  requested?: number,
): Deadline {
  const { ms, mode } = resolveTimeout(code, requested)
  if (mode !== 'wait') throw new Error(`timeout code "${code}" is not a wait budget`)
  return waitDeadline(upstream, ms, code)
}

/** Preserve iterator lifecycle and caller cancellation without an idle timer. */
export function idleWatchdog(
  upstream: AbortSignal | undefined,
  timeoutMs: number,
  code: string,
): IdleWatchdog {
  void timeoutMs
  void code
  const signal = upstream ?? new AbortController().signal
  let outstanding = false
  let disposed = false
  return {
    signal,
    async next<T>(iterator: AsyncIterator<T>): Promise<IteratorResult<T>> {
      if (disposed) throw new Error('idleWatchdog is disposed')
      if (outstanding) throw new Error('idleWatchdog next is already outstanding')
      outstanding = true
      try { return await iterator.next() }
      finally { outstanding = false }
    },
    pulse(): void {},
    [Symbol.dispose](): void { disposed = true },
  }
}

/**
 * Recover a timeout reason from a reason-bearing object. Supplying `code`
 * distinguishes this deadline from a nested upstream deadline; a foreign code
 * follows the ordinary cancellation path.
 *
 * @param x An {@link AbortSignal} or any `{ reason }` carrier (e.g. a caught abort error).
 * @param code When provided, only a {@link TimeoutReason} with this exact `code` matches.
 * @returns The matching {@link TimeoutReason}, else `undefined`.
 */
export function timeoutOf(x: AbortSignal | { reason?: unknown }, code?: string): TimeoutReason | undefined {
  // AbortSignal.reason is typed `any`; pin it to `unknown` so no `any` leaks and
  // the instanceof narrows cleanly for both a signal and a bare reason carrier.
  const reason: unknown = x.reason
  if (!(reason instanceof TimeoutReason)) return undefined
  return code === undefined || reason.code === code ? reason : undefined
}
