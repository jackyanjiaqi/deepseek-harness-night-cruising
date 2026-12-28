import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile, readFile, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { SharePolicy } from '../src/share-policy.js'

async function dir(t) {
  const value = await mkdtemp(path.join(tmpdir(), 'nc-share-policy-'))
  t.after(() => rm(value, { recursive: true, force: true }))
  return value
}

test('sharing starts disabled and empty even when config pre-authorizes peers', async t => {
  const dataDir = await dir(t)
  const policy = new SharePolicy({
    dataDir,
    config: { share: true, allowedPeers: ['sa_b/devB'], allowedSubIds: ['sa_b'] },
  })
  assert.equal(policy.enabled, false)
  assert.equal(policy.allowedPeers.size, 0)
  assert.equal(policy.allowedSubIds.size, 0)
  assert.deepEqual(policy.lastState, { enabled: true, allowedPeers: ['sa_b/devB'], allowedSubIds: ['sa_b'] })
  assert.equal(policy.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), false)
})

test('policy persists deniedPeers and last intent but never auto-restores sharing', async t => {
  const dataDir = await dir(t)
  const policy = new SharePolicy({ dataDir })
  await policy.setEnabled(true)
  await policy.allow('sa_b/devB')
  assert.equal(policy.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), true)
  const file = path.join(dataDir, 'share.json')
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  const saved = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(saved.enabled, true)
  assert.deepEqual(saved.allowedPeers, ['sa_b/devB'])
  await policy.disallow('sa_b/devB')
  assert.equal(policy.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), false)

  const restarted = new SharePolicy({ dataDir })
  assert.equal(restarted.enabled, false)
  assert.equal(restarted.allowedPeers.size, 0)
  assert.equal(restarted.allowedSubIds.size, 0)
  assert.deepEqual([...restarted.deniedPeers], ['sa_b/devB'])
  // lastState shows the last persisted intent (sharing was still enabled then).
  assert.equal(restarted.lastState.enabled, true)
  assert.equal(restarted.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), false)
  await restarted.setEnabled(true)
  await restarted.allowSubId('sa_b')
  assert.equal(restarted.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), false)
  await restarted.allow('sa_c/devC')
  assert.equal(restarted.allows({ peerId: 'sa_c/devC', subId: 'sa_c' }), true)
})

test('disallow overrides allowedSubIds and revokes before a failing save', async t => {
  const dataDir = await dir(t)
  const revocations = []
  const serviceRevocations = []
  const policy = new SharePolicy({
    dataDir,
    onRevoke: peerId => { revocations.push(peerId) },
    onServiceRevoke: () => { serviceRevocations.push(true) },
  })
  await policy.setEnabled(true)
  await policy.allowSubId('sa_b')
  assert.equal(policy.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), true)
  await policy.disallow('sa_b/devB')
  assert.deepEqual(revocations, ['sa_b/devB'])
  assert.equal(policy.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), false)
  await policy.setEnabled(false)
  assert.deepEqual(serviceRevocations, [true])

  // Force a save failure: the dataDir path is an existing regular file.
  const blocker = path.join(dataDir, 'blocker')
  await writeFile(blocker, 'x')
  const broken = new SharePolicy({
    dataDir: blocker,
    onRevoke: peerId => { revocations.push(peerId) },
    onServiceRevoke: () => { serviceRevocations.push(true) },
  })
  broken.enabled = true
  broken.allowedSubIds.add('sa_b')
  await assert.rejects(broken.disallow('sa_b/devB'))
  assert.equal(broken.persistError, 'EEXIST')
  assert.deepEqual(revocations.at(-1), 'sa_b/devB')
  assert.equal(broken.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), false)
  await assert.rejects(broken.setEnabled(false))
  assert.equal(broken.enabled, false)
  assert.equal(serviceRevocations.at(-1), true)
})

test('a corrupt share file fails closed and reports loadError', async t => {
  const dataDir = await dir(t)
  await writeFile(path.join(dataDir, 'share.json'), '{broken')
  const policy = new SharePolicy({ dataDir, config: { share: true } })
  assert.equal(policy.enabled, false)
  assert.equal(policy.allowedPeers.size, 0)
  assert.equal(policy.loadError, 'invalid-share-policy')
  assert.equal(policy.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), false)
})

test('overlapping saves publish each snapshot in order and revoke immediately', async t => {
  const dataDir = await dir(t)
  const peer = { peerId: 'sa_b/devB', subId: 'sa_b' }
  const gate = Promise.withResolvers()
  const revoked = []
  const policy = new SharePolicy({ dataDir, onRevoke(peerId) {
    revoked.push(peerId)
    return gate.promise
  } })
  await policy.setEnabled(true)
  const observe = async operation => {
    await operation
    return { saved: JSON.parse(readFileSync(policy.file, 'utf8')), lastState: policy.lastState }
  }
  const allow = observe(policy.allow(peer.peerId))
  const deny = observe(policy.disallow(peer.peerId))
  assert.deepEqual(revoked, [peer.peerId])
  assert.equal(policy.allows(peer), false)
  const subsequent = observe(policy.allowSubId(peer.subId))
  const first = await allow
  gate.resolve()
  const [second, third] = await Promise.all([deny, subsequent])
  const states = [first, second, third]
  assert.deepEqual(states.map(({ lastState }) => lastState), [
    { enabled: true, allowedPeers: [peer.peerId], allowedSubIds: [] },
    { enabled: true, allowedPeers: [], allowedSubIds: [] },
    { enabled: true, allowedPeers: [], allowedSubIds: [peer.subId] },
  ])
  for (const [i, { saved, lastState }] of states.entries()) {
    assert.deepEqual(saved, { ...lastState, shareSubId: null, deniedPeers: i ? [peer.peerId] : [] })
  }
  assert.equal(policy.allows(peer), false)
})

test('concurrent policy updates recover after a failed save and preserve the last intent', async t => {
  const dataDir = path.join(await dir(t), 'blocker')
  await writeFile(dataDir, 'x')
  const policy = new SharePolicy({ dataDir })
  await assert.rejects(policy.setEnabled(true), { code: 'EEXIST' })
  assert.equal(policy.lastState.enabled, false)
  await rm(dataDir)
  const results = await Promise.allSettled([
    policy.allow('sa_b/devB'), policy.disallow('sa_b/devB'),
    policy.allowSubId('sa_b'), policy.disallowSubId('sa_b'), policy.setEnabled(false),
  ])
  assert.deepEqual(results.filter(result => result.status === 'rejected'), [])
  assert.equal(policy.persistError, null)
  assert.deepEqual(policy.lastState, { enabled: false, allowedPeers: [], allowedSubIds: [] })
  const restarted = new SharePolicy({ dataDir })
  assert.deepEqual(restarted.lastState, policy.lastState)
  assert.deepEqual([...restarted.deniedPeers], ['sa_b/devB'])
})

test('invalid peer and subaccount identifiers are rejected', async t => {
  const dataDir = await dir(t)
  const policy = new SharePolicy({ dataDir })
  await assert.rejects(policy.allow(''), { code: 'invalid-peer' })
  await assert.rejects(policy.disallow(''), { code: 'invalid-peer' })
  await assert.rejects(policy.allowSubId(''), { code: 'invalid-subaccount' })
  assert.ok(mkdir)
})

test('disallowSubId revokes active streams before saving and keeps the revocation on save failure', async t => {
  const dataDir = await dir(t)
  const revoked = []
  const policy = new SharePolicy({ dataDir, onSubIdRevoke: async subId => { revoked.push(subId) } })
  await policy.setEnabled(true)
  await policy.allowSubId('sa_b')
  assert.equal(policy.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), true)
  await policy.disallowSubId('sa_b')
  assert.deepEqual(revoked, ['sa_b'])
  assert.equal(policy.allows({ peerId: 'sa_b/devB', subId: 'sa_b' }), false)
  const saved = JSON.parse(await readFile(path.join(dataDir, 'share.json'), 'utf8'))
  assert.deepEqual(saved.allowedSubIds, [])

  const blocker = path.join(dataDir, 'blocker')
  await writeFile(blocker, 'x')
  const broken = new SharePolicy({ dataDir: blocker, onSubIdRevoke: async subId => { revoked.push('broken:' + subId) } })
  broken.enabled = true
  broken.allowedSubIds.add('sa_c')
  await assert.rejects(broken.disallowSubId('sa_c'))
  assert.deepEqual(revoked.at(-1), 'broken:sa_c')
  assert.equal(broken.allows({ peerId: 'sa_c/devC', subId: 'sa_c' }), false)
  assert.equal(broken.persistError, 'EEXIST')
})
