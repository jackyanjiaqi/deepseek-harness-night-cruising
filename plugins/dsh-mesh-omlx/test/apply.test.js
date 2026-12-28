import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'

function createPluginCtx(services) {
  const provided = new Map()
  const disposers = []
  const routes = []
  const childFor = subset => ({
    ...subset,
    get: name => subset[name],
    effect(fn) { const disposer = fn(); if (typeof disposer === 'function') disposers.push(disposer); return disposer },
  })
  const ctx = {
    logger: { debug() {}, warn() {}, info() {} },
    provide(name, value) { provided.set(name, value) },
    effect(fn) { const disposer = fn(); if (typeof disposer === 'function') disposers.push(disposer); return disposer },
    inject(names, callback) {
      const subset = {}
      for (const name of names) {
        if (!services[name]) return
        subset[name] = services[name]
      }
      if (names.includes('webServer')) {
        subset.webServer = { register(route) { routes.push(route); return () => {} } }
      }
      callback(childFor(subset))
    },
  }
  return { ctx, provided, routes, dispose() { for (const disposer of disposers.splice(0).reverse()) disposer() } }
}

test('mesh-omlx apply provides remoteOmlx, registers routes and stops the bridge on dispose', async t => {
  const calls = []
  const phone = {
    linkState: () => 'direct',
    peers: async () => [{ peerId: 'sa_a/devA', subId: 'sa_a', displayName: 'A', carrier: 'direct' }],
    async describe(peerId) { calls.push(['describe', peerId]); return [{ id: 'omlx' }] },
    async open(peerId, serviceId, request) {
      calls.push(['open', peerId, serviceId, request.method, request.path])
      return {
        status: 200, headers: { 'content-type': 'application/json' },
        body: (async function* () {
          yield Buffer.from(JSON.stringify({ models: [{ id: 'm1', displayName: 'M1', contextWindow: 32768 }] }))
        })(),
      }
    },
    async connect(peerId) { calls.push(['connect', peerId]); return { peerId, transport: 'webrtc' } },
  }
  const plugin = createPluginCtx({ phoneMeshServices: phone, webServer: {} })
  apply(plugin.ctx)
  t.after(() => plugin.dispose())
  const remote = plugin.provided.get('remoteOmlx')
  assert.ok(remote)
  assert.equal(plugin.routes.length, 1)
  assert.equal(plugin.routes[0].path, '/mesh-omlx')
  assert.equal(plugin.routes[0].auth, 'required')
  const selected = await remote.select('sa_a/devA')
  assert.equal(selected.selected, 'sa_a/devA')
  assert.equal(remote.models()[0].id, 'm1')
  assert.ok(calls.some(call => call[0] === 'connect'))
  const bridge = await remote.bridge()
  assert.equal(bridge.providerId, 'dsh_omlx')
  assert.match(bridge.baseURL, /^http:\/\/127\.0\.0\.1:\d+\/v1$/)
  const health = await fetch(bridge.baseURL.replace(/\/v1$/, '') + '/health', {
    headers: { authorization: 'Bearer ' + bridge.token },
  })
  assert.equal(health.status, 200)
  plugin.dispose()
  await assert.rejects(fetch(bridge.baseURL + '/models', { headers: { authorization: 'Bearer ' + bridge.token } }))
})
