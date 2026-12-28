import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { NetworkClient } from '../src/network.js'
import { frameCrypto, hello } from '../src/channel.js'
import { digest, encodedKey, problem, proof } from '../src/identity.js'
import { canonical, subDomainIdOf } from '../src/domain.js'
import { rtcAvailable } from '../src/rtc.js'

function setup() {
  const keys = generateKeyPairSync('x25519')
  const senderKeys = generateKeyPairSync('x25519')
  const client = new NetworkClient({}, { peerId: 'sa_b/devB' })
  client.ephemeral = keys
  client.presence = { peerId: 'sa_b/devB', challenge: 'b1', xpk: encodedKey(keys.publicKey) }
  const peer = { peerId: 'sa_a/devA', subId: 'sa_a', challenge: 'a1', xpk: encodedKey(senderKeys.publicKey) }
  client.permitted = async peerId => {
    assert.equal(peerId, peer.peerId)
    return peer
  }
  const frames = []
  client.ws = { readyState: 1, send(data) { frames.push(JSON.parse(data)) } }
  const encrypt = (seq, carrier, value) =>
    frameCrypto(senderKeys.privateKey, client.presence, peer, client.presence, seq, carrier).encrypt(value)
  return { client, keys, senderKeys, peer, frames, encrypt }
}

test('relay command replies still dispatch when WebRTC is available', async () => {
  const { client, senderKeys, peer, frames, encrypt } = setup()
  let calls = 0
  client.registerCommand('SESSION_INVOKE', async value => {
    calls++
    assert.equal(value.id, 'cmd-1')
    return { ok: true }
  })
  await client.receive({ from: peer.peerId, presence: peer, seq: 1, ciphertext: encrypt(1, 'relay', { type: 'SESSION_INVOKE', id: 'cmd-1' }) }, 'relay')
  assert.equal(rtcAvailable, true)
  assert.equal(calls, 1)
  assert.equal(frames.length, 1)
  assert.equal(frames[0].type, 'relay')
  const clear = frameCrypto(senderKeys.privateKey, client.presence, client.presence, peer, frames[0].seq, 'relay').decrypt(frames[0].ciphertext)
  assert.equal(clear.type, 'SESSION_INVOKE/reply')
  assert.equal(clear.ok, true)
  // Duplicate sequence numbers are ignored.
  await client.receive({ from: peer.peerId, presence: peer, seq: 1, ciphertext: encrypt(1, 'relay', { type: 'SESSION_INVOKE', id: 'cmd-1' }) }, 'relay')
  assert.equal(calls, 1)
})

test('service frames dispatch to ServiceHub before WebRTC signalling', async () => {
  const { client, peer, frames, encrypt } = setup()
  const calls = []
  client.services.receive = async (p, value, carrier) => { calls.push([value.kind, p.peerId, carrier]) }
  client.registerCommand('SESSION_INVOKE', async () => { calls.push(['command']); return {} })
  await client.receive({ from: peer.peerId, presence: peer, seq: 2, ciphertext: encrypt(2, 'relay', { type: 'service', kind: 'describe', id: 'd1' }) }, 'relay')
  assert.deepEqual(calls, [['describe', peer.peerId, 'relay']])
  assert.equal(frames.length, 0)
})

test('non-service frames recheck live permission even with a cached peer', async () => {
  const { client, peer, frames, encrypt } = setup()
  client.peerCache.set(peer.peerId, peer)
  client.permitted = async () => { throw problem(403, 'peer-unavailable') }
  let calls = 0
  client.registerCommand('SESSION_INVOKE', async () => { calls++; return {} })
  await client.receive({ from: peer.peerId, presence: peer, seq: 3, ciphertext: encrypt(3, 'relay', { type: 'SESSION_INVOKE', id: 'cmd-2' }) }, 'relay')
  assert.equal(calls, 0)
  assert.equal(frames.length, 0)
})

test('only data frames of an active service stream may use the cached peer', async () => {
  const { client, peer, encrypt } = setup()
  client.peerCache.set(peer.peerId, peer)
  client.permitted = async () => { throw problem(403, 'peer-unavailable') }
  const calls = []
  client.services.isActiveStream = () => true
  client.services.receive = async (p, value, carrier) => { calls.push([value.kind, value.streamId, p.peerId, carrier]) }
  await client.receive({ from: peer.peerId, presence: peer, seq: 4, ciphertext: encrypt(4, 'relay', { type: 'service', kind: 'request', streamId: 's1', data: '' }) }, 'relay')
  assert.deepEqual(calls, [['request', 's1', peer.peerId, 'relay']])
})

test('peers() drops offline peers, their streams and their outboxes', async () => {
  const { client, peer } = setup()
  client.api = async route => {
    assert.equal(route, '/mesh/peers')
    return { peers: [] }
  }
  client.peerCache.set(peer.peerId, peer)
  client.linkStates.set(peer.peerId, 'direct')
  const waiting = assert.rejects(client.waitLinkCreated(peer.peerId), { code: 'peer-unavailable' })
  const closedPeers = []
  client.services.closePeer = (peerId, error, notify) => closedPeers.push([peerId, error.code, notify])
  const closedOutboxes = []
  client.serviceOutboxes.set(peer.peerId + '|relay|' + peer.challenge, { close(error) { closedOutboxes.push(error.code) } })
  assert.deepEqual(await client.peers(), [])
  assert.equal(client.peerCache.has(peer.peerId), false)
  assert.equal(client.linkWaiters.size, 0)
  await waiting
  assert.deepEqual(closedPeers, [[peer.peerId, 'peer-unavailable', false]])
  assert.deepEqual(closedOutboxes, ['peer-unavailable'])
  assert.equal(client.serviceOutboxes.size, 0)
})

test('cleanup closes outboxes, clears caches and rejects pending describes', async () => {
  const { client, peer } = setup()
  client.peerCache.set(peer.peerId, peer)
  const closed = []
  client.serviceOutboxes.set('k', { close(error) { closed.push(error.code) } })
  client.services.closeAll = error => closed.push(error.code)
  await client.cleanup()
  assert.deepEqual(closed, ['mesh-offline', 'mesh-offline'])
  assert.equal(client.peerCache.size, 0)
  assert.equal(client.serviceOutboxes.size, 0)
})

test('network receive only trusts cached presence for the carrier of an active service stream', async () => {
  const { client, peer, encrypt } = setup()
  client.peerCache.set(peer.peerId, peer)
  client.permitted = async () => { throw problem(403, 'peer-unavailable') }
  const calls = []
  client.services.receive = async (p, value, carrier) => { calls.push([value.kind, value.streamId, p.peerId, carrier]) }
  client.services.incoming.set('s1', { id: 's1', peer, carrier: 'relay' })
  // Wrong carrier: isActiveStream is false, so realtime permitted() is required and throws.
  await client.receive({ from: peer.peerId, presence: peer, seq: 5, ciphertext: encrypt(5, 'webrtc', { type: 'service', kind: 'request', streamId: 's1', data: '' }) }, 'webrtc')
  assert.deepEqual(calls, [])
  // Matching carrier: cached presence is allowed and the frame reaches ServiceHub.
  await client.receive({ from: peer.peerId, presence: peer, seq: 6, ciphertext: encrypt(6, 'relay', { type: 'service', kind: 'request', streamId: 's1', data: '' }) }, 'relay')
  assert.deepEqual(calls, [['request', 's1', peer.peerId, 'relay']])
})

test('a replaced relay peer invalidates the old session before caching the new presence', async () => {
  const issuer = generateKeyPairSync('ed25519')
  const device = generateKeyPairSync('ed25519')
  const pin = encodedKey(issuer.publicKey)
  const devicePubSpki = encodedKey(device.publicKey)
  const id = key => digest(Buffer.from(key, 'base64url')).slice(0, 22)
  const subId = 'sa_a'
  const devicePub = id(devicePubSpki)
  const peerId = subId + '/' + devicePub
  const presence = {
    v: 1, typ: 'dsh-subaccount-presence', purpose: 'mesh/connect', aud: 'dsh-phone-subaccount-mesh',
    parent: null, iss: id(pin), subId, domainId: subDomainIdOf(null, subId), devicePubSpki, devicePub, peerId,
    exp: Math.floor(Date.now() / 1000) + 120, challenge: 'a'.repeat(43), xpk: encodedKey(generateKeyPairSync('x25519').publicKey),
  }
  presence.deviceSig = proof(device.privateKey, hello(presence))
  presence.sig = proof(issuer.privateKey, canonical(presence))
  const client = new NetworkClient({ pin }, { peerId: 'sa_b/devB' })
  client.presence = { challenge: 'ready' }
  client.api = async () => ({ peers: [{ peerId, presence }] })
  client.peerCache.set(peerId, { ...presence, challenge: 'old' })
  client.linkStates.set(peerId, 'relay')
  const pending = Promise.withResolvers()
  client.services.describes.set('pending', { peerId, reject: pending.reject })
  const rejected = assert.rejects(pending.promise, { code: 'peer-unavailable' })
  await client.peers()
  assert.equal(client.services.describes.size, 0)
  await rejected
  assert.equal(client.peerCache.get(peerId).challenge, presence.challenge)
  assert.equal(client.linkState(peerId), 'peer-online')
})
