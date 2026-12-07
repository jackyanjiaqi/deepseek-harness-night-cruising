/**
 * Global draft area (drafts.json). 03 §3.5 / rev14–16.
 *
 * A single global staging store for editing-state quick replies. Holds both
 * global drafts (boundSessionId=null) and session drafts (boundSessionId set,
 * "会话草稿"). Orphaned content (session deleted / unbound) lands here with
 * its binding dropped so complex creation work is never lost.
 */
import crypto from 'node:crypto'

function newId() { return 'drf_' + crypto.randomBytes(6).toString('base64url') }

export class Drafts {
  constructor(store) { this.store = store }

  #load() { return this.store.read('drafts', { version: 1, records: [] }) }
  #save(data) { this.store.write('drafts', data) }

  list({ includeDeleted = false } = {}) {
    return this.#load().records.filter(r => includeDeleted || !r.deleted)
  }

  get(id) { return this.#load().records.find(r => r.id === id) ?? null }

  listForSession(sessionId) {
    return this.list().filter(r => r.boundSessionId === sessionId)
  }

  save({ id, title, text, boundSessionId = null }) {
    const data = this.#load()
    const now = new Date().toISOString()
    let record = id ? data.records.find(r => r.id === id) : null
    if (!record) {
      record = { id: newId(), title, text, boundSessionId, applied: false, createdAt: now, updatedAt: now, deleted: false }
      data.records.push(record)
    } else {
      record.title = title ?? record.title
      record.text = text ?? record.text
      if (boundSessionId !== undefined) record.boundSessionId = boundSessionId
      record.updatedAt = now
    }
    this.#save(data)
    return record
  }

  softDelete(id) {
    const data = this.#load()
    const record = data.records.find(r => r.id === id)
    if (!record) return null
    record.deleted = true
    record.updatedAt = new Date().toISOString()
    this.#save(data)
    return record
  }

  /** Session deleted / unbound: move its live quick replies AND session drafts here, binding dropped. */
  orphanFromSession(sessionId, quickReplies) {
    const data = this.#load()
    const now = new Date().toISOString()
    for (const text of quickReplies ?? []) {
      data.records.push({ id: newId(), title: text.slice(0, 20), text, boundSessionId: null, applied: false, createdAt: now, updatedAt: now, deleted: false })
    }
    for (const record of data.records) {
      if (record.boundSessionId === sessionId) { record.boundSessionId = null; record.updatedAt = now }
    }
    this.#save(data)
    return data.records.filter(r => r.boundSessionId === null)
  }

  bind(draftId, sessionId) {
    const data = this.#load()
    const record = data.records.find(r => r.id === draftId)
    if (!record) return null
    record.boundSessionId = sessionId
    record.updatedAt = new Date().toISOString()
    this.#save(data)
    return record
  }

  /** Promote a session draft into the session's live quick replies. */
  markApplied(draftId) {
    const data = this.#load()
    const record = data.records.find(r => r.id === draftId)
    if (!record) return null
    record.applied = true
    record.updatedAt = new Date().toISOString()
    this.#save(data)
    return record
  }
}