import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { apply } from '../index.js'
import { OP, ERR, KIND } from '../src/protocol.js'
import { REMOTE_TOOL, listRemoteCommands, sendRemoteCommand } from '../src/remote-call.js'

function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'msc-remote-')) }

function fakeCtx({ accountMesh = null, phoneMeshCommands = null } = {}) {
  const services = new Map()
  const tools = []
  const pending = []
  const prompts = []
  if (accountMesh) services.set('accountMesh', accountMesh)
  if (phoneMeshCommands) services.set('phoneMeshCommands', phoneMeshCommands)
  services.set('sessionController', {
    async prompt(request, signal) {
      if (!signal || typeof signal.throwIfAborted !== 'function') {
        throw new TypeError("Cannot read properties of undefined (reading 'throwIfAborted')")
      }
      signal.throwIfAborted()
      prompts.push(request)
      return { accepted: true }
    },
  })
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

/** Query mode is the only way a caller learns a one-time id. */
async function lease(transport, title, sessionId = 's1') {
  const listed = await listRemoteCommands({ transport, peer: 'peer-1', sessionId })
  assert.equal(listed.ok, true, JSON.stringify(listed))
  return listed.items.find(it => it.title === title)
}

test('remote-call: tool is always registered and degrades without an outbound transport', async () => {
  const withPhone = fakeCtx({ phoneMeshCommands: { register() { return () => {} } } })
  apply(withPhone, { dataDir: tmpdir(), encryptAtRest: false })
  const phoneTool = withPhone.__tools.find(t => t.name === REMOTE_TOOL)
  assert.ok(phoneTool)
  const phoneResult = await phoneTool.execute({ action: 'list', peer: 'p', sessionId: 's1' })
  assert.equal(phoneResult.ok, false)
  assert.equal(phoneResult.code, 'peer-offline')

  const bare = fakeCtx()
  apply(bare, { dataDir: tmpdir(), encryptAtRest: false })
  const bareTool = bare.__tools.find(t => t.name === REMOTE_TOOL)
  assert.ok(bareTool)
  assert.equal((await bareTool.execute({ action: 'send', peer: 'p', sessionId: 's1', messageid: 'msg_x' })).code, 'peer-offline')
  // Local-only tools keep working in every degrade path.
  assert.ok(bare.__tools.some(t => t.name === 'mesh_safe_command_off'))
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

test('remote-call: list exposes titles next to their one-time ids and never sends', async () => {
  const peer = enabledPeer()
  const res = await listRemoteCommands({ transport: linkTo(peer.ops), peer: 'peer-1', sessionId: 's1' })
  assert.equal(res.ok, true)
  assert.equal(res.stage, 'list')
  const item = res.items.find(it => it.title === '给我结论')
  assert.ok(item, 'the command is listed with its title')
  assert.match(item.messageid, /^msg_/)
  assert.ok(res.items.every(it => typeof it.expiresAt === 'number'))
  assert.equal(peer.host.outbox.length, 0)
})

test('remote-call: send spends exactly the chosen id and forwards the target text', async () => {
  const peer = enabledPeer()
  const transport = linkTo(peer.ops)
  const item = await lease(transport, '给我结论')
  const res = await sendRemoteCommand({ transport, peer: 'peer-1', sessionId: 's1', messageid: item.messageid })
  assert.equal(res.ok, true)
  assert.equal(res.stage, 'send')
  assert.equal(res.sent, true)
  // The caller learns no body and no internal command id from the reply.
  assert.equal(res.commandId, undefined)
  assert.equal(JSON.stringify(res).includes(peer.cmd.text), false)
  assert.equal(peer.host.outbox.length, 1)
  assert.equal(peer.host.outbox[0].text, peer.cmd.text)

  // The id is single-use: replaying it is refused, and the caller must re-list.
  const replay = await sendRemoteCommand({ transport, peer: 'peer-1', sessionId: 's1', messageid: item.messageid })
  assert.equal(replay.ok, false)
  assert.equal(replay.code, ERR.WRONG_PARAMETERS)
  assert.equal(peer.host.outbox.length, 1)

  const fresh = await lease(transport, '给我结论')
  assert.notEqual(fresh.messageid, item.messageid)
  const again = await sendRemoteCommand({ transport, peer: 'peer-1', sessionId: 's1', messageid: fresh.messageid })
  assert.equal(again.ok, true)
  assert.equal(peer.host.outbox.length, 2)
})

test('remote-call: send takes the id only — a title on the call cannot change the text', async () => {
  const peer = enabledPeer()
  const transport = linkTo(peer.ops)
  const item = await lease(transport, '给我结论')
  const res = await sendRemoteCommand({ transport, peer: 'peer-1', sessionId: 's1', messageid: item.messageid, title: '不要结论' })
  assert.equal(res.ok, true)
  // The target resolves the id to its own stored command; the stray title is ignored.
  assert.equal(peer.host.outbox[0].text, peer.cmd.text)
  assert.notEqual(peer.host.outbox[0].text, '不要结论')
})

test('remote-call: an unknown id is refused by the target', async () => {
  const peer = enabledPeer()
  const res = await sendRemoteCommand({ transport: linkTo(peer.ops), peer: 'peer-1', sessionId: 's1', messageid: 'msg_made-up' })
  assert.equal(res.ok, false)
  assert.equal(res.stage, 'send')
  assert.equal(res.code, ERR.WRONG_PARAMETERS)
  assert.equal(peer.host.outbox.length, 0)
})

test('remote-call: a disabled peer denies at the list stage with the gate name', async () => {
  const peer = makePeer() // global enable off, session unbound
  peer.service.setRemoteSelected([peer.service.library().find(r => r.title === '给我结论').id])
  const res = await listRemoteCommands({ transport: linkTo(peer.ops), peer: 'peer-1', sessionId: 's1' })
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
  const transport = linkTo(peer.ops)
  const item = await lease(transport, '给我结论')
  const res = await sendRemoteCommand({ transport, peer: 'peer-1', sessionId: 's1', messageid: item.messageid })
  assert.equal(res.ok, true)
  assert.equal(peer.host.outbox[0].text, cmd.text)
})

test('remote-call: a peer without the plugin is reported as unknown method', async () => {
  const res = await listRemoteCommands({ transport: linkTo({}), peer: 'ghost', sessionId: 's1' })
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

test('remote-call: a send-stage denial is surfaced verbatim', async () => {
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
  const res = await sendRemoteCommand({ transport, peer: 'p', sessionId: 's1', messageid: 'msg_bogus' })
  assert.equal(res.ok, false)
  assert.equal(res.stage, 'send')
  assert.equal(res.code, ERR.WRONG_PARAMETERS)
})

test('remote-call: transport failures keep their coded error', async () => {
  const transport = {
    available: true,
    name: 'account-mesh',
    async call() { throw Object.assign(new Error('peer is offline'), { code: 'peer-offline' }) },
  }
  const res = await sendRemoteCommand({ transport, peer: 'p', sessionId: 's1', messageid: 'msg_x' })
  assert.equal(res.ok, false)
  assert.equal(res.stage, 'hello')
  assert.equal(res.code, 'peer-offline')
})

test('remote-call: arguments are validated before any network call', async () => {
  const peer = enabledPeer()
  const transport = linkTo(peer.ops)
  const noSession = await sendRemoteCommand({ transport, peer: 'p', messageid: 'msg_x' })
  assert.equal(noSession.code, 'wrong parameters')
  const noId = await sendRemoteCommand({ transport, peer: 'p', sessionId: 's1' })
  assert.equal(noId.code, 'wrong parameters')
  const noPeer = await listRemoteCommands({ transport })
  assert.equal(noPeer.code, 'wrong parameters')
  assert.equal(peer.host.outbox.length, 0)
})

test('remote-call: no transport degrades with peer-offline instead of throwing', async () => {
  const res = await sendRemoteCommand({ peer: 'p', sessionId: 's1', messageid: 'msg_x' })
  assert.equal(res.ok, false)
  assert.equal(res.stage, 'transport')
  assert.equal(res.code, 'peer-offline')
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
  const listed = await tool.execute({ action: 'list', peer: 'peer-1', sessionId: 's1' })
  assert.equal(listed.ok, true)
  const item = listed.items.find(it => it.title === '给我结论')
  const res = await tool.execute({ action: 'send', peer: 'peer-1', sessionId: 's1', messageid: item.messageid })
  assert.equal(res.ok, true)
  assert.equal(res.sent, true)
  assert.equal(peer.host.outbox.length, 1)
})
