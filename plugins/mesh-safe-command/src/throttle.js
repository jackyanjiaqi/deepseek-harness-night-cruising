/**
 * Rate limiting (03 §5 / 06 §6): token bucket + escalating jail per device.
 *
 * The generic invoke throttle is error code 4 (`frequently invoke remote
 * method`); it is the LAST gate so policy denials never pollute its counters.
 * The off-command per-device cap is a separate machine policy (error code 5).
 */

export const THROTTLE_DEFAULTS = Object.freeze({
  bucketSize: 10,
  refillPerMinute: 20,
  jailBaseMs: 30_000,
  jailFactor: 2,
  jailMaxMs: 3_600_000,
})

function bucketFor(state, deviceId, now) {
  const t = state.throttle[deviceId]
  if (!t) return null
  return t
}

/** Refill tokens based on elapsed time; returns the (mutated) bucket. */
function refill(state, deviceId, now) {
  const t = bucketFor(state, deviceId, now) ?? (state.throttle[deviceId] = { tokens: THROTTLE_DEFAULTS.bucketSize, refilledAt: now, jailUntil: 0, jailCount: 0 })
  const elapsedMs = Math.max(0, now - t.refilledAt)
  const add = (elapsedMs / 60000) * THROTTLE_DEFAULTS.refillPerMinute
  if (add >= 1) {
    const whole = Math.floor(add)
    t.tokens = Math.min(THROTTLE_DEFAULTS.bucketSize, t.tokens + whole)
    t.refilledAt += whole * (60000 / THROTTLE_DEFAULTS.refillPerMinute)
  }
  return t
}

/** Consume one token for a generic invoke. Returns {ok, retryAfterMs}. */
export function consumeInvoke(state, deviceId, now = Date.now()) {
  const t = refill(state, deviceId, now)
  if (t.jailUntil > now) return { ok: false, retryAfterMs: t.jailUntil - now, jailed: true }
  if (t.tokens < 1) {
    jail(state, deviceId, now)
    return { ok: false, retryAfterMs: t.jailUntil - now, jailed: true }
  }
  t.tokens -= 1
  return { ok: true }
}

/** Enter / extend the jail with escalating duration. */
export function jail(state, deviceId, now = Date.now()) {
  const t = bucketFor(state, deviceId, now) ?? (state.throttle[deviceId] = { tokens: 0, refilledAt: now, jailUntil: 0, jailCount: 0 })
  t.jailCount += 1
  const duration = Math.min(THROTTLE_DEFAULTS.jailBaseMs * Math.pow(THROTTLE_DEFAULTS.jailFactor, t.jailCount - 1), THROTTLE_DEFAULTS.jailMaxMs)
  t.jailUntil = now + duration
  return { jailUntil: t.jailUntil, jailCount: t.jailCount }
}

/** Reset jailCount after a sustained success (间隔超过补充周期). */
export function noteSuccess(state, deviceId, now = Date.now()) {
  const t = bucketFor(state, deviceId, now)
  if (!t) return
  if (now - t.refilledAt > 60000) t.jailCount = 0
}

/**
 * Off-command per-device cap (machine policy, error code 5).
 * Returns {ok, retryAfterMs}. Window/count come from state (configurable).
 */
export function checkOffCommandCap(state, deviceId, now = Date.now(), history = []) {
  const window = state.offCommandCapWindowMs ?? THROTTLE_DEFAULTS.jailBaseMs
  const cap = state.offCommandCapCount ?? 1
  const recent = history.filter(at => now - at < window)
  if (recent.length >= cap) {
    return { ok: false, retryAfterMs: window - (now - recent[0]) }
  }
  return { ok: true }
}