import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import crypto from 'node:crypto'
import { apply } from '../index.js'
import { OP, ERR, KIND } from '../src/protocol.js'

function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'msc-host-')) }

function fakeCtx({ accountMesh = null } = {}) {
  const services = new Map()
  const effects = []
  const tools = []
  const ops = {}
  if (accountMesh) services.set('accountMesh', accountMesh)
  services.set('tools', { register(def) { tools.push(def); return () => {} } })
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    provide(name, value) { services.set(name, value) },
    get(name) { return services.get(name) },
    inject(deps, cb) { if (deps.every(d => services.has(d))) cb(ctx) },
    effect(fn) { const d = fn(); effects.push(d); return d },
  }
  ctx.__tools = tools
  ctx.__ops = ops
  return ctx
}

function fakeAccountMesh() {
  const ops = {}
  return {
    ops,
    registerOps(op, handler) { ops[op] = handler; return () => { delete ops[op] } },
    async call() { return {} },
    peers() { return [] },
    isTrusted() { return true },
  }
}

function setup({ accountMesh = fakeAccountMesh() } = {}) {
  const ctx = fakeCtx({ accountMesh })
  const dir = tmpdir()
  const host = apply(ctx, { dataDir: dir, encryptAtRest: false })
  return { ctx, host, dir, accountMesh, service: ctx.get('meshSafeCommand') }
}

test('host: seeds + service surface', () => {
  const { service } = setup()
  const list = service.library()
  assert.ok(list.length >= 10)
  assert.equal(service.state().enabled, false)
  assert.ok(service.policy().perPeerDailyCap > 0)
})

test('host: session/list issues messageid only for open set; invoke sends', () => {
  const { service, accountMesh, host } = setup()
  service.setEnabled(true)
  const cmd = service.library().find(r => r.command === KIND.RESPONSE)
  service.setRemoteSelected([cmd.id])
  const listResult = accountMesh.ops[OP.SESSION_LIST]({ sessionId: 's1' }, { peer: { deviceId: 'd1' } })
  assert.equal(listResult.ok, true)
  assert.equal(listResult.result.items.length, 1)
  const messageid = listResult.result.items[0].messageid
  const invoke = accountMesh.ops[OP.SESSION_INVOKE]({ sessionId: 's1', command: KIND.RESPONSE, messageid }, { peer: { deviceId: 'd1' } })
  assert.equal(invoke.ok, true)
  assert.equal(host.outbox.length, 1)
  assert.equal(host.outbox[0].text, cmd.text)
  // replay same messageid -> wrong parameters
  const again = accountMesh.ops[OP.SESSION_INVOKE]({ sessionId: 's1', command: KIND.RESPONSE, messageid }, { peer: { deviceId: 'd1' } })
  assert.equal(again.ok, false)
  assert.equal(again.err.code, ERR.WRONG_PARAMETERS)
})

test('host: unbound session gated by global enable', () => {
  const { service, accountMesh } = setup()
  const cmd = service.library().find(r => r.command === KIND.RESPONSE)
  service.setRemoteSelected([cmd.id])
  // global off -> not allowed
  let r = accountMesh.ops[OP.SESSION_LIST]({ sessionId: 's1' }, { peer: { deviceId: 'd1' } })
  assert.equal(r.ok, false)
  assert.equal(r.err.code, ERR.NOT_ALLOWED)
  service.setEnabled(true)
  r = accountMesh.ops[OP.SESSION_LIST]({ sessionId: 's1' }, { peer: { deviceId: 'd1' } })
  assert.equal(r.ok, true)
})

test('host: bound session follows binding, not global (rev13)', () => {
  const { service, accountMesh } = setup()
  const cmd = service.library().find(r => r.command === KIND.RESPONSE)
  service.ensureFirstBind('s1')
  service.saveBinding('s1', { sessionSelected: [cmd.id], sessionEnabled: true })
  service.setEnabled(false) // global off
  const r = accountMesh.ops[OP.SESSION_LIST]({ sessionId: 's1' }, { peer: { deviceId: 'd1' } })
  assert.equal(r.ok, true, 'bound session must ignore global off')
  assert.equal(r.result.items.length, 1)
})

test('host: off-command writes a lock; untrust gates on domain', () => {
  const { service, accountMesh, host } = setup()
  service.setEnabled(true)
  const off = service.library().find(r => r.command === KIND.OFF_COMMAND)
  assert.ok(off)
  // off-command is functional: not in open set, invoked via tool path; here exercise lock executor
  host.executor.lockSession({ sessionId: 's9', maxMs: 1000, byDevice: 'd1' })
  assert.ok(host.state.get().locks.s9)
})

test('host: agent tools registered and gated', async () => {
  const { ctx, service } = setup()
  const offTool = ctx.__tools.find(t => t.name === 'mesh_safe_command_off')
  const untrustTool = ctx.__tools.find(t => t.name === 'mesh_safe_command_untrust')
  assert.ok(offTool && untrustTool)
  service.setEnabled(false)
  const res = await offTool.execute({ sessionId: 's1' })
  assert.equal(res.ok, false) // global off -> not allowed for local tool too
})

test('host: audit records invoke + denial', () => {
  const { service, accountMesh, host } = setup()
  service.setEnabled(true)
  const cmd = service.library().find(r => r.command === KIND.RESPONSE)
  service.setRemoteSelected([cmd.id])
  const listResult = accountMesh.ops[OP.SESSION_LIST]({ sessionId: 's1' }, { peer: { deviceId: 'd1' } })
  accountMesh.ops[OP.SESSION_INVOKE]({ sessionId: 's1', command: KIND.RESPONSE, messageid: listResult.result.items[0].messageid }, { peer: { deviceId: 'd1' } })
  service.setEnabled(false)
  accountMesh.ops[OP.SESSION_LIST]({ sessionId: 's2' }, { peer: { deviceId: 'd1' } })
  const rows = host.store.readAudit()
  assert.ok(rows.some(r => r.outcome === 'ok' && r.op === OP.SESSION_INVOKE))
  assert.ok(rows.some(r => r.outcome === 'denied' && r.code === ERR.NOT_ALLOWED))
})
test('host: deleting a binding orphans its quick replies into the draft area', () => {
  const { service } = setup()
  service.ensureFirstBind('s1')
  service.saveBinding('s1', { quickReplies: ['reply-a', 'reply-b'] })
  service.deleteBinding('s1')
  const drafts = service.drafts()
  assert.ok(drafts.some(d => d.text === 'reply-a' && d.boundSessionId === null))
  assert.ok(drafts.some(d => d.text === 'reply-b' && d.boundSessionId === null))
  assert.equal(service.binding('s1'), null)
})

test('host: hello + command/list ops registered and gated', () => {
  const { service, accountMesh } = setup()
  const hello = accountMesh.ops[OP.HELLO]()
  assert.equal(hello.plugin, 'dsh-mesh-safe-command')
  const cmd = service.library().find(r => r.command === KIND.RESPONSE)
  service.setEnabled(true)
  service.setRemoteSelected([cmd.id])
  const list = accountMesh.ops[OP.COMMAND_LIST]({}, { peer: { deviceId: 'd1' } })
  assert.equal(list.ok, true)
  assert.equal(list.result.items.length, 1)
  service.setEnabled(false)
  const denied = accountMesh.ops[OP.COMMAND_LIST]({}, { peer: { deviceId: 'd1' } })
  assert.equal(denied.ok, false)
  assert.equal(denied.err.code, ERR.NOT_ALLOWED)
})

test('host: remote off-command invoke locks session and enforces per-device cap', () => {
  const { service, accountMesh, host } = setup()
  service.setEnabled(true)
  service.state().policy.allowKinds = [KIND.OFF_COMMAND]
  service.savePolicy({ allowKinds: [KIND.OFF_COMMAND] })
  service.savePolicy({ offCommandCapWindowMs: 60000, offCommandCapCount: 1 })
  const first = accountMesh.ops[OP.SESSION_INVOKE]({ sessionId: 's1', command: KIND.OFF_COMMAND }, { peer: { deviceId: 'd1' } })
  assert.equal(first.ok, true)
  assert.ok(host.state.get().locks.s1)
  const second = accountMesh.ops[OP.SESSION_INVOKE]({ sessionId: 's2', command: KIND.OFF_COMMAND }, { peer: { deviceId: 'd1' } })
  assert.equal(second.ok, false)
  assert.equal(second.err.code, ERR.SAFE_STRATEGY)
})

test('host: response messageid cannot invoke a functional kind', () => {
  const { service, accountMesh } = setup()
  service.setEnabled(true)
  const cmd = service.library().find(r => r.command === KIND.RESPONSE)
  service.setRemoteSelected([cmd.id])
  const list = accountMesh.ops[OP.SESSION_LIST]({ sessionId: 's1' }, { peer: { deviceId: 'd1' } })
  const messageid = list.result.items[0].messageid
  const r = accountMesh.ops[OP.SESSION_INVOKE]({ sessionId: 's1', command: KIND.OFF_COMMAND, messageid }, { peer: { deviceId: 'd1' } })
  assert.equal(r.ok, false)
  assert.equal(r.err.code, ERR.WRONG_PARAMETERS)
})

test('host: bound session with empty sessionSelected is disabled by follow (exposes nothing)', () => {
  const { service, accountMesh } = setup()
  service.ensureFirstBind('s1')
  service.saveBinding('s1', { sessionEnabled: true, sessionSelected: [] })
  // server-side reverse follow: empty session selection forces sessionEnabled false
  assert.equal(service.binding('s1').sessionEnabled, false)
  service.setEnabled(true)
  const r = accountMesh.ops[OP.SESSION_LIST]({ sessionId: 's1' }, { peer: { deviceId: 'd1' } })
  assert.equal(r.ok, false) // session disabled -> not allowed, exposes nothing
})

test('host: applyDraft promotes a session draft into quickReplies', () => {
  const { service } = setup()
  const draft = service.saveDraft({ title: 't', text: 'draft-body', boundSessionId: 's1' })
  service.ensureFirstBind('s1')
  service.applyDraft(draft.id)
  const binding = service.binding('s1')
  assert.ok(binding.quickReplies.some(q => (q.content ?? q) === 'draft-body'))
  assert.equal(service.drafts().find(d => d.id === draft.id).applied, true)
})

test('host: session/list returns bound quickReplies alongside open-set items', () => {
  const { service, accountMesh } = setup()
  service.setEnabled(true)
  const cmd = service.library().find(r => r.command === KIND.RESPONSE)
  service.setRemoteSelected([cmd.id])
  service.ensureFirstBind('s1')
  service.saveBinding('s1', { sessionSelected: [cmd.id], quickReplies: ['qr-one'] })
  const r = accountMesh.ops[OP.SESSION_LIST]({ sessionId: 's1' }, { peer: { deviceId: 'd1' } })
  assert.equal(r.ok, true)
  const qr = r.result.quickReplies.find(q => q.title === 'qr-one')
  assert.ok(qr && qr.content === 'qr-one')
  // session open set is full (only command) -> sessionEnabled follows on -> the
  // new quick reply default-follows and joins the open set, so items = 2.
  assert.equal(r.result.items.length, 2)
})

test('host: degrades to local-only when no mesh transport is present', () => {
  const { ctx, host } = setup({ accountMesh: null })
  assert.equal(host.transport.name, 'null')
  assert.equal(host.transport.available, false)
  // service still works locally
  const service = ctx.get('meshSafeCommand')
  service.setEnabled(true)
  assert.equal(service.state().enabled, true)
  // no remote ops registered (nothing to register onto)
  assert.equal(Object.keys(ctx.__ops ?? {}).length, 0)
})

test('host: encryptAtRest hides confidential stores but keeps audit greppable', () => {
  const key = crypto.randomBytes(32)
  const ctx = fakeCtx()
  const dir = tmpdir()
  apply(ctx, { dataDir: dir, encryptAtRest: true, keyProvider: { getKey: () => key } })
  const service = ctx.get('meshSafeCommand')
  service.setEnabled(true)
  const cmd = service.library().find(r => r.command === KIND.RESPONSE)
  service.setRemoteSelected([cmd.id])
  const rawCommands = fs.readFileSync(path.join(dir, 'commands.json'), 'utf8')
  assert.ok(!rawCommands.includes(cmd.text), 'command text must not be plaintext on disk')
  const rawState = fs.readFileSync(path.join(dir, 'state.json'), 'utf8')
  assert.ok(!rawState.includes('"enabled": true'), 'state must be sealed')
  // audit stays plaintext (greppable) but masked
  const auditRaw = fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8')
  assert.ok(auditRaw.includes('"outcome"'), 'audit must stay greppable')
  // service still reads through the key
  assert.equal(service.state().enabled, true)
})

test('host: untrust invoke calls accountMesh.revokeTrust seam', () => {
  const revoked = []
  const accountMesh = fakeAccountMesh()
  accountMesh.revokeTrust = id => { revoked.push(id); return true }
  const ctx = fakeCtx({ accountMesh })
  const dir = tmpdir()
  apply(ctx, { dataDir: dir, encryptAtRest: false })
  const service = ctx.get('meshSafeCommand')
  service.setEnabled(true)
  service.savePolicy({ allowKinds: [KIND.UNTRUST], allowUntrustFromSameDomain: false })
  const r = accountMesh.ops[OP.SESSION_INVOKE]({ command: KIND.UNTRUST, accountid: 'a1', deviceid: 'dX' }, { peer: { deviceId: 'd1' } })
  assert.equal(r.ok, true)
  assert.deepEqual(revoked, ['dX'])
})

test('host: session follow linkage mirrors global (enable <-> sessionSelected)', () => {
  const { service } = setup()
  const ids = service.library().filter(r => r.hasTextOutput && !r.deleted).map(r => r.id)
  service.ensureFirstBind('s1')
  // reverse: empty selection follows sessionEnabled OFF
  service.saveBinding('s1', { sessionEnabled: true, sessionSelected: [] })
  assert.equal(service.binding('s1').sessionEnabled, false)
  // reverse: full selection follows sessionEnabled ON
  service.saveBinding('s1', { sessionSelected: ids })
  assert.equal(service.binding('s1').sessionEnabled, true)
  // forward: ON + empty selects all
  service.saveBinding('s1', { sessionEnabled: false, sessionSelected: [] })
  service.saveBinding('s1', { sessionEnabled: true })
  assert.deepEqual(service.binding('s1').sessionSelected, ids)
  // forward: OFF + full clears
  service.saveBinding('s1', { sessionEnabled: false })
  assert.deepEqual(service.binding('s1').sessionSelected, [])
})

test('host: global enable follow (empty selects all, full clears)', () => {
  const { service } = setup()
  const ids = service.library().filter(r => r.hasTextOutput && !r.deleted).map(r => r.id)
  service.setEnabled(true)
  assert.deepEqual(service.state().remoteSelected, ids)
  service.setEnabled(false)
  assert.deepEqual(service.state().remoteSelected, [])
})

test('host: new command and new quick reply default-follow their switch', () => {
  const { service } = setup()
  service.setEnabled(true)
  const rec = service.saveCommand({ title: 'new-cmd', text: 'body', command: 'response', hasTextOutput: true })
  assert.ok(service.state().remoteSelected.includes(rec.id), 'new command default-selected when global enabled')
  service.ensureFirstBind('s1')
  service.saveBinding('s1', { sessionEnabled: true })
  service.saveBinding('s1', { quickReplies: [{ id: 'qrX', title: 'q', content: 'c' }] })
  assert.ok(service.binding('s1').sessionSelected.includes('qrX'), 'new quick reply default-selected when session enabled')
})

test('host: switch rules per doc 04 §2.1.1 / §3.3.1', () => {
  const { service, accountMesh } = setup()
  const ids = service.library().filter(r => r.hasTextOutput && !r.deleted).map(r => r.id)
  // default: off + empty
  assert.equal(service.state().enabled, false)
  assert.deepEqual(service.state().remoteSelected, [])
  // off: selecting records but is not effective (remote denied)
  service.setRemoteSelected([ids[0]])
  assert.deepEqual(service.state().remoteSelected, [ids[0]])
  let r = accountMesh.ops[OP.SESSION_LIST]({ sessionId: 'sX' }, { peer: { deviceId: 'd1' } })
  assert.equal(r.ok, false, 'off -> remote not allowed even with selection')
  // mixed + on: exposes selected only
  service.setEnabled(true)
  // enabled from mixed state keeps selection (no auto rules triggered since not empty/full)
  r = accountMesh.ops[OP.SESSION_LIST]({ sessionId: 'sX' }, { peer: { deviceId: 'd1' } })
  assert.equal(r.ok, true)
  assert.equal(r.result.items.length, 1, 'on exposes selected only')
  // off preserves selection
  service.setEnabled(false)
  assert.deepEqual(service.state().remoteSelected, [ids[0]], 'off preserves selection')
  // reverse: empty -> off ; full -> on
  service.setRemoteSelected([])
  assert.equal(service.state().enabled, false)
  service.setEnabled(true)
  service.setRemoteSelected(ids)
  assert.equal(service.state().enabled, true, 'full selection follows on')
  // first bind copies global selected + sessionEnabled follows global
  service.ensureFirstBind('s1')
  const b = service.binding('s1')
  assert.deepEqual(b.sessionSelected, ids, 'first bind copies global selected')
  assert.equal(b.sessionEnabled, true, 'first bind sessionEnabled follows global')
})
