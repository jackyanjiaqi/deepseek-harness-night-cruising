import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { deriveForDomain, domainIdOf, DomainStore, subDomainIdOf, verifyPlatformRecord } from '../src/domain.js'

function signingKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const der = publicKey.export({ format: 'der', type: 'spki' })
  return { privateKey, spki: der.toString('base64url'), fingerprint: createHash('sha256').update(der).digest('base64url').slice(0, 22) }
}

function receipt(authority, fields = {}) {
  const payload = {
    v: 1, typ: 'dsh-domain-registration', purpose: 'domain/register', aud: 'dsh-phone-subaccount-mesh',
    iss: authority.fingerprint, parent: null, scheme: 'standalone', rootUserId: null,
    domainId: subDomainIdOf(null,'sa_B'), rootPub: authority.spki, rootCustody: 'server-issued',
    subId: 'sa_B', parentDomainId: null, domainRevEpoch: 0, ...fields,
  }
  const bytes = Buffer.from(JSON.stringify(payload, Object.keys(payload).sort()))
  return { ...payload, sig: sign(null, bytes, authority.privateKey).toString('base64url') }
}

function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subaccount-domain-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const authority = signingKey()
  const config = { dataDir, registrationPublicKey: authority.spki }
  return { dataDir, authority, config, store: new DomainStore(config) }
}

test('03 §4 domain, SPKI and fingerprint vectors are byte-identical', () => {
  const domain = domainIdOf('fixture-A')
  assert.equal(domain, 'Xnn4enwVJkYo_JjE7Ip-jA')
  const seed = Buffer.alloc(32, 1)
  const device = deriveForDomain(seed, domain)
  assert.equal(device.devicePubSpki, 'MCowBQYDK2VwAyEAWVGoDjcBVmo6DRB6f9MbFCQRGnS8iQnYctkNm9V2ang')
  assert.equal(device.devicePub, 'B1LJ-7ue3H3v2b5l6aya5D')
  const proof = sign(null, Buffer.from('fixture-challenge'), device.privateKey)
  assert.ok(verify(null, Buffer.from('fixture-challenge'), device.privateKey, proof))
  assert.notEqual(deriveForDomain(seed, subDomainIdOf(domain, 'sa_B')).devicePub, device.devicePub)
  assert.notEqual(deriveForDomain(Buffer.alloc(32, 2), domain).devicePub, device.devicePub)
  assert.throws(() => deriveForDomain(Buffer.alloc(31), domain))
  for (const bad of ['fixture-A ', 'A:B', 'A/B', '中', '']) assert.throws(() => domainIdOf(bad))
})

test('standalone and attached subaccounts have private namespaces; root networks are rejected', t => {
  const { dataDir, authority, config, store } = fixture(t)
  const root = receipt(authority, {scheme:'root',subId:null,rootUserId:'fixture-A',domainId:domainIdOf('fixture-A'),rootPub:signingKey().spki})
  const attached = receipt(authority, { rootUserId: null, scheme: 'attached', rootCustody:'phone', parentDomainId: root.domainId,
    subId: 'sa_B', domainId: subDomainIdOf(root.domainId, 'sa_B') })
  const standalone = receipt(authority, { rootUserId: null, scheme: 'standalone', rootCustody: 'server-issued',
    subId: 'sa_B', domainId: subDomainIdOf(null, 'sa_B') })
  assert.equal(new Set([root.domainId, attached.domainId, standalone.domainId]).size, 3)
  assert.equal(store.getRegistration(root.domainId), null)
  assert.throws(()=>store.saveRegistration(root), /subaccount registration/)
  for (const record of [attached, standalone]) {
    assert.deepEqual(store.saveRegistration(JSON.stringify(record)), record)
    assert.deepEqual(new DomainStore(config).getRegistration(record.domainId), record)
    const file = path.join(dataDir, 'accounts', record.domainId, 'domain.json')
    assert.equal(fs.statSync(file).mode & 0o777, 0o600)
    assert.deepEqual(store.saveRegistration(record), record)
  }
  const rotated = receipt(authority, { rootPub: signingKey().spki, domainRevEpoch: 1 })
  store.saveRegistration(rotated)
  assert.throws(() => store.saveRegistration(standalone), /stale/)
  assert.throws(() => store.saveRegistration(receipt(authority, { domainRevEpoch: 1 })), /conflicting/)
  assert.deepEqual(new DomainStore(config).getRegistration(rotated.domainId), rotated)
})

test('registration binds issuer, purpose, audience, exact wire fields and canonical subject', t => {
  const { dataDir, authority, store } = fixture(t)
  const valid = receipt(authority)
  const foreign = signingKey()
  for (const bad of [
    receipt(foreign), receipt(foreign, { iss: authority.fingerprint }),
    receipt(authority, { typ: 'dsh-cap' }), receipt(authority, { purpose: 'ticket/redeem' }),
    receipt(authority, { aud: 'another-app' }), receipt(authority, { parent: 'some-parent' }),
    receipt(authority, { rootUserId: 'other-user' }), receipt(authority, { canIssueTickets: true }),
    receipt(authority, { rootPub: authority.spki + '=' }), receipt(authority, { rootCustody: 'phone' }),
    receipt(authority, { domainRevEpoch: -1 }), { ...valid, domainRevEpoch: 2 },
    { ...valid, sig: valid.sig + '=' }, JSON.stringify(valid).replace('"v":1', '"v":1,"v":1'),
  ]) assert.throws(() => store.saveRegistration(bad))
  assert.deepEqual(fs.readdirSync(dataDir), [])
})

test('changed, misplaced and indirect domain records cannot select another directory', t => {
  const { authority, dataDir, store } = fixture(t)
  const first = receipt(authority)
  const second = receipt(authority, { subId:'sa_D',domainId:subDomainIdOf(null,'sa_D') })
  store.saveRegistration(first)
  const dir = path.join(dataDir, 'accounts', second.domainId)
  fs.symlinkSync(path.join(dataDir, 'accounts', first.domainId), dir, 'dir')
  assert.throws(() => store.saveRegistration(second), /namespace path/)
  fs.unlinkSync(dir)
  store.saveRegistration(second)
  const file = path.join(dir, 'domain.json')
  fs.writeFileSync(file, JSON.stringify(first))
  assert.throws(() => store.getRegistration(second.domainId), /wrong namespace/)
  fs.writeFileSync(file, JSON.stringify({ ...second, domainRevEpoch: 2 }))
  assert.throws(() => store.getRegistration(second.domainId), /signature/)
  assert.throws(() => store.getRegistration('../' + first.domainId))
})

test('platform envelope verification signs nested arrays, rejects repeated names, and separates purposes', () => {
  const auth = signingKey()
  const payload = {
    aud: 'dsh-phone-subaccount-mesh', devices: [{ id: '42', labels: ['a', 'b'] }],
    iss: auth.fingerprint, parent: null, purpose: 'account/devices', typ: 'dsh-device-list', v: 1,
  }
  // This literal is already in lexicographic field order at both levels.
  const sig = sign(null, Buffer.from(JSON.stringify(payload)), auth.privateKey).toString('base64url')
  const record = { sig, ...payload }
  const check = input => verifyPlatformRecord(input, auth.spki, 'dsh-device-list', 'account/devices')
  assert.deepEqual(check(record), record)
  const reordered = { ...record, devices: [{ labels: ['a', 'b'], id: '42' }] }
  assert.deepEqual(check(JSON.stringify(reordered)), reordered)
  const duplicate = JSON.stringify(record).replace('"id":"42"', '"id":"41","\\u0069d":"42"')
  assert.throws(() => check(duplicate), /duplicate/)
  assert.throws(() => check({ ...record, devices: [{ id: '42', labels: ['b', 'a'] }] }), /signature/)
  assert.throws(() => verifyPlatformRecord(record, auth.spki, 'dsh-domain-registration', 'domain/register'), /purpose/)
})
