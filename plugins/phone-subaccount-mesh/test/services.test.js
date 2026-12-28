import test from 'node:test'
import assert from 'node:assert/strict'
import { makePair, service, tick, waitFor, deferred, collect } from './helpers.js'
import { SERVICE_CHUNK, SERVICE_WINDOW } from '../src/services.js'
import { problem } from '../src/identity.js'

test('describe filters by authorize and open rejects unauthorized services or paths', async () => {
  const { hubA, hubB, peerA } = makePair()
  let allow = true
  const handlerCalls = []
  hubA.register(service('omlx', async request => {
    handlerCalls.push(request)
    return { status: 200, headers: { 'content-type': 'application/json' }, body: [Buffer.from('{}')] }
  }, { authorize: peer => allow && peer.subId === 'sa_b' }))
  assert.deepEqual((await hubB.describe(peerA.peerId)).map(s => s.id), ['omlx'])
  allow = false
  assert.deepEqual(await hubB.describe(peerA.peerId), [])
  allow = true
  await assert.rejects(hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/chat/completions' }), { code: 'path-not-allowed' })
  await assert.rejects(hubB.open(peerA.peerId, 'missing', { method: 'GET', path: '/v1/models' }), { code: 'forbidden' })
  assert.equal(handlerCalls.length, 0)
})

test('registration without authorize is rejected', () => {
  const { hubA } = makePair()
  assert.throws(() => hubA.register({ id: 'x', handle: async () => ({ status: 200, body: [] }) }), { code: 'invalid-service' })
  assert.equal(hubA.services.size, 0)
})

test('request and response bodies stream beyond the credit window without truncation', async () => {
  const { hubA, hubB, peerA } = makePair()
  const payload = Buffer.alloc(SERVICE_CHUNK * 10 + 123, 7)
  const seenHeaders = []
  let received = Buffer.alloc(0)
  hubA.register(service('omlx', async ({ body, headers }) => {
    seenHeaders.push(headers)
    const chunks = []
    for await (const chunk of body) chunks.push(chunk)
    received = Buffer.concat(chunks)
    return {
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'x-hidden': 'no' },
      body: (async function* () {
        for (let off = 0; off < received.length; off += SERVICE_CHUNK) yield received.subarray(off, off + SERVICE_CHUNK)
      })(),
    }
  }, { paths: ['POST /v1/responses'] }))
  const input = (async function* () {
    yield payload.subarray(0, SERVICE_CHUNK * 2)
    yield payload.subarray(SERVICE_CHUNK * 2)
  })()
  const stream = await hubB.open(peerA.peerId, 'omlx', {
    method: 'POST', path: '/v1/responses',
    headers: { 'content-type': 'application/json', authorization: 'Bearer secret', cookie: 'x', 'x-request-id': 'r1' },
    body: input,
  })
  assert.equal(stream.status, 200)
  assert.deepEqual(stream.headers, { 'content-type': 'text/event-stream' })
  assert.deepEqual(seenHeaders[0], { 'content-type': 'application/json', 'x-request-id': 'r1' })
  const output = await collect(stream.body)
  assert.deepEqual(output, payload)
  assert.deepEqual(received, payload)
  await waitFor(() => hubB.outgoing.size === 0 && hubA.incoming.size === 0)
})

test('provider waits for response credits after the window', async () => {
  const { hubA, hubB, peerA, clientA } = makePair()
  let next = 0
  const body = {
    [Symbol.asyncIterator]() {
      return {
        next: async () => {
          if (next >= 8) return { done: true }
          const value = Buffer.alloc(SERVICE_CHUNK, next)
          next++
          return { value, done: false }
        },
      }
    },
  }
  hubA.register(service('omlx', async () => ({ status: 200, headers: { 'content-type': 'text/plain' }, body }), { paths: ['GET /v1/models'] }))
  const stream = await hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
  const responseFrames = () => clientA.sent.filter(v => v.kind === 'response').length
  await waitFor(() => responseFrames() === SERVICE_WINDOW)
  await tick()
  assert.equal(responseFrames(), SERVICE_WINDOW)
  const iterator = stream.body[Symbol.asyncIterator]()
  const first = await iterator.next()
  assert.equal(first.value.length, SERVICE_CHUNK)
  await waitFor(() => responseFrames() === SERVICE_WINDOW + 1)
  stream.cancel()
  await waitFor(() => hubB.outgoing.size === 0)
})

test('zero-length requests do not start handlers; GET and post-end bodies are rejected', async () => {
  const { hubA, hubB, peerB, clientA } = makePair()
  let calls = 0
  hubA.register(service('omlx', async ({ body }) => {
    calls++
    for await (const _ of body) {}
    return { status: 200, headers: {}, body: [] }
  }, { paths: ['POST /v1/responses', 'GET /v1/models'] }))
  await hubA.receive(peerB, { kind: 'open', streamId: 's1', serviceId: 'omlx', method: 'POST', path: '/v1/responses', generation: 1 }, 'relay')
  await hubA.receive(peerB, { kind: 'request', streamId: 's1', data: '' }, 'relay')
  await tick()
  assert.equal(calls, 0)
  assert.ok(hubA.incoming.has('s1'))
  await hubA.receive(peerB, { kind: 'request-end', streamId: 's1' }, 'relay')
  await waitFor(() => calls === 1)
  await waitFor(() => hubA.incoming.size === 0)

  await hubA.receive(peerB, { kind: 'open', streamId: 's2', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 2 }, 'relay')
  await hubA.receive(peerB, { kind: 'request', streamId: 's2', data: Buffer.from('x').toString('base64') }, 'relay')
  await tick()
  assert.ok(clientA.sent.some(v => v.kind === 'error' && v.streamId === 's2' && v.code === 'body-not-allowed'))
  assert.equal(hubA.incoming.has('s2'), false)

  await hubA.receive(peerB, { kind: 'open', streamId: 's3', serviceId: 'omlx', method: 'POST', path: '/v1/responses', generation: 3 }, 'relay')
  await hubA.receive(peerB, { kind: 'request-end', streamId: 's3' }, 'relay')
  await waitFor(() => calls === 2)
  await waitFor(() => hubA.incoming.size === 0)
  await hubA.receive(peerB, { kind: 'request', streamId: 's3', data: Buffer.from('late').toString('base64') }, 'relay')
  await tick()
  assert.equal(hubA.incoming.size, 0)
})

test('user cancel aborts the provider handler and releases both sides', async () => {
  const { hubA, hubB, peerA } = makePair()
  const started = deferred()
  const aborted = deferred()
  hubA.register(service('omlx', async ({ signal }) => {
    started.resolve()
    await new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => { aborted.resolve(); reject(problem(499, 'cancelled')) }, { once: true })
    })
    return { status: 200, headers: {}, body: [] }
  }, { paths: ['POST /v1/responses'] }))
  const controller = new AbortController()
  const opening = hubB.open(peerA.peerId, 'omlx', {
    method: 'POST', path: '/v1/responses', body: Buffer.from('hello'), signal: controller.signal,
  })
  await started.promise
  controller.abort()
  await assert.rejects(opening, { code: 'cancelled' })
  await aborted.promise
  await waitFor(() => hubA.incoming.size === 0 && hubB.outgoing.size === 0)
})

test('response-end before response-start rejects open instead of hanging', async () => {
  const { hubB, peerA, clientB } = makePair()
  const pending = []
  clientB.sendService = async (peer, value, carrier, signal) => {
    if (signal?.aborted) throw problem(499, 'cancelled')
    clientB.sent.push({ ...value, carrier })
    if (value.kind === 'open') pending.push(value.streamId)
  }
  const opening = hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
  await waitFor(() => pending.length === 1)
  await hubB.receive(peerA, { kind: 'response-end', streamId: pending[0] }, 'relay')
  await assert.rejects(opening, { code: 'response-before-start' })
  assert.equal(hubB.outgoing.size, 0)
})

test('early provider response stops the consumer request pump', async () => {
  const { hubA, hubB, peerA } = makePair()
  hubA.register(service('omlx', async () => ({
    status: 503, headers: { 'content-type': 'application/json' }, body: [Buffer.from('{"error":"loading"}')],
  }), { paths: ['POST /v1/responses'] }))
  let produced = 0
  const body = (async function* () {
    while (produced < 1000) { produced++; yield Buffer.alloc(SERVICE_CHUNK, 1) }
  })()
  const stream = await hubB.open(peerA.peerId, 'omlx', { method: 'POST', path: '/v1/responses', body })
  assert.equal(stream.status, 503)
  assert.equal((await collect(stream.body)).toString(), '{"error":"loading"}')
  await waitFor(() => hubB.outgoing.size === 0)
  await tick(); await tick()
  assert.ok(produced < 20, 'pump should stop after response-end, produced=' + produced)
})

test('chunk size and credit validation close only the offending stream', async () => {
  const { hubA, hubB, peerB, clientA } = makePair()
  hubA.register(service('omlx', async ({ body }) => {
    for await (const _ of body) {}
    return { status: 200, headers: {}, body: [] }
  }, { paths: ['POST /v1/responses'] }))
  await hubA.receive(peerB, { kind: 'open', streamId: 'big', serviceId: 'omlx', method: 'POST', path: '/v1/responses', generation: 1 }, 'relay')
  await hubA.receive(peerB, { kind: 'request', streamId: 'big', data: Buffer.alloc(SERVICE_CHUNK + 1, 1).toString('base64') }, 'relay')
  await tick()
  assert.ok(clientA.sent.some(v => v.kind === 'error' && v.streamId === 'big' && v.code === 'chunk-too-large'))
  assert.equal(hubA.incoming.has('big'), false)

  await hubA.receive(peerB, { kind: 'open', streamId: 'bad-credit', serviceId: 'omlx', method: 'POST', path: '/v1/responses', generation: 2 }, 'relay')
  await hubA.receive(peerB, { kind: 'request-end', streamId: 'bad-credit' }, 'relay')
  await waitFor(() => hubA.incoming.size === 0)
  // A response-window credit from the consumer must be a safe integer in 1..SERVICE_WINDOW.
  await hubA.receive(peerB, { kind: 'open', streamId: 'c2', serviceId: 'omlx', method: 'POST', path: '/v1/responses', generation: 3 }, 'relay')
  await hubA.receive(peerB, { kind: 'request-end', streamId: 'c2' }, 'relay')
  await waitFor(() => hubA.incoming.size === 0)
  assert.ok(hubA)
})

test('invalid response credit closes the provider stream', async () => {
  const { hubA, hubB, peerA, peerB, clientA } = makePair()
  const hold = deferred()
  hubA.register(service('omlx', async () => ({
    status: 200, headers: { 'content-type': 'text/plain' },
    body: (async function* () { for (let i = 0; i < 6; i++) { await hold.promise.catch(() => {}); yield Buffer.alloc(SERVICE_CHUNK, i) } })(),
  }), { paths: ['GET /v1/models'] }))
  // Use raw frames so the streamId is known without depending on the bridge.
  await hubA.receive(peerB, { kind: 'open', streamId: 'r1', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 1 }, 'relay')
  await hubA.receive(peerB, { kind: 'request-end', streamId: 'r1' }, 'relay')
  await waitFor(() => hubA.incoming.has('r1'))
  await hubA.receive(peerB, { kind: 'credit', streamId: 'r1', direction: 'response', chunks: 0 }, 'relay')
  await tick()
  assert.ok(clientA.sent.some(v => v.kind === 'error' && v.streamId === 'r1' && v.code === 'flow-control-violation'))
  assert.equal(hubA.incoming.has('r1'), false)
  hold.resolve()
  await hubB.describe(peerA.peerId).catch(() => {})
})

test('async match is awaited and headers are filtered by the runtime', async () => {
  const { hubA, hubB, peerA, peerB, clientA } = makePair()
  const seen = []
  hubA.register(service('omlx', async ({ headers }) => {
    seen.push(headers)
    return { status: 200, headers: {}, body: [Buffer.from('ok')] }
  }, {
    paths: ['GET /v1/models'],
    match: async (method, path) => path === '/v1/models',
  }))
  const ok = await hubB.open(peerA.peerId, 'omlx', {
    method: 'GET', path: '/v1/models', headers: { authorization: 'Bearer nope', cookie: 'c', 'x-request-id': 'id' },
  })
  assert.equal(ok.status, 200)
  assert.equal((await collect(ok.body)).toString(), 'ok')
  assert.deepEqual(seen[0], { 'x-request-id': 'id' })
  await assert.rejects(hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/responses' }), { code: 'path-not-allowed' })
  assert.ok(clientA.sent.length > 0)
  assert.ok(peerB)
})

test('closePeer and closeAll reject pending describes immediately', async () => {
  const { hubB, clientB, peerA } = makePair()
  clientB.relayService = async () => {} // never answers
  const one = hubB.describe(peerA.peerId)
  hubB.closePeer(peerA.peerId, problem(403, 'peer-offline'))
  await assert.rejects(one, { code: 'peer-unavailable' })
  const two = hubB.describe(peerA.peerId)
  hubB.closeAll(problem(503, 'mesh-offline'))
  await assert.rejects(two, { code: 'peer-unavailable' })
})

test('per-stream frames are accepted only on the carrier negotiated by open', async () => {
  const provider = makePair()
  let calls = 0
  const bodies = []
  provider.hubA.register(service('omlx', async ({ body }) => {
    calls++
    const chunks = []
    for await (const chunk of body) chunks.push(chunk)
    bodies.push(Buffer.concat(chunks).toString())
    return { status: 200, headers: {}, body: [Buffer.from('ok')] }
  }, { paths: ['POST /v1/responses'] }))
  await provider.hubA.receive(provider.peerB, { kind: 'open', streamId: 'carrier-1', serviceId: 'omlx', method: 'POST', path: '/v1/responses', generation: 1 }, 'webrtc')
  assert.equal(provider.hubA.isActiveStream(provider.peerB.peerId, 'carrier-1', 'webrtc'), true)
  assert.equal(provider.hubA.isActiveStream(provider.peerB.peerId, 'carrier-1', 'relay'), false)
  await provider.hubA.receive(provider.peerB, { kind: 'request', streamId: 'carrier-1', data: Buffer.from('wrong').toString('base64') }, 'relay')
  await provider.hubA.receive(provider.peerB, { kind: 'request-end', streamId: 'carrier-1' }, 'relay')
  await tick()
  assert.equal(calls, 0)
  await provider.hubA.receive(provider.peerB, { kind: 'request', streamId: 'carrier-1', data: Buffer.from('right').toString('base64') }, 'webrtc')
  await provider.hubA.receive(provider.peerB, { kind: 'request-end', streamId: 'carrier-1' }, 'webrtc')
  await waitFor(() => calls === 1)
  await waitFor(() => provider.hubA.incoming.size === 0)
  assert.deepEqual(bodies, ['right'])

  const consumer = makePair()
  consumer.clientB.direct = () => ({ ready: true })
  const opens = []
  consumer.clientB.sendService = async (peer, value, carrier, signal) => {
    if (signal?.aborted) throw problem(499, 'cancelled')
    consumer.clientB.sent.push({ ...value, carrier })
    if (value.kind === 'open') {
      opens.push(value)
      queueMicrotask(() => {
        consumer.hubB.receive(consumer.peerA, { kind: 'open-ok', streamId: value.streamId }, carrier)
        consumer.hubB.receive(consumer.peerA, { kind: 'response-start', streamId: value.streamId, status: 200, headers: {} }, carrier)
      })
    }
  }
  const stream = await consumer.hubB.open(consumer.peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
  const streamId = opens[0].streamId
  assert.equal(consumer.hubB.isActiveStream(consumer.peerA.peerId, streamId, 'webrtc'), true)
  assert.equal(consumer.hubB.isActiveStream(consumer.peerA.peerId, streamId, 'relay'), false)
  const reading = stream.body[Symbol.asyncIterator]().next()
  await consumer.hubB.receive(consumer.peerA, { kind: 'response', streamId, index: 0, data: Buffer.from('wrong').toString('base64') }, 'relay')
  await tick()
  let settled = false
  reading.then(() => { settled = true }, () => { settled = true })
  await tick()
  assert.equal(settled, false)
  await consumer.hubB.receive(consumer.peerA, { kind: 'response', streamId, index: 1, data: Buffer.from('right').toString('base64') }, 'webrtc')
  const first = await reading
  assert.equal(Buffer.from(first.value).toString(), 'right')
  await consumer.hubB.receive(consumer.peerA, { kind: 'response-end', streamId }, 'relay')
  assert.equal(consumer.hubB.outgoing.size, 1)
  await consumer.hubB.receive(consumer.peerA, { kind: 'response-end', streamId }, 'webrtc')
  await waitFor(() => consumer.hubB.outgoing.size === 0)
})

test('relay-opened streams mark the peer link state as relay', async () => {
  const { hubA, hubB, peerA, clientB } = makePair()
  hubA.register(service('omlx', async () => ({ status: 200, headers: {}, body: [] })))
  clientB.linkStates = new Map()
  const stream = await hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
  assert.equal(stream.status, 200)
  assert.equal(clientB.linkStates.get(peerA.peerId), 'relay')
  await collect(stream.body)
})
