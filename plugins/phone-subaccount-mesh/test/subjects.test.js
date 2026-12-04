import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { SubjectTable } from '../src/subjects.js'

const domainA = Buffer.alloc(16, 1).toString('base64url')
const domainB = Buffer.alloc(16, 2).toString('base64url')

function device(id) {
  const der = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' })
  return {
    platformDeviceRowId: String(id), devicePubSpki: der.toString('base64url'),
    devicePub: createHash('sha256').update(der).digest('base64url').slice(0,22),
    deviceId: 'one-installation', certId: 'cert_' + id, state: 'active', exp: 200
  }
}

function snapshot(devices, changes = {}) {
  return { domainId: domainA, subId: 'sa_B', role: 'member', version: 1, domainRevEpoch: 1,
    subjectRevEpoch: 1, state: 'active', devices, ...changes }
}

function binding(s, d) {
  return { domainId: s.domainId, subId: s.subId, domainRevEpoch: s.domainRevEpoch,
    subjectRevEpoch: s.subjectRevEpoch, devicePub: d.devicePub, certId: d.certId }
}

function store(t) {
  const db = new SubjectTable(':memory:')
  t.after(() => db.close())
  return db
}

test('S15 multiple devices per role and persistent individual revocation', t => {
  const dir = mkdtempSync(join(tmpdir(),'nc-subjects-'))
  const file = join(dir,'subjects.sqlite')
  let db = new SubjectTable(file)
  t.after(() => { db.close(); rmSync(dir, { recursive: true }) })
  const [a,b,c] = [1,2,3].map(device)
  const s = snapshot([a,b])
  assert.equal(db.applyVerifiedSnapshot(s),'applied')
  assert.equal(db.applyVerifiedSnapshot({ ...s, devices: [b,a] }),'duplicate')
  assert.equal(db.getActiveBinding(binding(s,a),199).devicePubSpki, a.devicePubSpki)
  assert.equal(db.getActiveBinding(binding(s,a),200),null)
  assert.equal(db.devicesOf(domainA,'sa_B')[0].devicePubSpki,undefined)
  assert.equal(statSync(file).mode & 0o777,0o600)
  assert.equal(db.applyVerifiedSnapshot({ ...s, version: 2, devices: [a,b,c] }), 'applied')
  for (const d of [a,b,c]) assert.ok(db.getActiveBinding(binding(s,d),100))
  const next = { ...s, version: 3, devices: [{ ...a,state:'revoked' },b,c] }
  db.applyVerifiedSnapshot(next)
  db.close()
  db = new SubjectTable(file)
  assert.equal(db.applyVerifiedSnapshot(s),'stale')
  assert.equal(db.getActiveBinding(binding(s,a),100),null)
  assert.equal(db.getActiveBinding(binding(s,c),100).certId,c.certId)
  assert.throws(() => db.applyVerifiedSnapshot({ ...s, version: 4 }),{ code: 'snapshot-conflict' })
  for (const [role, ids] of [['tester',[4,5,6]], ['cohost',[7,8,9]]]) {
    const roster = snapshot(ids.map(device),{subId:'sa_'+role,role})
    assert.equal(db.applyVerifiedSnapshot(roster),'applied')
    for (const d of roster.devices) assert.ok(db.getActiveBinding(binding(roster,d),100))
  }
})

test('isolates same installation, independent domains and subject vs domain epochs', t => {
  const db = store(t)
  const [a,b,c] = [1,2,3].map(device)
  const first = snapshot([a])
  const second = snapshot([b],{ subId:'sa_D' })
  const third = snapshot([c],{ domainId:domainB })
  for (const s of [first,second,third]) db.applyVerifiedSnapshot(s)
  db.applyVerifiedSnapshot({ ...first, version:2, subjectRevEpoch:2, state:'revoked', devices:[] })
  assert.equal(db.devicesOf(domainA,first.subId)[0].state,'revoked')
  assert.equal(db.getActiveBinding(binding(first,a),100),null)
  assert.ok(db.getActiveBinding(binding(second,b),100))
  assert.ok(db.getActiveBinding(binding(third,c),100))
  const fourth = snapshot([device(4)],{ subId:'sa_E',domainRevEpoch:2 })
  db.applyVerifiedSnapshot(fourth)
  assert.equal(db.getActiveBinding(binding(second,b),100),null)
  assert.equal(db.devicesOf(domainA,second.subId)[0].state,'pending-verification')
  assert.equal(db.devicesOf(domainB,third.subId,2)[0].state,'pending-verification')
  assert.ok(db.getActiveBinding(binding(third,c),100))
  assert.equal(db.applyVerifiedSnapshot({ ...second,version:3 }),'stale')
  const refreshed = { ...second, version:4, domainRevEpoch:2 }
  db.applyVerifiedSnapshot(refreshed)
  assert.ok(db.getActiveBinding(binding(refreshed,b),100))
  assert.equal(db.getActiveBinding(binding(second,b),100),null)
})

test('conflicting versions and identities suspend authorization until a complete refresh', t => {
  const db = store(t)
  const a = device('9007199254740993')
  const s = snapshot([a])
  db.applyVerifiedSnapshot(s)
  assert.throws(() => db.applyVerifiedSnapshot({ ...s, role:'cohost' }),{ code:'snapshot-conflict' })
  assert.equal(db.getActiveBinding(binding(s,a),100),null)
  assert.throws(() => db.applyVerifiedSnapshot({ ...s,version:2,devices:[] }),{ code:'snapshot-incomplete' })
  assert.equal(db.applyVerifiedSnapshot({...s,version:3}),'applied')
  assert.throws(() => db.applyVerifiedSnapshot(snapshot([device(a.platformDeviceRowId)],{subId:'sa_other'})),
    { code:'snapshot-conflict' })
  assert.equal(db.getActiveBinding(binding(s,a),100),null)
  assert.throws(() => db.applyVerifiedSnapshot({...s,version:4,devices:[{...a,devicePub:device(4).devicePub}]}),
    { code:'invalid-device-key' })
  assert.throws(() => db.applyVerifiedSnapshot({...s,domainId:'../wrong'}),{code:'invalid-snapshot'})
  assert.throws(() => db.applyVerifiedSnapshot({...s,domainId:'abcdefghijklmnopqrstuv'}),{code:'invalid-snapshot'})
  assert.equal(db.applyVerifiedSnapshot({...s,version:5}),'applied')
  assert.equal(db.getActiveBinding({...binding(s,a),certId:'other'},100),null)
})
