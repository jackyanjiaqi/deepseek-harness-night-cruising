import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { apply } from '../index.js'
import { OP, ERR, KIND } from '../src/protocol.js'
import { REMOTE_TOOL, invokeRemoteCommand, listRemoteCommands, pickRemoteItem } from '../src/remote-call.js'

function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'msc-remote-')) }

function fakeCtx({ accountMesh = null, phoneMeshCommands = null } = {}) {
  const services = new Map()
  const tools = []
  const pending = []
  const prompts = []
  if (accountMesh) services.set('accountMesh', accountMesh)
  if (phoneMeshCommands) services.set('phoneMeshCommands', phoneMeshCommands)
  services.set('sessionController', { async prompt(request) { prompts.push(request); return { accepted: true } } })
  services.set('tools', { register(def) { tools.push(def); return () => {} } })
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    provide(name, value) { services.set(name, value) },
    get(name) { return services.get(name) },
    inject(deps, cb) {
      if (deps.every(d => services.has(d))) return cb(ctx)
      pending.push({ deps, cb })
    },
    effect(fn) { return fn() },
  }
  // A Host row may mount its service after this plugin applied; the real
  // Cordis inject fires when that happens, so the fake must too.
  ctx.__addService = (name, value) => {
    services.set(name, value)
    for (let i = pending.length - 1; i >= 0; i -= 1) {
      const entry = pending[i]
      if (!entry.deps.every(d => services.has(d))) continue
      pending.splice(i, 1)
      entry.cb(ctx)
    }
  }
  ctx.__tools = tools
  ctx.__prompts = prompts
  return ctx
}

function fakeAccountMesh() {
  const ops = {}
  return {
    ops,
    registerOps(op, handler) { ops[op] = handler; return () => { delete ops[op] } },
    async call() { throw new Error('caller side is not exercised through this fake') },
    peers() { return [] },
    isTrusted() { return true },
  }
}

/** A real served host, so the caller talks to the actual ops + gates. */
function makePeer() {
  const accountMesh = fakeAccountMesh()
  const ctx = fakeCtx({ accountMesh })
  const host = apply(ctx, { dataDir: tmpdir(), encryptAtRest: false })
  return { ctx, host, ops: accountMesh.ops, service: ctx.get('meshSafeCommand') }
}

/**
 * account-mesh resolves `call()` with the peer handler's return value (the rpc
 * envelope is unwrapped in PendingCalls.settle). Mirror that exactly: an op the
 * peer does not serve rejects with bad-request, a served op resolves verbatim.
 */
function linkTo(ops) {
  return {
    available: true,
    name: 'account-mesh',
    async call(peer, op, params) {
      const handler = ops[op]
      if (!handler) throw Object.assign(new Error(`unknown or unsupported operation: ${op}`), { code: 'bad-request' })
      return handler(params ?? {}, { peer: { deviceId: 'caller' } })
    },
  }
}

function enabledPeer(title = '给我结论') {
  const peer = makePeer()
  peer.service.setEnabled(true)
  const cmd = peer.service.library().find(r => r.title === title)
  peer.service.setRemoteSelected([cmd.id])
  return { ...peer, cmd }
}

test('remote-call: tool is always registered and degrades without an outbound transport', async () => {
  const withPhone = fakeCtx({ phoneMeshCommands: { register() { return () => {} } } })
  apply(withPhone, { dataDir: tmpdir(), encryptAtRest: false })
  const phoneTool = withPhone.__tools.find(t => t.name === REMOTE_TOOL)
  assert.ok(phoneTool)
  const phoneResult = await phoneTool.execute({ peer: 'p', sessionId: 's1', title: '给我结论' })
  assert.equal(phoneResult.ok, false)
  assert.equal(phoneResult.code, 'peer-offline')

  const bare = fakeCtx()
  apply(bare, { dataDir: tmpdir(), encryptAtRest: false })
  const bareTool = bare.__tools.find(t => t.name === REMOTE_TOOL)
  assert.ok(bareTool)
  assert.equal((await bareTool.execute({ peer: 'p', sessionId: 's1', title: '给我结论' })).code, 'peer-offline')
  // Local-only tools keep working in every degrade path.
  assert.ok(bare.__tools.some(t => t.name === 'mesh_safe_command_off'))
})

test('remote-call: a late-mounted account-mesh seam is adopted (row order is not guaranteed)', async () => {
  const ctx = fakeCtx() // apply happens before the mesh row is mounted
  const host = apply(ctx, { dataDir: tmpdir(), encryptAtRest: false })
  assert.ok(ctx.__tools.some(t => t.name === REMOTE_TOOL))
  assert.equal(host.transport.name, 'null')

  const peer = enabledPeer()
  const late = {
    ops: {},
    registerOps(op, handler) { late.ops[op] = handler; return () => { delete late.ops[op] } },
    async call(_peer, op, params) {
      const handler = peer.ops[op]
      if (!handler) throw Object.assign(new Error(`unknown or unsupported operation: ${op}`), { code: 'bad-request' })
      return handler(params ?? {}, { peer: { deviceId: 'caller' } })
    },
    peers() { return [] },
    isTrusted() { return true },
  }
  ctx.__addService('accountMesh', late)

  assert.ok(late.ops[OP.HELLO], 'ops are mounted once the seam appears')
  const tool = ctx.__tools.find(t => t.name === REMOTE_TOOL)
  const res = await tool.execute({ peer: 'peer-1', sessionId: 's1', title: '给我结论' })
  assert.equal(res.ok, true)
  assert.equal(res.sent, true)
  assert.equal(peer.host.outbox.length, 1)
})

test('remote-call: every agent tool follows the Host contract (parameters + output)', () => {
  const ctx = fakeCtx({ accountMesh: fakeAccountMesh() })
  apply(ctx, { dataDir: tmpdir(), encryptAtRest: false })
  const names = ctx.__tools.map(t => t.name).sort()
  assert.deepEqual(names, ['mesh_safe_command_off', REMOTE_TOOL, 'mesh_safe_command_untrust'].sort())
  for (const tool of ctx.__tools) {
    assert.equal(tool.parameters?.type, 'object', `${tool.name} parameters must be a JSON Schema object`)
    assert.equal(tool.parameters.additionalProperties, false)
    assert.ok(Array.isArray(tool.parameters.required), `${tool.name} declares required args`)
    assert.equal(typeof tool.output?.render, 'function', `${tool.name} has an output renderer`)
    const blocks = tool.output.render({}, { ok: true })
    assert.equal(blocks[0].type, 'text')
    assert.match(blocks[0].text, /"ok": true/)
  }
})

test('remote-call: invoke leases a code and sends the command exactly once per call', async () => {
  const peer = enabledPeer()
  const transport = linkTo(peer.ops)
  const result = await invokeRemoteCommand({ transport, peer: 'peer-1', sessionId: 's1', title: '给我结论' })
  assert.equal(result.ok, true)
  assert.equal(result.stage, 'invoke')
  assert.equal(result.sent, true)
  assert.equal(result.commandId, peer.cmd.id)
  assert.equal(peer.host.outbox.length, 1)
  assert.equal(peer.host.outbox[0].text, peer.cmd.text)

  // A second call leases a fresh code: it is a legitimate second send, not a replay.
  const again = await invokeRemoteCommand({ transport, peer: 'peer-1', sessionId: 's1', title: '给我结论' })
  assert.equal(again.ok, true)
  assert.equal(peer.host.outbox.length, 2)
})

test('remote-call: list returns the peer open set and never invokes', async () => {
  const peer = enabledPeer()
  const res = await listRemoteCommands({ transport: linkTo(peer.ops), peer: 'peer-1', sessionId: 's1' })
  assert.equal(res.ok, true)
  assert.equal(res.stage, 'list')
  assert.ok(res.items.some(it => it.title === '给我结论'))
  assert.ok(res.items.every(it => typeof it.expiresAt === 'number'))
  assert.equal(peer.host.outbox.length, 0)
})

test('remote-call: unknown title reports candidates without calling invoke', async () => {
  const peer = enabledPeer()
  const res = await invokeRemoteCommand({ transport: linkTo(peer.ops), peer: 'peer-1', sessionId: 's1', title: '不存在的指令' })
  assert.equal(res.ok, false)
  assert.equal(res.code, 'no-match')
  assert.ok(res.candidates.includes('给我结论'))
  assert.equal(peer.host.outbox.length, 0)
})

test('remote-call: duplicate titles are refused instead of guessed', async () => {
  const peer = enabledPeer()
  peer.service.saveCommand({ title: '给我结论', text: '再给一次结论', command: 'response', hasTextOutput: true })
  const res = await invokeRemoteCommand({ transport: linkTo(peer.ops), peer: 'peer-1', sessionId: 's1', title: '给我结论' })
  assert.equal(res.ok, false)
  assert.equal(res.code, 'ambiguous')
  assert.equal(peer.host.outbox.length, 0)
})

test('remote-call: a disabled peer denies at the list stage with the gate name', async () => {
  const peer = makePeer() // global enable off, session unbound
  peer.service.setRemoteSelected([peer.service.library().find(r => r.title === '给我结论').id])
  const res = await invokeRemoteCommand({ transport: linkTo(peer.ops), peer: 'peer-1', sessionId: 's1', title: '给我结论' })
  assert.equal(res.ok, false)
  assert.equal(res.stage, 'list')
  assert.equal(res.code, ERR.NOT_ALLOWED)
  assert.equal(res.message, 'global')
  assert.equal(peer.host.outbox.length, 0)
})

test('remote-call: a bound session works while the global switch stays off (rev13)', async () => {
  const peer = makePeer()
  const cmd = peer.service.library().find(r => r.title === '给我结论')
  peer.service.ensureFirstBind('s1')
  peer.service.saveBinding('s1', {
    sessionSelected: [cmd.id],
    sessionEnabled: true,
    sessionEnabledFollowsGlobal: false,
    disable: 'inherit',
  })
  const res = await invokeRemoteCommand({ transport: linkTo(peer.ops), peer: 'peer-1', sessionId: 's1', title: '给我结论' })
  assert.equal(res.ok, true)
  assert.equal(res.sent, true)
  assert.equal(peer.host.outbox[0].text, cmd.text)
})

test('remote-call: a peer without the plugin is reported as unknown method', async () => {
  const res = await invokeRemoteCommand({ transport: linkTo({}), peer: 'ghost', sessionId: 's1', title: '给我结论' })
  assert.equal(res.ok, false)
  assert.equal(res.stage, 'hello')
  assert.equal(res.code, 'unknown method')
})

test('remote-call: hello without the messageid cap is refused in strict mode', async () => {
  const transport = {
    available: true,
    name: 'account-mesh',
    async call(peer, op) {
      if (op === OP.HELLO) return { plugin: 'dsh-mesh-safe-command', version: '0.0.0', caps: [] }
      throw new Error(`unexpected op ${op}`)
    },
  }
  const res = await listRemoteCommands({ transport, peer: 'p' })
  assert.equal(res.ok, false)
  assert.equal(res.stage, 'hello')
  assert.equal(res.code, 'not-allowed')
})

test('remote-call: an invoke-stage denial is surfaced verbatim', async () => {
  const transport = {
    available: true,
    name: 'account-mesh',
    async call(peer, op) {
      if (op === OP.HELLO) return { plugin: 'dsh-mesh-safe-command', version: '0.0.0', caps: ['messageid'] }
      if (op === OP.SESSION_LIST) {
        return { ok: true, result: { items: [{ messageid: 'msg_bogus', command: KIND.RESPONSE, title: '给我结论', expiresAt: Date.now() + 1000 }] } }
      }
      if (op === OP.SESSION_INVOKE) return { ok: false, err: { code: ERR.WRONG_PARAMETERS, message: 'missing' } }
      throw new Error(`unexpected op ${op}`)
    },
  }
  const res = await invokeRemoteCommand({ transport, peer: 'p', sessionId: 's1', title: '给我结论' })
  assert.equal(res.ok, false)
  assert.equal(res.stage, 'invoke')
  assert.equal(res.code, ERR.WRONG_PARAMETERS)
})

test('remote-call: transport failures keep their coded error', async () => {
  const transport = {
    available: true,
    name: 'account-mesh',
    async call() { throw Object.assign(new Error('peer is offline'), { code: 'peer-offline' }) },
  }
  const res = await invokeRemoteCommand({ transport, peer: 'p', sessionId: 's1', title: '给我结论' })
  assert.equal(res.ok, false)
  assert.equal(res.stage, 'hello')
  assert.equal(res.code, 'peer-offline')
})

test('remote-call: arguments are validated before any network call', async () => {
  const peer = enabledPeer()
  const transport = linkTo(peer.ops)
  const noSession = await invokeRemoteCommand({ transport, peer: 'p', title: '给我结论' })
  assert.equal(noSession.code, 'wrong parameters')
  const noChoice = await invokeRemoteCommand({ transport, peer: 'p', sessionId: 's1' })
  assert.equal(noChoice.code, 'wrong parameters')
  const noPeer = await listRemoteCommands({ transport })
  assert.equal(noPeer.code, 'wrong parameters')
  assert.equal(peer.host.outbox.length, 0)
})

test('remote-call: no transport degrades with peer-offline instead of throwing', async () => {
  const res = await invokeRemoteCommand({ peer: 'p', sessionId: 's1', title: '给我结论' })
  assert.equal(res.ok, false)
  assert.equal(res.stage, 'transport')
  assert.equal(res.code, 'peer-offline')
})

test('remote-call: pickRemoteItem matches exactly, by unique substring, and by index', () => {
  const items = [
    { messageid: 'a', title: '给我结论' },
    { messageid: 'b', title: '继续' },
  ]
  assert.equal(pickRemoteItem(items, { title: '给我结论' }).item.messageid, 'a')
  assert.equal(pickRemoteItem(items, { title: '结论' }).item.messageid, 'a')
  assert.equal(pickRemoteItem(items, { index: 2 }).item.messageid, 'b')
  assert.equal(pickRemoteItem(items, { index: 3 }).code, 'no-match')
  assert.equal(pickRemoteItem(items, { title: '没有' }).code, 'no-match')
  assert.equal(pickRemoteItem(items, {}).code, 'wrong parameters')
})
