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

function newId() { return 'cmd_' + crypto.randomBytes(6).toString('base64url') }

export class Library {
  constructor(store) { this.store = store }

  #load() { return this.store.read('commands', { version: 1, records: [] }) }
  #save(data) { this.store.write('commands', data) }

  ensureSeeds() {
    const data = this.#load()
    if (data.seeded) return data
    for (const seed of SEED_COMMANDS) {
      data.records.push(this.#record({ command: 'response', title: seed.title, text: seed.text, hasTextOutput: true }))
    }
    data.records.push(this.#record({ command: 'off-command-for-a-while', title: SEED_OFF_COMMAND.title, text: '', hasTextOutput: false, locked: true }))
    data.seeded = true
    this.#save(data)
    return data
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
    if (!record) {
      record = this.#record(input)
      data.records.push(record)
    } else {
      if (record.locked) throw Object.assign(new Error('locked command cannot be modified'), { code: 'locked' })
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
    if (record.locked) throw Object.assign(new Error('locked command cannot be deleted'), { code: 'locked' })
    record.deleted = true
    record.updatedAt = new Date().toISOString()
    this.#save(data)
    return record
  }
}