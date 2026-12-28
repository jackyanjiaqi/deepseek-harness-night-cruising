import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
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
        subset.webServer = {
          register(route) { routes.push(route); return () => {} },
        }
      }
      callback(childFor(subset))
    },
  }
  return { ctx, provided, routes, dispose() { for (const disposer of disposers.splice(0).reverse()) disposer() } }
}

test('nc-omlx apply registers the omlx service, routes and policy revocations', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'nc-omlx-apply-'))
  const previousBase = process.env.OMLX_BASE_PATH
  const previousPort = process.env.OMLX_PORT
  process.env.OMLX_BASE_PATH = dataDir
  process.env.OMLX_PORT = '9'
  t.after(async () => {
    if (previousBase === undefined) delete process.env.OMLX_BASE_PATH
    else process.env.OMLX_BASE_PATH = previousBase
    if (previousPort === undefined) delete process.env.OMLX_PORT
    else process.env.OMLX_PORT = previousPort
    await rm(dataDir, { recursive: true, force: true })
  })
  const registered = []
  const calls = []
  let disposed = 0
  const phone = {
    register(service, options) {
      registered.push({ service, options })
      return () => { disposed++ }
    },
    closePeer(peerId, error) { calls.push(['closePeer', peerId, error.code]) },
    closeService(serviceId, error) { calls.push(['closeService', serviceId, error.code]) },
    closeSubId(subId, error) { calls.push(['closeSubId', subId, error.code]) },
    peers: async () => [],
  }
  const plugin = createPluginCtx({ phoneMeshServices: phone, webServer: {} })
  apply(plugin.ctx, { dataDir })
  t.after(() => plugin.dispose())
  const local = plugin.provided.get('omlxLocal')
  assert.ok(local)
  assert.equal(plugin.routes.length, 1)
  assert.equal(plugin.routes[0].path, '/nc-omlx')
  assert.equal(plugin.routes[0].auth, 'required')
  assert.equal(registered.length, 1)
  assert.equal(registered[0].service.id, 'omlx')
  assert.equal(registered[0].options.subId, null)
  const service = registered[0].service
  const peer = { peerId: 'sa_b/devB', subId: 'sa_b' }
  assert.equal(service.authorize(peer), false)
  await local.policy.setEnabled(true)
  await local.policy.allow(peer.peerId)
  assert.equal(service.authorize(peer), true)
  await local.policy.disallow(peer.peerId)
  assert.deepEqual(calls.at(-1), ['closePeer', peer.peerId, 'sharing-revoked'])
  await local.policy.allowSubId('sa_b')
  await local.policy.disallowSubId('sa_b')
  assert.deepEqual(calls.at(-1), ['closeSubId', 'sa_b', 'sharing-revoked'])
  await local.policy.setEnabled(false)
  assert.deepEqual(calls.at(-1), ['closeService', 'omlx', 'sharing-disabled'])
  assert.equal(service.authorize(peer), false)
  plugin.dispose()
  assert.equal(disposed, 1)
})
