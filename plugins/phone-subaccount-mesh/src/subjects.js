import { createHash, createPublicKey } from 'node:crypto'
import { chmodSync, closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const limits = new Map([['member', 2], ['tester', 1], ['cohost', 1]])
const integer = (n) => Number.isSafeInteger(n) && n >= 0
const validState = (s) => s === 'active' || s === 'revoked'
const error = (code) => Object.assign(new Error(code), { code })
const asciiId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(v)
const fingerprint = (der) => createHash('sha256').update(der).digest('base64url').slice(0, 22)

function normalizeDevice(d) {
  if (!d || typeof d.platformDeviceRowId !== 'string' || !/^[1-9][0-9]*$/.test(d.platformDeviceRowId) ||
      !asciiId(d.devicePub) || !asciiId(d.certId) || !validState(d.state) || !integer(d.exp) ||
      !asciiId(d.devicePubSpki) || !integer(d.lastSeenAt ?? 0) ||
      [d.deviceName, d.deviceId].some(v => v != null && typeof v !== 'string')) {
    throw error('invalid-snapshot')
  }
  const der = Buffer.from(d.devicePubSpki, 'base64url')
  let key
  try { key = createPublicKey({ format: 'der', type: 'spki', key: der }) }
  catch { throw error('invalid-device-key') }
  if (key.asymmetricKeyType !== 'ed25519' || key.export({ format: 'der', type: 'spki' }).toString('base64url') !== d.devicePubSpki ||
      fingerprint(der) !== d.devicePub) throw error('invalid-device-key')
  return {
    platformDeviceRowId: d.platformDeviceRowId, devicePub: d.devicePub, devicePubSpki: d.devicePubSpki,
    certId: d.certId, state: d.state, exp: d.exp, lastSeenAt: d.lastSeenAt ?? null,
    deviceName: d.deviceName ?? null, deviceId: d.deviceId ?? null
  }
}

// Only the local platform-signature verifier may call applyVerifiedSnapshot.
// The caller owns the data directory and authentication of inbound envelopes.
export class SubjectTable {
  #db

  constructor(filename) {
    if (filename !== ':memory:') {
      closeSync(openSync(filename, 'a', 0o600))
      chmodSync(filename, 0o600)
    }
    this.#db = new DatabaseSync(filename)
    try {
      this.#db.exec(`
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS domains (
          domain TEXT PRIMARY KEY, epoch INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS subjects (
          domain TEXT NOT NULL, sub TEXT NOT NULL, version INTEGER NOT NULL, digest TEXT NOT NULL,
          role TEXT NOT NULL, state TEXT NOT NULL, domain_epoch INTEGER NOT NULL, subject_epoch INTEGER NOT NULL,
          blocked_version INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (domain,sub)
        );
        CREATE TABLE IF NOT EXISTS devices (
          row_id TEXT PRIMARY KEY, domain TEXT NOT NULL, sub TEXT NOT NULL, pub TEXT NOT NULL,
          data TEXT NOT NULL, UNIQUE(domain,sub,pub)
        );
      `)
    } catch (err) {
      this.#db.close()
      throw err
    }
  }

  close() { this.#db.close() }

  applyVerifiedSnapshot(s) {
    if (!s || !asciiId(s.domainId) || s.domainId.length !== 22 ||
        Buffer.from(s.domainId, 'base64url').toString('base64url') !== s.domainId ||
        !asciiId(s.subId) || !s.subId.startsWith('sa_') || s.subId.length === 3 ||
        !integer(s.version) || s.version < 1 || !integer(s.domainRevEpoch) || !integer(s.subjectRevEpoch)) {
      throw error('invalid-snapshot')
    }
    const { domainId, subId, version, domainRevEpoch, subjectRevEpoch } = s
    const db = this.#db
    db.exec('BEGIN IMMEDIATE')
    try {
      const old = db.prepare('SELECT * FROM subjects WHERE domain=? AND sub=?').get(domainId, subId)
      const domain = db.prepare('SELECT epoch FROM domains WHERE domain=?').get(domainId)
      if (version < (old?.version ?? 0) || version < (old?.blocked_version ?? 0) ||
          domainRevEpoch < (domain?.epoch ?? 0) || subjectRevEpoch < (old?.subject_epoch ?? 0)) {
        db.exec('COMMIT')
        return 'stale'
      }
      db.prepare(`INSERT INTO domains(domain,epoch) VALUES(?,?)
        ON CONFLICT(domain) DO UPDATE SET epoch=excluded.epoch`).run(domainId, domainRevEpoch)
      // Persist suspension even when the incoming snapshot cannot be applied.
      db.exec('SAVEPOINT incoming')
      try {
        const result = this.#replace(s, old)
        db.exec('COMMIT')
        return result
      } catch (err) {
        db.exec('ROLLBACK TO incoming')
        if (['snapshot-conflict', 'snapshot-incomplete', 'invalid-snapshot', 'invalid-device-key', 'device-limit'].includes(err.code)) {
          db.prepare(`INSERT INTO subjects(domain,sub,version,digest,role,state,domain_epoch,subject_epoch,blocked_version)
            VALUES(?,?,0,'','','',?,?,?) ON CONFLICT(domain,sub) DO UPDATE
            SET blocked_version=max(blocked_version,excluded.blocked_version)`)
            .run(domainId, subId, domainRevEpoch, subjectRevEpoch, version)
          if (err.conflictingOwner) {
            db.prepare('UPDATE subjects SET blocked_version=max(version,blocked_version) WHERE domain=? AND sub=?')
              .run(err.conflictingOwner.domain, err.conflictingOwner.sub)
          }
          db.exec('COMMIT')
        }
        throw err
      }
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw err
    }
  }

  #replace(s, old) {
    const { domainId, subId, version, domainRevEpoch, subjectRevEpoch, role, state } = s
    if (!limits.has(role) || !validState(state) || !Array.isArray(s.devices)) throw error('invalid-snapshot')
    const devices = s.devices.map(normalizeDevice).sort((a,b) =>
      a.platformDeviceRowId < b.platformDeviceRowId ? -1 : a.platformDeviceRowId > b.platformDeviceRowId ? 1 : 0)
    if (new Set(devices.map(d => d.devicePub)).size !== devices.length ||
        new Set(devices.map(d => d.platformDeviceRowId)).size !== devices.length) throw error('snapshot-conflict')
    if (state === 'active' && devices.filter(d => d.state === 'active').length > limits.get(role)) throw error('device-limit')
    const digest = createHash('sha256').update(JSON.stringify([role,state,domainRevEpoch,subjectRevEpoch,devices])).digest('hex')
    if (old?.version === version) {
      if (old.digest !== digest || old.blocked_version) throw error('snapshot-conflict')
      return 'duplicate'
    }
    if (old?.state === 'revoked' && state !== 'revoked') throw error('snapshot-conflict')
    const db = this.#db
    const incoming = new Map(devices.map(d => [d.devicePub, d]))
    const previous = db.prepare('SELECT data FROM devices WHERE domain=? AND sub=?').all(domainId, subId)
    let incomplete = false
    for (const row of previous) {
      const prior = JSON.parse(row.data)
      const next = incoming.get(prior.devicePub)
      if (!next) {
        if (prior.state === 'active' && state !== 'revoked') incomplete = true
      } else if (prior.platformDeviceRowId !== next.platformDeviceRowId || prior.devicePubSpki !== next.devicePubSpki ||
          (prior.state === 'revoked' && next.state !== 'revoked')) throw error('snapshot-conflict')
    }
    if (incomplete) throw error('snapshot-incomplete')
    const lookup = db.prepare('SELECT domain,sub,pub FROM devices WHERE row_id=?')
    const write = db.prepare(`INSERT INTO devices(row_id,domain,sub,pub,data) VALUES(?,?,?,?,?)
      ON CONFLICT(row_id) DO UPDATE SET data=excluded.data`)
    for (const d of devices) {
      const owner = lookup.get(d.platformDeviceRowId)
      if (owner && (owner.domain !== domainId || owner.sub !== subId || owner.pub !== d.devicePub)) {
        throw Object.assign(error('snapshot-conflict'), { conflictingOwner: owner })
      }
      write.run(d.platformDeviceRowId, domainId, subId, d.devicePub, JSON.stringify(d))
    }
    db.prepare(`INSERT INTO subjects(domain,sub,version,digest,role,state,domain_epoch,subject_epoch,blocked_version)
      VALUES(?,?,?,?,?,?,?,?,0) ON CONFLICT(domain,sub) DO UPDATE SET version=excluded.version,
      digest=excluded.digest,role=excluded.role,state=excluded.state,domain_epoch=excluded.domain_epoch,
      subject_epoch=excluded.subject_epoch,blocked_version=0`)
      .run(domainId, subId, version, digest, role, state, domainRevEpoch, subjectRevEpoch)
    return 'applied'
  }

  devicesOf(domainId, subId, expectedDomainRevEpoch) {
    const rows = this.#db.prepare(`SELECT d.data,s.state,s.blocked_version,s.domain_epoch,g.epoch
      FROM devices d JOIN subjects s USING(domain,sub) JOIN domains g USING(domain)
      WHERE d.domain=? AND d.sub=? ORDER BY d.row_id`).all(domainId,subId)
    return rows.map(row => {
      const { devicePubSpki, ...device } = JSON.parse(row.data)
      if (row.state === 'revoked') device.state = 'revoked'
      else if (device.state === 'active' && (row.blocked_version || row.domain_epoch !== row.epoch ||
          (expectedDomainRevEpoch !== undefined && row.epoch !== expectedDomainRevEpoch))) device.state = 'pending-verification'
      return device
    })
  }

  getActiveBinding(binding, nowSeconds = Math.floor(Date.now()/1000)) {
    if (!binding || !integer(nowSeconds) || !integer(binding.domainRevEpoch) || !integer(binding.subjectRevEpoch) ||
        ![binding.domainId,binding.subId,binding.devicePub,binding.certId].every(asciiId)) return null
    const row = this.#db.prepare(`SELECT d.data,s.role FROM devices d JOIN subjects s USING(domain,sub)
      JOIN domains g USING(domain) WHERE d.domain=? AND d.sub=? AND d.pub=? AND s.state='active'
      AND s.blocked_version=0 AND s.domain_epoch=g.epoch AND s.domain_epoch=? AND s.subject_epoch=?`)
      .get(binding.domainId,binding.subId,binding.devicePub,binding.domainRevEpoch,binding.subjectRevEpoch)
    if (!row) return null
    const device = JSON.parse(row.data)
    if (device.state !== 'active' || device.certId !== binding.certId || nowSeconds >= device.exp) return null
    return { ...device, domainId: binding.domainId, subId: binding.subId, role: row.role }
  }
}
