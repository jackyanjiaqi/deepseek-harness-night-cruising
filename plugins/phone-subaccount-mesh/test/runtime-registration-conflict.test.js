import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Runtime } from '../index.js'
import { problem } from '../src/identity.js'

function fakeClient(subId) {
  const registrations = new Map()
  const calls = []
  return {
    id: { subId, devicePub: 'dev-' + subId },
    presence: {},
    links: new Map(),
    peerCache: new Map(),
    registrations,
    calls,
    services: {
      register(service) {
        if (registrations.has(service.id)) throw problem(409, 'service-registration-conflict')
        registrations.set(service.id, service)
        return () => { registrations.delete(service.id) }
      },
      closePeer(...args) { calls.push(['closePeer', ...args]) },
      closeService(...args) { calls.push(['closeService', ...args]) },
      closeAll() { calls.push(['closeAll']) },
    },
    close() { calls.push(['close']) },
  }
}

function setup(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'subaccount-runtime-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const runtime = new Runtime()
  t.after(() => {
    runtime.dispose()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(home, { recursive: true, force: true })
  })
  return runtime
}

const svc = id => ({ id, authorize: () => true, handle: async () => ({ status: 200, headers: {}, body: [] }) })

test('Runtime rejects overlapping same-id service registrations', t => {
  const runtime = setup(t)
  const disposeA = runtime.registerService(svc('omlx'))
  assert.throws(() => runtime.registerService(svc('omlx'), { subId: 'sa_a' }), { code: 'service-registration-conflict' })
  assert.throws(() => runtime.registerService(svc('omlx')), { code: 'service-registration-conflict' })
  disposeA()
  const disposeB = runtime.registerService(svc('omlx'), { subId: 'sa_a' })
  assert.throws(() => runtime.registerService(svc('omlx')), { code: 'service-registration-conflict' })
  assert.throws(() => runtime.registerService(svc('omlx'), { subId: 'sa_a' }), { code: 'service-registration-conflict' })
  const disposeC = runtime.registerService(svc('omlx'), { subId: 'sa_b' })
  disposeB()
  disposeC()
  // Disposal frees the id for a new registration.
  runtime.registerService(svc('omlx'))
})

test('specified subId registrations coexist and apply only to matching clients', t => {
  const runtime = setup(t)
  const clientA = fakeClient('sa_a')
  const clientB = fakeClient('sa_b')
  runtime.clients.set('sa_a', clientA)
  runtime.clients.set('sa_b', clientB)
  const disposeA = runtime.registerService(svc('omlx'), { subId: 'sa_a' })
  const disposeB = runtime.registerService(svc('omlx'), { subId: 'sa_b' })
  assert.equal(clientA.registrations.has('omlx'), true)
  assert.equal(clientB.registrations.has('omlx'), true)
  disposeA()
  assert.equal(clientA.registrations.has('omlx'), false)
  assert.equal(clientB.registrations.has('omlx'), true)
  disposeB()
  assert.equal(clientB.registrations.has('omlx'), false)
})

test('wildcard registrations apply to current and later clients; disposal clears them', t => {
  const runtime = setup(t)
  const clientA = fakeClient('sa_a')
  runtime.clients.set('sa_a', clientA)
  const dispose = runtime.registerService(svc('omlx'))
  assert.equal(clientA.registrations.has('omlx'), true)
  const clientB = fakeClient('sa_b')
  runtime.applyServicesToClient(clientB)
  assert.equal(clientB.registrations.has('omlx'), true)
  dispose()
  assert.equal(clientA.registrations.has('omlx'), false)
  assert.equal(clientB.registrations.has('omlx'), false)
})

test('Runtime validates service shape and forwards closeService scope', t => {
  const runtime = setup(t)
  assert.throws(() => runtime.registerService({ id: 'bad', handle: async () => ({}) }), { code: 'invalid-service' })
  const client = fakeClient('sa_a')
  runtime.clients.set('sa_a', client)
  runtime.closeService('omlx', problem(403, 'revoked'), 'outgoing')
  assert.deepEqual(client.calls.at(-1), ['closeService', 'omlx', problem(403, 'revoked'), true, 'outgoing'])
  runtime.closePeer('sa_b/devB', problem(403, 'peer-revoked'))
  assert.equal(client.calls.at(-1)[0], 'closePeer')
})
