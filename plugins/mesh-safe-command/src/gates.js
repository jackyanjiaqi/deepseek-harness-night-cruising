/**
 * The evaluation pipeline (10 §3). One remote invoke walks gates 0–11; the
 * first denial terminates and is audited. Order = priority.
 *
 * rev13: gate 1 (global enable) and the global half of gate 6 apply ONLY to
 * UNBOUND sessions; bound sessions use binding.sessionEnabled/sessionSelected.
 * rev19: functional kinds (hasTextOutput=false) are exempt from the open set
 * and gated by allowKinds + their own gates instead.
 */
import { ERR, KIND, isFunctional } from './protocol.js'

function inWindow(policy, now) {
  const w = policy.allowWindow
  if (!w) return true
  const d = new Date(now)
  if (Array.isArray(w.days) && w.days.length && !w.days.includes(d.getDay())) return false
  if (w.from && w.to) {
    const hhmm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
    return hhmm >= w.from && hhmm <= w.to
  }
  return true
}

/**
 * @param ctx {{state, binding, command, kind, peer, messageId, now,
 *             offCommandHistory, dailyCount, perCommandCount}}
 * @returns {{ok:true}|{ok:false, code:string, gate:string}}
 */
export function runGates(ctx) {
  const { state, binding, command, kind, peer, messageId, now, offCommandHistory = [], dailyCount = 0, perCommandCount = 0 } = ctx
  const policy = state.policy
  const bound = Boolean(binding)

  // 0 mesh layer (verified + trusted) is enforced by the transport; peer.trusted assumed true here.
  if (peer?.trusted === false) return { ok: false, code: 'not-paired', gate: 'mesh' }

  // 1 global enable — UNBOUND sessions only (rev13).
  if (!bound && state.enabled !== true) return { ok: false, code: ERR.NOT_ALLOWED, gate: 'global' }

  // 2 device whitelist P1.
  if (Array.isArray(policy.allowDevices) && !policy.allowDevices.includes(peer?.deviceId)) {
    return { ok: false, code: ERR.SAFE_STRATEGY, gate: 'device' }
  }

  // 3 time window P3.
  if (!inWindow(policy, now)) return { ok: false, code: ERR.SAFE_STRATEGY, gate: 'window' }

  // 4 kind whitelist P2.
  if (Array.isArray(policy.allowKinds) && !policy.allowKinds.includes(kind)) {
    return { ok: false, code: ERR.SAFE_STRATEGY, gate: 'kind' }
  }

  // 4.5 untrust authorization P12 (same account domain) for mesh-grant-no-credit.
  if (kind === KIND.UNTRUST && policy.allowUntrustFromSameDomain !== false) {
    if (peer?.accountDomain && ctx.accountid && peer.accountDomain !== ctx.accountid) {
      return { ok: false, code: ERR.SAFE_STRATEGY, gate: 'untrust-domain' }
    }
  }

  // 5 deny list P4 (beats every open set).
  if (command && Array.isArray(policy.denyCommands) && policy.denyCommands.includes(command.id)) {
    return { ok: false, code: ERR.SAFE_STRATEGY, gate: 'deny' }
  }

  // 6 open set — bound: sessionSelected; unbound: global remoteSelected; functional exempt.
  if (command && !isFunctional(command.command)) {
    const set = bound ? (binding.sessionSelected ?? []) : (state.remoteSelected ?? [])
    if (!set.includes(command.id)) return { ok: false, code: ERR.NOT_ALLOWED, gate: 'expose' }
  }

  // 7 session enable + lock.
  if (bound) {
    const sessOn = binding.sessionEnabledFollowsGlobal === false
      ? binding.sessionEnabled === true
      : state.enabled === true
    if (!sessOn) return { ok: false, code: ERR.NOT_ALLOWED, gate: 'session-enabled' }
    if (binding.disable === 'force-off') return { ok: false, code: ERR.NOT_ALLOWED, gate: 'lock' }
  }
  const lock = state.locks?.[ctx.sessionId]
  if (lock && lock.until > now) return { ok: false, code: ERR.NOT_ALLOWED, gate: 'lock' }

  // 8 daily caps P5/P6.
  if (dailyCount >= (policy.perPeerDailyCap ?? 200)) return { ok: false, code: ERR.SAFE_STRATEGY, gate: 'cap' }
  if (command && perCommandCount >= (policy.perCommandPerPeerCap ?? 50)) return { ok: false, code: ERR.SAFE_STRATEGY, gate: 'cap' }

  // 9 messageid (response kind only).
  if (kind === KIND.RESPONSE) {
    if (!messageId || messageId.ok !== true) return { ok: false, code: ERR.WRONG_PARAMETERS, gate: 'code' }
  }

  // 10 off-command per-device cap P7.
  if (kind === KIND.OFF_COMMAND) {
    const window = state.offCommandCapWindowMs
    const cap = state.offCommandCapCount
    const recent = offCommandHistory.filter(at => now - at < window)
    if (recent.length >= cap) return { ok: false, code: ERR.SAFE_STRATEGY, gate: 'offcap' }
  }

  // 11 generic throttle is applied by the caller (consumeInvoke) AFTER gates.
  return { ok: true }
}