/**
 * Global command library (commands.json). 03 §2.
 *
 * `hasTextOutput` (A3/rev10) splits quick-reply class (true, enters the local
 * dropdown + open set) from functional class (false, off-command /
 * mesh-grant-no-credit: slash discoverability only, invoked via tool, not in
 * the open set). Seeds (01 §全局级编辑): 9 response commands + the
 * non-modifiable off-command; written once on first run.
 */
import crypto from 'node:crypto'

export const SEED_COMMANDS = Object.freeze([
  '继续', '给我结论', '按你建议', '提交产物', '构建编译', '启动服务', '选第一项', '选中间项', '最后一项',
].map(title => ({ title, text: title })))

export const SEED_OFF_COMMAND = Object.freeze({ title: '禁用指令', text: '' })
export const SEED_UNTRUST_COMMAND = Object.freeze({ title: '不信任指令', text: '' })

function newId() { return 'cmd_' + crypto.randomBytes(6).toString('base64url') }

/** 03 §2 constraints for a `response` command. Returns a reason list, empty when valid. */
export function validateCommand({ title, text }) {
  const reasons = []
  const t = typeof title === 'string' ? title.trim() : ''
  const x = typeof text === 'string' ? text.trim() : ''
  if (t === '') reasons.push('title-empty')
  else if (t.length > 60) reasons.push('title-too-long')
  if (x === '') reasons.push('text-empty')
  else if (x.length > 2000) reasons.push('text-too-long')
  // eslint-disable-next-line no-control-regex -- control characters are exactly what must be refused.
  if (/[\u0000-\u001f\u007f]/.test(x)) reasons.push('text-control-chars')
  return reasons
}

export class Library {
  constructor(store) { this.store = store }

  #load() { return this.store.read('commands', { version: 1, records: [] }) }
  #save(data) { this.store.write('commands', data) }

  ensureSeeds() {
    const data = this.#load()
    if (data.seeded) {
      // An existing store may predate a seed (e.g. the untrust command): add any
      // missing seed once, then flag the old records. Idempotent by title.
      const added = this.#addMissingSeeds(data)
      const flagged = this.#backfillSeedFlag(data)
      if (added || flagged) this.#save(data)
      return data
    }
    for (const seed of SEED_COMMANDS) {
      // Shipped defaults: editable, but they can never be deleted (01 §全局级编辑).
      data.records.push({ ...this.#record({ command: 'response', title: seed.title, text: seed.text, hasTextOutput: true }), seed: true })
    }
    data.records.push({ ...this.#record({ command: 'off-command-for-a-while', title: SEED_OFF_COMMAND.title, text: '', hasTextOutput: false, locked: true }), seed: true })
    // Documented as a fixed functional label; it is not selectable and not editable.
    data.records.push({ ...this.#record({ command: 'mesh-grant-no-credit', title: SEED_UNTRUST_COMMAND.title, text: '', hasTextOutput: false, locked: true }), seed: true })
    data.seeded = true
    this.#save(data)
    return data
  }

  /**
   * Add the shipped seeds a store is missing (an older profile was seeded before
   * the untrust command existed). A seed the user deleted stays deleted.
   */
  #addMissingSeeds(data) {
    let changed = false
    const hasTitle = title => data.records.some(r => r.title === title)
    for (const seed of SEED_COMMANDS) {
      if (hasTitle(seed.title)) continue
      data.records.push({ ...this.#record({ command: 'response', title: seed.title, text: seed.text, hasTextOutput: true }), seed: true })
      changed = true
    }
    if (!data.records.some(r => r.command === 'off-command-for-a-while')) {
      data.records.push({ ...this.#record({ command: 'off-command-for-a-while', title: SEED_OFF_COMMAND.title, text: '', hasTextOutput: false, locked: true }), seed: true })
      changed = true
    }
    if (!data.records.some(r => r.command === 'mesh-grant-no-credit')) {
      data.records.push({ ...this.#record({ command: 'mesh-grant-no-credit', title: SEED_UNTRUST_COMMAND.title, text: '', hasTextOutput: false, locked: true }), seed: true })
      changed = true
    }
    return changed
  }

  /**
   * Older stores were seeded before the `seed` flag existed. The seeds are the
   * first records written and carry the shipped titles, so mark them once here:
   * they stay editable but can never be deleted (01 §全局级编辑).
   */
  #backfillSeedFlag(data) {
    const pending = new Set(SEED_COMMANDS.map(s => s.title))
    let changed = false
    for (const record of data.records) {
      if (record.seed) continue
      if (record.command === 'off-command-for-a-while') { record.seed = true; changed = true; continue }
      if (record.deleted || record.command !== 'response') continue
      if (!pending.has(record.title)) continue
      pending.delete(record.title)
      record.seed = true
      changed = true
    }
    return changed
  }

  #record({ command, title, text, hasTextOutput, locked = false }) {
    const now = new Date().toISOString()
    return { id: newId(), command, title, text, hasTextOutput, locked, requireCode: command === 'response', createdAt: now, updatedAt: now, deleted: false }
  }

  list({ includeDeleted = false } = {}) {
    return this.#load().records.filter(r => includeDeleted || !r.deleted)
  }

  get(id) { return this.#load().records.find(r => r.id === id) ?? null }

  save(input) {
    const data = this.#load()
    const now = new Date().toISOString()
    let record = input.id ? data.records.find(r => r.id === input.id) : null
    // Strict validation on every write (create and edit); a locked seed is refused first.
    if (record && record.locked) throw Object.assign(new Error('locked command cannot be modified'), { code: 'locked' })
    // Functional commands (off-command / untrust) are fixed documentation labels:
    // they are never edited, only their usage text is shown in the editor.
    if (record && record.command !== 'response') throw Object.assign(new Error('functional command cannot be modified'), { code: 'locked' })
    const reasons = validateCommand({ title: input.title ?? record?.title, text: input.text ?? record?.text })
    if (reasons.length > 0) throw Object.assign(new Error('invalid command: ' + reasons.join(',')), { code: 'invalid', reasons })
    if (!record) {
      record = this.#record(input)
      data.records.push(record)
    } else {
      record.title = input.title ?? record.title
      if (input.hasTextOutput !== undefined) record.hasTextOutput = input.hasTextOutput
      if (input.text !== undefined && record.hasTextOutput) record.text = input.text
      record.requireCode = input.requireCode ?? record.requireCode
      record.updatedAt = now
    }
    this.#save(data)
    return record
  }

  softDelete(id) {
    const data = this.#load()
    const record = data.records.find(r => r.id === id)
    if (!record) return null
    // Seed (default) commands stay; only user-created commands can be deleted.
    if (record.locked) throw Object.assign(new Error('locked command cannot be deleted'), { code: 'locked' })
    if (record.seed) throw Object.assign(new Error('seed command cannot be deleted'), { code: 'locked' })
    record.deleted = true
    record.updatedAt = new Date().toISOString()
    this.#save(data)
    return record
  }
}