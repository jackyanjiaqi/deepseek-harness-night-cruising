/**
 * Approval relay state machine — transport-free and timer-free.
 *
 * One `observe()` per Host `approval/request` waterfall dispatch records a
 * pending relay entry; `settle()` (called from the observer's `next().finally`)
 * removes it when the request ends for any reason. A paired phone may answer a
 * pending entry once (`decide`); the browser bridge collects that decision,
 * applies it to the real `PendingApproval`/`PendingQuestion`, and reports
 * `markSettled` with the applied/stale result. Every phone-side read is
 * cursor-based so a phone that reconnects can reconcile without duplicates.
 *
 * The relay NEVER invents an outcome: it only queues what a paired phone wrote,
 * and the browser-side pending interaction performs the actual settlement.
 * There is no timer and no automatic allow/reject path anywhere in this module.
 */
import { createCursor, newId, newRelayId, nowIso } from './util.js'

/** Decisions a phone may submit. `allowed-once` is the only grant. */
export const PHONE_DECISIONS = Object.freeze(['allowed-once', 'rejected', 'cancelled'])

/** Results reported back to the phone for one relay entry. */
export const ACK_RESULTS = Object.freeze(['applied', 'stale', 'settled-desktop', 'unknown'])

const SETTLED_MEMORY = 512
const MAX_PENDING = 128

export class Relay {
  constructor({ log } = {}) {
    this.log = log
    /** @type {Map<string, object>} relayId -> pending entry */
    this.pending = new Map()
    /** One-shot decisions for the browser bridge, in decision-cursor order. */
    this.decisions = []
    /** Acknowledgements for the phone, in ack-cursor order. */
    this.acks = []
    this.decisionCursor = createCursor()
    this.ackCursor = createCursor()
    /** Recently settled relay ids, so a late phone answer reports `stale` not `unknown`. */
    this.settled = new Map()
    /** Event-driven change listeners used by the phone long-poll (`/pa/v1/wait`). */
    this.listeners = new Set()
  }

  /** @returns {number} live pending count (bounded). */
  get pendingCount() { return this.pending.size }

  /**
   * Subscribe to every relay mutation. Listeners must never throw; a listener
   * failure cannot change approval behavior. Used by the phone long-poll so a
   * new pending/ack wakes waiters without a scan timer.
   * @param {() => void} listener
   * @returns {() => void} unsubscribe
   */
  subscribe(listener) {
    if (typeof listener !== 'function') return () => {}
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Notify change listeners after a mutation (best-effort, never throws). */
  notify() {
    for (const listener of [...this.listeners]) {
      try { listener() } catch (error) {
        this.log?.warn(`relay listener failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * Record one Host approval dispatch. Never throws: a relay failure must not
   * change approval behavior, so the caller's observer wrapper can ignore `null`.
   * @param {{ agent?: { session?: { id?: string } }, toolName?: string, callId?: string, reason?: string, displayReason?: object }} req
   * @returns {{ relayId: string } | null}
   */
  observe(req) {
    try {
      if (this.pending.size >= MAX_PENDING) {
        this.log?.warn(`pending cap reached (${MAX_PENDING}); request not relayed`)
        return null
      }
      const sessionId = req?.agent?.session?.id
      const relayId = newRelayId()
      const entry = {
        relayId,
        // Acceptance-only marker: a synthetic pending has no dsh session and is
        // settled by the Host-side acceptance answerer, so the browser client
        // must not consume its decision (it skips `synthetic: true` entries).
        synthetic: req?.synthetic === true,
        sessionId: typeof sessionId === 'string' ? sessionId : null,
        callId: typeof req?.callId === 'string' ? req.callId : null,
        toolName: typeof req?.toolName === 'string' ? req.toolName : 'unknown',
        reason: typeof req?.reason === 'string' ? req.reason : null,
        displayReason: req?.displayReason && typeof req.displayReason === 'object' ? req.displayReason : null,
        askedAt: nowIso(),
        state: 'pending',
        decisionId: null,
        decisionAt: null,
      }
      this.pending.set(relayId, entry)
      this.log?.info(`relay pending ${relayId} tool=${entry.toolName} session=${entry.sessionId ?? '-'}`)
      this.notify()
      return { relayId }
    } catch (error) {
      this.log?.warn(`observe failed: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  /**
   * Remove a relay entry when its approval ended (the observer's `next()`
   * settled for any cause). Pushes a phone acknowledgement so a pending
   * notification is withdrawn.
   * @param {{ relayId: string } | null} handle
   * @param {string} cause - diagnostic only (`downstream-settled` / `downstream-throw`).
   */
  settle(handle, cause = 'downstream-settled') {
    if (handle === null || handle === undefined) return
    const entry = this.pending.get(handle.relayId)
    if (entry === undefined) return
    this.pending.delete(handle.relayId)
    this.rememberSettled(handle.relayId, 'settled-desktop')
    this.pushAck(handle.relayId, 'settled-desktop')
    this.log?.info(`relay settled ${handle.relayId} cause=${cause} state=${entry.state}`)
    this.notify()
  }

  /**
   * Queue one phone decision for the browser bridge.
   * @param {string} relayId - host-generated relay identity from the pending frame.
   * @param {string} decision - one of {@link PHONE_DECISIONS}.
   * @param {string} deviceId - paired phone device id (already authenticated by the caller).
   * @returns {{ result: 'forwarded' | 'stale' | 'unknown' | 'bad-request' }}
   */
  decide(relayId, decision, deviceId) {
    if (typeof relayId !== 'string' || relayId === '' || !PHONE_DECISIONS.includes(decision)) {
      return { result: 'bad-request' }
    }
    const entry = this.pending.get(relayId)
    if (entry === undefined) {
      return { result: this.settled.has(relayId) ? 'stale' : 'unknown' }
    }
    if (entry.state !== 'pending') {
      // One entry accepts exactly one phone decision; repeats are stale.
      return { result: 'stale' }
    }
    const decisionId = newId('dec')
    entry.state = 'decided'
    entry.decisionId = decisionId
    entry.decisionAt = nowIso()
    this.decisions.push({
      seq: this.decisionCursor.next(),
      decisionId,
      relayId,
      decision,
      deviceId: typeof deviceId === 'string' ? deviceId : null,
      at: entry.decisionAt,
    })
    this.log?.info(`relay decision ${relayId} decision=${decision} device=${deviceId ?? '-'}`)
    this.notify()
    return { result: 'forwarded' }
  }

  /**
   * Browser bridge reports what it actually did with a decision. Idempotent:
   * a repeated report for an already-settled relay returns `stale`.
   * @param {string} relayId
   * @param {'applied' | 'stale'} result
   * @param {string | undefined} decisionId
   */
  markSettled(relayId, result, decisionId) {
    const entry = this.pending.get(relayId)
    const normalized = result === 'applied' ? 'applied' : 'stale'
    if (entry === undefined) return { result: 'stale' }
    if (entry.decisionId !== null && decisionId !== undefined && entry.decisionId !== decisionId) {
      return { result: 'stale' }
    }
    this.pending.delete(relayId)
    this.rememberSettled(relayId, normalized)
    this.pushAck(relayId, normalized)
    this.log?.info(`relay ack ${relayId} result=${normalized}`)
    this.notify()
    return { result: normalized }
  }

  /**
   * Snapshot for the browser client: current pending entries plus decisions it
   * has not consumed yet. The returned cursor is the last delivered decision seq.
   * @param {number} afterDecision - decision cursor the caller already consumed.
   */
  bridgeState(afterDecision = 0) {
    const decisions = this.decisions.filter(item => item.seq > afterDecision)
    return {
      pending: [...this.pending.values()].map(entry => ({
        relayId: entry.relayId,
        sessionId: entry.sessionId,
        callId: entry.callId,
        toolName: entry.toolName,
        askedAt: entry.askedAt,
        state: entry.state,
        synthetic: entry.synthetic === true,
      })),
      decisions,
      cursor: this.decisionCursor.get(),
    }
  }

  /**
   * Snapshot for a paired phone: current pending entries plus acks after the
   * phone's cursor. No reason/display text beyond what the observer captured.
   * @param {number} after - ack cursor the phone already consumed.
   */
  phoneState(after = 0) {
    return {
      pending: [...this.pending.values()].map(entry => ({
        relayId: entry.relayId,
        sessionId: entry.sessionId,
        callId: entry.callId,
        toolName: entry.toolName,
        reason: entry.reason,
        displayReason: entry.displayReason,
        askedAt: entry.askedAt,
        state: entry.state,
        synthetic: entry.synthetic === true,
        choices: ['allowed-once', 'rejected'],
      })),
      acks: this.acks.filter(item => item.seq > after),
      cursor: this.ackCursor.get(),
    }
  }

  /** @param {string} relayId @param {string} result */
  pushAck(relayId, result) {
    this.acks.push({
      seq: this.ackCursor.next(),
      ackId: newId('ack'),
      relayId,
      result: ACK_RESULTS.includes(result) ? result : 'unknown',
      at: nowIso(),
    })
    // Bound consumed history: the phone cursor may lag, but old acks are only dropped
    // beyond a generous window, never the entries a reconnecting phone may still need.
    if (this.acks.length > 2048) this.acks.splice(0, this.acks.length - 2048)
  }

  rememberSettled(relayId, result) {
    this.settled.set(relayId, result)
    while (this.settled.size > SETTLED_MEMORY) {
      const oldest = this.settled.keys().next().value
      this.settled.delete(oldest)
    }
  }
}
