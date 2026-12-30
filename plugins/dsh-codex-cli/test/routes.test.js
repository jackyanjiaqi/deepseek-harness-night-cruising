import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { createCodexCliRoutes, localOwner, sameOrigin } from '../index.js'

class FakeRes extends EventEmitter {
  constructor() {
    super()
    this.headers = {}
    this.statusCode = 200
    this.chunks = []
    this.writableEnded = false
    this.headersSent = false
    this.onWrite = null
  }
  setHeader(name, value) { this.headers[name.toLowerCase()] = value }
  writeHead(status, headers = {}) {
    this.statusCode = status
    this.headersSent = true
    for (const [name, value] of Object.entries(headers)) this.headers[name.toLowerCase()] = value
  }
  flushHeaders() { this.headersSent = true }
  write(chunk) {
    this.chunks.push(Buffer.from(chunk))
    this.onWrite?.(this.chunks.length)
    return true
  }
  end(chunk) {
    if (chunk) this.chunks.push(Buffer.from(chunk))
    this.writableEnded = true
  }
  destroy(error) { this.destroyed = true; this.destroyError = error }
  text() { return Buffer.concat(this.chunks).toString() }
}

function makeReq({ method = 'GET', url = '/codex-cli/api/state', headers = {}, remoteAddress = '127.0.0.1', body } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))])
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:3080', ...headers }
  req.socket = { remoteAddress, encrypted: false }
  return req
}

async function call(handler, options = {}) {
  const req = makeReq(options)
  const res = new FakeRes()
  const peer = Object.hasOwn(options, 'peer') ? options.peer : { principal: { kind: 'owner' } }
  await handler(req, res, peer)
  const text = res.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch {}
  return { status: res.statusCode, headers: res.headers, text, body, res }
}

function fakeCodexCli(overrides = {}) {
  const calls = []
  const service = {
    calls,
    async status() {
      return { codex: '/bin/codex', version: '0.180.0-alpha.5.1', error: null, remote: true, server: false, threadId: null, turnId: null, task: false }
    },
    async models({ remote } = {}) { return remote ? [{ id: 'm1' }] : [{ id: 'codex-default' }] },
    async runTask(input) {
      calls.push(['runTask', input])
      const events = (async function* () {
        yield { type: 'thread.started' }
        yield { type: 'item.completed', item: { type: 'agent_message', text: 'echo:' + input.prompt } }
      })()
      return {
        provider: input.provider ?? 'remote',
        events,
        cancel() { calls.push(['cancelExec']) },
        outcome: Promise.resolve({ exitCode: 0, signal: null, ok: true, code: null, sawAgentMessage: true }),
      }
    },
    async candidates() { return [] },
    selection() { return null },
    configCodex: null,
    async selectCodex(codexBin) { calls.push(['selectCodex', codexBin]); return codexBin },
    async cancel() { calls.push(['cancel']); return { ok: true, target: 'exec' } },
    async startThread(input) { calls.push(['startThread', input]); return { id: 'thread-1', ...input } },
    async startTurn(threadId, text) { calls.push(['startTurn', threadId, text]); return { turn: { id: 'turn-1' } } },
    ...overrides,
  }
  return service
}

const remoteStatus = () => ({ status: () => ({ selected: 'sa_a/devA', serviceId: 'omlx', carrier: 'direct', modelCount: 1, bridge: { baseURL: 'http://127.0.0.1:1234/v1', port: 1234 }, error: null }) })

test('codex routes require owner + same-origin and never return the bridge token', async () => {
  const codexCli = fakeCodexCli()
  const handler = createCodexCliRoutes({ codexCli, getRemote: remoteStatus })
  const state = await call(handler, { headers: { 'sec-fetch-site': 'same-origin' } })
  assert.equal(state.status, 200)
  assert.equal(state.body.ok, true)
  assert.equal(state.body.status.version, '0.180.0-alpha.5.1')
  assert.equal(state.body.remote.selected, 'sa_a/devA')
  assert.equal(state.text.includes('bridge-secret-token'), false)
  assert.equal((await call(handler, { peer: { principal: { kind: 'guest' } } })).status, 403)
  assert.equal((await call(handler, { peer: undefined })).status, 403)
  const crossSite = await call(handler, { headers: { 'sec-fetch-site': 'cross-site' } })
  assert.equal(crossSite.status, 403)
  assert.equal(crossSite.body.code, 'origin-rejected')
  const models = await call(handler, { url: '/codex-cli/api/models?remote=1' })
  assert.equal(models.status, 200)
  assert.equal(models.body.models[0].id, 'm1')
})

test('run streams NDJSON events and outcome, and state changes require local owner', async () => {
  const codexCli = fakeCodexCli()
  const handler = createCodexCliRoutes({ codexCli, getRemote: remoteStatus })
  const headers = { 'content-type': 'application/json', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' }
  const run = await call(handler, {
    method: 'POST', url: '/codex-cli/api/run', headers,
    body: { cwd: '/tmp/work', model: 'm1', prompt: 'hello', sandbox: 'read-only', provider: 'remote' },
  })
  assert.equal(run.status, 200)
  assert.match(run.headers['content-type'], /ndjson/)
  const lines = run.text.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(lines[0].type, 'event')
  assert.equal(lines[0].event.type, 'thread.started')
  assert.equal(lines[1].event.item.text, 'echo:hello')
  assert.equal(lines.at(-1).type, 'outcome')
  assert.equal(lines.at(-1).outcome.ok, true)
  assert.equal(codexCli.calls[0][0], 'runTask')
  assert.equal(codexCli.calls[0][1].prompt, 'hello')

  // Large prompts pass through without truncation or a byte cap.
  const longPrompt = 'p'.repeat(100000)
  const longRun = await call(handler, {
    method: 'POST', url: '/codex-cli/api/run', headers,
    body: { cwd: '/tmp/work', model: 'm1', prompt: longPrompt, sandbox: 'read-only' },
  })
  assert.equal(longRun.status, 200)
  assert.equal(codexCli.calls.at(-1)[1].prompt.length, longPrompt.length)

  assert.equal((await call(handler, { method: 'POST', url: '/codex-cli/api/run', headers, remoteAddress: '10.0.0.2', body: {} })).status, 403)
  assert.equal((await call(handler, { method: 'POST', url: '/codex-cli/api/run', headers: { ...headers, 'content-type': 'text/plain' }, body: {} })).status, 403)
  assert.equal((await call(handler, { method: 'POST', url: '/codex-cli/api/run', headers: { ...headers, 'sec-fetch-site': 'cross-site' }, body: {} })).status, 403)
})

test('cancel, thread start and turn start routes work through the local owner', async () => {
  const codexCli = fakeCodexCli()
  const handler = createCodexCliRoutes({ codexCli, getRemote: remoteStatus })
  const headers = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }
  const cancel = await call(handler, { method: 'POST', url: '/codex-cli/api/cancel', headers, body: {} })
  assert.equal(cancel.status, 200)
  assert.deepEqual(cancel.body.result, { ok: true, target: 'exec' })
  const thread = await call(handler, { method: 'POST', url: '/codex-cli/api/thread/start', headers, body: { cwd: '/tmp/work', model: 'm1', provider: 'remote' } })
  assert.equal(thread.status, 200)
  assert.equal(thread.body.thread.id, 'thread-1')
  assert.equal(codexCli.calls.find(call => call[0] === 'startThread')[1].approvalPolicy, 'never')
  const turn = await call(handler, { method: 'POST', url: '/codex-cli/api/turn/start', headers, body: { threadId: 'thread-1', text: 'hi' } })
  assert.equal(turn.status, 200)
  assert.equal(turn.body.turn.turn.id, 'turn-1')
  assert.equal((await call(handler, { method: 'POST', url: '/codex-cli/api/unknown', headers, body: {} })).status, 404)
  assert.equal((await call(handler, { method: 'PUT', headers })).status, 405)
  const bad = await call(handler, { method: 'POST', url: '/codex-cli/api/cancel', headers, body: '{bad' })
  assert.equal(bad.status, 400)
  assert.equal(bad.body.code, 'invalid-json')
})

test('run errors before streaming preserve status/code, and client disconnect cancels the task', async () => {
  const failing = fakeCodexCli({
    async runTask() { throw Object.assign(new Error('remote-unavailable'), { status: 503, code: 'remote-unavailable' }) },
  })
  let handler = createCodexCliRoutes({ codexCli: failing, getRemote: remoteStatus })
  const headers = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }
  const failed = await call(handler, { method: 'POST', url: '/codex-cli/api/run', headers, body: { cwd: '/tmp', prompt: 'x' } })
  assert.equal(failed.status, 503)
  assert.equal(failed.body.code, 'remote-unavailable')

  let cancelled = 0
  let release
  const gate = new Promise(resolve => { release = resolve })
  const hanging = fakeCodexCli({
    async runTask() {
      const events = (async function* () {
        yield { type: 'thread.started' }
        await gate
      })()
      return {
        provider: 'remote', events,
        cancel() { cancelled++; release() },
        outcome: gate.then(() => ({ exitCode: null, signal: 'SIGTERM', ok: false, code: 'codex-cancelled' })),
      }
    },
  })
  handler = createCodexCliRoutes({ codexCli: hanging, getRemote: remoteStatus })
  const req = makeReq({ method: 'POST', url: '/codex-cli/api/run', headers, body: { cwd: '/tmp', prompt: 'x' } })
  const res = new FakeRes()
  res.onWrite = count => { if (count === 1) queueMicrotask(() => res.emit('close')) }
  await handler(req, res, { principal: { kind: 'owner' } })
  assert.equal(cancelled, 1)
})

test('localOwner and sameOrigin match the shared owner rules', () => {
  const base = { method: 'POST', socket: { remoteAddress: '127.0.0.1', encrypted: false }, headers: { host: '127.0.0.1:3080', 'content-type': 'application/json', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' } }
  const owner = { principal: { kind: 'owner' } }
  assert.equal(localOwner(base, owner), true)
  assert.equal(localOwner(base, { principal: { kind: 'guest' } }), false)
  assert.equal(localOwner({ ...base, socket: { ...base.socket, remoteAddress: '192.168.0.2' } }, owner), false)
  assert.equal(sameOrigin({ headers: { host: '127.0.0.1:3080', origin: 'http://evil.example' }, socket: {} }), false)
})

test('a browser closing during Codex preparation aborts the pending run and cancels a late task', async () => {
  const req = makeReq({
    method: 'POST', url: '/codex-cli/api/run', headers: { 'content-type': 'application/json' },
    body: { cwd: '/tmp', prompt: 'test' },
  })
  const res = new FakeRes()
  let aborted, cancelled = 0
  const codexCli = fakeCodexCli({
    async runTask({ signal }) {
      res.emit('close')
      aborted = signal?.aborted
      return { events: [], outcome: Promise.resolve({ ok: true }), cancel() { cancelled++ } }
    },
  })
  await createCodexCliRoutes({ codexCli })(req, res, { principal: { kind: 'owner' } })
  assert.equal(aborted, true)
  assert.equal(cancelled, 1)
  assert.equal(res.headersSent, false)
  assert.equal(res.listenerCount('close'), 0)
})

test('run streams task stderr as separate NDJSON messages', async () => {
  const codexCli = fakeCodexCli({
    async runTask(input) {
      input.onStderr?.('early\n')
      const events = (async function* () {
        input.onStderr?.('late\n')
        yield { type: 'thread.started' }
      })()
      return { provider: 'local', events, cancel() {}, outcome: Promise.resolve({ ok: true }) }
    },
  })
  const handler = createCodexCliRoutes({ codexCli, getRemote: remoteStatus })
  const run = await call(handler, {
    method: 'POST', url: '/codex-cli/api/run',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' },
    body: { cwd: '/tmp', model: 'm', prompt: 'x', sandbox: 'read-only', provider: 'local' },
  })
  const lines = run.text.trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(lines.filter(line => line.type === 'stderr').map(line => line.text), ['early\n', 'late\n'])
  assert.equal(lines.at(-1).type, 'outcome')
})
