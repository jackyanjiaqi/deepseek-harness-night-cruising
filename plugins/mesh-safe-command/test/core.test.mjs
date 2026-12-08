import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'

import { Store } from '../src/store.js'
import { StateStore, defaultState } from '../src/state.js'
import { Library, SEED_COMMANDS } from '../src/library.js'
import { Bindings } from '../src/bindings.js'
import { Drafts } from '../src/drafts.js'
import { MessageIdRegistry } from '../src/messageid.js'
import { consumeInvoke, jail, checkOffCommandCap, THROTTLE_DEFAULTS } from '../src/throttle.js'
import { recordAudit, maskAccount } from '../src/audit.js'
import { runGates } from '../src/gates.js'
import { ERR, KIND } from '../src/protocol.js'

function tmpStore(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msc-'))
  return new Store({ dataDir: dir, log: { warn() {}, info() {} }, ...extra })
}
const fixedKey = () => ({ getKey: () => crypto.randomBytes(32) })

test('store: roundtrip + atomic + perms', () => {
  const store = tmpStore({ encryptAtRest: false })
  store.write('commands', { version: 1, records: [{ id: 'a' }] })
  assert.deepEqual(store.read('commands', null), { version: 1, records: [{ id: 'a' }] })
  const st = fs.statSync(store.file('commands'))
  assert.equal(st.mode & 0o777, 0o600)
})

test('store: encryption at rest hides plaintext; key absent degrades to empty', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msc-enc-'))
  const key = crypto.randomBytes(32)
  const s1 = new Store({ dataDir: dir, keyProvider: { getKey: () => key }, encryptAtRest: true })
  s1.write('drafts', { version: 1, records: [{ text: 'SECRET' }] })
  const raw = fs.readFileSync(s1.file('drafts'), 'utf8')
  assert.ok(!raw.includes('SECRET'), 'plaintext must not be on disk')
  assert.deepEqual(s1.read('drafts', null).records[0].text, 'SECRET')
  const s2 = new Store({ dataDir: dir, keyProvider: { getKey: () => null }, encryptAtRest: true })
  assert.deepEqual(s2.read('drafts', { records: [] }), { records: [] })
})

test('store: audit append-only + read', () => {
  const store = tmpStore({ encryptAtRest: false })
  recordAudit(store, { outcome: 'ok', op: 'x' })
  recordAudit(store, { outcome: 'denied', code: ERR.NOT_ALLOWED, gate: 'global' })
  const rows = store.readAudit()
  assert.equal(rows.length, 2)
  assert.equal(rows[1].code, ERR.NOT_ALLOWED)
  assert.equal(rows[1].gate, 'global')
})

test('audit: masks account and messageid', () => {
  const store = tmpStore({ encryptAtRest: false })
  const row = recordAudit(store, { outcome: 'ok', peerAccount: 'acct-plain', messageid: 'msg_abcdefghijkl' })
  assert.notEqual(row.peerAccount, 'acct-plain')
  assert.equal(row.peerAccount.length, 16)
  assert.equal(row.messageId, 'msg_abcd')
  assert.equal(maskAccount(null), null)
})

test('state: defaults + deep merge', () => {
  const store = tmpStore({ encryptAtRest: false })
  const state = new StateStore(store)
  assert.equal(state.get().enabled, false)
  assert.deepEqual(state.get().remoteSelected, [])
  state.mutate(s => { s.policy.perPeerDailyCap = 5 })
  const reloaded = new StateStore(store)
  assert.equal(reloaded.get().policy.perPeerDailyCap, 5)
  assert.equal(reloaded.get().policy.perCommandPerPeerCap, 50)
})

test('library: seeds + locked off-command + soft delete', () => {
  const store = tmpStore({ encryptAtRest: false })
  const library = new Library(store)
  library.ensureSeeds()
  const list = library.list()
  // 9 response seeds + 禁用指令 + 不信任指令
  assert.equal(list.length, SEED_COMMANDS.length + 2)
  const off = list.find(r => r.command === KIND.OFF_COMMAND)
  assert.equal(off.locked, true)
  assert.throws(() => library.save({ id: off.id, title: 'x' }), /locked/)
  assert.throws(() => library.softDelete(off.id), /locked/)
  // Seed response commands are editable defaults that can never be deleted.
  const resp = list.find(r => r.command === KIND.RESPONSE)
  assert.equal(resp.seed, true)
  assert.throws(() => library.softDelete(resp.id), /seed/)
  // A user-created command is deletable.
  const own = library.save({ title: 'own', text: 'own-text', command: 'response', hasTextOutput: true })
  assert.equal(library.list().length, SEED_COMMANDS.length + 3)
  library.softDelete(own.id)
  assert.equal(library.list().length, SEED_COMMANDS.length + 2)
  // Functional commands are documentation labels: never editable.
  const untrust = list.find(r => r.command === KIND.UNTRUST)
  assert.ok(untrust, 'untrust seed must exist')
  assert.throws(() => library.save({ id: untrust.id, title: 'x' }), /locked|functional/)
})

test('bindings: first bind follows global + copies selected; remote gate', () => {
  const store = tmpStore({ encryptAtRest: false })
  const bindings = new Bindings(store)
  const b = bindings.ensureFirstBind('s1', { globalEnabled: true, globalSelected: ['c1'] })
  assert.equal(b.sessionEnabled, true)
  assert.deepEqual(b.sessionSelected, ['c1'])
  assert.equal(bindings.remoteEnabled(b), true)
  bindings.set('s1', { sessionEnabled: false })
  assert.equal(bindings.remoteEnabled(bindings.get('s1')), false)
  const removed = bindings.delete('s1')
  assert.equal(removed.sessionId, 's1')
  assert.equal(bindings.get('s1'), null)
})

test('drafts: orphan drops binding; bind; apply', () => {
  const store = tmpStore({ encryptAtRest: false })
  const drafts = new Drafts(store)
  const d = drafts.save({ title: 't', text: 'body', boundSessionId: 's1' })
  assert.equal(drafts.listForSession('s1').length, 1)
  drafts.orphanFromSession('s1', ['live-reply'])
  const after = drafts.get(d.id)
  assert.equal(after.boundSessionId, null)
  assert.ok(drafts.list().some(r => r.text === 'live-reply' && r.boundSessionId === null))
  drafts.bind(d.id, 's2')
  assert.equal(drafts.get(d.id).boundSessionId, 's2')
  drafts.markApplied(d.id)
  assert.equal(drafts.get(d.id).applied, true)
})

test('messageid: issue/validate/consume/expire/invalidate', () => {
  const reg = new MessageIdRegistry({ ttlMs: 50 })
  const { messageid } = reg.issue({ subject: 'c1', kind: KIND.RESPONSE })
  assert.equal(reg.validate(messageid, KIND.RESPONSE).ok, true)
  assert.equal(reg.validate(messageid, KIND.OFF_COMMAND).ok, false)
  reg.consume(messageid)
  assert.equal(reg.validate(messageid, KIND.RESPONSE).reason, 'used')
  const second = reg.issue({ subject: 'c2', kind: KIND.RESPONSE, ttlMs: 1 })
  const start = Date.now()
  while (Date.now() - start < 5) { /* burn ttl */ }
  assert.equal(reg.validate(second.messageid, KIND.RESPONSE).reason, 'expired')
  const third = reg.issue({ subject: 'c3', kind: KIND.RESPONSE })
  reg.invalidateSubject('c3')
  assert.equal(reg.validate(third.messageid, KIND.RESPONSE).reason, 'missing')
})

test('throttle: bucket + escalating jail + off-command cap', () => {
  const state = defaultState()
  const now = 1_000_000
  for (let i = 0; i < THROTTLE_DEFAULTS.bucketSize; i++) assert.equal(consumeInvoke(state, 'dev', now + i).ok, true)
  const denied = consumeInvoke(state, 'dev', now + THROTTLE_DEFAULTS.bucketSize)
  assert.equal(denied.ok, false)
  assert.equal(denied.jailed, true)
  const j1 = jail(state, 'dev', now)
  const j2 = jail(state, 'dev', now + 1)
  assert.ok(j2.jailUntil - (now + 1) > j1.jailUntil - now, 'jail escalates')
  state.offCommandCapWindowMs = 1000
  state.offCommandCapCount = 1
  assert.equal(checkOffCommandCap(state, 'dev', now, [now - 100]).ok, false)
  assert.equal(checkOffCommandCap(state, 'dev', now + 2000, [now - 100]).ok, true)
})

test('gates: bound vs unbound, functional exempt, deny beats open set', () => {
  const state = defaultState()
  state.enabled = true
  state.remoteSelected = ['c1']
  const response = { id: 'c1', command: KIND.RESPONSE, hasTextOutput: true }
  const off = { id: 'c2', command: KIND.OFF_COMMAND, hasTextOutput: false }
  const peer = { deviceId: 'd1', trusted: true }
  // unbound: open set from global
  assert.equal(runGates({ state, binding: null, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: 1 }).ok, true)
  assert.equal(runGates({ state, binding: null, command: { id: 'cz', command: KIND.RESPONSE }, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: 1 }).code, ERR.NOT_ALLOWED)
  // unbound + global off -> not allowed
  state.enabled = false
  assert.equal(runGates({ state, binding: null, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: 1 }).gate, 'global')
  state.enabled = true
  // bound: global off must NOT block (rev13)
  const binding = { sessionId: 's1', sessionEnabled: true, sessionEnabledFollowsGlobal: false, sessionSelected: ['c1'], disable: 'inherit' }
  assert.equal(runGates({ state, binding, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: 1 }).ok, true)
  // bound + sessionEnabled false -> not allowed
  assert.equal(runGates({ state, binding: { ...binding, sessionEnabled: false }, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: 1 }).gate, 'session-enabled')
  // functional exempt from open set
  assert.equal(runGates({ state, binding: null, command: off, kind: KIND.OFF_COMMAND, peer, messageId: { ok: true }, now: 1 }).ok, true)
  // deny beats open set
  state.policy.denyCommands = ['c1']
  assert.equal(runGates({ state, binding: null, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: 1 }).gate, 'deny')
})
test('messageid: LRU cap evicts oldest beyond 256', () => {
  const reg = new MessageIdRegistry({ ttlMs: 60000 })
  const ids = []
  for (let i = 0; i < 260; i++) ids.push(reg.issue({ subject: 'c' + i, kind: KIND.RESPONSE }).messageid)
  assert.equal(reg.validate(ids[0], KIND.RESPONSE).reason, 'missing', 'oldest evicted')
  assert.equal(reg.validate(ids[259], KIND.RESPONSE).ok, true, 'newest kept')
})

test('throttle: jail persists across state reload', () => {
  const store = tmpStore({ encryptAtRest: false })
  const state = new StateStore(store)
  const now = 2_000_000
  consumeInvoke(state.get(), 'dev', now)
  for (let i = 0; i < THROTTLE_DEFAULTS.bucketSize; i++) consumeInvoke(state.get(), 'dev', now + i)
  const denied = consumeInvoke(state.get(), 'dev', now + THROTTLE_DEFAULTS.bucketSize)
  assert.equal(denied.ok, false)
  state.save(state.get())
  const reloaded = new StateStore(store)
  const again = consumeInvoke(reloaded.get(), 'dev', now + THROTTLE_DEFAULTS.bucketSize + 1)
  assert.equal(again.ok, false, 'jail must survive reload')
})

test('store: audit rotates and compresses past the line cap', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msc-rot-'))
  const store = new Store({ dataDir: dir, log: { warn() {} }, encryptAtRest: false, auditMaxLines: 5, auditRotations: 2 })
  for (let i = 0; i < 7; i++) store.appendAudit({ outcome: 'ok', n: i })
  assert.ok(fs.existsSync(store.auditFile() + '.1.gz'), 'rotated gz exists')
  const remaining = fs.readFileSync(store.auditFile(), 'utf8').split('\n').filter(Boolean)
  assert.ok(remaining.length <= 5, 'active audit truncated after rotation')
  const decompressed = zlib.gunzipSync(fs.readFileSync(store.auditFile() + '.1.gz')).toString('utf8')
  assert.ok(decompressed.includes('"n":0'), 'rotated content preserved')
})

test('library rejects an invalid command with reasons (03 §2)', () => {
  const store = tmpStore({ encryptAtRest: false })
  const lib = new Library(store)
  lib.ensureSeeds()
  for (const bad of [
    { title: '', text: 'x' },
    { title: 'x'.repeat(61), text: 'x' },
    { title: 'ok', text: '' },
    { title: 'ok', text: 'x'.repeat(2001) },
    { title: 'ok', text: 'bad\u0000text' },
  ]) {
    let code = null
    try { lib.save({ ...bad, command: 'response', hasTextOutput: true }) } catch (error) { code = error.code }
    assert.equal(code, 'invalid', `expected invalid for ${JSON.stringify(bad).slice(0, 40)}`)
  }
  const ok = lib.save({ title: 'good', text: 'body', command: 'response', hasTextOutput: true })
  assert.equal(ok.title, 'good')
})

test('unbind keeps a complete draft copy of every quick reply', () => {
  const store = tmpStore({ encryptAtRest: false })
  const drafts = new Drafts(store)
  drafts.orphanFromSession('s1', [{ id: 'qr_a', title: 't-a', content: 'c-a' }])
  const list = drafts.list()
  assert.equal(list.length, 1)
  assert.equal(list[0].title, 't-a')
  assert.equal(list[0].text, 'c-a')
  assert.equal(list[0].boundSessionId, null)
})


test('library: seed flag is backfilled for stores seeded before the flag existed', () => {
  const store = tmpStore({ encryptAtRest: false })
  const now = new Date().toISOString()
  // A pre-flag store: seeds written without `seed`, plus one user command.
  store.write('commands', {
    version: 1,
    seeded: true,
    records: [
      ...['继续', '给我结论'].map((title, i) => ({ id: 'cmd_old' + i, command: 'response', title, text: title, hasTextOutput: true, locked: false, requireCode: true, createdAt: now, updatedAt: now, deleted: false })),
      { id: 'cmd_own', command: 'response', title: '我的指令', text: 'x', hasTextOutput: true, locked: false, requireCode: true, createdAt: now, updatedAt: now, deleted: false },
      { id: 'cmd_off', command: 'off-command-for-a-while', title: '禁用指令', text: '', hasTextOutput: false, locked: true, requireCode: false, createdAt: now, updatedAt: now, deleted: false },
    ],
  })
  const library = new Library(store)
  library.ensureSeeds()
  const byId = Object.fromEntries(library.list({ includeDeleted: true }).map(r => [r.id, r]))
  assert.equal(byId.cmd_old0.seed, true)
  assert.equal(byId.cmd_old1.seed, true)
  assert.equal(byId.cmd_off.seed, true)
  assert.equal(byId.cmd_own.seed, undefined, 'a user command stays deletable')
  assert.throws(() => library.softDelete('cmd_old0'), /seed/)
  library.softDelete('cmd_own')
})

test('drafts: blank records are dropped and never listed', () => {
  const store = tmpStore({ encryptAtRest: false })
  const drafts = new Drafts(store)
  assert.equal(drafts.save({ key: 'new:command', kind: 'command', title: '', text: '' }), null)
  assert.equal(drafts.list().length, 0)
  // A legacy blank record on disk is hidden and treated as deleted.
  store.write('drafts', { version: 2, records: [{ id: 'drf_old', key: 'new:command', title: '  ', text: ' ', deleted: false }] })
  assert.equal(drafts.list().length, 0)
  assert.equal(drafts.list({ includeDeleted: true }).length, 1)
})

test('library: an already-seeded store gains the missing untrust seed exactly once', () => {
  const store = tmpStore({ encryptAtRest: false })
  const now = new Date().toISOString()
  // A profile seeded before the untrust command existed.
  store.write('commands', {
    version: 1,
    seeded: true,
    records: [
      { id: 'cmd_a', command: 'response', title: '继续', text: '继续', hasTextOutput: true, locked: false, requireCode: true, createdAt: now, updatedAt: now, deleted: false },
      { id: 'cmd_off', command: 'off-command-for-a-while', title: '禁用指令', text: '', hasTextOutput: false, locked: true, requireCode: false, createdAt: now, updatedAt: now, deleted: false },
    ],
  })
  const library = new Library(store)
  library.ensureSeeds()
  const untrust = library.list().filter(r => r.command === 'mesh-grant-no-credit')
  assert.equal(untrust.length, 1, 'the untrust seed is added once')
  assert.equal(untrust[0].title, '不信任指令')
  assert.equal(untrust[0].locked, true)
  assert.equal(untrust[0].seed, true)

  // Idempotent: another activation does not duplicate it.
  library.ensureSeeds()
  assert.equal(library.list().filter(r => r.command === 'mesh-grant-no-credit').length, 1)
  // A user-deleted seed stays deleted.
  store.write('commands', {
    version: 1, seeded: true,
    records: [{ id: 'cmd_off', command: 'off-command-for-a-while', title: '禁用指令', text: '', hasTextOutput: false, locked: true, deleted: true }],
  })
  library.ensureSeeds()
  assert.equal(library.list().some(r => r.command === 'off-command-for-a-while'), false, 'a deleted seed is not resurrected')
})
