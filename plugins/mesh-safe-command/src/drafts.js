/**
 * Global draft area (drafts.json). 03 §3.5 / rev14–16, extended by
 * docs/daily/20261208/远程指令体验优化1.md.
 *
 * A draft is the EDIT-STATE BACKUP of one card, not a separate document:
 *  - it is keyed by the card it belongs to (`key`), so every edit of that card
 *    overwrites the same draft instead of piling up copies;
 *  - it may hold an invalid card (title/content still being typed) — such a
 *    draft restores the edit state and is never "applied";
 *  - 确定保存 removes it; 取消 removes it; a draft is otherwise kept forever;
 *  - functional commands (off-command / untrust) never enter this area;
 *  - a card orphaned by unbinding remembers its session (`sourceSessionId`), so
 *    rebinding that session moves the draft back to the session's own group.
 */
import crypto from 'node:crypto'

function newId() { return 'drf_' + crypto.randomBytes(6).toString('base64url') }

export class Drafts {
  constructor(store) { this.store = store }

  #load() { return this.store.read('drafts', { version: 2, records: [] }) }
  #save(data) { this.store.write('drafts', data) }

  list({ includeDeleted = false } = {}) {
    return this.#load().records.filter(r => {
      if (!includeDeleted && r.deleted) return false
      // Legacy blank drafts are treated as deleted.
      if (!includeDeleted && String(r.title ?? '').trim() === '' && String(r.text ?? '').trim() === '') return false
      return true
    })
  }

  get(id) { return this.#load().records.find(r => r.id === id) ?? null }

  getByKey(key) { return this.#load().records.find(r => r.key === key && !r.deleted) ?? null }

  listForSession(sessionId) {
    return this.list().filter(r => r.boundSessionId === sessionId)
  }

  /**
   * Upsert the edit-state backup of one card.
   * @param input.key - stable card key (`cmd:<id>` / `qr:<id>` / `new:<kind>`).
   * @param input.kind - `command` | `quick-reply`.
   * @param input.sourceId - the command / quick-reply id this draft belongs to.
   * @param input.sourceSessionId - the session the card was edited in, kept for rebinding.
   */
  save({ id, key, title = '', text = '', kind = 'quick-reply', sourceId = null, sourceSessionId = null, boundSessionId = undefined, settled = false }) {
    // A completely blank card is not a draft: saving it is the same as deleting
    // it, so an empty edit state never shows up in the draft area.
    if (String(title ?? '').trim() === '' && String(text ?? '').trim() === '') {
      if (key) this.deleteByKey(key)
      else if (id) this.softDelete(id)
      return null
    }
    const data = this.#load()
    const now = new Date().toISOString()
    let record = id
      ? data.records.find(r => r.id === id)
      : (key ? data.records.find(r => r.key === key && !r.deleted) : null)
    if (!record) {
      record = {
        id: newId(), key: key ?? newId(), title, text, kind, sourceId, sourceSessionId,
        boundSessionId: boundSessionId ?? null, settled: settled === true, applied: false,
        createdAt: now, updatedAt: now, deleted: false,
      }
      data.records.push(record)
    } else {
      record.title = title
      record.text = text
      record.kind = kind ?? record.kind
      if (sourceId !== null) record.sourceId = sourceId
      if (sourceSessionId !== null) record.sourceSessionId = sourceSessionId
      if (boundSessionId !== undefined) record.boundSessionId = boundSessionId
      record.deleted = false
      // `settled` means the edit was already resolved (tab switch / explicit save),
      // so it must not be restored into the editor again automatically.
      record.settled = settled === true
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

  deleteByKey(key) {
    const record = this.getByKey(key)
    return record ? this.softDelete(record.id) : null
  }

  /** Session deleted / unbound: move its live quick replies AND session drafts here, binding dropped. */
  orphanFromSession(sessionId, quickReplies) {
    const data = this.#load()
    const now = new Date().toISOString()
    for (const entry of quickReplies ?? []) {
      // Accept both the legacy string form and the structured copy. The draft
      // keeps the WHOLE record (title + content + kind), never just the text.
      const q = entry !== null && typeof entry === 'object'
        ? { title: entry.title ?? '', text: entry.text ?? entry.content ?? '', kind: entry.kind ?? 'quick-reply', id: entry.id ?? null }
        : { title: String(entry).slice(0, 20), text: String(entry), kind: 'quick-reply', id: null }
      data.records.push({
        id: newId(), key: q.id ? `qr:${q.id}` : newId(), title: q.title, text: q.text, kind: q.kind,
        sourceId: q.id, sourceSessionId: sessionId, boundSessionId: null,
        applied: false, createdAt: now, updatedAt: now, deleted: false,
      })
    }
    for (const record of data.records) {
      if (record.boundSessionId === sessionId) { record.boundSessionId = null; record.updatedAt = now }
    }
    this.#save(data)
    return data.records.filter(r => r.boundSessionId === null)
  }

  /** The session was bound again: its own drafts come back to the session group. */
  rebindToSession(sessionId) {
    const data = this.#load()
    let changed = false
    const now = new Date().toISOString()
    for (const record of data.records) {
      if (record.deleted) continue
      if (record.sourceSessionId !== sessionId) continue
      if (record.boundSessionId === sessionId) continue
      record.boundSessionId = sessionId
      record.updatedAt = now
      changed = true
    }
    if (changed) this.#save(data)
    return this.listForSession(sessionId)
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

  /** Mark a draft as consumed by a confirmed create/save. */
  markApplied(draftId) {
    const data = this.#load()
    const record = data.records.find(r => r.id === draftId)
    if (!record) return null
    record.applied = true
    record.deleted = true
    record.updatedAt = new Date().toISOString()
    this.#save(data)
    return record
  }
}
