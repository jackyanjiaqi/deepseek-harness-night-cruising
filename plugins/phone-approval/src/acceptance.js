/**
 * Acceptance-only approval injection (test harness for the phone-approval E2E).
 *
 * WHY: a real `approval/request` needs an agent turn (ApprovalService.request()
 * throws outside an open turn and writes the durable approval/asked +
 * approval/decided audit pair). The isolated dsh acceptance instance has no
 * agent/model session, so P3 needs a way to produce a pending relay entry that
 * the real phone channel and the real relay state machine can exercise.
 *
 * WHAT IS REAL HERE (same code as production, not re-implemented):
 *  - the relay state machine (`src/relay.js` observe/decide/ack/cursor) owns the
 *    entry, the single-decision rule and the phone acknowledgement;
 *  - the phone decision arrives on the production route `/pa/v1/decision` with
 *    Ed25519 signature, timestamp window and single-use nonce;
 *  - the owner-gated bridge routes are the same `/phone-approval` routes;
 *  - the decision is applied through the same duck-typed `answer(outcome)`
 *    contract the browser client calls on a live `PendingApproval`.
 *
 * WHAT IS A STUB (must never be described as the real settle path):
 *  - the pending/interaction object is synthetic: there is no dsh session, no
 *    agent turn and no `PendingApproval` instance behind it;
 *  - the answerer is this module's Host-side worker, not the browser
 *    `ui-approval` bridge (`client.js` explicitly skips synthetic entries);
 *  - NO dsh `approval/asked` / `approval/decided` audit events are appended to
 *    any session log. The audit returned by the result route is labelled
 *    `synthetic: true` and `realApprovalAudit: false`.
 *
 * GATING (fail closed): the feature is OFF by default. It only turns on when
 * BOTH `config.acceptanceTest === true` AND the process env
 * `PHONE_APPROVAL_ACCEPTANCE === '1'` are present. A production profile can set
 * the config key but cannot set the launch env through profile configuration,
 * so it cannot enable the routes at all (they answer 404 when disabled).
 *
 * NO automatic allow/reject and NO approval wait timeout: an injected pending
 * stays pending until the paired phone (or an explicit owner reset) settles it.
 * The worker below only moves a phone decision that already exists into the
 * synthetic answerer; it never invents an outcome and has no deadline.
 */
import { nowIso } from './util.js'

/** Decisions the production relay already accepts; the test answerer maps them 1:1. */
const DECISIONS = new Set(['allowed-once', 'rejected', 'cancelled'])
const ACCEPTANCE_MAX_PENDING = 32
const ACCEPTANCE_SETTLED_MEMORY = 64
/** Poll interval for moving queued phone decisions into the synthetic answerer. */
const WORKER_POLL_MS = 250

/** Code used when the env gate is missing but the config asked for the feature. */
export const ACCEPTANCE_DISABLED_CODE = 'acceptance-disabled'

/**
 * Resolve the double gate. Kept pure so the self-test can prove that a config
 * alone (a production profile) never enables the feature.
 * @param {object} [config]
 * @param {Record<string, string | undefined>} [env]
 * @returns {{enabled: boolean, configRequested: boolean, envGate: boolean, reason: string}}
 */
export function acceptanceGate(config = {}, env = process.env) {
  const configRequested = config?.acceptanceTest === true
  const envGate = env?.PHONE_APPROVAL_ACCEPTANCE === '1'
  if (configRequested && envGate) {
    return { enabled: true, configRequested, envGate, reason: 'config.acceptanceTest=true and PHONE_APPROVAL_ACCEPTANCE=1' }
  }
  if (configRequested && !envGate) {
    return { enabled: false, configRequested, envGate, reason: 'config.acceptanceTest=true ignored: PHONE_APPROVAL_ACCEPTANCE=1 is required (test-only; a production profile cannot enable it)' }
  }
  if (!configRequested && envGate) {
    return { enabled: false, configRequested, envGate, reason: 'PHONE_APPROVAL_ACCEPTANCE=1 ignored: config.acceptanceTest must also be true' }
  }
  return { enabled: false, configRequested, envGate, reason: 'acceptance injection is off by default' }
}

function badRequest(message, code) {
  return Object.assign(new Error(message), { status: 400, code: code ?? 'bad-request' })
}

/**
 * Test-only synthetic approval injection. One instance per plugin process.
 */
export class AcceptanceInjection {
  /**
   * @param {object} options
   * @param {import('./relay.js').Relay} options.relay
   * @param {object} [options.log]
   * @param {boolean} [options.enabled] - resolved gate; false keeps every method a no-op.
   */
  constructor({ relay, log, enabled = false } = {}) {
    this.relay = relay
    this.log = log
    this.enabled = enabled === true
    /** @type {Map<string, object>} relayId -> live injected entry */
    this.entries = new Map()
    /** @type {Map<string, object>} relayId -> settled record, bounded */
    this.settled = new Map()
    this.timer = null
    this.seenDecisions = new Set()
  }

  get pendingCount() { return this.entries.size }

  /** Route-visible state; never exposes anything the bridge/state would hide. */
  state() {
    return {
      enabled: this.enabled,
      mode: 'acceptance-synthetic',
      worker: this.timer === null ? 'idle' : 'waiting-for-phone-decision',
      pending: [...this.entries.values()].map(entry => ({
        relayId: entry.relayId,
        toolName: entry.toolName,
        callId: entry.callId,
        askedAt: entry.askedAt,
        synthetic: true,
      })),
      settledCount: this.settled.size,
    }
  }

  /**
   * Record one synthetic pending. The relay state machine is the production one;
   * only the pending/interaction object and the answerer are test scaffolding.
   * @param {object} input - `{tool, call, reason, displayReason, timeoutMs?}`
   * @returns {{relayId: string, pending: object, mode: string, real: boolean, note: string}}
   */
  inject(input = {}) {
    if (!this.enabled) {
      throw Object.assign(new Error('acceptance approval injection is disabled (requires config.acceptanceTest=true and PHONE_APPROVAL_ACCEPTANCE=1)'), {
        status: 403,
        code: ACCEPTANCE_DISABLED_CODE,
      })
    }
    // The repository policy forbids approval wait timeouts. Refuse the field
    // outright instead of accepting a deadline that would auto-settle.
    if (input?.timeoutMs !== undefined && input.timeoutMs !== null && Number(input.timeoutMs) > 0) {
      throw badRequest('approval wait timeouts are not supported: an injected pending only settles on a phone decision or an explicit reset', 'approval-wait-timeout-not-supported')
    }
    if (this.entries.size >= ACCEPTANCE_MAX_PENDING) {
      throw Object.assign(new Error(`acceptance injection cap reached (${ACCEPTANCE_MAX_PENDING}); reset first`), { status: 429, code: 'acceptance-cap' })
    }
    const toolName = typeof input?.tool === 'string' && input.tool !== '' ? input.tool.slice(0, 128) : 'acceptance-tool'
    const callId = typeof input?.call === 'string' && input.call !== '' ? input.call.slice(0, 128) : undefined
    const reason = typeof input?.reason === 'string' ? input.reason.slice(0, 2000) : 'acceptance test approval'
    const displayReason = input?.displayReason && typeof input.displayReason === 'object' ? input.displayReason : undefined
    // A synthetic request shape with NO session: the relay records the same
    // fields it records for a real dispatch (`observe()` is the production path).
    const observed = this.relay.observe({ synthetic: true, toolName, callId, reason, displayReason })
    if (observed === null) {
      throw Object.assign(new Error('relay contract refused the injected pending'), { status: 429, code: 'relay-cap' })
    }
    const relayId = observed.relayId
    const askedAt = nowIso()
    const record = {
      relayId,
      synthetic: true,
      toolName,
      callId: callId ?? null,
      reason,
      askedAt,
      outcome: null,
      decidedBy: null,
      decisionId: null,
      decidedAt: null,
      resetBy: null,
      audit: [{
        type: 'acceptance/injected',
        at: askedAt,
        synthetic: true,
        relayId,
        toolName,
        callId: callId ?? null,
      }],
    }
    /** Same duck-typed contract `client.js` calls on a live PendingApproval. */
    const pending = {
      kind: 'approval',
      answerable: true,
      synthetic: true,
      relayId,
      sessionId: null,
      callId: callId ?? null,
      toolName,
      reason,
      askedAt,
      answer: outcome => this.apply(relayId, outcome, { answerer: 'browser-answer-contract' }),
    }
    record.pending = pending
    this.entries.set(relayId, record)
    this.ensureWorker()
    this.log?.warn(`acceptance injection: synthetic pending ${relayId} tool=${toolName} (test-only, no dsh session audit)`)
    return {
      relayId,
      pending: { relayId, synthetic: true, kind: 'approval', answerable: true, sessionId: null, callId: callId ?? null, toolName, reason, askedAt },
      mode: 'acceptance-synthetic',
      real: false,
      note: 'synthetic pending: relay/phone-route/answer contract are the production ones; there is no dsh session, no agent turn and no approval/asked|approval/decided audit',
    }
  }

  /**
   * Apply one outcome through the synthetic answerer. Mirrors what the browser
   * client does after it resolves a decision to a live interaction.
   */
  apply(relayId, outcome, { deviceId = null, decisionId = null, answerer = 'acceptance-synthetic-answerer', reset = false } = {}) {
    const entry = this.entries.get(relayId)
    if (entry === undefined) return { result: 'unknown' }
    if (entry.outcome !== null) return { result: 'stale' }
    const normalized = reset ? 'cancelled' : (DECISIONS.has(outcome) ? outcome : 'stale')
    if (normalized === 'stale') return { result: 'stale' }
    entry.outcome = normalized
    entry.decidedBy = deviceId
    entry.decisionId = decisionId
    entry.decidedAt = nowIso()
    if (reset) entry.resetBy = 'owner-reset'
    entry.audit.push({
      type: 'acceptance/answered',
      at: entry.decidedAt,
      synthetic: true,
      relayId,
      outcome: normalized,
      decidedBy: deviceId,
      decisionId,
      answerer,
      realApprovalAudit: false,
    })
    this.entries.delete(relayId)
    this.rememberSettled(relayId, entry)
    this.log?.warn(`acceptance injection: relay ${relayId} settled outcome=${normalized} by=${deviceId ?? answerer}`)
    return { result: 'applied' }
  }

  /** @param {string} relayId */
  result(relayId) {
    if (!this.enabled) {
      throw Object.assign(new Error('acceptance approval injection is disabled'), { status: 404, code: ACCEPTANCE_DISABLED_CODE })
    }
    const live = this.entries.get(relayId)
    const settled = this.settled.get(relayId)
    const record = live ?? settled
    if (record === undefined) return undefined
    const pending = live !== undefined
    return {
      relayId,
      synthetic: true,
      realApprovalAudit: false,
      mode: 'acceptance-synthetic-answerer',
      state: pending ? 'pending' : (record.resetBy ? 'cancelled-reset' : 'settled'),
      outcome: record.outcome,
      decidedBy: record.decidedBy,
      decisionId: record.decisionId,
      askedAt: record.askedAt,
      decidedAt: record.decidedAt,
      resetBy: record.resetBy ?? null,
      stillPending: pending,
      audit: record.audit.map(item => ({ ...item })),
      realPath: [
        'relay state machine (src/relay.js observe/decide/ack/cursor)',
        'phone route /pa/v1/decision with Ed25519 signature, timestamp window and single-use nonce',
        'owner-gated bridge route fence (connection.requestRejection)',
        'same duck-typed answer(outcome) call contract the browser client uses',
      ],
      stubPath: [
        'the pending/interaction object is synthetic: no dsh session, no agent turn, no PendingApproval instance',
        'the answerer is this Host-side acceptance worker, not the browser ui-approval bridge (client.js skips synthetic entries)',
        'no dsh approval/asked or approval/decided audit events are appended to any session log',
      ],
    }
  }

  /**
   * Explicit owner cleanup: cancels every live injected pending (never an
   * automatic allow/reject; the recorded outcome is `cancelled`).
   */
  reset() {
    if (!this.enabled) {
      throw Object.assign(new Error('acceptance approval injection is disabled'), { status: 404, code: ACCEPTANCE_DISABLED_CODE })
    }
    let cleared = 0
    for (const relayId of [...this.entries.keys()]) {
      const entry = this.entries.get(relayId)
      const applied = this.apply(relayId, 'cancelled', { answerer: 'owner-reset', reset: true })
      if (applied.result === 'applied') cleared += 1
      // Withdraw the relay entry and tell the phone the pending is gone. This is
      // the same `markSettled` bookkeeping the browser client performs.
      this.relay.markSettled(relayId, 'stale', entry?.decisionId ?? undefined)
    }
    this.stopWorker()
    return { ok: true, cleared, pending: this.entries.size }
  }

  rememberSettled(relayId, record) {
    this.settled.set(relayId, record)
    while (this.settled.size > ACCEPTANCE_SETTLED_MEMORY) {
      const oldest = this.settled.keys().next().value
      this.settled.delete(oldest)
    }
  }

  /**
   * Move queued phone decisions into the synthetic answerer. This is the only
   * missing piece versus production (where the browser client does it); it is
   * event-driven by existing decisions and has no deadline or automatic answer.
   */
  ensureWorker() {
    if (!this.enabled || this.timer !== null || this.entries.size === 0) return
    const tick = () => {
      this.timer = null
      if (!this.enabled || this.entries.size === 0) return
      try {
        for (const decision of this.relay.decisions) {
          if (this.entries.size === 0) break
          if (this.seenDecisions.has(decision.decisionId)) continue
          const entry = this.entries.get(decision.relayId)
          if (entry === undefined) continue
          this.seenDecisions.add(decision.decisionId)
          this.apply(decision.relayId, decision.decision, {
            deviceId: decision.deviceId,
            decisionId: decision.decisionId,
            answerer: 'acceptance-worker',
          })
          this.relay.markSettled(decision.relayId, 'applied', decision.decisionId)
        }
      } catch (error) {
        this.log?.warn(`acceptance worker failed: ${error instanceof Error ? error.message : String(error)}`)
      }
      while (this.seenDecisions.size > 4096) this.seenDecisions.delete(this.seenDecisions.values().next().value)
      if (this.entries.size > 0) this.ensureWorker()
    }
    this.timer = setTimeout(tick, WORKER_POLL_MS)
    // Never keep the process alive for a test-only worker.
    this.timer.unref?.()
  }

  stopWorker() {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  /** Plugin disposal: stop the worker; live injected entries are simply dropped. */
  dispose() {
    this.stopWorker()
    this.entries.clear()
    this.seenDecisions.clear()
  }
}
