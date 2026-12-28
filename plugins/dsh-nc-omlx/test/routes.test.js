import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createNcOmlxRoutes, localOwner, sameOrigin } from '../index.js'
import { SharePolicy } from '../src/share-policy.js'

function makeReq({ method = 'GET', url = '/nc-omlx/api/state', headers = {}, remoteAddress = '127.0.0.1', body }) {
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

async function setup(t) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'nc-omlx-routes-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const revoked = []
  const policy = new SharePolicy({
    dataDir,
    onRevoke: peerId => { revoked.push(['peer', peerId]) },
    onServiceRevoke: () => { revoked.push(['service']) },
  })
  const omlx = {
    config: { port: 8123, apiKey: 'secret-key' },
    health: async () => ({ ok: true, status: 200, loading: false }),
    normalizedModels: async () => [{ id: 'm1' }],
  }
  const phone = {
    peers: async () => [{ peerId: 'sa_b/devB', subId: 'sa_b', displayName: 'B', carrier: 'direct' }],
    closePeer: (...args) => revoked.push(['phone-peer', ...args]),
    closeService: (...args) => revoked.push(['phone-service', ...args]),
  }
  const handler = createNcOmlxRoutes({ policy, getOmlx: () => omlx, getPhone: () => phone })
  return { dataDir, policy, omlx, phone, handler, revoked }
}

test('owner same-origin GET returns state without keys or tokens', async t => {
  const { handler } = await setup(t)
  const result = await call(handler, { headers: { 'sec-fetch-site': 'same-origin' } })
  assert.equal(result.status, 200)
  assert.equal(result.body.ok, true)
  assert.equal(result.body.enabled, false)
  assert.equal(result.body.omlx.port, 8123)
  assert.equal(result.body.omlx.modelCount, 1)
  assert.equal(result.body.peers[0].peerId, 'sa_b/devB')
  assert.equal(JSON.stringify(result.body).includes('secret-key'), false)
  assert.equal(JSON.stringify(result.body).includes('token'), false)
  assert.equal(result.headers['cache-control'], 'no-store')
})

test('non-owner and cross-origin requests are rejected before state is read', async t => {
  const { handler, policy } = await setup(t)
  assert.equal((await call(handler, { peer: { principal: { kind: 'guest' } } })).status, 403)
  assert.equal((await call(handler, { peer: undefined })).status, 403)
  const crossSite = await call(handler, { headers: { 'sec-fetch-site': 'cross-site' } })
  assert.equal(crossSite.status, 403)
  assert.equal(crossSite.body.code, 'origin-rejected')
  const wrongOrigin = await call(handler, { headers: { origin: 'http://evil.example' } })
  assert.equal(wrongOrigin.status, 403)
  assert.equal(wrongOrigin.body.code, 'origin-rejected')
  assert.equal(policy.enabled, false)
})

test('state changes require loopback POST JSON same-origin and apply policy actions', async t => {
  const { handler, policy, revoked } = await setup(t)
  const headers = { 'content-type': 'application/json', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' }
  const enabled = await call(handler, { method: 'POST', headers, body: { share: true } })
  assert.equal(enabled.status, 200)
  assert.equal(enabled.body.enabled, true)
  const allowed = await call(handler, { method: 'POST', headers, body: { allowPeer: 'sa_b/devB' } })
  assert.equal(allowed.status, 200)
  assert.deepEqual(allowed.body.allowedPeers, ['sa_b/devB'])
  const disallowed = await call(handler, { method: 'POST', headers, body: { disallowPeer: 'sa_b/devB' } })
  assert.equal(disallowed.status, 200)
  assert.deepEqual(disallowed.body.allowedPeers, [])
  assert.deepEqual(revoked, [['peer', 'sa_b/devB']])
  const disabled = await call(handler, { method: 'POST', headers, body: { share: false } })
  assert.equal(disabled.status, 200)
  assert.equal(disabled.body.enabled, false)
  assert.deepEqual(revoked.at(-1), ['service'])
  assert.equal(policy.enabled, false)
  assert.equal(policy.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), false)
})

test('state changes reject remote sockets, non-JSON, cross-site and non-POST requests', async t => {
  const { handler, policy } = await setup(t)
  const base = { 'content-type': 'application/json', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' }
  assert.equal((await call(handler, { method: 'POST', headers: base, remoteAddress: '192.168.1.5', body: { share: true } })).status, 403)
  assert.equal((await call(handler, { method: 'POST', headers: { ...base, 'content-type': 'text/plain' }, body: { share: true } })).status, 403)
  assert.equal((await call(handler, { method: 'POST', headers: { ...base, 'sec-fetch-site': 'cross-site' }, body: { share: true } })).status, 403)
  assert.equal((await call(handler, { method: 'POST', headers: { ...base, origin: 'http://evil.example' }, body: { share: true } })).status, 403)
  assert.equal((await call(handler, { method: 'GET', headers: base })).status, 200)
  assert.equal(policy.enabled, false)
  assert.equal((await call(handler, { method: 'PUT', headers: base })).status, 405)
  assert.equal((await call(handler, { method: 'GET', url: '/nc-omlx/api/unknown' })).status, 404)
})

test('malformed or oversized control bodies are rejected without changing policy', async t => {
  const { handler, policy } = await setup(t)
  const headers = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }
  const bad = await call(handler, { method: 'POST', headers, body: '{bad' })
  assert.equal(bad.status, 400)
  assert.equal(bad.body.code, 'invalid-json')
  const huge = await call(handler, { method: 'POST', headers, body: JSON.stringify({ share: true, pad: 'x'.repeat(20000) }) })
  assert.equal(huge.status, 413)
  assert.equal(huge.body.code, 'request-too-large')
  assert.equal(policy.enabled, false)
})

test('localOwner and sameOrigin mirror the subaccount state-change rules', () => {
  const base = { method: 'POST', socket: { remoteAddress: '127.0.0.1', encrypted: false }, headers: { host: '127.0.0.1:3080', 'content-type': 'application/json', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' } }
  const owner = { principal: { kind: 'owner' } }
  assert.equal(localOwner(base, owner), true)
  assert.equal(localOwner(base, { principal: { kind: 'guest' } }), false)
  assert.equal(localOwner({ ...base, socket: { ...base.socket, remoteAddress: '10.0.0.2' } }, owner), false)
  assert.equal(localOwner({ ...base, headers: { ...base.headers, 'content-type': 'text/plain' } }, owner), false)
  assert.equal(localOwner({ ...base, headers: { ...base.headers, origin: 'http://evil.example' } }, owner), false)
  assert.equal(localOwner({ ...base, headers: { ...base.headers, 'sec-fetch-site': 'cross-site' } }, owner), false)
  assert.equal(sameOrigin({ headers: { host: '127.0.0.1:3080', origin: 'http://127.0.0.1:3080' }, socket: {} }), true)
  assert.equal(sameOrigin({ headers: { host: '127.0.0.1:3080', origin: 'http://127.0.0.1:3081' }, socket: {} }), false)
  assert.equal(sameOrigin({ headers: { host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' }, socket: {} }), false)
})
