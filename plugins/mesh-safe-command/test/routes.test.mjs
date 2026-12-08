import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { apply } from '../index.js'

function fakeCtx() {
  const services = new Map()
  const routes = []
  services.set('webServer', { register(route) { routes.push(route); return () => {} } })
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    provide(name, value) { services.set(name, value) },
    get(name) { return services.get(name) },
    inject(deps, cb) { if (deps.every(d => services.has(d))) cb(ctx) },
    effect(fn) { return fn() },
    webServer: services.get('webServer'),
  }
  ctx.__routes = routes
  return ctx
}

async function callRoute(route, { url, method = 'GET', body = null, principal = { kind: 'owner' } }) {
  const req = {
    url, method,
    [Symbol.asyncIterator]: async function* () { if (body) yield Buffer.from(JSON.stringify(body)) },
  }
  const res = {
    status: null, headers: {}, body: null,
    setHeader(k, v) { this.headers[k] = v },
    writeHead(status) { this.status = status },
    end(value) { this.body = value },
  }
  await route.handler(req, res, { principal })
  return { status: res.status, body: res.body ? JSON.parse(res.body) : null, headers: res.headers }
}

test('routes: owner-only, state/enable/library roundtrip', async () => {
  const ctx = fakeCtx()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msc-routes-'))
  apply(ctx, { dataDir: dir, encryptAtRest: false })
  const route = ctx.__routes[0]
  assert.equal(route.path, '/mesh-safe-command/api')
  assert.equal(route.auth, 'required')

  // non-owner rejected
  const denied = await callRoute(route, { url: '/mesh-safe-command/api/state', principal: { kind: 'anonymous' } })
  assert.equal(denied.status, 403)

  // owner reads state
  const state = await callRoute(route, { url: '/mesh-safe-command/api/state' })
  assert.equal(state.status, 200)
  assert.equal(state.body.state.enabled, false)

  // owner enables + selects
  const cmd = (await callRoute(route, { url: '/mesh-safe-command/api/library' })).body.find(r => r.hasTextOutput)
  await callRoute(route, { url: '/mesh-safe-command/api/enable', method: 'POST', body: { enabled: true } })
  await callRoute(route, { url: '/mesh-safe-command/api/remote-selected', method: 'POST', body: { ids: [cmd.id] } })
  const after = await callRoute(route, { url: '/mesh-safe-command/api/state' })
  assert.equal(after.body.state.enabled, true)
  assert.deepEqual(after.body.state.remoteSelected, [cmd.id])

  // session-menu reflects open set
  const menu = await callRoute(route, { url: '/mesh-safe-command/api/session-menu', method: 'POST', body: { sessionId: 's1' } })
  assert.equal(menu.status, 200)
  assert.equal(menu.body.items.length, 1)

  // unknown route 404
  const nf = await callRoute(route, { url: '/mesh-safe-command/api/nope' })
  assert.equal(nf.status, 404)
})
test('routes: binding ensure/save/delete and draft apply roundtrip', async () => {
  const ctx = fakeCtx()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msc-routes2-'))
  apply(ctx, { dataDir: dir, encryptAtRest: false })
  const route = ctx.__routes[0]

  await callRoute(route, { url: '/mesh-safe-command/api/binding/ensure', method: 'POST', body: { sessionId: 's1' } })
  const cmd = (await callRoute(route, { url: '/mesh-safe-command/api/library' })).body.find(r => r.hasTextOutput)
  await callRoute(route, { url: '/mesh-safe-command/api/binding/save', method: 'POST', body: { sessionId: 's1', sessionSelected: [cmd.id], quickReplies: ['qr1'] } })
  const binding = await callRoute(route, { url: '/mesh-safe-command/api/binding', method: 'POST', body: { sessionId: 's1' } })
  assert.deepEqual(binding.body.sessionSelected, [cmd.id])
  assert.deepEqual(binding.body.quickReplies, ['qr1'])

  const draft = await callRoute(route, { url: '/mesh-safe-command/api/draft/save', method: 'POST', body: { title: 'd', text: 'draft-text', boundSessionId: 's1' } })
  const applied = await callRoute(route, { url: '/mesh-safe-command/api/draft/apply', method: 'POST', body: { draftId: draft.body.id } })
  assert.equal(applied.status, 200)
  const after = await callRoute(route, { url: '/mesh-safe-command/api/binding', method: 'POST', body: { sessionId: 's1' } })
  assert.ok(after.body.quickReplies.some(q => (q.content ?? q) === 'draft-text'))

  await callRoute(route, { url: '/mesh-safe-command/api/binding/delete', method: 'POST', body: { sessionId: 's1' } })
  assert.equal((await callRoute(route, { url: '/mesh-safe-command/api/binding', method: 'POST', body: { sessionId: 's1' } })).body, null)
  const drafts = (await callRoute(route, { url: '/mesh-safe-command/api/drafts' })).body
  assert.ok(drafts.some(d => d.text === 'draft-text' && d.boundSessionId === null))
})

test('routes: new command / quick reply default-follow via HTTP when switch on', async () => {
  const ctx = fakeCtx()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msc-follow-'))
  apply(ctx, { dataDir: dir, encryptAtRest: false })
  const route = ctx.__routes[0]
  await callRoute(route, { url: '/mesh-safe-command/api/enable', method: 'POST', body: { enabled: true } })
  const rec = (await callRoute(route, { url: '/mesh-safe-command/api/library/save', method: 'POST', body: { title: 'n', text: 't', command: 'response', hasTextOutput: true } })).body
  const state = (await callRoute(route, { url: '/mesh-safe-command/api/state' })).body.state
  assert.ok(state.remoteSelected.includes(rec.id), 'new command selected when global enabled')
  await callRoute(route, { url: '/mesh-safe-command/api/binding/ensure', method: 'POST', body: { sessionId: 's1' } })
  await callRoute(route, { url: '/mesh-safe-command/api/binding/save', method: 'POST', body: { sessionId: 's1', sessionEnabled: true } })
  await callRoute(route, { url: '/mesh-safe-command/api/binding/save', method: 'POST', body: { sessionId: 's1', quickReplies: [{ id: 'qrN', title: 'q', content: 'c' }] } })
  const b = (await callRoute(route, { url: '/mesh-safe-command/api/binding', method: 'POST', body: { sessionId: 's1' } })).body
  assert.ok(b.sessionSelected.includes('qrN'), 'new quick reply selected when session enabled')
})
