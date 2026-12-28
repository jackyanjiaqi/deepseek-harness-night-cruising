import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MockAgent } from 'undici'
import { NetworkClient } from '../src/network.js'
import { RememberedSessions } from '../src/remembered.js'
import { digest, encodedKey, problem } from '../src/identity.js'
import { Runtime } from '../index.js'

test('renewSession sends the renew frame and applies the renewed credentials', async () => {
  const client = new NetworkClient({}, {
    peerId: 'sa_a/devA', token: 'old-token', expiresAt: 1000,
    refreshToken: 'old-refresh', refreshExpiresAt: 5000,
  })
  client.presence = { peerId: 'sa_a/devA', challenge: 'c1' }
  const sent = []
  client.ws = { readyState: 1, send(data) { sent.push(JSON.parse(data)) } }
  client.sessionRenew = true
  let renewed = 0
  client.onRenewed = () => { renewed++ }
  const pending = client.renewSession()
  assert.deepEqual(sent, [{ type: 'renew', refreshToken: 'old-refresh' }])
  assert.equal(client.renewPending.promise, pending)
  await assert.rejects(client.renewSession(), { code: 'renew-in-progress' })
  client.handleRenewed({ token: 'new-token', sessionExpiresAt: 2000, refreshToken: 'new-refresh', refreshExpiresAt: 6000 })
  const frame = await pending
  assert.equal(frame.token, 'new-token')
  assert.equal(client.id.token, 'new-token')
  assert.equal(client.id.expiresAt, 2000)
  assert.equal(client.id.refreshToken, 'new-refresh')
  assert.equal(client.id.refreshExpiresAt, 6000)
  assert.equal(renewed, 1)
  assert.equal(client.renewPending, null)
})

test('renewSession reports unsupported/offline states and cleanup rejects pending renewal', async () => {
  const client = new NetworkClient({}, { peerId: 'sa_a/devA' })
  await assert.rejects(client.renewSession(), { code: 'renew-unsupported' })
  client.sessionRenew = true
  await assert.rejects(client.renewSession(), { code: 'mesh-offline' })
  client.presence = { peerId: 'sa_a/devA', challenge: 'c1' }
  client.ws = { readyState: 1, send() {} }
  await assert.rejects(client.renewSession(), { code: 'mesh-offline' })
  client.id.refreshToken = 'r1'
  const pending = client.renewSession()
  await client.cleanup()
  await assert.rejects(pending, { code: 'mesh-offline' })
  assert.equal(client.renewPending, null)
})

test('RememberedSessions.updateRefresh persists a rotated refresh token', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'remembered-renew-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new RememberedSessions(dir)
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const id = {
    subId: 'sa_x', displayName: 'X', domainId: 'domain',
    devicePub: digest(publicKey.export({ format: 'der', type: 'spki' })).slice(0, 22),
    refreshToken: 'r1', refreshExpiresAt: 12345, privateKey,
  }
  const site = { pin: encodedKey(generateKeyPairSync('ed25519').publicKey), origin: 'https://example.test' }
  store.save(site, id, 'secret')
  store.updateRefresh('sa_x', 'r2', 12345)
  const rows = store.list()
  assert.equal(rows[0].refreshToken, 'r2')
  assert.equal(rows[0].refreshExpiresAt, 12345)
  assert.ok(rows[0].sealed)
  store.close()
})

test('Runtime renewal updates remembered refresh, retries transient failures and forgets on 401', async t => {
  const home = mkdtempSync(path.join(tmpdir(), 'runtime-renew-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const runtime = new Runtime()
  t.after(() => {
    runtime.dispose()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(home, { recursive: true, force: true })
  })
  const calls = []
  runtime.config = {
    sessions: {
      updateRefresh: (...args) => calls.push(['update', ...args]),
      forget: id => calls.push(['forget', id.subId]),
      close() {},
    },
    subjects: { close() {} },
  }
  function makeClient(subId) {
    return {
      id: {
        subId, expiresAt: Date.now() + 3600_000, refreshToken: 'r1',
        refreshExpiresAt: Date.now() + 7200_000,
      },
      presence: { peerId: subId + '/dev', challenge: 'c' },
      sessionRenew: true,
      config: runtime.config,
      services: { closeAll() {}, closePeer() {}, closeService() {} },
      links: new Map(), peerCache: new Map(), renewBackoff: 0,
      async renewSession() {
        if (this.mode === '401') throw Object.assign(new Error('unauthorized'), { status: 401 })
        if (this.mode === 'net') throw problem(503, 'mesh-unavailable')
        this.id.token = 't2'
        this.id.refreshToken = 'r2'
        this.id.expiresAt += 1000
        this.onRenewed?.()
      },
      close() { this.closed = true },
    }
  }
  const client = makeClient('sa_a')
  runtime.track(client)
  await runtime.renewClient(client)
  assert.deepEqual(calls[0], ['update', 'sa_a', 'r2', client.id.refreshExpiresAt])
  assert.ok(runtime.renewTimers.has(client))
  client.mode = 'net'
  await runtime.renewClient(client)
  assert.equal(client.renewBackoff, 1)
  assert.ok(runtime.renewTimers.has(client))
  clearTimeout(runtime.renewTimers.get(client))
  runtime.renewTimers.delete(client)
  client.mode = '401'
  await runtime.renewClient(client)
  assert.ok(calls.some(call => call[0] === 'forget' && call[1] === 'sa_a'))
  assert.equal(runtime.clients.has('sa_a'), false)
  assert.equal(client.closed, true)
})

test('peer discovery recovers from 401 only when renewal rotated the token on the same connection', async t => {
  const dispatcher = new MockAgent()
  dispatcher.disableNetConnect()
  t.after(() => dispatcher.close())
  const origin = 'https://mesh.test'
  const pool = dispatcher.get(origin)
  const client = new NetworkClient({ origin, dispatcher }, { token: 'old', refreshToken: 'old-refresh' })
  client.presence = { challenge: 'ready' }
  client.sessionRenew = true
  client.ws = { readyState: 1, send() {} }
  const route = token => pool.intercept({ path: '/mesh/peers', headers: { authorization: 'Bearer ' + token } })
  route('old').reply(401, { code: 'unauthenticated' })
  route('fresh').reply(200, { peers: [] })
  const peers = client.peers()
  const renewal = client.renewSession()
  client.handleRenewed({ token: 'fresh', refreshToken: 'new-refresh' })
  await renewal
  assert.deepEqual(await peers, [])
  route('fresh').reply(401, { code: 'unauthenticated' })
  await assert.rejects(client.peers(), { status: 401, code: 'unauthenticated' })
  route('fresh').reply(401, { code: 'unauthenticated' })
  const stale = client.peers()
  client.presence = { challenge: 'reconnected' }
  client.id.token = 'next'
  await assert.rejects(stale, { status: 401, code: 'unauthenticated' })
  dispatcher.assertNoPendingInterceptors()
})

test('peer discovery waits for an in-flight renewal before retrying an outdated GET', async () => {
  const client = new NetworkClient({}, { token: 'old', refreshToken: 'old-refresh' })
  client.presence = { challenge: 'ready' }
  client.sessionRenew = true
  client.ws = { readyState: 1, send() {} }
  const seen = []
  client.api = async () => {
    seen.push(client.id.token)
    if (client.id.token === 'old') throw problem(401, 'unauthenticated')
    return { peers: [] }
  }
  const renewal = client.renewSession()
  const peers = client.peers()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(seen, ['old'])
  client.handleRenewed({ token: 'fresh' })
  await renewal
  assert.deepEqual(await peers, [])
  assert.deepEqual(seen, ['old', 'fresh'])
})
