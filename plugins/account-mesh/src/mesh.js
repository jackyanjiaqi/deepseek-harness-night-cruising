/**
 * The mesh runtime: account identity, discovery, signed signaling, WebRTC
 * links, mutual device authentication, and read-only RPC.
 *
 * Each instance is both server and client. A peer link is usable only after
 * both sides prove possession of their Ed25519 device key; the server side
 * then answers a fixed read-only operation whitelist and nothing else.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Discovery, localAddresses, tailscalePeers } from './discovery.js'
import { SignalInbox, encodeSignal, parseSignalPayload, roomOf } from './signaling.js'
import { PeerLink, RPC } from './transport.js'
import { TransferManager } from './transfer.js'
import { EncryptedVault } from './vault.js'
import { HostedVault } from './vault2.js'
import { DataPlane, rpcError } from './data.js'
import { SessionSourceRegistry } from './session-sources.js'
import { PendingCalls, requestFrame, toWireError } from './rpc.js'
import { fingerprintOf, loadOrCreateIdentity, pairCode, signBytes, verifyBytes } from './identity.js'
import { readAccount, isSubDevice } from './account.js'
import { TrustStore } from './trust.js'
import { TicketStore } from './ticket.js'
import { Enrollment } from './enroll.js'
import { b64u, digest, now, shortId } from './util.js'
import { createLinkKeys, deriveLinkKey, exportLinkPublic, importLinkPublic, openLinkBox, sealLinkBox } from './link-crypto.js'

const HELLO_CONTEXT = 'dsh-account-mesh/v1/hello'
/**
 * This build (deepseek-harness-night-cruising) removes application-level
 * operation timeouts: work ends on user cancellation, a real error, or a
 * transport state change. The constants below are periodic cadence and retry
 * pacing only — there is no request deadline, no idle timeout that aborts a
 * call, and no maximum attempt count. A link is torn down by WebRTC state, by
 * an authentication failure, or by the user revoking trust — never by a timer.
 */
const MAX_BACKOFF = 30000
/** A stalled handshake is retried at this cadence (connection establishment, not a request deadline). */
const HANDSHAKE_RETRY_MS = 10000

/** Runtime defaults; every field is optional in the patch config. */
export const DEFAULT_CONFIG = {
  enabled: true,
  peerName: '',
  discoveryPort: 47831,
  staticPeers: [],
  tailscaleProbe: true,
  // Secure default for a plugin installed on someone else's machine: a
  // same-account peer is only auto-paired when the user opts in. The account
  // tag is self-reported and can be spoofed on a LAN.
  autoTrustSameAccount: false,
  // M3/S11: announce `tag` is self-reported and optional. P0 debug mode keeps
  // admitting tagless peers (the panel marks them `tagless`), while the P1
  // release profile sets this true and drops them as another account.
  requireAccountTag: false,
  // M2: structured device type announced as `dt`. Old peers ignore the field.
  deviceType: 'desktop',
  // C-2: device delegation tickets and pairing-code enrollment.
  enrollmentEnabled: true,
  deviceTicketTtlDays: 30,
  pairingTtlMs: 600000,
  allowRoots: [],
  iceServers: [],
  // Opt-in fixed ICE range for hosts whose firewall cannot allow the app
  // itself; leave unset to let libdatachannel pick ephemeral ports.
  icePortBegin: null,
  icePortEnd: null,
  iceUdpMux: false,
  // Last-resort transport for networks that block UDP: ICE-TCP candidates.
  iceTcp: false,
  dataDir: '',
  // Auto-hide/show the formal local-session peer: when enabled, the panel's
  // "本机" tag follows the presence of online remote sessions; when disabled,
  // the tag stays under manual control. Off by default (local sessions shown).
  localSessionTest: false,
  // Optional MCP endpoint (streamable HTTP) that exposes the read-only mesh
  // operations to external MCP clients. Unset disables it.
  mcpPort: null,
  mcpPath: '/mcp',
  mcpToken: '',
  // Test-only: force a device id so two Hosts on one machine can act as two
  // distinct peers. Leave empty in production; the account device identity wins.
  deviceId: '',
  // Encrypted process-lifetime cache for remote JLC archives.
  vaultEnabled: true,
  vaultMode: 'hosted',
  vaultMaxBytes: 268435456,
  vaultKeyTtlMs: 600000,
  vaultRetentionDays: 30,
  vaultApprovalTimeoutMs: 60000,
  vaultRelease: 'auto',
  vaultRoot: '',
}

// Early mobile clients identified themselves by their public-key fingerprint
// before they advertised a device type. This fallback is for presentation only.
function peerDeviceType(reported, deviceId, fingerprint) {
  if (reported === 'phone' || reported === 'desktop') return reported
  return fingerprint && deviceId === 'phone-' + fingerprint ? 'phone' : null
}

export class Mesh {
  constructor({ ctx, config, log, version, codec }) {
    this.ctx = ctx
    this.config = { ...DEFAULT_CONFIG, ...(config ?? {}) }
    this.log = log
    this.version = version
    this.dataDir = this.config.dataDir || path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'account-mesh')
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 })
    this.identity = loadOrCreateIdentity(this.dataDir)
    this.trust = new TrustStore(path.join(this.dataDir, 'peers.json'))
    // C-2: tickets are signed by this Host's mesh key and stored 0600 next to
    // peers.json; the pairing code lives in memory only.
    this.tickets = new TicketStore(path.join(this.dataDir, 'tickets.json'), { identity: this.identity, log })
    this.enrollment = new Enrollment({
      tickets: this.tickets,
      trust: this.trust,
      log,
      options: {
        enabled: this.config.enrollmentEnabled !== false,
        pairingTtlMs: this.config.pairingTtlMs,
        ticketTtlMs: Number(this.config.deviceTicketTtlDays) > 0
          ? Number(this.config.deviceTicketTtlDays) * 24 * 60 * 60 * 1000
          : undefined,
      },
    })
    this.sessionSources = new SessionSourceRegistry()
    this.data = new DataPlane(ctx, this.config, log, this.sessionSources)
    // Narrow extension point: ops served by sibling plugins (e.g. dsh-mesh-safe-command).
    // account-mesh's own whitelist below stays read-only; extra handlers are third-party
    // code and the registering plugin owns their gating. Still behind verified+trusted.
    this.extraOps = new Map()
    this.codec = codec
    this.hostedVault = this.config.vaultEnabled !== false && this.config.vaultMode !== 'session'
      ? new HostedVault({
          dataDir: this.dataDir,
          config: this.config,
          log,
          identity: this.identity,
          statSession: sessionId => this.sessionFingerprint(sessionId),
        })
      : null
    this.vault = this.config.vaultEnabled !== false && this.config.vaultMode === 'session'
      ? new EncryptedVault({ dir: path.join(this.dataDir, 'vault'), maxBytes: this.config.vaultMaxBytes, log })
      : null
    this.transfer = new TransferManager({ ctx, config: this.config, log, codec, vault: this.vault, hostedVault: this.hostedVault, sessionSources: this.sessionSources })
    this.account = { status: 'unknown' }
    this.accountTag = undefined
    this.deviceId = undefined
    this.peerName = this.config.peerName || os.hostname().replace(/\.local$/i, '')
    this.discovery = undefined
    this.inbox = new SignalInbox(log)
    this.peers = new Map()
    this.links = new Map()
    this.pending = new Map()
    /** First-contact trust requests waiting for the user's explicit answer. */
    this.pendingTrust = new Map()
    this.timers = []
    this.lastError = undefined
    this.started = false
    this.startedAt = now()
    this.lastTouch = new Map()
  }

  /** Begin refresh + housekeeping timers; discovery starts once the account is readable. */
  start() {
    if (this.started) return
    this.started = true
    this.vault?.open().catch(error => this.noteError(error))
    this.hostedVault?.ready.catch(error => this.noteError(error))
    this.timers.push(setInterval(() => this.guard(() => this.refreshAccount()), 15000))
    this.timers.push(setInterval(() => this.guard(() => this.housekeeping()), 3000))
    this.refreshAccount().catch(error => this.noteError(error))
  }

  async stop() {
    this.started = false
    for (const timer of this.timers) clearInterval(timer)
    this.timers = []
    for (const entry of this.links.values()) entry.link?.teardown('plugin stopped')
    this.links.clear()
    this.discovery?.stop()
    this.discovery = undefined
    for (const pending of this.pending.values()) pending.rejectAll(new Error('mesh stopped'))
    this.pending.clear()
    await this.vault?.clear()
    this.vault?.clearSync()
  }

  /** Run one periodic task; a failure is recorded instead of becoming a fatal Host exception. */
  guard(task) {
    try {
      const result = task()
      if (result && typeof result.then === 'function') result.then(undefined, error => this.noteError(error))
    } catch (error) {
      this.noteError(error)
    }
  }

  noteError(error) {
    this.lastError = { message: error?.message ?? String(error), at: now() }
    this.log?.warn?.(`account-mesh: ${this.lastError.message}`)
  }

  /**
   * Re-read the signed-in account; start, restart or stop discovery as it
   * changes. The account service mounting and the periodic tick can call this
   * concurrently; without deduplication both would observe "changed" against
   * the same previous tag and start two discovery sockets on one port (the
   * first one leaks). One in-flight refresh is shared instead.
   */
  refreshAccount() {
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.applyAccount().finally(() => {
        this.refreshInFlight = undefined
      })
    }
    return this.refreshInFlight
  }

  async applyAccount() {
    if (!this.config.enabled) return
    const account = await readAccount(this.ctx, { version: this.version })
    const tag = account.accountTag
    const changed = tag !== this.accountTag || account.status !== this.account.status
    const previousTag = this.accountTag
    this.account = account
    if (previousTag && tag && previousTag !== tag) {
      // Delegation tickets are bound to the account that issued them; a
      // different account signing in must not inherit the previous devices.
      const cleared = this.tickets.clear()
      this.enrollment.cancelPairing()
      if (cleared > 0) this.log?.warn?.(`account-mesh: account changed, dropped ${cleared} device ticket(s)`)
    }
    if (account.status === 'ready' && tag) {
      this.deviceId = this.config.deviceId || account.deviceId || `local-${digest(this.identity.publicKey, 12)}`
      this.accountTag = tag
      if (!this.discovery || changed) await this.restartDiscovery()
    } else if (this.discovery && (account.status !== 'ready' || !tag)) {
      this.discovery.stop()
      this.discovery = undefined
      for (const entry of this.links.values()) entry.link?.teardown('account unavailable')
      this.links.clear()
    }
    if (changed) this.log?.info?.(`account-mesh: account ${account.status}`)
  }

  async restartDiscovery() {
    this.discovery?.stop()
    const discovery = new Discovery({
      port: this.config.discoveryPort,
      accountTag: this.accountTag,
      deviceId: this.deviceId,
      name: this.peerName,
      publicKey: this.identity.publicKey,
      deviceType: this.config.deviceType,
      requireAccountTag: this.config.requireAccountTag === true,
      staticPeers: this.config.staticPeers,
      presenceTtlMs: this.config.presenceTtlMs,
      knownPeers: () => this.trust.list().filter(peer => typeof peer.address === 'string' && peer.address.length > 0),
      version: this.version,
      log: this.log,
      onPeer: (peer, isNew) => this.onPeer(peer, isNew),
      onPeerLost: peer => this.onPeerLost(peer),
      onSignal: (frame, remote) => this.onSignal(frame, remote),
    })
    try {
      await discovery.start()
      this.discovery = discovery
      this.log?.info?.(`account-mesh: discovery on ${discovery.port} (${localAddresses().length} addrs)`)
    } catch (error) {
      this.noteError(new Error(`discovery failed on port ${this.config.discoveryPort}: ${error.message}`))
    }
  }

  onPeer(peer, isNew) {
    this.peers.set(peer.deviceId, peer)
    const touched = this.lastTouch.get(peer.deviceId) ?? 0
    if (now() - touched > 60000) {
      this.lastTouch.set(peer.deviceId, now())
      this.trust.touch(peer.deviceId)
    }
    this.trust.rememberEndpoint(peer.deviceId, peer.address, peer.port)
    // An announce that carries a valid `dt` refreshes the stored device type,
    // so a device trusted before it ever announced (manual pairing stores a
    // null type) is classified as soon as it announces — the offline view then
    // reads the right type instead of staying null forever.
    this.trust.rememberDeviceType(peer.deviceId, peer.deviceType)
    const stored = this.trust.get(peer.deviceId)
    const keyChanged = stored !== undefined && stored.publicKey !== peer.publicKey
    if (this.config.autoTrustSameAccount && stored?.revoked !== true && keyChanged) {
      // A trusted device that presents a new key is re-bound under the account
      // rule; the panel reports it as `rebound`. A revoked device is never
      // re-bound here, because the account rule must not override the user.
      const result = this.trust.upsert({
        deviceId: peer.deviceId,
        name: peer.name,
        publicKey: peer.publicKey,
        fingerprint: fingerprintOf(peer.publicKey),
        accountTag: this.accountTag,
        via: 'account',
        deviceType: peer.deviceType,
      })
      if (result.rebound) this.log?.warn?.(`account-mesh: peer ${shortId(peer.deviceId)} presented a new device key and was rebound`)
    }
    // C-2: a device that enrolled with a valid delegation ticket is trusted
    // before the manual-answer rule runs, so it never enters the dialog queue.
    this.applyDeviceTicket(peer)
    // A first contact waits for the user's explicit answer; a revoked device
    // stays revoked across every announce and heartbeat.
    this.refreshPendingTrust(peer)
    // A revoked peer that reappears may have missed the revoke notice (it was
    // offline, or the process restarted). Re-send it once per announce so both
    // sides converge without the user touching the remote instance.
    if (stored?.revoked === true) this.notifyRevoke(peer)
    if (isNew) {
      this.log?.info?.(`account-mesh: found peer ${peer.name} (${shortId(peer.deviceId)}) via ${peer.source}`)
      if (this.discovery) this.discovery.query(peer.address, peer.port)
    }
  }

  /**
   * Record a first-contact trust request when the account rule would otherwise
   * trust the peer silently. Revoked devices are never queued, and a peer that
   * is already trusted or already pending keeps its existing entry.
   */
  refreshPendingTrust(peer) {
    const entry = this.trust.get(peer.deviceId)
    if (entry?.revoked === true) return
    if (this.trust.isTrusted(peer.deviceId)) {
      // Trusted, ticket-backed or manual: nothing waits for the user.
      this.pendingTrust.delete(peer.deviceId)
      return
    }
    if (this.config.autoTrustSameAccount && entry === undefined) {
      this.pendingTrust.set(peer.deviceId, {
        deviceId: peer.deviceId,
        name: peer.name,
        fingerprint: fingerprintOf(peer.publicKey),
        accountTag: this.accountTag,
        address: peer.address,
        requestedAt: now(),
      })
      return
    }
    // The peer is trusted (or the account rule is off): nothing waits for the user.
    this.pendingTrust.delete(peer.deviceId)
  }

  /**
   * C-2: trust a peer that presents a device ticket signed by this Host.
   * Only an untrusted device can be admitted this way: a revoked entry stays
   * revoked, and a device that re-bound its key must be paired explicitly.
   */
  applyDeviceTicket(peer) {
    const stored = this.trust.get(peer.deviceId)
    if (stored !== undefined) return false
    const ticket = this.tickets.validForPeer(peer, this.accountTag, { hostDeviceId: this.deviceId })
    if (!ticket) return false
    const result = this.trust.upsert({
      deviceId: peer.deviceId,
      name: peer.name,
      publicKey: peer.publicKey,
      fingerprint: fingerprintOf(peer.publicKey),
      accountTag: this.accountTag,
      via: 'ticket',
      ticketId: ticket.id,
      expiresAt: ticket.exp,
      deviceType: peer.deviceType ?? (ticket.subject?.platform === 'android' || ticket.subject?.platform === 'ios' ? 'phone' : undefined),
    })
    this.tickets.touch(ticket.id, peer.deviceId)
    this.log?.info?.(
      `account-mesh: trusted ${peer.name} (${shortId(peer.deviceId)}) via device ticket ${ticket.id}${result.rebound ? ' (rebound)' : ''}`,
    )
    return true
  }

  /** Panel/tool state for ticket-backed enrollment (C-2). */
  enrollmentState() {
    return {
      ...this.enrollment.state(),
      account: { status: this.account.status, ready: this.account.status === 'ready' },
      ticketTtlDays: Number(this.config.deviceTicketTtlDays) || 30,
    }
  }

  createPairingCode(options = {}) {
    return this.enrollment.createPairing(options)
  }

  cancelPairingCode() {
    return this.enrollment.cancelPairing()
  }

  /** Host facts handed to the enrollment module for one issue. */
  enrollmentHost() {
    return {
      accountStatus: this.account.status,
      accountTag: this.accountTag,
      hostDeviceId: this.deviceId,
      ttlMs: Number(this.config.deviceTicketTtlDays) > 0 ? Number(this.config.deviceTicketTtlDays) * 24 * 60 * 60 * 1000 : undefined,
    }
  }

  /** Pairing-code enrollment (phone, no dsh session yet). */
  enrollDevice({ body, address }) {
    return this.enrollment.enroll({ body, address, host: this.enrollmentHost() })
  }

  /** Owner Remote enrollment (phone already holds an owner session, scheme E). */
  enrollDeviceAsOwner({ body }) {
    return this.enrollment.enrollOwner({ body, host: this.enrollmentHost() })
  }

  /** Remove one device ticket; its trust entry is revoked if that ticket backed it. */
  revokeDeviceTicket(ticketId) {
    const ticket = this.tickets.get(ticketId)
    if (!ticket) throw rpcError('ticket-unknown', 'no device ticket matches this id')
    const deviceId = ticket.subject?.deviceId
    this.tickets.remove(ticketId)
    const stored = deviceId === undefined ? undefined : this.trust.get(deviceId)
    const revoked = stored !== undefined && stored.ticketId === ticketId
    if (revoked) this.forget(deviceId)
    return { ok: true, ticketId, deviceId: deviceId ?? null, revoked }
  }

  onPeerLost(peer) {
    // Presence expiry removes the announcement entry only. A data channel that
    // is still open stays open, so recovering peers resume without a new
    // handshake and no in-flight call is aborted by discovery.
    this.peers.delete(peer.deviceId)
  }

  isInitiator(peer) {
    return this.deviceId < peer.deviceId
  }

  /** Create and wire one link; exactly one side (smaller device id) initiates. */
  async connect(peer) {
    if (!this.discovery || !this.deviceId) return
    if (!this.trust.isTrusted(peer.deviceId)) return
    // Both sides may initiate; the smaller device id's offer wins (see acceptOffer).
    const existing = this.links.get(peer.deviceId)
    if (existing && (existing.link?.isOpen() || existing.link?.state === 'connecting')) return
    const initiator = true
    const link = new PeerLink({
      peer,
      initiator,
      log: this.log,
      iceServers: this.config.iceServers,
      icePortRange: this.icePortRange(),
      iceUdpMux: this.config.iceUdpMux === true,
      iceTcp: this.config.iceTcp === true,
    })
    let resolveReady
    let rejectReady
    const ready = new Promise((resolve, reject) => {
      resolveReady = resolve
      rejectReady = reject
    })
    ready.catch(() => {})
    const entry = {
      peer,
      link,
      initiator,
      verified: false,
      eph: createLinkKeys(),
      ready,
      resolveReady,
      rejectReady,
      openedAt: undefined,
      lastActivity: now(),
      attempts: (existing?.attempts ?? 0) + 1,
      nextAt: 0,
    }
    this.links.set(peer.deviceId, entry)
    link.on('local-description', ({ sdp, type }) => {
      entry.offeredAt = now()
      this.sendSignal(peer, type, { sdp })
    })
    link.on('local-candidate', ({ candidate, mid }) => {
      this.sendSignal(peer, 'ice', { candidate, mid })
    })
    link.on('message', ({ text }) => this.onLinkText(peer, entry, text))
    link.on('binary', ({ buffer }) => this.transfer.onBinary(buffer))
    link.on('state', state => {
      if (state === 'open') {
        entry.openedAt = now()
        entry.lastActivity = now()
        this.sendHello(entry)
      }
      if (state === 'closed') this.onLinkClosed(entry)
    })
    link.on('closed', () => this.onLinkClosed(entry))
    try {
      await link.open()
    } catch (error) {
      this.noteError(new Error(`transport open failed: ${error.message}`))
      this.onLinkClosed(entry)
    }
  }

  onLinkClosed(entry) {
    if (entry.closed) return
    entry.closed = true
    const current = this.links.get(entry.peer.deviceId) === entry
    entry.verified = false
    const reject = entry.rejectReady
    entry.rejectReady = undefined
    entry.resolveReady = undefined
    reject?.(new Error('peer link closed'))
    const pending = this.pending.get(entry.peer.deviceId)
    if (current) pending?.rejectAll(new Error('peer link closed'))
    const backoff = Math.min(MAX_BACKOFF, 1000 * 2 ** Math.max(0, entry.attempts - 1))
    entry.nextAt = now() + backoff
  }

  sendHello(entry) {
    const nonce = b64u(Buffer.from(cryptoRandom(24)))
    entry.helloNonce = nonce
    const signature = signBytes(this.identity.privateKey, `${HELLO_CONTEXT}|${nonce}|${this.deviceId}`)
    const xpk = exportLinkPublic(entry.eph)
    const xsig = signBytes(this.identity.privateKey, `${HELLO_CONTEXT}|${nonce}|${this.deviceId}|${xpk}`)
    // Both directions carry the plugin version, so each side can show which
    // build the other one runs; the panel flags mixed-version pairs. xpk/xsig
    // are additive: old peers ignore them and fall back to the DTLS channel.
    entry.link.rpc({
      op: 'hello',
      params: {
        nonce,
        dev: this.deviceId,
        name: this.peerName,
        v: this.version,
        pk: b64u(this.identity.publicKey),
        sig: signature,
        xpk,
        xsig,
      },
    })
  }

  onSignal(frame, remote) {
    const peer = this.peers.get(frame.from)
    if (!peer) return
    // A revoke notice is a signed statement that this peer revoked us; it is
    // handled even when we already revoked the peer, so both sides converge.
    if (frame.kind === 'revoke') {
      const payload = this.inbox.push(frame, peer)
      if (payload === undefined) return
      const parsed = parseSignalPayload(frame.kind, payload)
      if (!parsed) return
      this.onRevokeNotice(peer, parsed)
      return
    }
    const entry = this.trust.get(peer.deviceId)
    if (entry?.revoked === true) {
      this.log?.info?.(`account-mesh: ignored ${frame.kind} from revoked peer ${shortId(peer.deviceId)}`)
      return
    }
    if (!this.trust.isTrusted(peer.deviceId)) {
      // An untrusted peer may still announce (discovery is unauthenticated), but
      // signaling only proceeds after the user trusts it. The request is queued
      // for the blocking confirmation instead of being auto-trusted here.
      this.refreshPendingTrust(peer)
      return
    }
    peer.address = remote.address
    peer.lastSeen = now()
    this.log?.info?.(`account-mesh: received ${frame.kind} from ${shortId(peer.deviceId)}`)
    const payload = this.inbox.push(frame, peer)
    if (!payload) return
    const parsed = parseSignalPayload(frame.kind, payload)
    if (!parsed) return
    if (frame.kind === 'offer') this.acceptOffer(peer, parsed).catch(error => this.noteError(error))
    else if (frame.kind === 'answer') this.acceptAnswer(peer, parsed)
    else if (frame.kind === 'ice') this.acceptCandidate(peer, parsed)
  }

  /**
   * Handle a peer's signed revoke notice: the peer revoked this device, so the
   * local trust entry is revoked too and the link is torn down. A peer that
   * revokes us is not asking to be trusted again, so this is a durable
   * revocation exactly like the local Refuse answer.
   */
  onRevokeNotice(peer, payload) {
    const entry = this.trust.get(peer.deviceId)
    if (entry?.revoked === true) return
    if (entry === undefined) {
      // Never trusted here: nothing to revoke, and no request should be queued.
      this.pendingTrust.delete(peer.deviceId)
      return
    }
    this.trust.revoke(peer.deviceId)
    this.pendingTrust.delete(peer.deviceId)
    const link = this.links.get(peer.deviceId)
    link?.link?.teardown('peer revoked this device')
    this.links.delete(peer.deviceId)
    this.log?.info?.(
      `account-mesh: peer ${shortId(peer.deviceId)} revoked this device (plugin ${payload.v ?? 'unknown'})`,
    )
  }

  /**
   * Tell a trusted peer that this device revoked it, so a peer that still trusts
   * us stops calling. The notice is signed like every signal frame; older peers
   * ignore the unknown kind and keep their own trust entry.
   */
  notifyRevoke(peer) {
    if (!this.discovery) return
    this.sendSignal(peer, 'revoke', { v: this.version })
  }

  async acceptOffer(peer, payload) {
    if (typeof payload.sdp !== 'string') return
    const existing = this.links.get(peer.deviceId)
    // Glare: the smaller device id is the designated initiator. Ignore its
    // competing offer while our own handshake is in flight, so both sides do
    // not abandon their peer connections at the same time.
    if (this.isInitiator(peer) && existing && (existing.link?.state === 'connecting' || existing.link?.isOpen())) return
    if (existing?.link) existing.link.teardown('replaced by inbound offer')
    const link = new PeerLink({ peer, initiator: false, log: this.log, iceServers: this.config.iceServers, icePortRange: this.icePortRange() })
    let resolveReady
    let rejectReady
    const ready = new Promise((resolve, reject) => {
      resolveReady = resolve
      rejectReady = reject
    })
    ready.catch(() => {})
    const entry = {
      peer,
      link,
      initiator: false,
      verified: false,
      eph: createLinkKeys(),
      ready,
      resolveReady,
      rejectReady,
      lastActivity: now(),
      attempts: (existing?.attempts ?? 0) + 1,
      nextAt: 0,
    }
    this.links.set(peer.deviceId, entry)
    link.on('local-description', ({ sdp, type }) => {
      this.sendSignal(peer, type, { sdp })
    })
    link.on('local-candidate', ({ candidate, mid }) => this.sendSignal(peer, 'ice', { candidate, mid }))
    link.on('message', ({ text }) => this.onLinkText(peer, entry, text))
    link.on('binary', ({ buffer }) => this.transfer.onBinary(buffer))
    link.on('state', state => {
      if (state === 'open') {
        entry.openedAt = now()
        this.sendHello(entry)
      }
      if (state === 'closed') this.onLinkClosed(entry)
    })
    link.on('closed', () => this.onLinkClosed(entry))
    try {
      await link.open()
      link.setRemoteDescription(payload.sdp, 'offer')
    } catch (error) {
      this.noteError(new Error(`accept offer failed: ${error.message}`))
      this.onLinkClosed(entry)
    }
  }

  acceptAnswer(peer, payload) {
    const entry = this.links.get(peer.deviceId)
    if (!entry || !entry.initiator || typeof payload.sdp !== 'string') return
    entry.link.setRemoteDescription(payload.sdp, 'answer')
  }

  acceptCandidate(peer, payload) {
    const entry = this.links.get(peer.deviceId)
    if (!entry) return
    entry.link.addRemoteCandidate(payload.candidate, payload.mid)
  }

  sendSignal(peer, kind, payload) {
    if (!this.discovery) {
      this.log?.warn?.(`account-mesh: cannot send ${kind} to ${shortId(peer.deviceId)}: discovery is not running`)
      return
    }
    const room = roomOf(this.accountTag, this.deviceId, peer.deviceId)
    const frames = encodeSignal({
      room,
      from: this.deviceId,
      kind,
      data: JSON.stringify({ kind, ...payload }),
      privateKey: this.identity.privateKey,
    })
    for (const frame of frames) this.discovery.sendRaw(frame, peer.address, peer.port)
    // One line per logical signal: the frame count is the fragmentation, and
    // the endpoint is where it was sent, so a peer that never answers is
    // distinguishable from a signal that never left this host.
    this.log?.info?.(
      `account-mesh: sent ${kind} to ${shortId(peer.deviceId)} at ${peer.address}:${peer.port} (${frames.length} frame${frames.length === 1 ? '' : 's'})`,
    )
  }

  onLinkText(peer, entry, text) {
    entry.lastActivity = now()
    const frame = safeParse(text)
    if (!frame) return
    if (frame.t === 'ping') {
      entry.link.rpc({ op: 'pong', at: frame.at })
      return
    }
    if (frame.op === 'pong') {
      if (frame.at) entry.rtt = Math.max(0, now() - frame.at)
      return
    }
    if (frame.op === 'hello') {
      this.onHello(entry, frame.params ?? {})
      return
    }
    if (frame.op === 'hello-ack') {
      this.onHelloAck(entry, frame.params ?? {})
      return
    }
    if (typeof frame.op === 'string' && frame.id !== undefined) {
      this.serve(peer, entry, frame)
      return
    }
    if (frame.id !== undefined && (frame.ok === true || frame.ok === false)) {
      this.pendingFor(peer.deviceId).settle(frame)
    }
  }

  onHello(entry, params) {
    const peer = entry.peer
    const nonce = params.nonce
    if (typeof nonce !== 'string' || typeof params.sig !== 'string') return
    if (!verifyBytes(peer.publicKey, `${HELLO_CONTEXT}|${nonce}|${peer.deviceId}`, params.sig)) {
      this.log?.warn?.(`account-mesh: rejected unauthenticated hello from ${shortId(peer.deviceId)}`)
      entry.link.teardown('hello signature failed')
      return
    }
    // The hello is signed, so the announced plugin version is trustworthy.
    entry.peerVersion = typeof params.v === 'string' && params.v ? params.v : null
    this.acceptLinkKey(entry, nonce, params)
    const signature = signBytes(this.identity.privateKey, `${HELLO_CONTEXT}|${nonce}|${this.deviceId}`)
    const xpk = exportLinkPublic(entry.eph)
    const xsig = signBytes(this.identity.privateKey, `${HELLO_CONTEXT}|${nonce}|${this.deviceId}|${xpk}`)
    entry.link.rpc({ op: 'hello-ack', params: { nonce, v: this.version, sig: signature, xpk, xsig } })
    this.markVerified(entry)
  }

  onHelloAck(entry, params) {
    const nonce = entry.helloNonce
    if (!nonce || typeof params.sig !== 'string') return
    if (params.nonce !== nonce) return
    if (!verifyBytes(entry.peer.publicKey, `${HELLO_CONTEXT}|${nonce}|${entry.peer.deviceId}`, params.sig)) {
      this.log?.warn?.(`account-mesh: rejected unauthenticated hello-ack from ${shortId(entry.peer.deviceId)}`)
      entry.link.teardown('hello-ack signature failed')
      return
    }
    if (!entry.peerVersion && typeof params.v === 'string' && params.v) entry.peerVersion = params.v
    this.acceptLinkKey(entry, nonce, params)
    this.markVerified(entry)
  }

  /** Verify and derive the per-link X25519 ticket key, if the peer sent one. */
  acceptLinkKey(entry, nonce, params) {
    if (typeof params.xpk !== 'string' || typeof params.xsig !== 'string') return
    const payload = `${HELLO_CONTEXT}|${nonce}|${entry.peer.deviceId}|${params.xpk}`
    if (!verifyBytes(entry.peer.publicKey, payload, params.xsig)) {
      this.log?.warn?.(`account-mesh: rejected unauthenticated link key from ${shortId(entry.peer.deviceId)}`)
      return
    }
    try {
      const peerX = importLinkPublic(params.xpk)
      // Both sides send hello independently; the X25519 secret is already unique
      // per link, so use a fixed salt instead of the direction-specific nonce.
      entry.linkKey = deriveLinkKey(entry.eph.privateKey, peerX, '', this.deviceId, entry.peer.deviceId)
    } catch (error) {
      this.log?.warn?.(`account-mesh: link key derivation failed: ${error.message}`)
    }
  }

  markVerified(entry) {
    if (entry.verified) return
    entry.verified = true
    const trusted = this.trust.get(entry.peer.deviceId)
    if (trusted && trusted.publicKey !== entry.peer.publicKey) {
      entry.link.teardown('device key changed')
      return
    }
    const resolve = entry.resolveReady
    entry.resolveReady = undefined
    entry.rejectReady = undefined
    resolve?.(entry)
    this.log?.info?.(`account-mesh: link verified with ${entry.peer.name} (${shortId(entry.peer.deviceId)})`)
  }

  /** Server side: answer one read-only request. */
  async serve(peer, entry, frame) {
    // A1: the panel measures connectivity from the per-link transfer counters,
    // and until now only outbound `call()`s were folded in. A phone is the
    // *caller*, so the serving side must count its request and our response
    // too, or the Host shows zero bytes for a busy link. Counters only; no
    // gate here.
    const requestBytes = byteLengthOf(frame)
    const respond = body => {
      const reply = { id: frame.id, ...body }
      if (entry.link.rpc(reply) === false) return false
      this.recordTransfer(peer.deviceId, byteLengthOf(reply), requestBytes)
      return true
    }
    if (frame.op === 'pong') return
    if (!entry.verified) {
      respond({ ok: false, err: { code: 'not-verified', message: 'link is not authenticated yet' } })
      return
    }
    if (!this.trust.isTrusted(peer.deviceId)) {
      respond({ ok: false, err: { code: 'not-paired', message: 'this device is not trusted' } })
      return
    }
    try {
      let result
      if (frame.op === 'sessions/export/stat') result = await this.transfer.fingerprint(frame.params?.sessionId)
      else if (frame.op === 'sessions/export/prepare') result = await this.transfer.prepare(frame.params ?? {}, entry)
      else if (frame.op === 'sessions/export/block') result = await this.transfer.block(frame.params ?? {}, entry)
      else if (frame.op === 'sessions/export/cancel') result = await this.transfer.cancel(frame.params ?? {})
      else if (frame.op === 'vault/open') {
        result = await this.hostedVault.hostOpen({ ...(frame.params ?? {}), peerId: entry.peer.deviceId })
        if (result?.ok === true && entry.linkKey) {
          const p = frame.params ?? {}
          const aad = `dsh-mesh/vault/v2/wrap|${String(p.depositId ?? '')}|${String(p.gen ?? '')}|${String(p.archiveSha ?? '')}|${entry.peer.deviceId}`
          result.keyBox = sealLinkBox(entry.linkKey, Buffer.from(String(result.key), 'base64url'), aad)
          result.nextKeyBox = sealLinkBox(entry.linkKey, Buffer.from(String(result.nextKey), 'base64url'), aad)
          delete result.key
          delete result.nextKey
        }
      }
      else if (frame.op === 'vault/commit') result = await this.hostedVault.hostCommit({ ...(frame.params ?? {}), peerId: entry.peer.deviceId })
      else if (frame.op === 'vault/status') result = await this.hostedVault.hostState()
      else if (this.extraOps.has(frame.op)) result = await this.extraOps.get(frame.op)(frame.params ?? {}, entry)
      else result = await this.runOp(frame.op, frame.params ?? {})
      respond({ ok: true, result })
    } catch (error) {
      respond({ ok: false, err: toWireError(error) })
    }
  }

  /**
   * Register one extra operation for a trusted local sibling plugin to serve over
   * this authenticated link. The op is dispatched only after the link is verified
   * and the peer is trusted; account-mesh adds no privilege of its own.
   * @param op - fully qualified op name, e.g. "safe-command/session/invoke".
   * @param handler - async (params, entry) => result; throw a coded error to fail.
   * @returns disposer that removes the registration.
   */
  registerOps(op, handler) {
    if (typeof op !== 'string' || op === '') throw Error('registerOps: op must be a non-empty string')
    if (typeof handler !== 'function') throw Error('registerOps: handler must be a function')
    this.extraOps.set(op, handler)
    return () => { this.extraOps.delete(op) }
  }

  /** Register one generic read-only session source for sibling plugins. */
  registerSessionSource(source) {
    return this.sessionSources.register(source)
  }

  /** Fixed read-only operation whitelist. No write, prompt or shell path exists. */
  async runOp(op, params) {
    if (op === 'summary') return this.describeForPeer()
    return this.data.runOp(op, params)
  }

  /** Fixed ICE UDP range so a host firewall needs one rule instead of many random ports. */
  icePortRange() {
    if (this.config.icePortBegin == null || this.config.icePortEnd == null) return undefined
    const begin = Number(this.config.icePortBegin)
    const end = Number(this.config.icePortEnd)
    if (!Number.isInteger(begin) || !Number.isInteger(end) || begin <= 0 || end < begin || end > 65535) return undefined
    if (end - begin > 200) return undefined
    return { begin, end }
  }

  describeForPeer() {
    return {
      device: shortId(this.deviceId),
      name: this.peerName,
      version: this.version,
      protocol: 1,
      workspaces: this.data.listWorkspaces().workspaces.length,
    }
  }

  pendingFor(deviceId) {
    let pending = this.pending.get(deviceId)
    if (!pending) {
      pending = new PendingCalls()
      this.pending.set(deviceId, pending)
    }
    return pending
  }

  /** Client side: send one request and await the peer's response. */
  async call(peerId, op, params = {}, signal) {
    // `local-test` is this Host's own formal local-session peer, not a remote
    // device: serve its whitelisted read-only operations from the local
    // DataPlane without a trust check, link, or RPC round trip.
    if (peerId === 'local-test') return this.data.runOp(op, params)
    const entry = this.resolvePeer(peerId)
    if (!entry) throw rpcError('peer-unknown', `no peer matches ${peerId}`)
    if (!this.trust.isTrusted(entry.peer.deviceId)) throw rpcError('not-paired', `peer ${shortId(entry.peer.deviceId)} is not trusted`)
    if (!this.links.get(entry.peer.deviceId)?.link?.isOpen()) {
      await this.connect(entry.peer)
      const linkEntry = this.links.get(entry.peer.deviceId)
      if (!linkEntry) throw rpcError('peer-offline', `peer ${shortId(entry.peer.deviceId)} is offline`)
      await linkEntry.ready
    }
    const linkEntry = this.links.get(entry.peer.deviceId)
    if (!linkEntry?.link?.isOpen()) throw rpcError('peer-offline', `peer ${shortId(entry.peer.deviceId)} is offline`)
    await linkEntry.ready
    const pending = this.pendingFor(entry.peer.deviceId)
    const { id, promise } = pending.open(signal)
    if (!linkEntry.link.rpc({ id, op, params })) throw rpcError('peer-offline', 'link is not writable')
    // Transfer accounting for the panel: what this call asked for and what the
    // peer actually answered with. Counters only; nothing here gates a call.
    const sentBytes = Buffer.byteLength(JSON.stringify(params ?? {}), 'utf8')
    promise.then(
      result => this.recordTransfer(entry.peer.deviceId, sentBytes, Buffer.byteLength(JSON.stringify(result ?? null), 'utf8')),
      () => {},
    )
    return promise
  }

  /** Stable size/mtime fingerprint used by the hosted-vault freshness check. */
  async sessionFingerprint(sessionId) {
    const source = this.sessionSources.resolve(sessionId)
    if (source && typeof source.fingerprint === 'function') {
      const value = await source.fingerprint(sessionId)
      if (value) return value
    }
    const persistence = this.ctx.get('sessionPersistence')
    if (!persistence?.stat) return null
    const snapshot = await persistence.stat(sessionId, {})
    let mtimeMs = null
    if (snapshot?.location?.path) {
      try {
        const { stat } = await import('node:fs/promises')
        mtimeMs = (await stat(snapshot.location.path)).mtimeMs
      } catch {}
    }
    return { bytes: snapshot?.sizeBytes ?? null, mtimeMs }
  }

  readSubWorkspace(peer,op,params) {
    const source=this.ctx.get('subaccountWorkspaces')
    if (!source) throw rpcError('peer-offline','Subaccount workspace provider is offline')
    return source.read(peer,op,params)
  }

  /** Pull one remote session with JLC into memory and project it. */
  fetchSession(peerId, sessionId, options = {}) {
    // Local sessions live in this Host's own DataPlane; page the projection
    // directly instead of entering the JLC/export/vault pipeline.
    if (peerId === 'local-test') {
      return this.transfer.fetchJsonl({
        peerId,
        sessionId,
        onProgress: options.onProgress,
        call: (target, op, params) => this.data.runOp(op, params),
      })
    }
    if (isSubDevice(peerId)) {
      return this.transfer.fetchJsonl({peerId,sessionId,onProgress:options.onProgress,
        call:(target,op,params)=>this.readSubWorkspace(target,op,params)})
    }
    const call = (target, op, params) => this.call(target, op, params, options.signal)
    // Compression is never edition-gated: any Host with the native module
    // loaded (either edition, even with the local intent `off`) pulls JLC.
    if (this.codec?.getPeerNative?.() != null) {
      const resolvedId = this.resolvePeer(peerId)?.peer.deviceId ?? peerId
      const trusted = this.trust.get(resolvedId)
      const linkEntry = this.links.get(resolvedId)
      return this.transfer.fetch({
        peerId,
        sessionId,
        priority: options.priority ?? 'dialog',
        call,
        onProgress: options.onProgress,
        verifyVault: ack => Boolean(trusted?.publicKey && typeof ack?.payload === 'string' && typeof ack?.sig === 'string'
          && verifyBytes(trusted.publicKey, ack.payload, ack.sig)),
        selfDeviceId: this.deviceId,
        unsealVault: (box, aad) => linkEntry?.linkKey ? openLinkBox(linkEntry.linkKey, box, aad) : undefined,
      })
    }
    // Only a Host without the native module (no JLC artifact for this platform)
    // falls back to paging the projection serially, so a long chat still
    // completes with one page per task and visible progress.
    return this.transfer.fetchJsonl({ peerId, sessionId, call, onProgress: options.onProgress })
  }

  /** Active JLC transfer progress for the panel. */
  transferState() {
    return this.transfer.state()
  }

  /** Memory-only JLC cache stats. */
  cacheState() {
    return this.transfer.cacheState()
  }

  /** Aggregate hosted-vault status; never lists entries or keys. */
  vaultState() {
    return this.hostedVault?.snapshot() ?? this.vault?.state() ?? null
  }

  /** Detailed hosted-vault host/owner state for the settings UI. */
  async hostedVaultState() {
    return this.hostedVault?.hostState() ?? null
  }

  /** Local user approves/changes the root for a remote device's vault. */
  async setVaultRoot(peerId, root) {
    return this.hostedVault?.setRoot(peerId, root) ?? null
  }

  /** Open the current vault root in the OS file manager. */
  async openVaultDir(peerId) {
    return this.hostedVault?.openDir(peerId) ?? null
  }

  /** Deny a pending directory request before its countdown expires. */
  async denyVaultPending(id) {
    return this.hostedVault?.denyPending(id) ?? false
  }

  /** Owner-side revocation of every deposit for one peer. */
  async revokeVaultPeer(peerId) {
    return this.hostedVault?.revokePeer(peerId) ?? { ok: false }
  }

  /** Host-side deletion of all encrypted content for one peer. */
  async deletePeerVault(peerId) {
    return this.hostedVault?.deletePeerVault(peerId) ?? { ok: false }
  }

  /** Owner approves/denies a pending remote release request. */
  async approveVaultRelease(id) { return this.hostedVault?.approveRelease(id) ?? false }
  async denyVaultRelease(id) { return this.hostedVault?.denyRelease(id) ?? false }

  /** Owner-side release/retention policy. */
  async setVaultOwnerPolicy(policy) {
    return this.hostedVault?.updateOwnerPolicy(policy) ?? null
  }

  /** Clear local containers; host roots/ledger are intentionally preserved. */
  async clearVault() {
    if (this.hostedVault) await this.hostedVault.clearLocal()
    await this.vault?.clear()
    return this.vaultState()
  }

  /** Summed transfer counters over every link (panel and agent view). */
  transferTotals() {
    const totals = { calls: 0, sentBytes: 0, receivedBytes: 0, peers: 0 }
    for (const entry of this.links.values()) {
      if (!entry.transfer) continue
      totals.peers += 1
      totals.calls += entry.transfer.calls
      totals.sentBytes += entry.transfer.sentBytes
      totals.receivedBytes += entry.transfer.receivedBytes
    }
    return totals
  }

  /** Fold one completed call into the peer's transfer counters. */
  recordTransfer(deviceId, sentBytes, receivedBytes) {
    const entry = this.links.get(deviceId)
    if (!entry) return
    const stats = entry.transfer ?? (entry.transfer = { calls: 0, sentBytes: 0, receivedBytes: 0, lastAt: null })
    stats.calls += 1
    stats.sentBytes += sentBytes
    stats.receivedBytes += receivedBytes
    stats.lastAt = now()
  }

  resolvePeer(input) {
    if (typeof input !== 'string' || !input) return undefined
    for (const entry of this.links.values()) {
      if (entry.peer.deviceId === input || shortId(entry.peer.deviceId) === input) return entry
    }
    const found = this.peers.get(input)
    if (found) return { peer: found }
    for (const peer of this.peers.values()) {
      if (shortId(peer.deviceId) === input || peer.name === input) return { peer }
    }
    for (const trusted of this.trust.list()) {
      if (trusted.deviceId === input || shortId(trusted.deviceId) === input || trusted.name === input) {
        return { peer: this.peers.get(trusted.deviceId) ?? { deviceId: trusted.deviceId, name: trusted.name, publicKey: trusted.publicKey, port: 0, address: undefined } }
      }
    }
    return undefined
  }

  housekeeping() {
    if (!this.discovery) return
    this.inbox.prune()
    const at = now()
    for (const entry of this.links.values()) {
      if (entry.link?.state === 'connecting' && entry.offeredAt && now() - entry.offeredAt > HANDSHAKE_RETRY_MS) {
        this.log?.info?.(`account-mesh: handshake with ${shortId(entry.peer.deviceId)} stalled, retrying`)
        entry.link.teardown('handshake retry')
        continue
      }
      if (!entry.link?.isOpen()) continue
      // Ping measures latency only. An idle link is not expired by this
      // process; WebRTC state and the peer's own actions close it.
      entry.link.ping()
    }
    for (const peer of this.peers.values()) {
      if (!this.trust.isTrusted(peer.deviceId)) continue
      const entry = this.links.get(peer.deviceId)
      if (entry && (entry.link?.isOpen() || entry.link?.state === 'connecting')) continue
      if (entry?.nextAt && at < entry.nextAt) continue
      this.connect(peer)
    }
  }

  /** Panel/tool snapshot; contains no token, account id or file contents. */
  state() {
    return {
      enabled: this.config.enabled,
      status: this.statusText(),
      version: this.version,
      protocol: 1,
      account: {
        status: this.account.status,
        tag: this.accountTag ? `${this.accountTag.slice(0, 6)}…` : null,
      },
      device: {
        id: this.deviceId ? shortId(this.deviceId) : null,
        name: this.peerName,
        fingerprint: this.identity.fingerprint,
        directory: this.dataDir,
      },
      discovery: this.discovery
        ? {
            port: this.discovery.port,
            addresses: localAddresses().map(info => ({ address: info.address, tailnet: info.tailnet })),
            tailscale: { available: this.discovery.tailnet.available, peers: this.discovery.tailnet.peers.length },
            otherAccounts: this.discovery.otherAccounts,
          }
        : null,
      lastError: this.lastError ?? null,
      // M3/S11 posture, so the panel and acceptance scripts can tell P0 debug
      // mode from the P1 release default.
      policy: {
        requireAccountTag: this.config.requireAccountTag === true,
        deviceType: this.config.deviceType ?? null,
      },
      // C-2: pairing code, ticket list and the enrollment gate.
      enrollment: this.enrollmentState(),
      transfers: this.transferState(),
      cache: this.cacheState(),
      vault: this.hostedVault?.snapshot() ?? this.vault?.state() ?? null,
      peers: this.peerViews(),
      pendingTrust: this.pendingTrustRequests(),
    }
  }

  statusText() {
    if (!this.config.enabled) return 'disabled'
    if (this.account.status === 'signed-out') return 'signed-out'
    if (this.account.status === 'pending') return 'account-pending'
    if (this.account.status === 'unavailable') return 'account-service-missing'
    if (this.account.status !== 'ready') return 'starting'
    if (!this.discovery) return 'discovering'
    return 'ready'
  }

  peerViews() {
    const seen = new Set()
    const views = []
    for (const peer of this.peers.values()) {
      seen.add(peer.deviceId)
      const entry = this.links.get(peer.deviceId)
      const stored = this.trust.get(peer.deviceId)
      const trusted = this.trust.isTrusted(peer.deviceId)
      const revoked = stored?.revoked === true
      const fingerprint = fingerprintOf(peer.publicKey)
      views.push({
        deviceId: peer.deviceId,
        shortId: shortId(peer.deviceId),
        name: peer.name,
        source: peer.source,
        address: peer.address,
        online: true,
        trusted,
        revoked,
        revokedAt: revoked ? stored.revokedAt ?? null : null,
        pendingTrust: this.pendingTrust.has(peer.deviceId),
        verified: entry?.verified === true,
        link: entry?.link?.state ?? 'idle',
        rttMs: entry?.rtt ?? null,
        fingerprint,
        pairCode: trusted ? pairCode(this.identity.publicKey, peer.publicKey) : null,
        trustedAt: trusted ? stored.trustedAt ?? null : null,
        lastSeenAt: trusted ? stored.lastSeen ?? null : null,
        deviceType: peerDeviceType(peer.deviceType ?? stored?.deviceType, peer.deviceId, fingerprint),
        // S11: admitted without an account tag while P0 debug mode allows it.
        tagless: peer.tagless === true,
        // C-2: how trust was granted and when a ticket-backed one expires.
        via: trusted ? stored?.via ?? null : null,
        ticketId: trusted ? stored?.ticketId ?? null : null,
        expiresAt: trusted ? stored?.expiresAt ?? null : null,
        // Plugin build the peer announced during its signed hello (null until then).
        version: entry?.peerVersion ?? null,
        transfer: entry?.transfer ? { ...entry.transfer } : null,
      })
    }
    for (const trusted of this.trust.list()) {
      if (seen.has(trusted.deviceId)) continue
      // A ticket-backed entry past its expiry is reported as offline and
      // untrusted, exactly as isTrusted() decides for live peers.
      const stillTrusted = this.trust.isTrusted(trusted.deviceId)
      views.push({
        deviceId: trusted.deviceId,
        shortId: shortId(trusted.deviceId),
        name: trusted.name,
        source: 'trusted',
        address: null,
        online: false,
        trusted: stillTrusted,
        revoked: false,
        revokedAt: null,
        pendingTrust: false,
        verified: false,
        link: 'offline',
        rttMs: null,
        fingerprint: trusted.fingerprint,
        pairCode: pairCode(this.identity.publicKey, trusted.publicKey),
        trustedAt: trusted.trustedAt ?? null,
        lastSeenAt: trusted.lastSeen ?? null,
        deviceType: peerDeviceType(trusted.deviceType, trusted.deviceId, trusted.fingerprint),
        tagless: false,
        via: trusted.via ?? 'account',
        ticketId: trusted.ticketId ?? null,
        expiresAt: trusted.expiresAt ?? null,
        version: null,
        transfer: null,
      })
    }
    return views.sort((a, b) => Number(b.online) - Number(a.online) || String(a.name).localeCompare(String(b.name)))
  }

  /**
   * Trust one discovered peer explicitly (manual mode, a pending request, or
   * re-bind confirmation). This is the only path that clears a revocation.
   */
  pair(deviceId) {
    const peer = this.peers.get(deviceId)
    if (!peer) throw rpcError('peer-unknown', 'peer is not currently discovered')
    const result = this.trust.upsert({
      deviceId: peer.deviceId,
      name: peer.name,
      publicKey: peer.publicKey,
      fingerprint: fingerprintOf(peer.publicKey),
      accountTag: this.accountTag,
      via: 'manual',
      deviceType: peer.deviceType,
    })
    this.pendingTrust.delete(peer.deviceId)
    return result
  }

  /**
   * Revoke trust durably and close the link. The binding stays on disk marked
   * revoked, so the account rule cannot re-trust the device on the next
   * announce or heartbeat; `pair()` is the only way back.
   */
  forget(deviceId) {
    const revoked = this.trust.revoke(deviceId)
    // A revoked device must not be re-trusted by a ticket that is still on
    // disk: drop every delegation ticket issued for it as part of the revoke.
    const dropped = this.tickets.removeForDevice(deviceId)
    if (dropped > 0) this.log?.info?.(`account-mesh: dropped ${dropped} device ticket(s) for ${shortId(deviceId)}`)
    this.pendingTrust.delete(deviceId)
    const peer = this.peers.get(deviceId)
    // Notify before the link is torn down: the peer keeps its own trust entry
    // unless it learns about this revocation. A peer that is not currently
    // discovered cannot be notified; the revocation still applies locally.
    if (peer) this.notifyRevoke(peer)
    else this.log?.info?.(`account-mesh: ${shortId(deviceId)} is not discovered, revoke notice not sent`)
    const entry = this.links.get(deviceId)
    entry?.link?.teardown('forgotten')
    this.links.delete(deviceId)
    this.log?.info?.(`account-mesh: revoked trust for ${shortId(deviceId)}`)
    return revoked !== undefined
  }

  /** Pending first-contact trust requests, newest first. */
  pendingTrustRequests() {
    return [...this.pendingTrust.values()].sort((a, b) => b.requestedAt - a.requestedAt)
  }

  reconnect(deviceId) {
    const entry = this.links.get(deviceId)
    if (entry) {
      entry.nextAt = 0
      entry.attempts = 0
      entry.link?.teardown('manual reconnect')
    }
    const peer = this.peers.get(deviceId)
    if (peer) this.connect(peer).catch(error => this.noteError(error))
  }

  /** Tailscale diagnostics for the panel. */
  async tailscaleStatus() {
    const status = await tailscalePeers()
    return { available: status.available, bin: status.bin ?? null, peers: status.peers.length }
  }

  /** Per-channel discovery counters (LAN multicast/broadcast vs tailnet unicast). */
  channels() {
    if (!this.discovery) return null
    return this.discovery.channelState()
  }

  /** Manual probe of one target on one channel, from the panel buttons. */
  async probe(target, channel = 'lan') {
    if (!this.discovery) throw rpcError('discovery-off', 'discovery is not running')
    if (channel !== 'lan' && channel !== 'tailnet') throw rpcError('bad-request', `unknown channel: ${channel}`)
    return this.discovery.probe(target, channel)
  }

  /** Rebuild discovery from the current OS network state (routes, interfaces, tailnet). */
  async refreshNetwork() {
    this.log?.info?.('account-mesh: refreshing network state')
    await this.restartDiscovery()
    return this.channels()
  }
}

function clampInt(value, min, max, fallback) {
  const number = Number.parseInt(value, 10)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

function safeParse(text) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** UTF-8 byte length of one wire frame without materialising a Buffer twice. */
function byteLengthOf(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8')
  } catch {
    return 0
  }
}

function cryptoRandom(length) {
  return randomBytes(length)
}
