import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createRemoteOmlx, createMeshOmlxRoutes, localOwner, sameOrigin } from '../index.js'

function fakePhone({ models = [{ id: 'm1', displayName: 'M1', contextWindow: 32768, maxOutputTokens: 8192, inputModalities: ['text'], reasoningLevels: [] }], services = [{ id: 'omlx' }], describeError = null } = {}) {
  const calls = []
  const phone = {
    calls,
    linkState: () => 'direct',
    peers: async () => [{ peerId: 'sa_a/devA', subId: 'sa_a', displayName: 'A', carrier: 'direct' }],
    async describe(peerId) {
      calls.push(['describe', peerId])
      if (describeError) throw describeError
      return services
    },
    async open(peerId, serviceId, request) {
      calls.push(['open', peerId, serviceId, request.method, request.path])
      if (request.path === '/dsh/models') {
        return {
          status: 200, headers: { 'content-type': 'application/json' },
          body: (async function* () { yield Buffer.from(JSON.stringify({ models })) })(),
        }
      }
      return { status: 200, headers: { 'content-type': 'text/plain' }, body: (async function* () { yield Buffer.from('ok') })(), cancel() {} }
    },
    async connect(peerId, options) {
      calls.push(['connect', peerId, !!options?.signal])
      return { peerId, transport: 'webrtc' }
    },
  }
  return phone
}

test('remoteOmlx selects a peer, reads models, exposes a bridge and never leaks its token', async () => {
  const phone = fakePhone()
  let stopped = 0
  const fakeBridge = { baseURL: 'http://127.0.0.1:4321/v1', port: 4321, token: 'bridge-secret-token', async start() {}, async stop() { stopped++ } }
  const remote = createRemoteOmlx({ getPhone: () => phone, bridgeFactory: () => fakeBridge })
  assert.deepEqual(remote.status(), { selected: null, serviceId: null, carrier: 'offline', modelCount: 0, bridge: null, error: null })
  const selected = await remote.select('sa_a/devA')
  assert.equal(selected.selected, 'sa_a/devA')
  assert.equal(selected.carrier, 'direct')
  assert.equal(selected.modelCount, 1)
  assert.equal(remote.service.models()[0].id, 'm1')
  assert.equal(JSON.stringify(remote.status()).includes('bridge-secret-token'), false)
  const bridge = await remote.service.bridge()
  assert.equal(bridge.baseURL, 'http://127.0.0.1:4321/v1')
  assert.equal(bridge.token, 'bridge-secret-token')
  assert.equal(bridge.providerId, 'dsh_omlx')
  assert.equal(bridge.models[0].id, 'm1')
  assert.equal(remote.status().bridge.port, 4321)
  assert.equal(JSON.stringify(remote.status()).includes('bridge-secret-token'), false)
  await remote.refreshModels()
  await remote.stop()
  assert.equal(stopped, 1)
  assert.equal(remote.status().selected, null)
})

test('remoteOmlx reports missing services, missing remote and offline mesh', async () => {
  const noPhone = createRemoteOmlx({ getPhone: () => null })
  await assert.rejects(noPhone.select('sa_a/devA'), { code: 'mesh-offline' })
  await assert.rejects(noPhone.service.bridge(), { code: 'mesh-offline' })

  const phone = fakePhone({ services: [] })
  const remote = createRemoteOmlx({ getPhone: () => phone })
  await assert.rejects(remote.select('sa_a/devA'), { code: 'service-unavailable' })
  assert.equal(remote.status().selected, null)
  assert.equal(remote.status().error, 'service-unavailable')
  await assert.rejects(remote.service.bridge(), { code: 'no-remote' })
  await assert.rejects(remote.refreshModels(), { code: 'no-remote' })
  await assert.rejects(remote.select(''), { code: 'invalid-peer' })
})

function makeReq({ method = 'GET', url = '/mesh-omlx/api/state', headers = {}, remoteAddress = '127.0.0.1', body } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))])
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:3080', ...headers }
  req.socket = { remoteAddress, encrypted: false }
  return req
}

function makeRes() {
  return {
    headers: {}, statusCode: 200, chunks: [], ended: false,
    on() {}, off() {}, once() {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    writeHead(status, headers = {}) {
      this.statusCode = status
      for (const [name, value] of Object.entries(headers)) this.headers[name.toLowerCase()] = value
    },
    end(value = '') { if (value) this.chunks.push(Buffer.from(value)); this.ended = true },
  }
}

async function call(handler, options = {}) {
  const req = makeReq(options)
  const res = makeRes()
  const peer = Object.hasOwn(options, 'peer') ? options.peer : { principal: { kind: 'owner' } }
  await handler(req, res, peer)
  return {
    status: res.statusCode, headers: res.headers,
    body: res.chunks.length ? JSON.parse(Buffer.concat(res.chunks).toString()) : null,
  }
}

function setup(t) {
  const phone = fakePhone()
  let started = 0
  let stopped = 0
  const fakeBridge = {
    baseURL: 'http://127.0.0.1:4321/v1', port: 4321, token: 'bridge-secret-token',
    async start() { started++ }, async stop() { stopped++ },
  }
  const remote = createRemoteOmlx({ getPhone: () => phone, bridgeFactory: () => fakeBridge })
  const handler = createMeshOmlxRoutes({ getPhone: () => phone, remote })
  t.after(() => remote.stop())
  return { phone, remote, handler, counts: () => ({ started, stopped }) }
}

test('mesh-omlx routes are owner + same-origin and expose no bridge token', async t => {
  const { handler, remote } = setup(t)
  await remote.select('sa_a/devA')
  const state = await call(handler, { headers: { 'sec-fetch-site': 'same-origin' } })
  assert.equal(state.status, 200)
  assert.equal(state.body.ok, true)
  assert.equal(state.body.selected, 'sa_a/devA')
  assert.equal(state.body.models[0].id, 'm1')
  assert.equal(state.body.peers[0].peerId, 'sa_a/devA')
  assert.equal(JSON.stringify(state.body).includes('bridge-secret-token'), false)
  assert.equal((await call(handler, { peer: { principal: { kind: 'guest' } } })).status, 403)
  assert.equal((await call(handler, { peer: undefined })).status, 403)
  const crossSite = await call(handler, { headers: { 'sec-fetch-site': 'cross-site' } })
  assert.equal(crossSite.status, 403)
  assert.equal(crossSite.body.code, 'origin-rejected')
})

test('mesh-omlx state changes require local owner and perform connect/select/refresh/bridge actions', async t => {
  const { handler, phone, remote, counts } = setup(t)
  const headers = { 'content-type': 'application/json', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' }
  assert.equal((await call(handler, { method: 'POST', headers, remoteAddress: '10.0.0.2', body: { peerId: 'sa_a/devA' }, url: '/mesh-omlx/api/select' })).status, 403)
  assert.equal((await call(handler, { method: 'POST', headers: { ...headers, 'content-type': 'text/plain' }, body: {}, url: '/mesh-omlx/api/select' })).status, 403)
  const connected = await call(handler, { method: 'POST', headers, body: { peerId: 'sa_a/devA' }, url: '/mesh-omlx/api/connect' })
  assert.equal(connected.status, 200)
  assert.equal(connected.body.transport, 'webrtc')
  assert.ok(phone.calls.some(call => call[0] === 'connect' && call[2] === true))
  const selected = await call(handler, { method: 'POST', headers, body: { peerId: 'sa_a/devA' }, url: '/mesh-omlx/api/select' })
  assert.equal(selected.status, 200)
  assert.equal(selected.body.selected, 'sa_a/devA')
  assert.equal(selected.body.modelCount, 1)
  const refreshed = await call(handler, { method: 'POST', headers, body: {}, url: '/mesh-omlx/api/refresh' })
  assert.equal(refreshed.status, 200)
  const started = await call(handler, { method: 'POST', headers, body: { action: 'start' }, url: '/mesh-omlx/api/bridge' })
  assert.equal(started.status, 200)
  assert.equal(started.body.bridge.baseURL, 'http://127.0.0.1:4321/v1')
  assert.equal(JSON.stringify(started.body).includes('bridge-secret-token'), false)
  assert.equal(counts().started, 1)
  const stopped = await call(handler, { method: 'POST', headers, body: { action: 'stop' }, url: '/mesh-omlx/api/bridge' })
  assert.equal(stopped.status, 200)
  assert.equal(stopped.body.bridge, null)
  assert.equal(counts().stopped, 1)
  assert.equal((await call(handler, { method: 'POST', headers, body: { action: 'bogus' }, url: '/mesh-omlx/api/bridge' })).status, 400)
  assert.equal((await call(handler, { method: 'POST', headers, body: '{bad', url: '/mesh-omlx/api/refresh' })).status, 400)
  assert.equal((await call(handler, { method: 'POST', headers, body: { pad: 'x'.repeat(20000) }, url: '/mesh-omlx/api/refresh' })).status, 413)
  assert.equal((await call(handler, { method: 'POST', headers, body: {}, url: '/mesh-omlx/api/unknown' })).status, 404)
  assert.equal((await call(handler, { method: 'PUT', headers })).status, 405)
  await remote.stop()
})

test('localOwner and sameOrigin match the provider plugin rules', () => {
  const base = { method: 'POST', socket: { remoteAddress: '::1', encrypted: false }, headers: { host: '127.0.0.1:3080', 'content-type': 'application/json', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' } }
  const owner = { principal: { kind: 'owner' } }
  assert.equal(localOwner(base, owner), true)
  assert.equal(localOwner(base, { principal: { kind: 'guest' } }), false)
  assert.equal(localOwner({ ...base, socket: { ...base.socket, remoteAddress: '192.168.1.2' } }, owner), false)
  assert.equal(localOwner({ ...base, headers: { ...base.headers, origin: 'http://evil.example' } }, owner), false)
  assert.equal(sameOrigin({ headers: { host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' }, socket: {} }), false)
})

test('refresh after permission removal invalidates the cached models and bridge', async t => {
  const { remote, phone, counts } = setup(t)
  await remote.select('sa_a/devA')
  await remote.service.bridge()
  phone.open = async () => { throw Object.assign(new Error('forbidden'), { code: 'forbidden', status: 403 }) }
  await assert.rejects(remote.refreshModels(), { code: 'forbidden' })
  assert.equal(remote.status().error, 'forbidden')
  assert.equal(remote.status().selected, null)
  assert.deepEqual(remote.service.models(), [])
  assert.equal(remote.status().bridge, null)
  assert.equal(counts().stopped, 1)
  await assert.rejects(remote.service.bridge(), { code: 'no-remote' })
})

test('late refresh cannot put models from the previous peer into a new selection', async t => {
  const { remote, phone } = setup(t)
  await remote.select('sa_a/devA')
  const next = Promise.withResolvers()
  const open = phone.open.bind(phone)
  phone.open = (id, ...args) => id === 'sa_a/devA' ? next.promise : open(id, ...args)
  const refresh = remote.refreshModels()
  await remote.select('sa_b/devB')
  next.resolve({ status: 200, body: [Buffer.from('{"models":[{"id":"old"}]}')] })
  await assert.rejects(refresh, { code: 'selection-changed' })
  assert.equal(remote.status().selected, 'sa_b/devB')
  assert.equal(remote.service.models()[0].id, 'm1')
  assert.equal(remote.status().error, null)
})

test('overlapping selections and stop invalidate unfinished discovery', async t => {
  const { remote, phone } = setup(t)
  for (const transition of ['switch', 'stop']) {
    const gate = Promise.withResolvers()
    const started = Promise.withResolvers()
    phone.describe = async id => {
      if (id === 'sa_a/devA') { started.resolve(); await gate.promise }
      return [{ id: 'omlx' }]
    }
    const pending = remote.select('sa_a/devA')
    await started.promise
    if (transition === 'switch') await remote.select('sa_b/devB')
    else await remote.stop()
    gate.resolve()
    await assert.rejects(pending, { code: 'selection-changed' })
    assert.equal(remote.status().selected, transition === 'switch' ? 'sa_b/devB' : null)
    assert.equal(remote.status().error, null)
  }
})

test('concurrent bridge callers share one start, and stop invalidates a start in flight', async () => {
  const phone = fakePhone()
  const gate = Promise.withResolvers()
  let starts = 0, stops = 0
  const remote = createRemoteOmlx({ getPhone: () => phone, bridgeFactory: () => ({
    async start() { starts++; await gate.promise },
    async stop() { stops++ },
  }) })
  await remote.select('sa_a/devA')
  const callers = Promise.allSettled([remote.service.bridge(), remote.service.bridge()])
  const stopping = remote.stopBridge()
  gate.resolve()
  await stopping
  const results = await callers
  assert.equal(starts, 1)
  assert.equal(stops, 1)
  assert.deepEqual(results.map(r => r.reason?.code), ['bridge-stopped', 'bridge-stopped'])
  assert.equal(remote.status().bridge, null)
})
