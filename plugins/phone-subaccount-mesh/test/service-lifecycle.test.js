import test from 'node:test'
import assert from 'node:assert/strict'
import { makePair, service, tick, waitFor, deferred, collect } from './helpers.js'
import { problem } from '../src/identity.js'

test('same-id replacement installs a fresh registration; the old disposer cannot affect it', async () => {
  const { hubA, hubB, peerA, peerB, clientA } = makePair()
  const started = deferred()
  const hold = deferred()
  let oldAborted = false
  const oldService = service('omlx', async ({ signal }) => {
    started.resolve()
    await new Promise(resolve => {
      signal.addEventListener('abort', () => { oldAborted = true; resolve() }, { once: true })
      hold.promise.then(resolve)
    })
    return { status: 200, headers: {}, body: [] }
  })
  const disposeOld = hubA.register(oldService)
  await hubA.receive(peerB, { kind: 'open', streamId: 'old-1', serviceId: 'omlx', method: 'POST', path: '/v1/responses', generation: 1 }, 'relay')
  await hubA.receive(peerB, { kind: 'request-end', streamId: 'old-1' }, 'relay')
  await started.promise
  assert.ok(hubA.incoming.has('old-1'))
  const oldRegistration = hubA.serviceRegistrations.get('omlx')
  const newCalls = []
  const newService = service('omlx', async () => {
    newCalls.push('new')
    return { status: 200, headers: { 'content-type': 'text/plain' }, body: [Buffer.from('new')] }
  })
  hubA.register(newService)
  await tick()
  assert.equal(hubA.incoming.has('old-1'), false)
  assert.equal(oldAborted, true)
  const newRegistration = hubA.serviceRegistrations.get('omlx')
  assert.notEqual(newRegistration, oldRegistration)
  assert.equal(newRegistration.epoch, 0)
  assert.ok(clientA.sent.some(v => v.kind === 'close-all' && v.serviceId === 'omlx'))
  const epochBefore = newRegistration.epoch
  disposeOld()
  assert.equal(hubA.serviceRegistrations.get('omlx'), newRegistration)
  assert.equal(newRegistration.epoch, epochBefore)
  assert.equal(hubA.services.get('omlx'), newService)
  const stream = await hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
  assert.equal(stream.status, 200)
  assert.equal((await collect(stream.body)).toString(), 'new')
  assert.deepEqual(newCalls, ['new'])
  hold.resolve()
})

test('open waiting for authorization is rejected when its service is replaced', async () => {
  const { hubA, hubB, peerA, peerB } = makePair()
  const gate = deferred()
  let oldHandlerCalls = 0
  let calls = 0
  const oldService = service('omlx', async () => {
    oldHandlerCalls++
    return { status: 200, headers: {}, body: [] }
  }, { authorize: () => { calls++; return calls === 1 ? gate.promise : true } })
  hubA.register(oldService)
  const opening = hubB.open(peerA.peerId, 'omlx', { method: 'POST', path: '/v1/responses', body: Buffer.from('x') })
  await waitFor(() => calls === 1)
  const newService = service('omlx', async () => ({ status: 200, headers: {}, body: [Buffer.from('new')] }))
  hubA.register(newService)
  gate.resolve(true)
  await assert.rejects(opening, error => ['service-unavailable', 'policy-changed', 'forbidden'].includes(error.code))
  assert.equal(hubA.incoming.size, 0)
  assert.equal(oldHandlerCalls, 0)
  assert.ok(peerB)
})

test('open rechecks authorize after async match before creating a stream', async () => {
  const { hubA, hubB, peerA } = makePair()
  let allow = true
  let handlerCalls = 0
  hubA.register(service('omlx', async () => {
    handlerCalls++
    return { status: 200, headers: {}, body: [] }
  }, { authorize: () => allow, match: async () => { allow = false; return true } }))
  await assert.rejects(hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' }), { code: 'forbidden' })
  assert.equal(handlerCalls, 0)
  assert.equal(hubA.incoming.size, 0)
})

test('describe retries after a policy epoch change and omits the revoked service', async () => {
  const { hubA, hubB, peerA } = makePair()
  const gate = deferred()
  let allow = true
  let calls = 0
  hubA.register(service('omlx', async () => ({ status: 200, headers: {}, body: [] }), {
    authorize: () => { calls++; return calls === 1 ? gate.promise : allow },
  }))
  const describing = hubB.describe(peerA.peerId)
  await waitFor(() => calls === 1)
  allow = false
  hubA.closeService('omlx', problem(403, 'sharing-disabled'), true, 'incoming')
  gate.resolve(true)
  assert.deepEqual(await describing, [])
})

test('runHandler rechecks authorization and never starts the handler after revocation', async () => {
  const { hubA, peerB, clientA } = makePair()
  let allow = true
  let handlerCalls = 0
  hubA.register(service('omlx', async () => {
    handlerCalls++
    return { status: 200, headers: {}, body: [] }
  }, { authorize: () => allow }))
  await hubA.receive(peerB, { kind: 'open', streamId: 'h1', serviceId: 'omlx', method: 'POST', path: '/v1/responses', generation: 1 }, 'relay')
  assert.ok(hubA.incoming.has('h1'))
  allow = false
  await hubA.receive(peerB, { kind: 'request-end', streamId: 'h1' }, 'relay')
  await tick()
  assert.equal(handlerCalls, 0)
  assert.ok(clientA.sent.some(v => v.kind === 'error' && v.streamId === 'h1' && v.code === 'peer-not-authorized'))
  await waitFor(() => hubA.incoming.size === 0)
})

test('closing the carrier while runHandler waits for authorization prevents handler start', async () => {
  const { hubA, peerB, clientA } = makePair()
  const gate = deferred()
  let handlerCalls = 0
  hubA.register(service('omlx', async () => {
    handlerCalls++
    return { status: 200, headers: {}, body: [] }
  }))
  const original = clientA.permitted.bind(clientA)
  let permittedCalls = 0
  clientA.permitted = async peerId => {
    permittedCalls++
    if (permittedCalls === 2) await gate.promise
    return await original(peerId)
  }
  await hubA.receive(peerB, { kind: 'open', streamId: 'h2', serviceId: 'omlx', method: 'POST', path: '/v1/responses', generation: 1 }, 'relay')
  await hubA.receive(peerB, { kind: 'request-end', streamId: 'h2' }, 'relay')
  await waitFor(() => permittedCalls === 2)
  hubA.closeCarrier(peerB.peerId, 'relay')
  gate.resolve()
  await tick(); await tick()
  assert.equal(handlerCalls, 0)
  assert.equal(hubA.incoming.size, 0)
})

test('closeService outgoing leaves local incoming handlers, opens and describe untouched', async () => {
  const { hubA, hubB, peerA, peerB, clientA } = makePair()
  const abortedA = deferred()
  const hold = deferred()
  const serviceA = service('omlx', async ({ signal }) => {
    signal.addEventListener('abort', () => abortedA.resolve(), { once: true })
    await hold.promise
    return { status: 200, headers: {}, body: [] }
  })
  const serviceB = service('omlx', async ({ signal }) => ({
    status: 200,
    headers: { 'content-type': 'text/plain' },
    body: (async function* () {
      await new Promise(resolve => {
        hold.promise.then(resolve)
        signal.addEventListener('abort', resolve, { once: true })
      })
      yield Buffer.from('ok')
    })(),
  }))
  hubA.register(serviceA)
  hubB.register(serviceB)
  await hubA.receive(peerB, { kind: 'open', streamId: 'in-1', serviceId: 'omlx', method: 'POST', path: '/v1/responses', generation: 1 }, 'relay')
  await hubA.receive(peerB, { kind: 'request-end', streamId: 'in-1' }, 'relay')
  await waitFor(() => hubA.incoming.has('in-1'))
  const outgoing = await hubA.open(peerB.peerId, 'omlx', { method: 'POST', path: '/v1/responses', body: Buffer.from('q') })
  assert.equal(outgoing.status, 200)
  assert.equal(hubA.outgoing.size, 1)
  const registration = hubA.serviceRegistrations.get('omlx')
  const epochBefore = registration.epoch
  hubA.closeService('omlx', problem(403, 'revoked'), true, 'outgoing')
  await tick()
  assert.equal(registration.epoch, epochBefore)
  assert.equal(hubA.incoming.has('in-1'), true)
  assert.equal(hubA.outgoing.size, 0)
  assert.ok(clientA.sent.some(v => v.kind === 'cancel-all' && v.serviceId === 'omlx'))
  assert.deepEqual((await hubB.describe(peerA.peerId)).map(s => s.id), ['omlx'])
  hubA.closeService('omlx', problem(403, 'revoked'), true, 'incoming')
  await tick()
  assert.equal(registration.epoch, epochBefore + 1)
  assert.equal(hubA.incoming.size, 0)
  await abortedA.promise
  hold.resolve()
})

test('closePeer, closeCarrier and closeService isolate other scopes', async () => {
  // Peer isolation: closing peer B must not fail peer C's in-flight open.
  {
    const { hubA, peerB, clientA } = makePair()
    const peerC = { peerId: 'sa_c/devC', subId: 'sa_c', challenge: 'chalC', webRTC: true }
    clientA.peers.set(peerC.peerId, peerC)
    clientA.peerCache.set(peerC.peerId, peerC)
    const gate = deferred()
    let calls = 0
    hubA.register(service('omlx', async () => ({ status: 200, headers: {}, body: [] }), {
      authorize: () => { calls++; return calls === 1 ? gate.promise : true },
    }))
    const opening = hubA.receive(peerC, { kind: 'open', streamId: 'c1', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 1 }, 'relay')
    await waitFor(() => calls === 1)
    hubA.closePeer(peerB.peerId, problem(403, 'peer-offline'))
    gate.resolve(true)
    await opening
    await waitFor(() => hubA.incoming.has('c1'))
    assert.equal(hubA.incoming.get('c1').peer.peerId, peerC.peerId)
    hubA.closeAll()
    await waitFor(() => hubA.incoming.size === 0)
  }
  // Service isolation: closing service A must not fail service B's in-flight open.
  {
    const { hubA, peerB } = makePair()
    const gate = deferred()
    let calls = 0
    hubA.register(service('other', async () => ({ status: 200, headers: {}, body: [] })))
    hubA.register(service('omlx', async () => ({ status: 200, headers: {}, body: [] }), {
      authorize: () => { calls++; return calls === 1 ? gate.promise : true },
    }))
    const opening = hubA.receive(peerB, { kind: 'open', streamId: 'b1', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 1 }, 'relay')
    await waitFor(() => calls === 1)
    hubA.closeService('other', problem(403, 'closed'), true, 'incoming')
    gate.resolve(true)
    await opening
    await waitFor(() => hubA.incoming.has('b1'))
    hubA.closeAll()
  }
  // Carrier isolation: closing the WebRTC carrier must not fail a relay open.
  {
    const { hubA, peerB } = makePair()
    const gate = deferred()
    let calls = 0
    hubA.register(service('omlx', async () => ({ status: 200, headers: {}, body: [] }), {
      authorize: () => { calls++; return calls === 1 ? gate.promise : true },
    }))
    const opening = hubA.receive(peerB, { kind: 'open', streamId: 'r1', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 1 }, 'relay')
    await waitFor(() => calls === 1)
    hubA.closeCarrier(peerB.peerId, 'webrtc')
    gate.resolve(true)
    await opening
    await waitFor(() => hubA.incoming.has('r1'))
    hubA.closeAll()
  }
  // closeAll invalidates every in-flight open.
  {
    const { hubA, peerB, clientA } = makePair()
    const gate = deferred()
    let calls = 0
    hubA.register(service('omlx', async () => ({ status: 200, headers: {}, body: [] }), {
      authorize: () => { calls++; return calls === 1 ? gate.promise : true },
    }))
    const opening = hubA.receive(peerB, { kind: 'open', streamId: 'm1', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 1 }, 'relay')
    await waitFor(() => calls === 1)
    hubA.closeAll()
    gate.resolve(true)
    await opening
    await tick()
    assert.equal(hubA.incoming.size, 0)
    assert.ok(clientA.sent.some(v => v.kind === 'error' && v.streamId === 'm1' && v.code === 'policy-changed'))
  }
})

test('close-all and cancel-all generations filter streams per direction', async () => {
  const { hubB, peerA, clientB } = makePair()
  const opens = []
  clientB.sendService = async (peer, value, carrier, signal) => {
    if (signal?.aborted) throw problem(499, 'cancelled')
    clientB.sent.push({ ...value, carrier })
    if (value.kind === 'open') {
      opens.push(value)
      queueMicrotask(() => {
        hubB.receive(peerA, { kind: 'open-ok', streamId: value.streamId }, carrier)
        hubB.receive(peerA, { kind: 'response-start', streamId: value.streamId, status: 200, headers: { 'content-type': 'text/plain' } }, carrier)
      })
    }
  }
  for (let i = 0; i < 3; i++) await hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
  assert.equal(hubB.outgoing.size, 3)
  assert.deepEqual(opens.map(v => v.generation), [1, 2, 3])
  await hubB.receive(peerA, { kind: 'close-all', generation: 2 }, 'relay')
  assert.equal(hubB.outgoing.size, 1)
  assert.ok(hubB.outgoing.has(opens[2].streamId))
  await hubB.receive(peerA, { kind: 'close-all', generation: 3 }, 'relay')
  assert.equal(hubB.outgoing.size, 0)
})

test('batch frames over 128 ids are rejected while valid batches apply', async () => {
  const { hubB, peerA, clientB } = makePair()
  const opens = []
  clientB.sendService = async (peer, value, carrier, signal) => {
    if (signal?.aborted) throw problem(499, 'cancelled')
    clientB.sent.push({ ...value, carrier })
    if (value.kind === 'open') {
      opens.push(value)
      queueMicrotask(() => {
        hubB.receive(peerA, { kind: 'open-ok', streamId: value.streamId }, carrier)
        hubB.receive(peerA, { kind: 'response-start', streamId: value.streamId, status: 200, headers: {} }, carrier)
      })
    }
  }
  await hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
  const streamId = opens[0].streamId
  await hubB.receive(peerA, { kind: 'error-batch', streamIds: [streamId, ...Array(128).fill('x')], status: 502, code: 'bad' }, 'relay')
  assert.equal(hubB.outgoing.size, 1)
  await hubB.receive(peerA, { kind: 'error-batch', streamIds: [streamId], status: 502, code: 'bad' }, 'relay')
  assert.equal(hubB.outgoing.size, 0)
})

test('generation maximum uses a loop and survives more streams than the spread limit', () => {
  const { hubA, clientA } = makePair()
  const peer = { peerId: 'sa_b/devB', subId: 'sa_b', challenge: 'chalB', webRTC: true }
  clientA.sendService = async (target, value) => { clientA.sent.push(value) }
  const states = Array.from({ length: 150000 }, (_, i) => ({ peer, carrier: 'relay', generation: i }))
  hubA.notifyClosed(states, problem(403, 'bulk'), 'omlx')
  assert.equal(clientA.sent.length, 1)
  assert.equal(clientA.sent[0].generation, 149999)
  assert.equal(clientA.sent[0].kind, 'close-all')
})

test('close-all and cancel-all filter by carrier, serviceId and generation', async () => {
  // Consumer side: close-all carrier filter.
  {
    const { hubB, peerA, clientB, linkB } = makePair()
    clientB.direct = () => linkB
    const opens = []
    clientB.sendService = async (peer, value, carrier, signal) => {
      if (signal?.aborted) throw problem(499, 'cancelled')
      clientB.sent.push({ ...value, carrier })
      if (value.kind === 'open') {
        opens.push(value)
        queueMicrotask(() => {
          hubB.receive(peerA, { kind: 'open-ok', streamId: value.streamId }, carrier)
          hubB.receive(peerA, { kind: 'response-start', streamId: value.streamId, status: 200, headers: {} }, carrier)
        })
      }
    }
    linkB.ready = true
    await hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
    linkB.ready = false
    await hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
    assert.equal(hubB.outgoing.size, 2)
    await hubB.receive(peerA, { kind: 'close-all', carrier: 'webrtc' }, 'relay')
    assert.equal(hubB.outgoing.size, 1)
    assert.ok(hubB.outgoing.has(opens[1].streamId))
    await hubB.receive(peerA, { kind: 'close-all', carrier: 'relay' }, 'relay')
    assert.equal(hubB.outgoing.size, 0)
  }
  // Provider side: cancel-all carrier, serviceId and generation filters.
  {
    const { hubA, peerB } = makePair()
    hubA.register(service('omlx', async () => ({ status: 200, headers: {}, body: [] })))
    hubA.register(service('other', async () => ({ status: 200, headers: {}, body: [] })))
    await hubA.receive(peerB, { kind: 'open', streamId: 'r1', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 1 }, 'relay')
    await hubA.receive(peerB, { kind: 'open', streamId: 'w1', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 2 }, 'webrtc')
    await hubA.receive(peerB, { kind: 'open', streamId: 'o1', serviceId: 'other', method: 'GET', path: '/v1/models', generation: 3 }, 'relay')
    assert.equal(hubA.incoming.size, 3)
    await hubA.receive(peerB, { kind: 'cancel-all', carrier: 'webrtc' }, 'relay')
    assert.equal(hubA.incoming.has('w1'), false)
    assert.equal(hubA.incoming.has('r1'), true)
    await hubA.receive(peerB, { kind: 'cancel-all', serviceId: 'omlx', carrier: 'relay' }, 'relay')
    assert.equal(hubA.incoming.has('r1'), false)
    assert.equal(hubA.incoming.has('o1'), true)
    await hubA.receive(peerB, { kind: 'cancel-all', generation: 2 }, 'relay')
    assert.equal(hubA.incoming.has('o1'), true)
    await hubA.receive(peerB, { kind: 'cancel-all', generation: 3 }, 'relay')
    assert.equal(hubA.incoming.has('o1'), false)
  }
})

test('closing a service notifies active consumer streams with the policy error', async () => {
  const { hubA, hubB, peerA } = makePair()
  const hold = deferred()
  hubA.register(service('omlx', async ({ signal }) => ({
    status: 200, headers: { 'content-type': 'text/plain' },
    body: (async function* () {
      await new Promise(resolve => {
        hold.promise.then(resolve)
        signal.addEventListener('abort', resolve, { once: true })
      })
    })(),
  })))
  const stream = await hubB.open(peerA.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
  assert.equal(stream.status, 200)
  const reading = stream.body[Symbol.asyncIterator]().next()
  await tick()
  hubA.closeService('omlx', problem(403, 'sharing-disabled'), true, 'incoming')
  await assert.rejects(reading, { code: 'sharing-disabled' })
  hold.resolve()
})

test('cancel-batch closes only listed streams and closeService defaults to incoming', async () => {
  const provider = makePair()
  provider.hubA.register(service('omlx', async () => ({ status: 200, headers: {}, body: [] })))
  await provider.hubA.receive(provider.peerB, { kind: 'open', streamId: 's1', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 1 }, 'relay')
  await provider.hubA.receive(provider.peerB, { kind: 'open', streamId: 's2', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 2 }, 'relay')
  await provider.hubA.receive(provider.peerB, { kind: 'cancel-batch', streamIds: ['s1'] }, 'relay')
  assert.equal(provider.hubA.incoming.has('s1'), false)
  assert.equal(provider.hubA.incoming.has('s2'), true)
  await provider.hubA.receive(provider.peerB, { kind: 'cancel-batch', streamIds: ['s2', ...Array(128).fill('x')] }, 'relay')
  assert.equal(provider.hubA.incoming.has('s2'), true)

  const { hubA, hubB, peerB } = makePair()
  const hold = deferred()
  const blocking = service('omlx', async ({ signal }) => ({
    status: 200, headers: { 'content-type': 'text/plain' },
    body: (async function* () {
      await new Promise(resolve => {
        hold.promise.then(resolve)
        signal.addEventListener('abort', resolve, { once: true })
      })
    })(),
  }))
  hubA.register(blocking)
  hubB.register(blocking)
  await hubA.receive(peerB, { kind: 'open', streamId: 'in-1', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 1 }, 'relay')
  assert.ok(hubA.incoming.has('in-1'))
  const outgoing = await hubA.open(peerB.peerId, 'omlx', { method: 'GET', path: '/v1/models' })
  assert.equal(outgoing.status, 200)
  hubA.closeService('omlx', problem(403, 'closed'))
  await tick()
  assert.equal(hubA.incoming.size, 0)
  assert.equal(hubA.outgoing.size, 1)
  hubA.closeAll()
  hold.resolve()
})

test('closeSubId closes only that subaccount peers and rejects their pending describes', async () => {
  const { hubA, peerB, clientA } = makePair()
  const peerC = { peerId: 'sa_c/devC', subId: 'sa_c', challenge: 'chalC', webRTC: true }
  clientA.peers.set(peerC.peerId, peerC)
  clientA.peerCache.set(peerC.peerId, peerC)
  hubA.register(service('omlx', async () => ({ status: 200, headers: {}, body: [] })))
  await hubA.receive(peerB, { kind: 'open', streamId: 'b1', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 1 }, 'relay')
  await hubA.receive(peerC, { kind: 'open', streamId: 'c1', serviceId: 'omlx', method: 'GET', path: '/v1/models', generation: 2 }, 'relay')
  assert.equal(hubA.incoming.size, 2)
  clientA.relayService = async () => {}
  const describeB = hubA.describe(peerB.peerId)
  const describeC = hubA.describe(peerC.peerId)
  await tick()
  hubA.closeSubId('sa_b', problem(403, 'sharing-revoked'))
  assert.equal(hubA.incoming.has('b1'), false)
  assert.equal(hubA.incoming.has('c1'), true)
  await assert.rejects(describeB, { code: 'sharing-revoked' })
  hubA.closeAll(problem(503, 'mesh-offline'))
  await assert.rejects(describeC, { code: 'mesh-offline' })
  assert.equal(hubA.incoming.has('c1'), false)
})

test('describe omits a revoked service while waiting on another registration', async () => {
  const { hubA, hubB, peerA } = makePair()
  const gate = deferred()
  let waiting = false
  let allow = true
  hubA.register(service('omlx', async () => ({}), { authorize: () => allow }))
  hubA.register(service('other', async () => ({}), {
    authorize: () => { waiting = true; return gate.promise },
  }))
  const listing = hubB.describe(peerA.peerId)
  await waitFor(() => waiting)
  allow = false
  hubA.closeService('omlx')
  gate.resolve(true)
  assert.deepEqual((await listing).map(s => s.id), ['other'])
})
