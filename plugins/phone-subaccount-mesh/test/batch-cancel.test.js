import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { NetworkClient } from '../src/network.js'
import { service } from './helpers.js'

async function runBatch(count, newestFirst, upstreamError = false) {
  const a = new NetworkClient({}, { peerId: 'sa_a/devA', subId: 'sa_a', challenge: 'A' })
  const b = new NetworkClient({}, { peerId: 'sa_b/devB', subId: 'sa_b', challenge: 'B' })
  const streams = []
  const failedBodies = []
  const bulk = []
  let aborted = 0
  let ended = 0
  for (const [self, other] of [[a, b], [b, a]]) {
    self.presence = self.id
    self.ws = { readyState: 1, bufferedAmount: 0 }
    self.permitted = async () => other.id
    self.relay = (peer, value) => {
      if (value.kind.endsWith('-all')) bulk.push([value.kind, value.generation])
      void other.services.receive(self.id, value, 'relay')
    }
  }
  a.services.register(service('omlx', async ({ signal }) => ({
    status: 200,
    body: (async function* () {
      await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => { aborted++; resolve() }, { once: true })
        failedBodies.push(() => reject(new Error('simulated upstream error')))
      })
    })(),
  })))
  try {
    for (let i = 0; i < count; i++) {
      const stream = await b.services.open(a.id.peerId, 'omlx', {
        path: '/v1/responses', method: 'POST', body: Buffer.from('{}'),
      })
      streams.push(stream)
      void Array.fromAsync(stream.body).catch(() => { ended++ })
    }
    await tick()
    const actions = upstreamError ? failedBodies : streams.map(stream => () => stream.cancel())
    for (const act of newestFirst ? actions.reverse() : actions) act()
    await tick()
    await tick()
    assert.equal(a.services.incoming.size, 0, 'provider residual streams')
    assert.equal(b.services.outgoing.size, 0, 'consumer residual streams')
    assert.equal(aborted, count, 'provider handlers aborted')
    assert.equal(ended, count, 'consumer bodies ended')
    if (count > 256) {
      assert.ok(bulk.some(([kind, generation]) => (kind === (upstreamError ? 'close-all' : 'cancel-all')) && generation >= count), 'bulk fallback generation covers finished streams')
      // Replaying a late fallback must not terminate the next generation.
      const next = await b.services.open(a.id.peerId, 'omlx', { path: '/v1/models', method: 'GET' })
      for (const [kind, generation] of bulk) {
        const [from, to] = kind === 'cancel-all' ? [b, a] : [a, b]
        await to.services.receive(from.id, { kind, generation, carrier: 'relay' }, 'relay')
      }
      assert.equal(a.services.incoming.size, 1)
      assert.equal(b.services.outgoing.size, 1)
      next.cancel()
      await tick()
      assert.equal(a.services.incoming.size + b.services.outgoing.size, 0)
    }
  } finally {
    a.services.closeAll()
    b.services.closeAll()
  }
}

test('outbox overflow fallback covers already-finished stream generations', async () => {
  for (const [count, newestFirst] of [[258, false], [258, true], [300, true]]) {
    await runBatch(count, newestFirst, false)
  }
  for (const newestFirst of [false, true]) await runBatch(300, newestFirst, true)
})
