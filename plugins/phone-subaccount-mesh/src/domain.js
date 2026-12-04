import { createHash, createPrivateKey, createPublicKey, hkdfSync, randomUUID, verify } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const fields = ['aud', 'domainId', 'domainRevEpoch', 'iss', 'parent', 'parentDomainId', 'purpose', 'rootCustody', 'rootPub', 'rootUserId', 'scheme', 'sig', 'subId', 'typ', 'v']
const pkcs8Prefix = Buffer.from('302e020100300506032b657004220420', 'hex')

function fail(message) {
  throw new Error(message)
}

function opaqueId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.@-]+$/.test(value) || value.trim() !== value) fail('invalid account identifier')
  return value
}

function decode(text, length) {
  if (typeof text !== 'string') fail('invalid base64url field')
  const bytes = Buffer.from(text, 'base64url')
  if (bytes.length !== length || bytes.toString('base64url') !== text) fail('invalid base64url field')
  return bytes
}

function digest(text) {
  return createHash('sha256').update(text).digest()
}

export function domainIdOf(rootUserId) {
  return digest('dsh-domain/v2:' + opaqueId(rootUserId)).subarray(0, 16).toString('base64url')
}

export function subDomainIdOf(parentDomainId, subId) {
  opaqueId(subId)
  if (parentDomainId === null) return digest('dsh-subdomain/v1:' + subId).subarray(0, 16).toString('base64url')
  decode(parentDomainId, 16)
  return digest('dsh-subdomain/v1:' + parentDomainId + ':' + subId).subarray(0, 16).toString('base64url')
}

/** The caller owns a separate OS-protected seed slot per subject. Nothing writes key material to disk here. */
export function deriveForDomain(seed, domainId) {
  decode(domainId, 16)
  if (!(seed instanceof Uint8Array) || seed.byteLength !== 32) fail('expected a 32-byte subject seed')
  const material = Buffer.from(hkdfSync('sha256', seed, Buffer.alloc(0), 'dsh-dev/v2|' + domainId, 32))
  const der = Buffer.concat([pkcs8Prefix, material])
  try {
    const privateKey = createPrivateKey({ key: der, type: 'pkcs8', format: 'der' })
    const spki = createPublicKey(privateKey).export({ type: 'spki', format: 'der' })
    return { privateKey, devicePubSpki: spki.toString('base64url'), devicePub: digest(spki).toString('base64url').slice(0, 22) }
  } finally {
    material.fill(0)
    der.fill(0)
  }
}

function ed25519(spki) {
  const der = decode(spki, 44)
  const key = createPublicKey({ key: der, type: 'spki', format: 'der' })
  if (key.asymmetricKeyType !== 'ed25519' || !key.export({ type: 'spki', format: 'der' }).equals(der)) fail('invalid Ed25519 SPKI')
  return key
}

// Canonical JSON shared by the signed platform envelopes and peer protocol.
export function canonical(value) {
  if (value === null || typeof value === 'boolean' || Number.isSafeInteger(value)) return JSON.stringify(value)
  if (typeof value === 'string' && value.isWellFormed()) return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + Array.from(value, canonical).join(',') + ']'
  if (value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return '{' + Object.keys(value).sort().map(key => canonical(key) + ':' + canonical(value[key])).join(',') + '}'
  }
  fail('unsupported signed JSON value')
}

function parseRecord(input) {
  if (typeof input !== 'string') return JSON.parse(canonical(input))
  const parsed = JSON.parse(input)
  // JSON.parse overwrites duplicates. Walk the validated JSON tokens as well,
  // retaining each object's decoded key names (including escaped spellings).
  const stack = []
  let prev
  for (const [token] of input.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]:]/g)) {
    if (token === '{') stack.push(new Set())
    else if (token === '[') stack.push(null)
    else if (token === '}' || token === ']') stack.pop()
    else if (token === ':') {
      const key = JSON.parse(prev)
      const keys = stack.at(-1)
      if (keys.has(key)) fail('duplicate signed record field')
      keys.add(key)
    }
    prev = token
  }
  return parsed
}

function signedRecord(input, publicKey, issuer, expectedType, expectedPurpose) {
  const record = parseRecord(input)
  if (!record || typeof expectedType !== 'string' || typeof expectedPurpose !== 'string'
    || record.v !== 1 || record.typ !== expectedType || record.purpose !== expectedPurpose
    || record.aud !== 'dsh-phone-subaccount-mesh' || record.iss !== issuer || record.parent !== null) {
    fail('invalid platform record authority or purpose')
  }
  const { sig, ...payload } = record
  if (!verify(null, Buffer.from(canonical(payload)), publicKey, decode(sig, 64))) fail('invalid platform record signature')
  return record
}

/** Authenticate a platform envelope. Its consumer then validates that type's fields, resource scope and current epochs. */
export function verifyPlatformRecord(input, registrationPublicKey, expectedType, expectedPurpose) {
  const authority = ed25519(registrationPublicKey)
  const issuer = digest(decode(registrationPublicKey, 44)).toString('base64url').slice(0, 22)
  return signedRecord(input, authority, issuer, expectedType, expectedPurpose)
}

function verifyRegistration(input, authority, issuer) {
  const record = signedRecord(input, authority, issuer, 'dsh-domain-registration', 'domain/register')
  if (Object.keys(record).length !== fields.length || !fields.every(key => Object.hasOwn(record, key))) fail('unexpected domain registration fields')
  if (typeof record.subId !== 'string' || !/^sa_[A-Za-z0-9_-]+$/.test(record.subId)) fail('expected subaccount registration')
  let domainId
  if (record.scheme === 'standalone' && record.parentDomainId === null && record.rootUserId === null) {
    domainId = subDomainIdOf(null, record.subId)
  } else if (record.scheme === 'attached' && record.parentDomainId !== null && record.rootUserId === null) {
    domainId = subDomainIdOf(record.parentDomainId, record.subId)
  } else fail('domain registration does not match an account scheme')
  if (record.domainId !== domainId) fail('domain registration subject mismatch')
  const validCustody = record.scheme === 'standalone' ? record.rootCustody === 'server-issued' : ['phone', 'local-sealed'].includes(record.rootCustody)
  if (!validCustody || !Number.isSafeInteger(record.domainRevEpoch) || record.domainRevEpoch < 0) fail('invalid domain custody or revocation epoch')
  ed25519(record.rootPub)
  return record
}

function directory(dir, create) {
  if (create) {
    try { fs.mkdirSync(dir, { mode: 0o700 }) } catch (error) { if (error.code !== 'EEXIST') throw error }
  }
  const info = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (info && !info.isDirectory()) fail('unexpected domain namespace path')
  return !!info
}

function regularFile(file) {
  const info = fs.lstatSync(file, { throwIfNoEntry: false })
  if (info && !info.isFile()) fail('unexpected domain record path')
  return !!info
}

export class DomainStore {
  #authority
  #issuer
  #accounts

  /** dataDir is the private subaccount plugin data root. The registration authority is configuration, never record.rootPub. */
  constructor({ dataDir, registrationPublicKey }) {
    this.#authority = ed25519(registrationPublicKey)
    this.#issuer = digest(decode(registrationPublicKey, 44)).toString('base64url').slice(0, 22)
    this.#accounts = path.resolve(dataDir, 'accounts')
  }

  getRegistration(domainId) {
    decode(domainId, 16)
    const dir = path.join(this.#accounts, domainId)
    if (!directory(this.#accounts, false) || !directory(dir, false)) return null
    const file = path.join(dir, 'domain.json')
    if (!regularFile(file)) return null
    const stored = verifyRegistration(fs.readFileSync(file, 'utf8'), this.#authority, this.#issuer)
    if (stored.domainId !== domainId) fail('domain record is in the wrong namespace')
    return stored
  }

  saveRegistration(input) {
    const checked = verifyRegistration(input, this.#authority, this.#issuer)
    const dir = path.join(this.#accounts, checked.domainId)
    directory(this.#accounts, true)
    const lock = path.join(this.#accounts, '.registration.lock')
    regularFile(lock)
    const guard = new DatabaseSync(lock)
    try {
      guard.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE')
      const previous = this.getRegistration(checked.domainId)
      const serialized = canonical(checked)
      if (previous && ['scheme', 'parentDomainId', 'subId', 'rootUserId'].some(key => previous[key] !== checked[key])) {
        fail('domain already bound to a different subject')
      }
      if (previous && previous.domainRevEpoch >= checked.domainRevEpoch) {
        if (canonical(previous) === serialized) return previous
        fail('stale or conflicting domain registration')
      }
      directory(dir, true)
      const tmp = path.join(dir, '.domain-' + randomUUID() + '.tmp')
      try {
        fs.writeFileSync(tmp, serialized, { flag: 'wx', mode: 0o600, flush: true })
        fs.renameSync(tmp, path.join(dir, 'domain.json'))
      } finally {
        fs.rmSync(tmp, { force: true })
      }
      return checked
    } finally {
      guard.close()
    }
  }
}
