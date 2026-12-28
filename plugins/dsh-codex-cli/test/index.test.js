import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import { fakeRemote, setup } from './helpers.js'

async function waitFor(predicate, attempts = 400) {
  for (let i = 0; i < attempts; i++) {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('waitFor timed out')
}

function createPluginCtx(services) {
  const provided = new Map()
  const disposers = []
  const childFor = subset => ({
    ...subset,
    get: name => subset[name],
    effect(fn) { const disposer = fn(); if (typeof disposer === 'function') disposers.push(disposer); return disposer },
  })
  const ctx = {
    subprocess: services.subprocess,
    logger: { debug() {}, warn() {}, info() {} },
    provide(name, value) { provided.set(name, value) },
    effect(fn) { const disposer = fn(); if (typeof disposer === 'function') disposers.push(disposer); return disposer },
    inject(names, callback) {
      const subset = {}
      for (const name of names) {
        if (!services[name]) return
        subset[name] = services[name]
      }
      callback(childFor(subset))
    },
  }
  return {
    ctx, provided,
    dispose() { for (const disposer of disposers.splice(0).reverse()) disposer() },
  }
}

const remoteModels = [{ id: 'm1', displayName: 'M1', contextWindow: 32768, maxOutputTokens: 8192, inputModalities: ['text'], reasoningLevels: ['low'] }]

test('codexCli service reports version/models and runs remote exec tasks with the bridge token', async t => {
  const harness = setup(t)
  const remote = fakeRemote({ models: remoteModels })
  const plugin = createPluginCtx({ subprocess: harness.subprocess, remoteOmlx: remote })
  apply(plugin.ctx, { codexHome: harness.codexHome, dataDir: harness.dataDir, defaultSandbox: 'read-only' })
  t.after(() => plugin.dispose())
  const codexCli = plugin.provided.get('codexCli')
  assert.ok(codexCli)
  const status = await codexCli.status()
  assert.equal(status.codex, harness.codex)
  assert.match(status.version, /^0\.180\./)
  assert.equal(status.remote, true)
  const remoteList = await codexCli.models({ remote: true })
  assert.equal(remoteList[0].id, 'm1')
  const localList = await codexCli.models({ remote: false })
  assert.equal(localList[0].id, 'codex-default')
  assert.equal(localList[0].source, 'codex')

  const task = await codexCli.runTask({ cwd: harness.codexHome, model: 'm1', prompt: 'via plugin', provider: 'remote' })
  const events = []
  for await (const event of task.events) events.push(event)
  const outcome = await task.outcome
  assert.equal(outcome.ok, true)
  assert.ok(events.some(event => event.item?.text === 'echo:via plugin'))
  const exec = harness.state().find(record => record.type === 'exec')
  assert.equal(exec.env.DSH_OMLX_BRIDGE_TOKEN, 'bridge-secret-token')
  assert.ok(exec.args.some(value => value.startsWith('model_providers.dsh_omlx=')))
  assert.ok(exec.args.some(value => value.startsWith('model_catalog_json=')))
})

test('codexCli startThread/startTurn/cancel use the app-server front end and emit events', async t => {
  const harness = setup(t)
  const remote = fakeRemote({ models: remoteModels })
  const plugin = createPluginCtx({ subprocess: harness.subprocess, remoteOmlx: remote })
  apply(plugin.ctx, { codexHome: harness.codexHome, dataDir: harness.dataDir, defaultSandbox: 'read-only' })
  t.after(() => plugin.dispose())
  const codexCli = plugin.provided.get('codexCli')
  const events = []
  codexCli.on('event', event => events.push(event))
  let releaseApproval
  const approvalGate = new Promise(resolve => { releaseApproval = () => resolve({ decision: 'accept' }) })
  const thread = await codexCli.startThread({
    cwd: harness.codexHome, model: 'm1', provider: 'remote', approvalPolicy: 'never',
    onApproval: () => approvalGate,
  })
  assert.equal(thread.id, 'thread-1')
  assert.equal(thread.modelProvider, 'dsh_omlx')
  assert.equal(thread.approvalPolicy, 'never')
  const turn = await codexCli.startTurn(thread.id, 'hello interactive')
  assert.equal(turn.turn.id, 'turn-1')
  await waitFor(() => events.some(event => event.method === 'item/agentMessage/delta'))
  const started = harness.state().find(record => record.type === 'app-server-start')
  assert.ok(started.args.some(value => value.startsWith('model_providers.dsh_omlx=')))
  assert.ok(started.args.some(value => value.startsWith('model_catalog_json=')))
  assert.equal(started.env.DSH_OMLX_BRIDGE_TOKEN, 'bridge-secret-token')
  const cancelled = await codexCli.cancel()
  assert.deepEqual(cancelled, { ok: true, target: 'app-server' })
  await waitFor(() => harness.state().some(record => record.type === 'app-server-in' && record.message.method === 'turn/interrupt'))
  const status = await codexCli.status()
  assert.equal(status.server, true)
  assert.equal(status.threadId, 'thread-1')
  releaseApproval()
  await waitFor(async () => (await codexCli.status()).turnId === null)
})

test('codexCli clears the active turn after turn/completed so a late cancel is a no-op', async t => {
  const harness = setup(t)
  const remote = fakeRemote({ models: remoteModels })
  const plugin = createPluginCtx({ subprocess: harness.subprocess, remoteOmlx: remote })
  apply(plugin.ctx, { codexHome: harness.codexHome, dataDir: harness.dataDir, defaultSandbox: 'read-only' })
  t.after(() => plugin.dispose())
  const codexCli = plugin.provided.get('codexCli')
  const events = []
  codexCli.on('event', event => events.push(event))
  const thread = await codexCli.startThread({ cwd: harness.codexHome, model: 'm1', provider: 'remote', approvalPolicy: 'never' })
  await codexCli.startTurn(thread.id, 'hello')
  await waitFor(() => events.some(event => event.method === 'turn/completed'))
  await waitFor(async () => (await codexCli.status()).turnId === null)
  assert.deepEqual(await codexCli.cancel(), { ok: false, code: 'no-active-task' })
})

test('codexCli uses the local provider when remoteOmlx is absent', async t => {
  const harness = setup(t)
  const plugin = createPluginCtx({ subprocess: harness.subprocess })
  apply(plugin.ctx, { codexHome: harness.codexHome, dataDir: harness.dataDir })
  t.after(() => plugin.dispose())
  const codexCli = plugin.provided.get('codexCli')
  const status = await codexCli.status()
  assert.equal(status.remote, false)
  assert.equal(status.server, false)
  const thread = await codexCli.startThread({ cwd: harness.codexHome, model: 'codex-default', approvalPolicy: 'never' })
  assert.equal(thread.id, 'thread-1')
  assert.equal(thread.modelProvider, undefined)
  const started = harness.state().find(record => record.type === 'app-server-start')
  assert.equal(started.args.join(' ').includes('dsh_omlx'), false)
  assert.equal(started.env.DSH_OMLX_BRIDGE_TOKEN, null)
  const task = await codexCli.runTask({ cwd: harness.codexHome, model: 'codex-default', prompt: 'local run' })
  assert.equal(task.provider, 'local')
  for await (const _ of task.events) {}
  assert.equal((await task.outcome).ok, true)
})

test('codexCli cancel reports no active task when idle', async t => {
  const harness = setup(t)
  const plugin = createPluginCtx({ subprocess: harness.subprocess })
  apply(plugin.ctx, { codexHome: harness.codexHome, dataDir: harness.dataDir })
  t.after(() => plugin.dispose())
  const codexCli = plugin.provided.get('codexCli')
  assert.deepEqual(await codexCli.cancel(), { ok: false, code: 'no-active-task' })
  await assert.rejects(codexCli.startThread({ cwd: harness.codexHome, sandbox: 'unsafe' }), { code: 'invalid-sandbox' })
  await assert.rejects(codexCli.startTurn('thread-1', 'x'), { code: 'no-active-thread' })
})

test('terminal events sharing a turn/start chunk keep their status and clear the turn', async t => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'codex-same-chunk-'))
  t.after(() => rmSync(dataDir, { recursive: true, force: true }))
  const line = obj => Buffer.from(JSON.stringify(obj) + '\n')
  let interrupt = false
  let terminalStatus = 'completed'
  const subprocess = {
    spawn({ argv }) {
      if (argv.includes('--version')) {
        return { stdout: [Buffer.from('codex-cli 0.180.0\n')], done: Promise.resolve({ exitCode: 0 }) }
      }
      const stdout = new EventEmitter()
      const done = Promise.withResolvers()
      return {
        stdout, done: done.promise,
        stdin: {
          write(raw) {
            const message = JSON.parse(raw)
            if (!message.id) return
            if (message.method === 'turn/interrupt') interrupt = true
            const result = message.method === 'thread/start' ? { thread: { id: 'T' } }
              : message.method === 'turn/start' ? { turn: { id: 'turnA', status: 'inProgress' } } : {}
            const reply = line({ id: message.id, result })
            const end = line({ method: 'turn/completed', params: { threadId: 'T', turn: { id: 'turnA', status: terminalStatus } } })
            setImmediate(() => {
              if (message.method === 'turn/start') stdout.emit('data', Buffer.concat([reply, end]))
              else stdout.emit('data', reply)
            })
          },
        },
        terminate() { done.resolve({ exitCode: 0 }) },
      }
    },
  }
  const plugin = createPluginCtx({ subprocess })
  apply(plugin.ctx, { codexBin: 'fake', dataDir })
  t.after(() => plugin.dispose())
  const codexCli = plugin.provided.get('codexCli')
  const events = []
  codexCli.on('event', event => events.push(event))
  const statuses = []
  codexCli.on('status', event => statuses.push(event.status))
  await codexCli.startThread({ cwd: dataDir })
  for (terminalStatus of ['completed', 'failed', 'interrupted']) {
    await codexCli.startTurn('T', 'test')
    assert.equal(events.at(-1).method, 'turn/completed')
    assert.equal((await codexCli.status()).turnId, null)
    assert.deepEqual(await codexCli.cancel(), { ok: false, code: 'no-active-task' })
    assert.equal(interrupt, false)
  }
  assert.deepEqual(statuses, ['completed', 'failed', 'interrupted'])
})

test('reusing app-server for another thread does not inherit its predecessor’s approval callback', async t => {
  const harness = setup(t)
  const plugin = createPluginCtx({ subprocess: harness.subprocess })
  apply(plugin.ctx, { codexHome: harness.codexHome, dataDir: harness.dataDir })
  t.after(() => plugin.dispose())
  const cli = plugin.provided.get('codexCli')
  const input = { cwd: harness.codexHome, provider: 'local' }
  await cli.startThread({ ...input, onApproval: () => ({ decision: 'accept' }) })
  const next = await cli.startThread(input)
  await cli.startTurn(next.id, 'hello')
  const response = () => harness.state().find(record => record.type === 'approval-response')
  await waitFor(() => response())
  assert.deepEqual(response().result, { decision: 'decline' })
})

test('cancel while turn/start is pending interrupts the new turn only after its id is known', async t => {
  const harness = setup(t)
  const plugin = createPluginCtx({ subprocess: harness.subprocess })
  apply(plugin.ctx, { codexHome: harness.codexHome, dataDir: harness.dataDir })
  t.after(() => plugin.dispose())
  const cli = plugin.provided.get('codexCli')
  const gate = Promise.withResolvers()
  const thread = await cli.startThread({ cwd: harness.codexHome, onApproval: () => gate.promise })
  const start = cli.startTurn(thread.id, 'test')
  const cancel = cli.cancel()
  const reply = await start
  assert.deepEqual(await cancel, { ok: true, target: 'app-server' })
  const interrupt = () => harness.state().find(record => record.message?.method === 'turn/interrupt')
  await waitFor(interrupt)
  assert.equal(interrupt().message.params.turnId, reply.turn.id)
  gate.resolve({ decision: 'decline' })
})

test('overlapping thread starts reuse one server and unloading closes it', async t => {
  const harness = setup(t)
  const servers = []
  const subprocess = {
    ...harness.subprocess,
    spawn(spec) {
      const handle = harness.subprocess.spawn(spec)
      if (spec.argv.includes('app-server')) servers.push(handle)
      return handle
    },
  }
  const plugin = createPluginCtx({ subprocess })
  apply(plugin.ctx, { codexHome: harness.codexHome, dataDir: harness.dataDir })
  t.after(() => {
    plugin.dispose()
    for (const child of servers) child.terminate()
  })
  const cli = plugin.provided.get('codexCli')
  const input = { cwd: harness.codexHome, provider: 'local' }
  const starts = await Promise.allSettled([cli.startThread(input), cli.startThread(input)])
  assert.equal(servers.length, 1)
  assert.deepEqual(starts.map(result => result.status), ['fulfilled', 'fulfilled'])
  plugin.dispose()
  await servers[0].done
  await assert.rejects(cli.startThread(input), { code: 'codex-disposed' })
})
