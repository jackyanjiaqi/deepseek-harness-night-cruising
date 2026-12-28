import test from 'node:test'
import assert from 'node:assert/strict'
import { ResponsesBridge } from '../src/bridge.js'

function fakePhone({ status = 200, headers = { 'content-type': 'text/event-stream' }, chunks = ['data: a\n\n'], hang = false, fail = null } = {}) {
  const calls = []
  let cancelled = 0
  let aborted = false
  return {
    calls,
    get cancelled() { return cancelled },
    get aborted() { return aborted },
    async open(peerId, serviceId, request) {
      let body = ''
      if (request.body) for await (const chunk of request.body) body += Buffer.from(chunk).toString()
      calls.push({ peerId, serviceId, request: { ...request, body } })
      if (fail) throw fail
      let release
      const gate = new Promise(resolve => { release = resolve })
      request.signal?.addEventListener('abort', () => { aborted = true; release() })
      const stream = {
        status, headers,
        body: (async function* () {
          for (const chunk of chunks) yield Buffer.from(chunk)
          if (hang) await gate
        })(),
        cancel() { cancelled++; release() },
      }
      return stream
    },
  }
}

test('bridge rejects missing, wrong and malformed Authorization with 401', async t => {
  const phone = fakePhone()
  const bridge = new ResponsesBridge({ phone, peerId: 'sa_a/devA', logger: { warn() {} } })
  const { baseURL, token } = await bridge.start()
  t.after(() => bridge.stop())
  assert.equal((await fetch(baseURL + '/models')).status, 401)
  assert.equal((await fetch(baseURL + '/models', { headers: { authorization: 'Bearer wrong' } })).status, 401)
  // A raw non-ASCII header value must not throw RangeError out of the handler.
  const raw = await new Promise((resolve, reject) => {
    import('node:http').then(({ request }) => {
      const url = new URL(baseURL + '/models')
      const req = request({ host: url.hostname, port: url.port, path: url.pathname, headers: { authorization: 'Bearer ' + '\u00e9'.repeat(43) } }, res => {
        res.resume(); res.on('end', () => resolve(res.statusCode))
      })
      req.on('error', reject); req.end()
    })
  })
  assert.equal(raw, 401)
  assert.equal((await fetch(baseURL + '/health', { headers: { authorization: 'Bearer ' + token } })).status, 200)
})

test('bridge exposes only the Responses API and /health', async t => {
  const phone = fakePhone()
  const bridge = new ResponsesBridge({ phone, peerId: 'sa_a/devA' })
  const { baseURL, token } = await bridge.start()
  t.after(() => bridge.stop())
  const auth = { authorization: 'Bearer ' + token }
  assert.equal((await fetch(baseURL + '/chat/completions', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{}' })).status, 404)
  assert.equal((await fetch(baseURL + '/completions', { headers: auth })).status, 404)
  assert.equal((await fetch(baseURL + '/v1/chat/completions', { headers: auth })).status, 404)
  assert.equal((await fetch(baseURL + '/models', { headers: auth })).status, 200)
  assert.equal(phone.calls.length, 1)
  assert.equal(phone.calls[0].serviceId, 'omlx')
  assert.equal(phone.calls[0].request.method, 'GET')
  assert.equal(phone.calls[0].request.path, '/v1/models')
  const health = await fetch(baseURL + '/health', { headers: auth })
  assert.equal(health.status, 200)
  const healthBody = await health.json()
  assert.equal(healthBody.ok, true)
  assert.equal(JSON.stringify(healthBody).includes(token), false)
})

test('bridge forwards the request body unchanged, filters headers and streams SSE', async t => {
  const phone = fakePhone({ chunks: ['data: alpha\n\n', 'data: beta\n\n'] })
  const bridge = new ResponsesBridge({ phone, peerId: 'sa_a/devA' })
  const { baseURL, token } = await bridge.start()
  t.after(() => bridge.stop())
  const payload = JSON.stringify({ model: 'm1', stream: true, input: 'hello' })
  const response = await fetch(baseURL + '/responses', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'text/event-stream',
      'x-request-id': 'rid', cookie: 'secret-cookie', 'x-secret': 'no',
    },
    body: payload,
  })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'text/event-stream')
  assert.equal(response.headers.get('x-secret'), null)
  assert.equal(await response.text(), 'data: alpha\n\ndata: beta\n\n')
  const call = phone.calls[0]
  assert.equal(call.request.method, 'POST')
  assert.equal(call.request.path, '/v1/responses')
  assert.equal(call.request.body, payload)
  assert.equal(Object.hasOwn(JSON.parse(call.request.body), 'max_tokens'), false)
  assert.equal(Object.hasOwn(JSON.parse(call.request.body), 'max_output_tokens'), false)
  assert.equal(call.request.headers.authorization, undefined)
  assert.equal(call.request.headers.cookie, undefined)
  assert.equal(call.request.headers['content-type'], 'application/json')
  assert.equal(call.request.headers.accept, 'text/event-stream')
  assert.equal(call.request.headers['x-request-id'], 'rid')
})

test('bridge exposes response start errors with the real status and code', async t => {
  const phone = fakePhone({ fail: Object.assign(new Error('omlx-unavailable'), { status: 503, code: 'omlx-unavailable' }) })
  const bridge = new ResponsesBridge({ phone, peerId: 'sa_a/devA' })
  const { baseURL, token } = await bridge.start()
  t.after(() => bridge.stop())
  const response = await fetch(baseURL + '/responses', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: '{"stream":true}',
  })
  assert.equal(response.status, 503)
  assert.equal((await response.json()).error.code, 'omlx-unavailable')
})

test('client disconnect aborts the remote stream', async t => {
  const phone = fakePhone({ chunks: ['data: first\n\n'], hang: true })
  const bridge = new ResponsesBridge({ phone, peerId: 'sa_a/devA' })
  const { baseURL, token } = await bridge.start()
  t.after(() => bridge.stop())
  const controller = new AbortController()
  const response = await fetch(baseURL + '/responses', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: '{"stream":true}', signal: controller.signal,
  })
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  const first = await reader.read()
  assert.match(Buffer.from(first.value).toString(), /data: first/)
  controller.abort()
  for (let i = 0; i < 100 && !phone.aborted && phone.cancelled === 0; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(phone.aborted || phone.cancelled > 0, true)
  assert.equal(bridge.active.size, 0)
})

test('bridge disables Node request/header timeouts and only binds loopback', async t => {
  const bridge = new ResponsesBridge({ phone: fakePhone(), peerId: 'sa_a/devA' })
  assert.equal(bridge.server.requestTimeout, 0)
  assert.equal(bridge.server.headersTimeout, 0)
  assert.equal(bridge.server.timeout, 0)
  const { baseURL } = await bridge.start()
  t.after(() => bridge.stop())
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+\/v1$/)
  assert.equal(bridge.server.address().address, '127.0.0.1')
})
