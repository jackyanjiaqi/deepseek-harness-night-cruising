import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NetworkClient } from '../src/network.js'
import { problem } from '../src/identity.js'
import { Runtime } from '../index.js'

test('connect reports relay only on a direct-link failure with the peer still available', async () => {
  const peerId = 'sa_b/devB'
  const client = new NetworkClient({}, { peerId: 'sa_a/devA' })
  client.presence = { challenge: 'ready' }
  client.peerCache.set(peerId, { peerId, challenge: 'remote' })
  client.connect = async () => ({ ok: true })
  const connect = () => Runtime.prototype.connect.call({ findClient: () => client }, peerId)
  client.waitDirect = async () => { throw problem(403, 'peer-unavailable') }
  await assert.rejects(connect(), { code: 'peer-unavailable' })
  assert.equal(client.linkState(peerId), 'peer-online')
  client.waitDirect = async () => { throw problem(503, 'link-closed') }
  assert.equal((await connect()).transport, 'relay')
  assert.equal(client.linkState(peerId), 'relay')
  client.cleanup()
  await assert.rejects(connect(), { code: 'link-closed' })
  assert.equal(client.linkStates.size, 0)
})

test('unexpected socket close notifies onClosed; explicit stop does not', () => {
  const client = new NetworkClient({}, { peerId: 'sa_a/devA' })
  client.presence = { peerId: 'sa_a/devA', challenge: 'c' }
  let calls = 0
  client.onClosed = () => { calls++ }
  client.notifySocketClosed({ code: 1006 })
  assert.equal(calls, 1)
  client.stopped = true
  client.notifySocketClosed({ code: 1006 })
  assert.equal(calls, 1)
})

test('Runtime schedules automatic reconnect after an unexpected close and forgets on 401', async t => {
  const home = mkdtempSync(path.join(tmpdir(), 'runtime-reconnect-'))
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
    sessions: { forget: id => calls.push(['forget', id.subId]), close() {} },
    subjects: { close() {} },
  }
  function fakeClient(subId) {
    return {
      id: { subId, expiresAt: Date.now() + 3600_000, refreshToken: 'r1', refreshExpiresAt: Date.now() + 7200_000 },
      presence: { peerId: subId + '/dev', challenge: 'c' },
      sessionRenew: false, stopped: false, config: runtime.config,
      services: { closeAll() {}, closePeer() {}, closeService() {} },
      links: new Map(), peerCache: new Map(),
      close() { this.closed = true; this.stopped = true; clearTimeout(this.expiryTimer) },
    }
  }
  const client = fakeClient('sa_a')
  runtime.track(client)
  // The track hook must be wired to the Runtime scheduler.
  client.onClosed({ code: 1006 })
  assert.ok(client.reconnectTimer)
  assert.equal(client.reconnectBackoff, 1)
  clearTimeout(client.reconnectTimer)
  client.reconnectTimer = null

  let reconnects = 0
  runtime.reconnect = async current => {
    reconnects++
    current.presence = { peerId: current.id.subId + '/dev', challenge: 'c2' }
  }
  client.reconnectBackoff = 2
  await runtime.autoReconnect(client)
  assert.equal(reconnects, 1)
  assert.equal(client.reconnectBackoff, 0)

  runtime.reconnect = async () => { throw Object.assign(new Error('network'), { code: 'mesh-unavailable' }) }
  await runtime.autoReconnect(client)
  assert.ok(client.reconnectTimer)
  assert.equal(client.reconnectBackoff, 1)
  clearTimeout(client.reconnectTimer)
  client.reconnectTimer = null

  runtime.reconnect = async () => { throw Object.assign(new Error('unauthorized'), { status: 401 }) }
  await runtime.autoReconnect(client)
  assert.equal(runtime.clients.has('sa_a'), false)
  assert.equal(client.closed, true)
  assert.ok(calls.some(call => call[0] === 'forget' && call[1] === 'sa_a'))
})
