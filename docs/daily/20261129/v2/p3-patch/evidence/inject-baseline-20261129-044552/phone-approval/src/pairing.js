/**
 * Phone pairing and request authentication.
 *
 * Pairing: a one-time 6-digit code (from config, else generated and logged) is
 * exchanged for a stored Ed25519 public key. Every later phone request is
 * signed by that device key over a canonical string, carries a fresh
 * timestamp and a single-use nonce, and is rejected when the device is unknown
 * or revoked. Failure is always closed: nothing here returns an approval.
 *
 * The timestamp window and nonce TTL are REQUEST-AUTHENTICATION freshness only.
 * They are not an approval wait, never settle an approval, and never become a
 * model request deadline (repository policy).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** DER prefix of an Ed25519 SubjectPublicKeyInfo wrapping a raw 32-byte key. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
const RAW_KEY_BYTES = 32

function base64url(buffer) { return buffer.toString('base64url') }
function fromBase64url(text) { return Buffer.from(text, 'base64url') }
function sha256(text) { return crypto.createHash('sha256').update(text).digest('hex') }

/**
 * Normalize a phone-supplied Ed25519 public key to a DER SPKI buffer.
 * Accepts either a raw 32-byte key or an already-SPKI DER key, both base64url.
 * @param {unknown} value
 * @returns {Buffer | null}
 */
export function normalizePublicKey(value) {
  if (typeof value !== 'string' || value === '') return null
  let raw
  try { raw = fromBase64url(value) } catch { return null }
  if (raw.length === RAW_KEY_BYTES) return Buffer.concat([ED25519_SPKI_PREFIX, raw])
  try {
    const key = crypto.createPublicKey({ key: raw, format: 'der', type: 'spki' })
    if (key.asymmetricKeyType !== 'ed25519') return null
    return raw
  } catch {
    return null
  }
}

/** Canonical signed string; the phone must build exactly the same bytes. */
export function canonicalRequest({ method, pathWithQuery, ts, nonce, body }) {
  return `${String(method).toUpperCase()}\n${pathWithQuery}\n${String(ts)}\n${nonce}\n${sha256(body)}`
}

export class PairingStore {
  /**
   * @param {object} options
   * @param {string} options.dir - plugin data directory.
   * @param {object} [options.log]
   * @param {string} [options.pairCode] - fixed code from config; generated when absent.
   * @param {number} [options.pairCodeTtlMs]
   * @param {number} [options.clockSkewMs]
   * @param {number} [options.nonceTtlMs]
   * @param {number} [options.now] - injectable clock for tests.
   */
  constructor({ dir, log, pairCode, pairCodeTtlMs = 10 * 60 * 1000, clockSkewMs = 5 * 60 * 1000, nonceTtlMs = 10 * 60 * 1000, now = Date.now } = {}) {
    this.dir = dir
    this.log = log
    this.now = now
    this.clockSkewMs = clockSkewMs
    this.nonceTtlMs = nonceTtlMs
    this.file = dir === undefined ? undefined : path.join(dir, 'peers.json')
    this.fixedPairCode = typeof pairCode === 'string' && /^\d{6}$/.test(pairCode) ? pairCode : undefined
    this.pairCodeTtlMs = pairCodeTtlMs
    /** @type {Map<string, {pubKey: string, label: string|null, platform: string|null, appVersion: string|null, pairedAt: string, revoked: boolean}>} */
    this.peers = new Map()
    /** @type {Map<string, number>} seen request nonces -> epoch ms */
    this.nonces = new Map()
    this.load()
    this.code = this.fixedPairCode ?? this.randomCode()
    this.codeExpiresAt = this.now() + this.pairCodeTtlMs
  }

  randomCode() {
    return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  }

  load() {
    if (this.file === undefined || !fs.existsSync(this.file)) return
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      for (const [deviceId, record] of Object.entries(parsed.peers ?? {})) {
        if (record && typeof record.pubKey === 'string') this.peers.set(deviceId, { ...record })
      }
    } catch (error) {
      this.log?.warn(`peers.json unreadable, starting empty: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  persist() {
    if (this.file === undefined) return
    const peers = Object.fromEntries([...this.peers.entries()].map(([id, record]) => [id, record]))
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, peers }, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, this.file)
  }

  /** @returns {{code: string, expiresAt: string, ttlMs: number}} code shown to the desktop owner. */
  pairCodeInfo() {
    if (this.fixedPairCode === undefined && this.now() > this.codeExpiresAt) {
      this.code = this.randomCode()
      this.codeExpiresAt = this.now() + this.pairCodeTtlMs
    }
    return { code: this.code, expiresAt: new Date(this.codeExpiresAt).toISOString(), ttlMs: this.pairCodeTtlMs }
  }

  rotatePairCode() {
    if (this.fixedPairCode !== undefined) {
      this.codeExpiresAt = this.now() + this.pairCodeTtlMs
      return this.pairCodeInfo()
    }
    this.code = this.randomCode()
    this.codeExpiresAt = this.now() + this.pairCodeTtlMs
    return this.pairCodeInfo()
  }

  /**
   * Exchange a pair code for a stored device key.
   * @param {{code?: string, deviceId?: string, pubKey?: string, label?: string, platform?: string, appVersion?: string}} input
   * @returns {{ok: true, deviceId: string} | {ok: false, code: 'bad-code' | 'code-expired' | 'bad-device' | 'bad-key' | 'revoked'}}
   */
  pair(input) {
    const deviceId = typeof input?.deviceId === 'string' ? input.deviceId.trim() : ''
    if (!/^ed25519:[A-Za-z0-9_-]{16,64}$/.test(deviceId)) return { ok: false, code: 'bad-device' }
    const existing = this.peers.get(deviceId)
    if (existing?.revoked === true) return { ok: false, code: 'revoked' }
    if (this.now() > this.codeExpiresAt) return { ok: false, code: 'code-expired' }
    const submitted = typeof input?.code === 'string' ? input.code.trim() : ''
    const expected = this.code
    const a = Buffer.from(submitted)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, code: 'bad-code' }
    const pubKey = normalizePublicKey(input?.pubKey)
    if (pubKey === null) return { ok: false, code: 'bad-key' }
    const record = {
      pubKey: base64url(pubKey),
      label: typeof input?.label === 'string' ? input.label.slice(0, 64) : null,
      platform: typeof input?.platform === 'string' ? input.platform.slice(0, 32) : null,
      appVersion: typeof input?.appVersion === 'string' ? input.appVersion.slice(0, 64) : null,
      pairedAt: new Date(this.now()).toISOString(),
      revoked: false,
    }
    this.peers.set(deviceId, record)
    this.persist()
    // Rotate after every successful pairing so one code cannot enroll two phones.
    this.rotatePairCode()
    this.log?.info(`paired device ${deviceId} platform=${record.platform ?? '-'}`)
    return { ok: true, deviceId }
  }

  /** @param {string} deviceId */
  isPaired(deviceId) { return this.peers.get(deviceId)?.revoked === false }

  /** @param {string} deviceId */
  revoke(deviceId) {
    const record = this.peers.get(deviceId)
    if (record === undefined) return false
    record.revoked = true
    this.persist()
    this.log?.info(`revoked device ${deviceId}`)
    return true
  }

  /** Public view for the desktop settings page; never returns key material. */
  list() {
    return [...this.peers.entries()].map(([deviceId, record]) => ({
      deviceId,
      label: record.label,
      platform: record.platform,
      appVersion: record.appVersion,
      pairedAt: record.pairedAt,
      revoked: record.revoked,
    }))
  }

  purgeNonces() {
    const cutoff = this.now() - this.nonceTtlMs
    for (const [nonce, at] of this.nonces) {
      if (at < cutoff) this.nonces.delete(nonce)
      else break
    }
  }

  /**
   * Verify one signed phone request.
   * @param {{method: string, pathWithQuery: string, ts: unknown, nonce: unknown, body: string, deviceId: unknown, signature: unknown}} input
   * @returns {{ok: true, deviceId: string} | {ok: false, code: 'unauthenticated' | 'stale-timestamp' | 'replayed-nonce' | 'bad-signature' | 'revoked'}}
   */
  verifyRequest(input) {
    const deviceId = typeof input.deviceId === 'string' ? input.deviceId : ''
    const record = this.peers.get(deviceId)
    if (record === undefined) return { ok: false, code: 'unauthenticated' }
    if (record.revoked) return { ok: false, code: 'revoked' }
    const ts = Number.parseInt(String(input.ts ?? ''), 10)
    if (!Number.isFinite(ts) || Math.abs(this.now() - ts) > this.clockSkewMs) return { ok: false, code: 'stale-timestamp' }
    const nonce = typeof input.nonce === 'string' ? input.nonce : ''
    if (nonce.length < 8 || nonce.length > 128) return { ok: false, code: 'unauthenticated' }
    this.purgeNonces()
    if (this.nonces.has(nonce)) return { ok: false, code: 'replayed-nonce' }
    const signature = typeof input.signature === 'string' ? fromBase64url(input.signature) : null
    if (signature === null) return { ok: false, code: 'bad-signature' }
    let key
    try { key = crypto.createPublicKey({ key: fromBase64url(record.pubKey), format: 'der', type: 'spki' }) } catch { return { ok: false, code: 'unauthenticated' } }
    const canonical = canonicalRequest({ method: input.method, pathWithQuery: input.pathWithQuery, ts, nonce, body: input.body })
    let valid = false
    try { valid = crypto.verify(null, Buffer.from(canonical), key, signature) } catch { valid = false }
    if (!valid) return { ok: false, code: 'bad-signature' }
    this.nonces.set(nonce, this.now())
    if (this.nonces.size > 20_000) this.purgeNonces()
    return { ok: true, deviceId }
  }
}
