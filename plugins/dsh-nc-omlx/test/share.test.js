import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createShareService, matchesOmlxPath, OMLX_SERVICE_PATHS } from '../src/share.js'
import { SharePolicy } from '../src/share-policy.js'

async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

test('the omlx path whitelist excludes management and Chat Completions paths', () => {
  assert.deepEqual(OMLX_SERVICE_PATHS, [
    'GET /v1/models', 'GET /dsh/models', 'POST /v1/responses',
    'GET /v1/responses/:id', 'DELETE /v1/responses/:id',
  ])
  assert.equal(matchesOmlxPath('GET', '/v1/models'), true)
  assert.equal(matchesOmlxPath('GET', '/dsh/models'), true)
  assert.equal(matchesOmlxPath('POST', '/v1/responses'), true)
  assert.equal(matchesOmlxPath('GET', '/v1/responses/abc.def-1'), true)
  assert.equal(matchesOmlxPath('DELETE', '/v1/responses/abc'), true)
  assert.equal(matchesOmlxPath('POST', '/v1/chat/completions'), false)
  assert.equal(matchesOmlxPath('POST', '/v1/messages'), false)
  assert.equal(matchesOmlxPath('GET', '/api/status'), false)
  assert.equal(matchesOmlxPath('POST', '/v1/models/m1/load'), false)
  assert.equal(matchesOmlxPath('GET', '/v1/responses/a/b'), false)
  assert.equal(matchesOmlxPath('POST', '/v1/responses/abc'), false)
})

test('share service requires both sharing enabled and an allowed peer', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'nc-share-service-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const policy = new SharePolicy({ dataDir })
  const calls = []
  const service = createShareService({
    policy,
    getOmlx: () => ({ handle: async request => { calls.push(request); return { status: 200, headers: {}, body: [Buffer.from('ok')] } } }),
  })
  const peer = { peerId: 'sa_b/devB', subId: 'sa_b' }
  assert.equal(service.authorize(peer), false)
  await policy.setEnabled(true)
  assert.equal(service.authorize(peer), false)
  await policy.allow(peer.peerId)
  assert.equal(service.authorize(peer), true)
  assert.equal(service.authorize({ peerId: 'sa_c/devC', subId: 'sa_c' }), false)

  const ok = await service.handle({ method: 'GET', path: '/v1/models', headers: {}, signal: new AbortController().signal })
  assert.equal(ok.status, 200)
  assert.equal((await collect(ok.body)).toString(), 'ok')
  assert.equal(calls.length, 1)

  const bad = await service.handle({ method: 'POST', path: '/v1/chat/completions', headers: {}, signal: new AbortController().signal })
  assert.equal(bad.status, 404)
  assert.equal(calls.length, 1)

  const noOmlx = createShareService({ policy, getOmlx: () => null })
  const unavailable = await noOmlx.handle({ method: 'GET', path: '/v1/models', headers: {}, signal: new AbortController().signal })
  assert.equal(unavailable.status, 503)
  assert.equal(JSON.parse((await collect(unavailable.body)).toString()).error.code, 'omlx-unavailable')

  await policy.setEnabled(false)
  const disabled = await service.handle({ method: 'GET', path: '/v1/models', headers: {}, signal: new AbortController().signal })
  assert.equal(disabled.status, 503)
  assert.equal(JSON.parse((await collect(disabled.body)).toString()).error.code, 'sharing-disabled')
})
