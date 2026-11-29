/**
 * Device delegation tickets for the same-account mesh.
 *
 * The Host's mesh Ed25519 key signs a statement that binds one phone's device
 * id and public key to this account. The ticket is proof that the device
 * signed in to the account (through this Host) delegated that device; it is
 * *not* an authentication bypass: the phone still proves possession of its own
 * key in the `hello` handshake. The ticket only replaces the manual trust
 * click, so a peer that holds a valid ticket is written to the trust table with
 * `via: 'ticket'` instead of waiting for a user answer.
 *
 * Tickets never travel in announce frames. They are handed over once (pairing
 * code or owner Remote call) and stored under the plugin data directory in
 * `tickets.json` (0600). A ticket carries the derived account tag only — never
 * a plaintext account id or token.
 *
 * Reuses the existing Ed25519 helpers (`signBytes`/`verifyBytes`) and the
 * existing tmp+rename persistence pattern; no new cryptography is introduced.
 */
import { createPublicKey, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { signBytes, verifyBytes } from './identity.js'
import { b64u, digest, now } from './util.js'

export const TICKET_VERSION = 1
export const TICKET_KIND = 'dsh-mesh/device-ticket'
export const TICKET_FILE = 'tickets.json'
/** 30 days: same lifetime as the browser launch-token cookie, renewed by re-enrolling. */
export const DEFAULT_TICKET_TTL_MS = 30 * 24 * 60 * 60 * 1000
const TICKET_MAX = 64
const MAX_DEVICE_ID = 128
const MAX_PUBLIC_KEY = 8192
const MAX_NAME = 64
const MAX_PLATFORM = 32

/** Deterministic JSON: one byte string per payload, independent of key order. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(entry => canonicalJson(entry)).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter(key => value[key] !== undefined).sort()
    return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** A bounded, non-empty display/identity string. */
function validText(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max
}

/** Accept a PEM public key or its base64url encoding; return the PEM text. */
export function normalisePublicKeyPem(input) {
  if (typeof input !== 'string' || input.length === 0 || input.length > MAX_PUBLIC_KEY) {
    throw Object.assign(new Error('publicKeyPem must be a PEM string or base64url of one'), { code: 'bad-public-key', status: 400 })
  }
  let pem = input
  if (!pem.includes('-----BEGIN')) {
    const decoded = Buffer.from(input, 'base64url').toString('utf8')
    if (decoded.includes('-----BEGIN')) pem = decoded
  }
  let key
  try {
    key = createPublicKey(pem)
  } catch (error) {
    throw Object.assign(new Error(`publicKeyPem is not a valid public key: ${error.message}`), { code: 'bad-public-key', status: 400 })
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw Object.assign(new Error('only Ed25519 device keys are accepted'), { code: 'bad-public-key', status: 400 })
  }
  return pem
}

/**
 * Durable store of issued tickets. The store owns the signing identity; a
 * ticket is only valid for the Host that signed it, so verification checks the
 * local identity fingerprint before returning payload data.
 */
export class TicketStore {
  constructor(file, { identity, log } = {}) {
    this.file = file
    this.identity = identity
    this.log = log
    this.tickets = []
    this.load()
  }

  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      const list = Array.isArray(saved) ? saved : saved?.tickets
      for (const ticket of Array.isArray(list) ? list : []) {
        if (!ticket || typeof ticket !== 'object') continue
        if (typeof ticket.id !== 'string' || typeof ticket.sig !== 'string') continue
        this.tickets.push(ticket)
      }
    } catch {
      // A missing or unreadable store starts empty; enrollment issues new tickets.
    }
  }

  save() {
    const tmp = `${this.file}.${process.pid}.tmp`
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, tickets: this.tickets }, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, this.file)
  }

  /** Copy of every stored ticket, newest last. */
  list() {
    return this.tickets.map(ticket => ({ ...ticket }))
  }

  get(ticketId) {
    return this.tickets.find(ticket => ticket.id === ticketId)
  }

  /** Issued a signed ticket for one device. Caller passes the account facts. */
  issue({ accountTag, hostDeviceId, deviceId, publicKey, name, platform, ttlMs = DEFAULT_TICKET_TTL_MS }) {
    if (!this.identity?.privateKey) throw new Error('ticket store has no signing identity')
    if (!validText(accountTag, 64)) throw new Error('accountTag is required to issue a device ticket')
    if (!validText(hostDeviceId, MAX_DEVICE_ID)) throw new Error('host device id is required to issue a device ticket')
    if (!validText(deviceId, MAX_DEVICE_ID)) throw new Error('deviceId is required to issue a device ticket')
    const publicKeyPem = normalisePublicKeyPem(publicKey)
    const at = now()
    const ttl = Number.isFinite(ttlMs) ? Math.min(Math.max(ttlMs, 1000), 400 * 24 * 60 * 60 * 1000) : DEFAULT_TICKET_TTL_MS
    const payload = {
      v: TICKET_VERSION,
      kind: TICKET_KIND,
      id: digest(`${deviceId}:${at}:${randomBytes(12).toString('base64url')}`, 16),
      host: { deviceId: hostDeviceId, fingerprint: this.identity.fingerprint },
      subject: {
        deviceId,
        publicKey: b64u(publicKeyPem),
        name: validText(name, MAX_NAME) ? name : deviceId,
        platform: validText(platform, MAX_PLATFORM) ? platform : 'unknown',
      },
      accountTag,
      iat: at,
      exp: at + ttl,
    }
    const ticket = { ...payload, sig: signBytes(this.identity.privateKey, canonicalJson(payload)) }
    this.tickets.push(ticket)
    this.prune(at)
    this.save()
    return { ...ticket }
  }

  /** Keep the newest TICKET_MAX entries, dropping already-expired tickets first. */
  prune(at = now()) {
    if (this.tickets.length <= TICKET_MAX) return
    const live = this.tickets.filter(ticket => ticket.exp > at)
    const expired = this.tickets.filter(ticket => ticket.exp <= at)
    this.tickets = [...live, ...expired].slice(-TICKET_MAX)
  }

  /**
   * Verify a ticket's structure, host binding, account binding, expiry and
   * signature. Never throws; every failure names a machine-readable code so the
   * panel and the enrollment route can report why a device was refused.
   */
  verify(ticket, { accountTag, hostDeviceId, at = now() } = {}) {
    if (!ticket || typeof ticket !== 'object') return { ok: false, code: 'ticket-malformed', reason: 'ticket is not an object' }
    if (ticket.v !== TICKET_VERSION || ticket.kind !== TICKET_KIND) {
      return { ok: false, code: 'ticket-unsupported', reason: 'ticket version or kind is not supported' }
    }
    const host = ticket.host ?? {}
    const subject = ticket.subject ?? {}
    if (!this.identity?.fingerprint || host.fingerprint !== this.identity.fingerprint) {
      return { ok: false, code: 'ticket-foreign-host', reason: 'ticket was signed by another Host' }
    }
    if (typeof hostDeviceId === 'string' && host.deviceId !== hostDeviceId) {
      return { ok: false, code: 'ticket-foreign-host', reason: 'ticket names a different Host device id' }
    }
    if (!validText(ticket.accountTag, 64) || (typeof accountTag === 'string' && ticket.accountTag !== accountTag)) {
      return { ok: false, code: 'ticket-account', reason: 'ticket account tag does not match this account' }
    }
    if (!validText(subject.deviceId, MAX_DEVICE_ID) || !validText(subject.publicKey, MAX_PUBLIC_KEY)) {
      return { ok: false, code: 'ticket-malformed', reason: 'ticket subject is incomplete' }
    }
    if (!Number.isFinite(ticket.iat) || !Number.isFinite(ticket.exp)) {
      return { ok: false, code: 'ticket-malformed', reason: 'ticket has no numeric issue/expiry time' }
    }
    if (at > ticket.exp) {
      return { ok: false, code: 'ticket-expired', reason: `device ticket expired at ${new Date(ticket.exp).toISOString()}` }
    }
    if (ticket.iat > at + 60000) {
      return { ok: false, code: 'ticket-clock-skew', reason: 'device ticket issue time is in the future' }
    }
    const { sig, ...payload } = ticket
    if (typeof sig !== 'string' || !verifyBytes(this.identity.publicKey, canonicalJson(payload), sig)) {
      return { ok: false, code: 'ticket-signature', reason: 'device ticket signature is invalid' }
    }
    return { ok: true, ticket }
  }

  /** First valid ticket matching one discovered peer, if any. */
  validForPeer(peer, accountTag, { hostDeviceId, at = now() } = {}) {
    if (!peer || !validText(peer.deviceId, MAX_DEVICE_ID) || typeof peer.publicKey !== 'string') return undefined
    const expectedPublicKey = b64u(peer.publicKey)
    for (const ticket of this.tickets) {
      if (ticket?.subject?.deviceId !== peer.deviceId) continue
      if (ticket?.subject?.publicKey !== expectedPublicKey) continue
      const result = this.verify(ticket, { accountTag, hostDeviceId, at })
      if (result.ok) return result.ticket
    }
    return undefined
  }

  /** Record that one device actually used its ticket (panel evidence only). */
  touch(ticketId, deviceId) {
    const ticket = this.tickets.find(entry => entry.id === ticketId)
    if (!ticket) return
    ticket.usedAt = now()
    ticket.usedBy = validText(deviceId, MAX_DEVICE_ID) ? deviceId : ticket.subject?.deviceId
    this.save()
  }

  remove(ticketId) {
    const index = this.tickets.findIndex(ticket => ticket.id === ticketId)
    if (index === -1) return undefined
    const [removed] = this.tickets.splice(index, 1)
    this.save()
    return removed
  }

  removeForDevice(deviceId) {
    const before = this.tickets.length
    this.tickets = this.tickets.filter(ticket => ticket?.subject?.deviceId !== deviceId)
    if (this.tickets.length !== before) this.save()
    return before - this.tickets.length
  }

  /** Drop every ticket: tickets are bound to the account that signed them. */
  clear() {
    if (this.tickets.length === 0) return 0
    const count = this.tickets.length
    this.tickets = []
    this.save()
    return count
  }

  /** Panel/tool view: no signature, no host key material, no account id. */
  state(at = now()) {
    return this.tickets
      .map(ticket => ({
        id: ticket.id,
        deviceId: ticket.subject?.deviceId ?? null,
        name: ticket.subject?.name ?? null,
        platform: ticket.subject?.platform ?? null,
        issuedAt: ticket.iat ?? null,
        expiresAt: ticket.exp ?? null,
        expired: !Number.isFinite(ticket.exp) || at > ticket.exp,
        usedAt: ticket.usedAt ?? null,
      }))
      .sort((a, b) => (b.issuedAt ?? 0) - (a.issuedAt ?? 0))
  }
}
