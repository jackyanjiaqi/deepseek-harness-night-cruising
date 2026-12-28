import test from 'node:test'
import assert from 'node:assert/strict'
import { ServiceOutbox, NetworkClient } from '../src/network.js'
import { Window } from '../src/services.js'
import { tick, deferred } from './helpers.js'
import { problem } from '../src/identity.js'

test('ServiceOutbox sends revocation frames first and rotates the rest', async () => {
  const sent = []
  const gate = deferred()
  const outbox = new ServiceOutbox(async value => {
    sent.push(value.kind)
    if (value.kind === 'request') await gate.promise
  })
  const first = outbox.enqueue({ kind: 'request' }, undefined, 'data')
  await tick()
  const second = outbox.enqueue({ kind: 'response' }, undefined, 'data')
  const third = outbox.enqueue({ kind: 'open-ok' }, undefined, 'control')
  const fourth = outbox.enqueue({ kind: 'error' }, undefined, 'urgent')
  const fifth = outbox.enqueue({ kind: 'close-all' }, undefined, 'revoke')
  gate.resolve()
  await Promise.all([first, second, third, fourth, fifth])
  assert.equal(sent[0], 'request')
  assert.equal(sent[1], 'close-all')
  assert.deepEqual(sent.slice(2), ['error', 'open-ok', 'response'])
})

test('aborted outbox items are removed before sending', async () => {
  const sent = []
  const gate = deferred()
  const outbox = new ServiceOutbox(async value => {
    sent.push(value.kind)
    if (value.kind === 'request') await gate.promise
  })
  const controller = new AbortController()
  const first = outbox.enqueue({ kind: 'request' }, undefined, 'data')
  await tick()
  const pending = outbox.enqueue({ kind: 'response' }, controller.signal, 'data')
  controller.abort()
  await assert.rejects(pending, { code: 'cancelled' })
  gate.resolve()
  await first
  assert.deepEqual(sent, ['request'])
})

test('data queue overflow triggers fallback and retires the outbox', async () => {
  let overflow = 0
  const sent = []
  const gate = deferred()
  const outbox = new ServiceOutbox(async value => {
    sent.push(value.kind)
    if (value.kind === 'request') await gate.promise
  }, 1, 128, 256, 256, () => { overflow++ })
  const first = outbox.enqueue({ kind: 'request' }, undefined, 'data')
  await tick()
  const second = outbox.enqueue({ kind: 'response' }, undefined, 'data')
  const third = outbox.enqueue({ kind: 'response' }, undefined, 'data')
  await assert.rejects(third, { code: 'outbox-data-full' })
  await assert.rejects(second, { code: 'outbox-retired' })
  assert.equal(overflow, 1)
  assert.equal(outbox.retired, true)
  await assert.rejects(outbox.enqueue({ kind: 'response' }, undefined, 'data'), { code: 'outbox-closed' })
  gate.resolve()
  await first
  assert.deepEqual(sent, ['request'])
})

test('urgent queue overflow also triggers fallback instead of dropping terminal frames', async () => {
  let overflow = 0
  const sent = []
  const gate = deferred()
  const outbox = new ServiceOutbox(async value => {
    sent.push(value.kind)
    if (value.kind === 'request') await gate.promise
  }, 64, 128, 1, 256, () => { overflow++ })
  const first = outbox.enqueue({ kind: 'request' }, undefined, 'data')
  await tick()
  const terminal = outbox.enqueue({ kind: 'error' }, undefined, 'urgent')
  const overflowFrame = outbox.enqueue({ kind: 'error' }, undefined, 'urgent')
  await assert.rejects(overflowFrame, { code: 'outbox-urgent-full' })
  await assert.rejects(terminal, { code: 'outbox-retired' })
  assert.equal(overflow, 1)
  gate.resolve()
  await first
})

test('a retired outbox still drains queued revocation frames', async () => {
  const sent = []
  const gate = deferred()
  const outbox = new ServiceOutbox(async value => {
    sent.push(value.kind)
    if (value.kind === 'request') await gate.promise
  }, 1, 128, 256, 256, () => {})
  const first = outbox.enqueue({ kind: 'request' }, undefined, 'data')
  await tick()
  const revoke = outbox.enqueue({ kind: 'close-all' }, undefined, 'revoke')
  const second = outbox.enqueue({ kind: 'response' }, undefined, 'data')
  const third = outbox.enqueue({ kind: 'response' }, undefined, 'data')
  await assert.rejects(second, { code: 'outbox-retired' })
  await assert.rejects(third, { code: 'outbox-data-full' })
  gate.resolve()
  await Promise.all([first, revoke])
  await tick()
  assert.deepEqual(sent, ['request', 'close-all'])
})

function networkClient() {
  const client = new NetworkClient({}, { peerId: 'sa_a/devA' })
  client.presence = { peerId: 'sa_a/devA', challenge: 'a' }
  client.services = {
    closed: [],
    closeCarrier(peerId, carrier, error, notify) { this.closed.push({ peerId, carrier, error, notify }) },
    closeAll() {}, closePeer() {}, isActiveStream() { return false }, receive() {},
  }
  return client
}

test('network outbox overflow closes only that peer/carrier and retires the outbox', async () => {
  const client = networkClient()
  const peer = { peerId: 'sa_b/devB', challenge: 'b' }
  const gate = deferred()
  let sent = 0
  let wsClosed = false
  client.ws = { close() { wsClosed = true } }
  client.sendServiceNow = async () => { sent++; await gate.promise }
  const first = client.sendService(peer, { kind: 'request', streamId: 'first' }, 'relay')
  await tick()
  const pending = []
  for (let i = 0; i < 64; i++) pending.push(client.sendService(peer, { kind: 'request', streamId: 'q' + i }, 'relay'))
  const overflow = client.sendService(peer, { kind: 'request', streamId: 'overflow' }, 'relay')
  await assert.rejects(overflow, { code: 'outbox-data-full' })
  assert.equal(client.services.closed.length, 1)
  assert.deepEqual(
    { peerId: client.services.closed[0].peerId, carrier: client.services.closed[0].carrier, notify: client.services.closed[0].notify },
    { peerId: peer.peerId, carrier: 'relay', notify: true },
  )
  assert.equal(client.serviceOutboxes.size, 0)
  await assert.rejects(pending[0], { code: 'outbox-retired' })
  await Promise.allSettled(pending)
  assert.equal(wsClosed, false)
  gate.resolve()
  await first
  assert.equal(sent, 1)
})

test('network webrtc overflow also closes the direct link', async () => {
  const client = networkClient()
  const peer = { peerId: 'sa_b/devB', challenge: 'b' }
  let linkClosed = false
  client.direct = () => ({ ready: true, close() { linkClosed = true } })
  const gate = deferred()
  client.sendServiceNow = async () => { await gate.promise }
  const first = client.sendService(peer, { kind: 'request', streamId: 'first' }, 'webrtc')
  await tick()
  const pending = []
  for (let i = 0; i < 64; i++) pending.push(client.sendService(peer, { kind: 'request', streamId: 'q' + i }, 'webrtc'))
  const overflow = client.sendService(peer, { kind: 'request', streamId: 'overflow' }, 'webrtc')
  await assert.rejects(overflow, { code: 'outbox-data-full' })
  await Promise.allSettled(pending)
  assert.equal(linkClosed, true)
  assert.equal(client.services.closed[0].carrier, 'webrtc')
  assert.equal(client.services.closed[0].notify, false)
  gate.resolve()
  await first
})

test('outbox enqueue rejects immediately when the stream signal is aborted', async () => {
  const client = networkClient()
  const peer = { peerId: 'sa_b/devB', challenge: 'b' }
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(client.sendService(peer, { kind: 'request', streamId: 'x' }, 'relay', controller.signal), { code: 'cancelled' })
  assert.ok(problem)
})

test('outbox overflow sends the fallback close-all on a fresh outbox', async () => {
  const client = new NetworkClient({}, { peerId: 'sa_a/devA' })
  client.presence = { peerId: 'sa_a/devA', challenge: 'a' }
  const peer = { peerId: 'sa_b/devB', challenge: 'b' }
  client.peerCache.set(peer.peerId, peer)
  const state = {
    id: 'in-1', peer, carrier: 'relay', service: { id: 'omlx' },
    registration: { service: { id: 'omlx' }, epoch: 0 },
    generation: 5, closed: false, controller: new AbortController(),
    responseWindow: new Window(), bodyQueue: null,
    responseStarted: false, handlerStarted: false, bodyEnded: false,
    method: 'POST', path: '/v1/responses', headers: {},
  }
  client.services.incoming.set(state.id, state)
  const sent = []
  const gate = deferred()
  client.sendServiceNow = async (target, value) => {
    sent.push(value)
    if (value.kind === 'request') await gate.promise
  }
  const first = client.sendService(peer, { kind: 'request', streamId: 'first' }, 'relay')
  await tick()
  const pending = []
  for (let i = 0; i < 64; i++) pending.push(client.sendService(peer, { kind: 'request', streamId: 'q' + i }, 'relay'))
  const overflow = client.sendService(peer, { kind: 'request', streamId: 'overflow' }, 'relay')
  await assert.rejects(overflow, { code: 'outbox-data-full' })
  await Promise.allSettled(pending)
  for (let i = 0; i < 50 && !sent.some(value => value.kind === 'close-all'); i++) await tick()
  const closeAll = sent.find(value => value.kind === 'close-all')
  assert.ok(closeAll)
  assert.equal(closeAll.generation, 5)
  assert.equal(closeAll.carrier, 'relay')
  assert.equal(client.services.incoming.has('in-1'), false)
  assert.equal(client.serviceOutboxes.size, 1)
  gate.resolve()
  await first
})
