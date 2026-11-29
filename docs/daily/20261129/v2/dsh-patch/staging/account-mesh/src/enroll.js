/**
 * Pairing-code enrollment: the account owner shows a short code in the panel,
 * the phone posts its device id, Ed25519 public key, name and platform with
 * that code, and the Host answers with a signed device ticket.
 *
 * The pairing code is the credential for a device that does not yet hold a dsh
 * session, so it is deliberately narrow:
 *  - six digits, ten minutes, single use;
 *  - at most five wrong answers invalidate it;
 *  - failed attempts are also rate-limited per source address, because a LAN
 *    neighbour can reach this route without the owner cookie;
 *  - it is refused unless the Host account is signed in and resolved, and it
 *    can never clear a durable `revoked` entry.
 *
 * The owner-authenticated `/account-mesh/api/enroll/direct` route skips the
 * code path entirely (an owner Remote client already proved who it is) and
 * shares the same ticket issuance and validation code below.
 */
import { createPublicKey, randomInt, timingSafeEqual } from 'node:crypto'
import { fingerprintOf } from './identity.js'
import { normalisePublicKeyPem } from './ticket.js'

export const PAIRING_TTL_MS = 10 * 60 * 1000
export const PAIRING_MAX_ATTEMPTS = 5
const IP_WINDOW_MS = 60 * 60 * 1000
const IP_MAX_FAILURES = 12
const MAX_DEVICE_ID = 128
const MAX_NAME = 64
const MAX_PLATFORM = 32
const DEVICE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/

/** One route-level enrollment failure: numeric HTTP status plus a stable code. */
function enrollmentError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status })
}

function cleanText(value, max) {
  if (typeof value !== 'string') return ''
  // Strip control characters so a device cannot inject log lines or panel rows.
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
}

/** Validate the request body shared by the pairing-code and owner routes. */
export function validateEnrollmentBody(body = {}) {
  const deviceId = cleanText(body?.deviceId, MAX_DEVICE_ID)
  if (!DEVICE_ID_PATTERN.test(deviceId)) {
    throw enrollmentError('bad-device-id', 'deviceId must be 1-128 characters of [A-Za-z0-9._:-]')
  }
  let publicKeyPem
  try {
    publicKeyPem = normalisePublicKeyPem(body?.publicKeyPem)
  } catch (error) {
    throw enrollmentError(error.code ?? 'bad-public-key', error.message ?? 'publicKeyPem is invalid', 400)
  }
  const name = cleanText(body?.name, MAX_NAME) || deviceId
  const platform = cleanText(body?.platform, MAX_PLATFORM).toLowerCase() || 'unknown'
  const pairingCode = body?.pairingCode === undefined || body?.pairingCode === null
    ? undefined
    : String(body.pairingCode).replace(/\s+/g, '')
  return { deviceId, publicKeyPem, name, platform, pairingCode }
}

/** Phones identify themselves by platform; the announce flag mirrors that. */
export function deviceTypeFor(platform) {
  const value = String(platform ?? '').toLowerCase()
  if (value === 'android' || value === 'ios' || value === 'phone') return 'phone'
  return undefined
}

export class Enrollment {
  constructor({ tickets, trust, log, options = {} } = {}) {
    this.tickets = tickets
    this.trust = trust
    this.log = log
    this.options = options
    /** The one active pairing code, held in memory only (never persisted). */
    this.pairing = null
    /** Failed pairing attempts per source address, inside one sliding hour. */
    this.ipFailures = new Map()
  }

  get enabled() {
    return this.options.enabled !== false
  }

  get ticketTtlMs() {
    return Number.isFinite(this.options.ticketTtlMs) && this.options.ticketTtlMs > 0
      ? this.options.ticketTtlMs
      : undefined
  }

  /** Panel state: whether enrollment is on, the live code and issued tickets. */
  state(at = Date.now()) {
    return {
      enabled: this.enabled,
      pairingTtlMs: Number.isFinite(this.options.pairingTtlMs) ? this.options.pairingTtlMs : PAIRING_TTL_MS,
      pairing: this.pairingState(at),
      tickets: this.tickets?.state?.(at) ?? [],
    }
  }

  pairingState(at = Date.now()) {
    if (!this.pairing) return null
    if (this.pairing.expiresAt <= at) {
      this.pairing = null
      return null
    }
    return {
      code: this.pairing.code,
      createdAt: this.pairing.createdAt,
      expiresAt: this.pairing.expiresAt,
      attemptsLeft: Math.max(0, PAIRING_MAX_ATTEMPTS - this.pairing.fails),
    }
  }

  /** Create (or return) the single active pairing code; `rotate` forces a new one. */
  createPairing({ rotate = false } = {}) {
    if (!this.enabled) throw enrollmentError('enrollment-disabled', 'device enrollment is disabled', 403)
    const at = Date.now()
    if (this.pairing && this.pairing.expiresAt > at && rotate !== true) return this.pairingState(at)
    const ttl = Number.isFinite(this.options.pairingTtlMs) && this.options.pairingTtlMs > 0 ? this.options.pairingTtlMs : PAIRING_TTL_MS
    this.pairing = {
      code: String(randomInt(0, 1_000_000)).padStart(6, '0'),
      createdAt: at,
      expiresAt: at + ttl,
      fails: 0,
    }
    this.log?.info?.(`account-mesh: pairing code created (single use, expires in ${Math.round(ttl / 60000)} min)`)
    return this.pairingState(at)
  }

  cancelPairing() {
    this.pairing = null
    return null
  }

  /** Verify and consume one pairing code; a match invalidates the code. */
  consumePairing(code, address) {
    if (!this.enabled) throw enrollmentError('enrollment-disabled', 'device enrollment is disabled', 403)
    const at = Date.now()
    this.assertAddressAllowed(address, at)
    const pairing = this.pairing
    if (!pairing || pairing.expiresAt <= at) {
      this.pairing = null
      this.noteAddressFailure(address, at)
      throw enrollmentError('pairing-expired', 'there is no active pairing code; generate a new one in the panel', 410)
    }
    const supplied = String(code ?? '')
    if (pairing.fails >= PAIRING_MAX_ATTEMPTS) {
      this.pairing = null
      throw enrollmentError('pairing-attempts', 'too many pairing attempts; generate a new code in the panel', 429)
    }
    const matches = supplied.length === pairing.code.length
      && timingSafeEqual(Buffer.from(pairing.code), Buffer.from(supplied))
    if (!matches) {
      pairing.fails += 1
      this.noteAddressFailure(address, at)
      const left = PAIRING_MAX_ATTEMPTS - pairing.fails
      throw enrollmentError('pairing-incorrect', `pairing code does not match (${left} attempt(s) left)`, 403)
    }
    // Single use: a replayed request cannot enroll a second device.
    this.pairing = null
    this.ipFailures.delete(String(address ?? ''))
    return true
  }

  assertAddressAllowed(address, at) {
    const key = String(address ?? '')
    const entry = this.ipFailures.get(key)
    if (!entry) return
    if (at - entry.at > IP_WINDOW_MS) {
      this.ipFailures.delete(key)
      return
    }
    if (entry.fails >= IP_MAX_FAILURES) {
      throw enrollmentError('pairing-rate-limited', 'too many failed pairing attempts from this address; try later', 429)
    }
  }

  noteAddressFailure(address, at) {
    const key = String(address ?? '')
    const entry = this.ipFailures.get(key)
    if (!entry || at - entry.at > IP_WINDOW_MS) {
      this.ipFailures.set(key, { at, fails: 1 })
      return
    }
    entry.fails += 1
    if (this.ipFailures.size > 128) {
      for (const [entryKey, value] of this.ipFailures) {
        if (at - value.at > IP_WINDOW_MS) this.ipFailures.delete(entryKey)
      }
    }
  }

  /**
   * Issue a ticket and trust the device. Shared by the pairing-code route and
   * the owner-authenticated direct route. A revoked device is refused: only an
   * explicit manual pair can restore it, exactly like the account rule.
   */
  /** The account gate runs before any credential is consumed or trusted. */
  assertHostReady(host) {
    if (!this.enabled) throw enrollmentError('enrollment-disabled', 'device enrollment is disabled', 403)
    if (host?.accountStatus !== 'ready' || typeof host.accountTag !== 'string' || !host.accountTag) {
      throw enrollmentError('account-not-ready', 'this Host is not signed in to an account; sign in before enrolling devices', 409)
    }
  }

  issueForDevice({ request, host }) {
    this.assertHostReady(host)
    const stored = this.trust?.get?.(request.deviceId)
    if (stored?.revoked === true) {
      throw enrollmentError('device-revoked', 'this device was revoked; an explicit pair from the panel is required to trust it again', 409)
    }
    const ticket = this.tickets.issue({
      accountTag: host.accountTag,
      hostDeviceId: host.hostDeviceId,
      deviceId: request.deviceId,
      publicKey: request.publicKeyPem,
      name: request.name,
      platform: request.platform,
      ttlMs: this.ticketTtlMs,
    })
    const result = this.trust.upsert({
      deviceId: request.deviceId,
      name: request.name,
      publicKey: request.publicKeyPem,
      fingerprint: fingerprintOf(request.publicKeyPem),
      accountTag: host.accountTag,
      via: 'ticket',
      ticketId: ticket.id,
      expiresAt: ticket.exp,
      deviceType: deviceTypeFor(request.platform),
    })
    this.log?.info?.(`account-mesh: enrolled ${request.deviceId} (${request.platform}) via device ticket ${ticket.id}`)
    return {
      ticket,
      peer: {
        deviceId: request.deviceId,
        name: request.name,
        platform: request.platform,
        deviceType: deviceTypeFor(request.platform) ?? null,
      },
      trustedAt: result.entry.trustedAt,
      rebound: result.rebound === true,
      expiresAt: ticket.exp,
    }
  }

  /** Pairing-code enrollment: consume the code, then issue. */
  enroll({ body, address, host }) {
    const request = validateEnrollmentBody(body)
    // Gate on the account first: a request that cannot succeed must not burn
    // the single-use pairing code or one of its attempts.
    this.assertHostReady(host)
    this.consumePairing(request.pairingCode, address)
    return this.issueForDevice({ request, host })
  }

  /** Owner-authenticated enrollment: the owner Remote session is the credential. */
  enrollOwner({ body, host }) {
    return this.issueForDevice({ request: validateEnrollmentBody(body), host })
  }
}
