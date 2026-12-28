import test from 'node:test'
import assert from 'node:assert/strict'
import { CodexAppServer } from '../src/app-server.js'
import { setup } from './helpers.js'

async function waitFor(predicate, attempts = 300) {
  for (let i = 0; i < attempts; i++) {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('waitFor timed out')
}

test('app-server performs initialize, thread/start, turn/start and maps approvals', async t => {
  const { ctx, codex, codexHome, state } = setup(t)
  const events = []
  const approvals = []
  const server = new CodexAppServer({
    ctx, codex, args: [], cwd: codexHome, env: { CODEX_HOME: codexHome },
    onEvent: event => events.push(event),
    onApproval: async (method, params) => {
      approvals.push({ method, params })
      return { decision: 'accept' }
    },
    logger: ctx.logger,
  })
  t.after(() => server.close())
  await server.start()
  const thread = await server.startThread({
    cwd: codexHome, model: 'm1', modelProvider: 'dsh_omlx', sandbox: 'read-only', approvalPolicy: 'never',
  })
  assert.equal(thread.id, 'thread-1')
  assert.equal(thread.model, 'm1')
  assert.equal(thread.modelProvider, 'dsh_omlx')
  const turn = await server.startTurn('thread-1', 'hello')
  assert.equal(turn.turn.id, 'turn-1')
  await waitFor(() => approvals.length === 1)
  assert.equal(approvals[0].method, 'item/commandExecution/requestApproval')
  assert.equal(approvals[0].params.itemId, 'item-1')
  await waitFor(() => events.some(event => event.method === 'turn/completed'))
  assert.ok(events.some(event => event.method === 'item/agentMessage/delta'))
  await waitFor(() => state().some(record => record.type === 'approval-response' && record.result?.decision === 'accept'))
  const records = state()
  const init = records.find(record => record.type === 'app-server-in' && record.message.method === 'initialize')
  assert.equal(init.message.params.clientInfo.name, 'dsh-codex-cli')
  assert.equal(init.message.params.capabilities.experimentalApi, false)
  assert.ok(records.some(record => record.type === 'app-server-in' && record.message.method === 'initialized'))
})

test('app-server declines approval requests fail-closed without an approval handler', async t => {
  const { ctx, codex, codexHome, state } = setup(t)
  const server = new CodexAppServer({
    ctx, codex, args: [], cwd: codexHome, env: { CODEX_HOME: codexHome },
    onEvent() {}, logger: ctx.logger,
  })
  t.after(() => server.close())
  await server.start()
  await server.startThread({ cwd: codexHome, model: 'm1', sandbox: 'read-only', approvalPolicy: 'on-request' })
  await server.startTurn('thread-1', 'hello')
  await waitFor(() => state().some(record => record.type === 'approval-response'))
  const response = state().find(record => record.type === 'approval-response')
  assert.deepEqual(response.result, { decision: 'decline' })
})

test('app-server interrupts a turn and reports unknown method errors', async t => {
  const { ctx, codex, codexHome, state } = setup(t)
  const events = []
  const server = new CodexAppServer({
    ctx, codex, args: [], cwd: codexHome, env: { CODEX_HOME: codexHome },
    onEvent: event => events.push(event), onApproval: async () => ({ decision: 'decline' }), logger: ctx.logger,
  })
  t.after(() => server.close())
  await server.start()
  await server.startThread({ cwd: codexHome, model: 'm1', sandbox: 'read-only', approvalPolicy: 'on-request' })
  await server.startTurn('thread-1', 'hello')
  await server.interrupt('thread-1', 'turn-1')
  await waitFor(() => events.some(event => event.method === 'turn/completed' && event.params?.turn?.status === 'interrupted'))
  await assert.rejects(server.request('does/not/exist', {}), error => error.code === -32601)
  await waitFor(() => state().some(record => record.type === 'app-server-in' && record.message.method === 'turn/interrupt'))
})

test('app-server close rejects later requests and resume/steer are supported', async t => {
  const { ctx, codex, codexHome } = setup(t)
  const server = new CodexAppServer({
    ctx, codex, args: [], cwd: codexHome, env: { CODEX_HOME: codexHome },
    onEvent() {}, onApproval: async () => ({ decision: 'accept' }), logger: ctx.logger,
  })
  await server.start()
  const resumed = await server.resumeThread('thread-9', { model: 'm2' })
  assert.equal(resumed.id, 'thread-9')
  const steer = await server.steerTurn('thread-1', 'turn-1', 'more')
  assert.deepEqual(steer, {})
  await server.close()
  await assert.rejects(server.request('thread/start', {}), { code: 'codex-app-server-closed' })
  await assert.rejects(server.startTurn('thread-1', 'x'), { code: 'codex-app-server-closed' })
})

test('app-server decodes UTF-8 split across stdout chunks', () => {
  const text = '中文验收🌞'
  let delta
  const server = new CodexAppServer({ onEvent: event => { delta = event.params.delta } })
  const bytes = Buffer.from(JSON.stringify({ method: 'item/agentMessage/delta', params: { delta: text } }) + '\n')
  const cut = bytes.indexOf('中') + 1
  server.onData(bytes.subarray(0, cut))
  server.onData(bytes.subarray(cut))
  assert.equal(delta, text)
})

test('a malformed app-server message rejects pending work and stops the child', async () => {
  for (const bad of ['null\n', '{"id":1}\n', '{\n', Buffer.from([0xff, 10])]) {
    let stopped = false
    const server = new CodexAppServer({})
    server.handle = { stdin: { write() {} }, terminate() { stopped = true } }
    const pending = server.request('initialize', {})
    server.onData(bad)
    assert.equal(stopped, true)
    await assert.rejects(pending, { code: 'codex-protocol-error' })
    assert.equal(server.pending.size, 0)
  }
})
