/**
 * messageid = one-time invocation code (the 接头暗号 of 01 错误码 1).
 *
 * Issued on query (session/list / command/list); never persisted (memory
 * only, so a restart invalidates everything and callers must re-query).
 * Single-use; expires; invalidated when the underlying content changes.
 */
import crypto from 'node:crypto'

const MAX_ENTRIES = 256

export class MessageIdRegistry {
  constructor({ ttlMs = 300000 } = {}) {
    this.ttlMs = ttlMs
    this.entries = new Map() // messageid -> {subject, kind, expiresAt, used}
  }

  #prune(now) {
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(id)
    }
    while (this.entries.size > MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value
      this.entries.delete(oldest)
    }
  }

  issue({ subject, kind, ttlMs }) {
    const now = Date.now()
    this.#prune(now)
    const messageid = 'msg_' + crypto.randomBytes(12).toString('base64url')
    this.entries.set(messageid, { subject, kind, expiresAt: now + (ttlMs ?? this.ttlMs), used: false })
    return { messageid, expiresAt: now + (ttlMs ?? this.ttlMs) }
  }

  /** Returns {ok, reason} ; reason ∈ missing|expired|used|kind-mismatch. */
  validate(messageid, kind) {
    const now = Date.now()
    const entry = this.entries.get(messageid)
    if (!entry) return { ok: false, reason: 'missing' }
    if (entry.expiresAt <= now) { this.entries.delete(messageid); return { ok: false, reason: 'expired' } }
    if (entry.used) return { ok: false, reason: 'used' }
    if (kind && entry.kind !== kind) return { ok: false, reason: 'kind-mismatch' }
    return { ok: true, entry }
  }

  consume(messageid) {
    const entry = this.entries.get(messageid)
    if (entry) entry.used = true
  }

  /** Invalidate every outstanding id for a subject (content changed / disabled). */
  invalidateSubject(subject) {
    for (const [id, entry] of this.entries) if (entry.subject === subject) this.entries.delete(id)
  }
}