import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { OmlxClient, OMLX_DISPATCHER_OPTIONS, resolveOmlx } from '../src/omlx.js'

async function startOmlx(t) {
  const seen = []
  const closed = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString()
    seen.push({ method: req.method, url: req.url, headers: req.headers, body })
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"status":"ok"}')
      return
    }
    if (req.url === '/v1/models') {
      if (req.headers.authorization !== 'Bearer secret') { res.writeHead(401); res.end('{}'); return }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        object: 'list',
        data: [
          { id: 'm1', model_type: 'llm', max_model_len: 32768 },
          { id: 'm2', model_type: 'vlm' },
        ],
      }))
      return
    }
    if (req.url === '/v1/models/status') {
      if (req.headers.authorization !== 'Bearer secret') { res.writeHead(401); res.end('{}'); return }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        models: [
          { id: 'm1', max_context_window: 65536, max_tokens: 8192, reasoning_levels: ['low', { effort: 'high' }, { bad: true }], is_favorite: true },
          { id: 'm2' },
        ],
      }))
      return
    }
    if (req.url === '/v1/responses' && req.method === 'POST') {
      if (req.headers.authorization !== 'Bearer secret') { res.writeHead(401); res.end('{}'); return }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-request-id': 'rid', 'x-secret': 'no' })
      if (body.includes('slow')) {
        res.write('data: one\n\n')
        await new Promise(resolve => {
          const timer = setTimeout(resolve, 5000)
          res.on('close', () => { clearTimeout(timer); resolve() })
        })
        closed.push(true)
        if (!res.destroyed) res.end('data: two\n\n')
        return
      }
      res.write('data: alpha\n\n')
      res.write('data: beta\n\n')
      res.end()
      return
    }
    const match = /^\/v1\/responses\/([\w.-]+)$/.exec(req.url)
    if (match) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id: match[1], method: req.method }))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end('{}')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { server.closeAllConnections?.(); server.close(() => resolve()) }))
  return { server, port: server.address().port, seen, closed }
}

async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

function clientFor(port, apiKey = 'secret') {
  const origin = 'http://127.0.0.1:' + port
  return new OmlxClient({ baseURL: origin + '/v1', origin, apiKey, port })
}

test('resolveOmlx reads the desktop base path/settings and rejects non-loopback hosts', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nc-omlx-settings-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ host: '127.0.0.1', port: 8123, auth: { api_key: 'k' } }))
  const resolved = await resolveOmlx({ OMLX_BASE_PATH: dir })
  assert.equal(resolved.baseURL, 'http://127.0.0.1:8123/v1')
  assert.equal(resolved.origin, 'http://127.0.0.1:8123')
  assert.equal(resolved.apiKey, 'k')
  assert.equal(resolved.port, 8123)
  const overridden = await resolveOmlx({ OMLX_BASE_PATH: dir, OMLX_PORT: '9000', OMLX_API_KEY: 'env-key' })
  assert.equal(overridden.port, 9000)
  assert.equal(overridden.apiKey, 'env-key')
  await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ host: '0.0.0.0', port: 8123 }))
  await assert.rejects(resolveOmlx({ OMLX_BASE_PATH: dir }), { code: 'omlx-non-loopback' })
  await assert.rejects(resolveOmlx({ OMLX_BASE_PATH: dir, OMLX_HOST: '127.0.0.1', OMLX_PORT: 'abc' }), { code: 'invalid-omlx-port' })
})

test('normalized model metadata is safe and marks unknown values', async t => {
  const { port, seen } = await startOmlx(t)
  const client = clientFor(port)
  const models = await client.normalizedModels()
  assert.deepEqual(models, [
    {
      id: 'm1', displayName: 'm1', contextWindow: 65536, maxOutputTokens: 8192,
      inputModalities: ['text'], reasoningLevels: ['low', 'high'], hidden: false, favorite: true,
    },
    {
      id: 'm2', displayName: 'm2', contextWindow: null, maxOutputTokens: null,
      inputModalities: ['text', 'image'], reasoningLevels: [], hidden: false, favorite: false,
    },
  ])
  assert.equal(JSON.stringify(models).includes('secret'), false)
  assert.ok(seen.every(request => request.headers.authorization === 'Bearer secret'))
})

test('handle proxies only whitelisted Responses paths and never leaks the key', async t => {
  const { port, seen } = await startOmlx(t)
  const client = clientFor(port)
  for (const [method, requestPath] of [
    ['GET', '/v1/chat/completions'], ['POST', '/v1/chat/completions'], ['GET', '/api/status'],
    ['POST', '/v1/models/m1/load'], ['GET', '/v1/models/m1/unload'], ['GET', '/v1/responses/a/b'],
  ]) {
    const result = await client.handle({ method, path: requestPath, headers: {}, signal: new AbortController().signal })
    assert.equal(result.status, 404, method + ' ' + requestPath)
    assert.equal((await collect(result.body)).toString(), '{"error":{"code":"path-not-allowed"}}')
  }
  assert.equal(seen.length, 0)

  const models = await client.handle({ method: 'GET', path: '/v1/models', headers: {}, signal: new AbortController().signal })
  assert.equal(models.status, 200)
  assert.match((await collect(models.body)).toString(), /"id":"m1"/)

  const dsh = await client.handle({ method: 'GET', path: '/dsh/models', headers: {}, signal: new AbortController().signal })
  const metadata = JSON.parse((await collect(dsh.body)).toString())
  assert.equal(metadata.models.length, 2)
  assert.equal(JSON.stringify(metadata).includes('secret'), false)

  const one = await client.handle({ method: 'GET', path: '/v1/responses/abc.def-1', headers: {}, signal: new AbortController().signal })
  assert.equal(one.status, 200)
  assert.deepEqual(JSON.parse((await collect(one.body)).toString()), { id: 'abc.def-1', method: 'GET' })
  const removed = await client.handle({ method: 'DELETE', path: '/v1/responses/abc', headers: {}, signal: new AbortController().signal })
  assert.deepEqual(JSON.parse((await collect(removed.body)).toString()), { id: 'abc', method: 'DELETE' })
})

test('handle forwards the request body unchanged and streams SSE without extra headers', async t => {
  const { port, seen } = await startOmlx(t)
  const client = clientFor(port)
  const payload = JSON.stringify({ model: 'm1', stream: true, input: 'hello' })
  const result = await client.handle({
    method: 'POST', path: '/v1/responses',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: 'Bearer peer-token' },
    body: (async function* () { yield Buffer.from(payload) })(),
    signal: new AbortController().signal,
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.headers, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-request-id': 'rid' })
  const text = (await collect(result.body)).toString()
  assert.equal(text, 'data: alpha\n\ndata: beta\n\n')
  const upstream = seen.find(request => request.url === '/v1/responses')
  assert.equal(upstream.body, payload)
  assert.equal(upstream.headers.authorization, 'Bearer secret')
  assert.equal(upstream.headers['content-type'], 'application/json')
  assert.equal(upstream.headers.accept, 'text/event-stream')
  assert.equal(Object.hasOwn(JSON.parse(upstream.body), 'max_tokens'), false)
  assert.equal(Object.hasOwn(JSON.parse(upstream.body), 'max_output_tokens'), false)
  assert.equal(upstream.headers['x-secret'] ?? null, null)
})

test('aborting the signal aborts the upstream streaming request', async t => {
  const { port, closed } = await startOmlx(t)
  const client = clientFor(port)
  const controller = new AbortController()
  const result = await client.handle({
    method: 'POST', path: '/v1/responses', headers: { 'content-type': 'application/json' },
    body: (async function* () { yield Buffer.from(JSON.stringify({ model: 'm1', input: 'slow' })) })(),
    signal: controller.signal,
  })
  assert.equal(result.status, 200)
  const iterator = result.body[Symbol.asyncIterator]()
  const first = await iterator.next()
  assert.match(Buffer.from(first.value).toString(), /data: one/)
  controller.abort()
  await assert.rejects(async () => {
    while (true) {
      const next = await iterator.next()
      if (next.done) break
    }
  })
  for (let i = 0; i < 100 && !closed.length; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(closed.length, 1)
})

test('the upstream dispatcher disables headers and body timeouts', () => {
  assert.deepEqual(OMLX_DISPATCHER_OPTIONS, { headersTimeout: 0, bodyTimeout: 0 })
})
