// Shared in-memory transport harness for ServiceHub tests.
import { problem } from '../src/identity.js'
import { ServiceHub } from '../src/services.js'

export const tick = () => new Promise(resolve => setImmediate(resolve))

export async function waitFor(predicate, { attempts = 200 } = {}) {
  for (let i = 0; i < attempts; i++) {
    if (await predicate()) return
    await tick()
  }
  throw new Error('waitFor timed out')
}

export function deferred() {
  return Promise.withResolvers()
}

export function makePair({ webrtc = false, directA = webrtc, directB = webrtc } = {}) {
  const peerA = { peerId: 'sa_a/devA', subId: 'sa_a', challenge: 'chalA', webRTC: true }
  const peerB = { peerId: 'sa_b/devB', subId: 'sa_b', challenge: 'chalB', webRTC: true }
  const linkA = { ready: directA, close() {} }
  const linkB = { ready: directB, close() {} }
  let hubA, hubB
  const clientA = {
    peerCache: new Map(), peers: new Map([[peerB.peerId, peerB]]),
    sent: [], relayed: [],
    direct: () => (directA ? linkA : null),
    async permitted(peerId) {
      const peer = this.peers.get(peerId)
      if (!peer) throw problem(403, 'peer-unavailable')
      return peer
    },
    async sendService(peer, value, carrier, signal) {
      if (signal?.aborted) throw problem(499, 'cancelled')
      this.sent.push({ ...value, carrier })
      await hubB.receive(peerA, value, carrier)
    },
    async relayService(peerId, value) {
      this.relayed.push(value)
      await hubB.receive(peerA, { type: 'service', ...value }, 'relay')
    },
  }
  const clientB = {
    peerCache: new Map(), peers: new Map([[peerA.peerId, peerA]]),
    sent: [], relayed: [],
    direct: () => (directB ? linkB : null),
    async permitted(peerId) {
      const peer = this.peers.get(peerId)
      if (!peer) throw problem(403, 'peer-unavailable')
      return peer
    },
    async sendService(peer, value, carrier, signal) {
      if (signal?.aborted) throw problem(499, 'cancelled')
      this.sent.push({ ...value, carrier })
      await hubA.receive(peerB, value, carrier)
    },
    async relayService(peerId, value) {
      this.relayed.push(value)
      await hubA.receive(peerB, { type: 'service', ...value }, 'relay')
    },
  }
  hubA = new ServiceHub(clientA)
  hubB = new ServiceHub(clientB)
  clientA.peerCache.set(peerB.peerId, peerB)
  clientB.peerCache.set(peerA.peerId, peerA)
  return { hubA, hubB, clientA, clientB, peerA, peerB, linkA, linkB }
}

export function service(id, handle, options = {}) {
  return {
    id,
    title: options.title ?? id,
    version: options.version ?? 1,
    protocol: 'dsh-service-stream/v1',
    paths: options.paths ?? ['GET /v1/models', 'POST /v1/responses', 'GET /dsh/models'],
    authorize: options.authorize ?? (() => true),
    ...(options.match ? { match: options.match } : {}),
    handle,
  }
}

export async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}
