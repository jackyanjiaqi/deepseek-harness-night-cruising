/**
 * v2 dsh-side acceptance spike: the rc.18 changes with no live DSH Host.
 *
 * Unit part (no sockets):
 *  - device delegation tickets: issue / verify / tamper / expiry / foreign host
 *    / account binding / validForPeer / 0600 store / no plaintext account id;
 *  - trust store v3: a version 2 peers.json loads unchanged and saves as v3,
 *    ticket entries expire, revoked entries never count;
 *  - pairing-code enrollment: single use, wrong code, attempt limit, revoked
 *    device refusal, bad public key refusal;
 *  - multi-fragment SignalInbox reassembly (A2) including shuffled fragments;
 *  - discovery announce `dt` / tagless / `requireAccountTag` (M2/M3/S11).
 *
 * Integration part (two real Mesh instances on loopback, node-datachannel):
 *  - C-2 end to end: A enrolls B's device key with a pairing code, B announces,
 *    A trusts it via the ticket with no manual confirmation, hello verifies;
 *  - A1: the Host side counts inbound request / outbound response bytes, and a
 *    two-snapshot difference yields a non-zero rate (the panel's M1 formula).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { generateKeyPairSync } from 'node:crypto'
import { TicketStore, canonicalJson, normalisePublicKeyPem } from '../src/ticket.js'
import { Enrollment } from '../src/enroll.js'
import { TrustStore } from '../src/trust.js'
import { SignalInbox, encodeSignal } from '../src/signaling.js'
import { Discovery } from '../src/discovery.js'
import { Mesh } from '../src/mesh.js'
import { loadOrCreateIdentity } from '../src/identity.js'
import { b64u } from '../src/util.js'

let failures = 0
function check(label, condition, detail) {
  if (condition) console.log(`PASS ${label}`)
  else {
    failures += 1
    console.log(`FAIL ${label}${detail === undefined ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
  }
}
function checkThrows(label, fn, expectedCode) {
  try {
    fn()
    check(label, false, 'no error thrown')
  } catch (error) {
    check(label, !expectedCode || error.code === expectedCode, `code=${error.code} message=${error.message}`)
  }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(label, predicate, timeout = 25000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (predicate()) return true
    await sleep(100)
  }
  throw new Error(`timeout waiting for ${label}`)
}
const quiet = { info() {}, warn() {}, error() {}, debug() {} }

const root = path.join(import.meta.dirname, '..', '.tmp', 'v2-spike')
fs.rmSync(root, { recursive: true, force: true })
fs.mkdirSync(root, { recursive: true })

// ─────────────────────────── 1. device tickets ───────────────────────────
console.log('\n## device delegation tickets')
const identityDir = path.join(root, 'identity-a')
const identity = loadOrCreateIdentity(identityDir)
const store = new TicketStore(path.join(root, 'tickets.json'), { identity, log: quiet })
const phoneDir = path.join(root, 'identity-phone')
const phone = loadOrCreateIdentity(phoneDir)
const accountTag = 'V2AAAAAAAABBBBBBBBBCCC'
const hostDeviceId = 'host-mac-0001'

const ticket = store.issue({
  accountTag,
  hostDeviceId,
  deviceId: 'phone-abc',
  publicKey: phone.publicKey,
  name: 'night-cruising phone',
  platform: 'android',
})
check('ticket has v1 device-ticket shape', ticket.v === 1 && ticket.kind === 'dsh-mesh/device-ticket' && typeof ticket.sig === 'string')
check('ticket binds host device id + fingerprint', ticket.host.deviceId === hostDeviceId && ticket.host.fingerprint === identity.fingerprint)
check('ticket binds the phone device id and public key', ticket.subject.deviceId === 'phone-abc' && ticket.subject.publicKey === b64u(phone.publicKey))
check('ticket expires in 30 days by default', Math.abs(ticket.exp - ticket.iat - 30 * 24 * 60 * 60 * 1000) < 1000)
const verifyOk = store.verify(ticket, { accountTag, hostDeviceId })
check('a fresh ticket verifies', verifyOk.ok === true, verifyOk)
check('ticket signature covers a deterministic payload', store.verify({ ...ticket, subject: { ...ticket.subject, name: 'tampered' } }, { accountTag }).code === 'ticket-signature')
check('tampered account tag is rejected before the signature', store.verify({ ...ticket, accountTag: 'OTHERACCOUNT0000000000' }, { accountTag }).code === 'ticket-account')
check('tampered subject device id is rejected', store.verify({ ...ticket, subject: { ...ticket.subject, deviceId: 'phone-evil' } }, { accountTag }).code === 'ticket-signature')
check('a different account tag is rejected before the signature', store.verify(ticket, { accountTag: 'OTHERACCOUNT0000000000' }).code === 'ticket-account')
check('a different Host device id is rejected', store.verify(ticket, { accountTag, hostDeviceId: 'other-host' }).code === 'ticket-foreign-host')
check('a different Host identity is rejected', new TicketStore(path.join(root, 'tickets-other.json'), { identity: phone }).verify(ticket, { accountTag }).code === 'ticket-foreign-host')
const expired = store.issue({ accountTag, hostDeviceId, deviceId: 'phone-exp', publicKey: phone.publicKey, ttlMs: 1000 })
await sleep(1100)
check('an expired ticket is rejected', store.verify(expired, { accountTag }).code === 'ticket-expired')
check('validForPeer matches device id + announced public key', store.validForPeer({ deviceId: 'phone-abc', publicKey: phone.publicKey }, accountTag, { hostDeviceId })?.id === ticket.id)
check('validForPeer rejects a different public key', store.validForPeer({ deviceId: 'phone-abc', publicKey: identity.publicKey }, accountTag, { hostDeviceId }) === undefined)
check('validForPeer skips expired tickets', store.validForPeer({ deviceId: 'phone-exp', publicKey: phone.publicKey }, accountTag, { hostDeviceId }) === undefined)
const ticketFile = JSON.parse(fs.readFileSync(path.join(root, 'tickets.json'), 'utf8'))
check('tickets.json is versioned and 0600', ticketFile.version === 1 && (fs.statSync(path.join(root, 'tickets.json')).mode & 0o777) === 0o600)
const stateView = store.state()
check('ticket state exposes display fields without signature', stateView.length > 0 && stateView[0].sig === undefined && typeof stateView[0].expiresAt === 'number')
check('ticket file never contains a plaintext account id', !fs.readFileSync(path.join(root, 'tickets.json'), 'utf8').includes('account-1'))
check('base64url public key normalization round-trips', normalisePublicKeyPem(b64u(phone.publicKey)) === phone.publicKey)
check('canonical JSON is key-order independent', canonicalJson({ b: 1, a: 2 }) === canonicalJson({ a: 2, b: 1 }))

// ─────────────────────────── 2. trust store v3 ───────────────────────────
console.log('\n## trust store v3 compatibility')
const trustDir = path.join(root, 'trust-a')
fs.mkdirSync(trustDir, { recursive: true })
const v2File = path.join(trustDir, 'peers.json')
fs.writeFileSync(v2File, JSON.stringify({
  version: 2,
  peers: [
    { deviceId: 'old-device', name: 'old', publicKey: phone.publicKey, fingerprint: 'f1', accountTag, trustedAt: 1, lastSeen: 2, address: '192.168.1.9', port: 47831, revoked: false },
    { deviceId: 'revoked-device', name: 'old-revoked', publicKey: identity.publicKey, fingerprint: 'f2', accountTag, trustedAt: 3, revoked: true, revokedAt: 4 },
  ],
}, null, 2))
const trust = new TrustStore(v2File)
check('v2 entry loads trusted with via account default', trust.isTrusted('old-device') && trust.get('old-device').via === 'account')
check('v2 revoked entry stays revoked', trust.isTrusted('revoked-device') === false && trust.get('revoked-device').revoked === true)
trust.upsert({ deviceId: 'ticket-device', name: 'phone', publicKey: phone.publicKey, fingerprint: 'f3', accountTag, via: 'ticket', ticketId: 'ticket-1', expiresAt: Date.now() + 60000, deviceType: 'phone' })
const savedV3 = JSON.parse(fs.readFileSync(v2File, 'utf8'))
check('store rewrites as version 3', savedV3.version === 3, savedV3.version)
check('ticket entry keeps source, id, expiry and device type', savedV3.peers.find(entry => entry.deviceId === 'ticket-device')?.ticketId === 'ticket-1' && savedV3.peers.find(entry => entry.deviceId === 'ticket-device')?.deviceType === 'phone')
check('a ticket entry is trusted before expiry', trust.isTrusted('ticket-device') === true)
check('a ticket entry is not trusted after expiry', trust.isTrusted('ticket-device', Date.now() + 120000) === false)
const manual = trust.upsert({ deviceId: 'manual-device', name: 'manual', publicKey: identity.publicKey, fingerprint: 'f4', accountTag, via: 'manual' })
check('manual trust clears stale ticket fields', manual.entry.ticketId === null && manual.entry.expiresAt === null)
check('only an explicit upsert clears a revocation', (() => { trust.revoke('old-device'); const revoked = trust.isTrusted('old-device') === false; trust.upsert({ deviceId: 'old-device', name: 'old', publicKey: phone.publicKey, fingerprint: 'f1', accountTag, via: 'manual' }); return revoked && trust.isTrusted('old-device') })())
// A device trusted before it ever announced keeps `deviceType: null`; an
// announce must be able to fill that in without touching trust or the binding.
trust.upsert({ deviceId: 'late-announce', name: 'late', publicKey: identity.publicKey, fingerprint: 'f5', accountTag, via: 'manual', deviceType: null })
trust.rememberDeviceType('late-announce', 'phone')
check('an announce fills in a stored null device type', trust.get('late-announce').deviceType === 'phone')
check('filling in the device type keeps the binding and trust intact',
  trust.isTrusted('late-announce') === true && trust.get('late-announce').via === 'manual' && trust.get('late-announce').fingerprint === 'f5')
trust.rememberDeviceType('late-announce', 'bogus')
check('an unknown announced device type is ignored', trust.get('late-announce').deviceType === 'phone')
trust.rememberDeviceType('unknown-device', 'phone')
check('an unknown device gains no entry', trust.get('unknown-device') === undefined)
trust.revoke('late-announce')
trust.rememberDeviceType('late-announce', 'desktop')
check('a revoked device keeps its revoked entry and recorded type',
  trust.get('late-announce').revoked === true && trust.get('late-announce').deviceType === 'phone')

// ─────────────────────────── 3. enrollment ───────────────────────────
console.log('\n## pairing-code enrollment')
const enrollDir = path.join(root, 'enroll')
fs.mkdirSync(enrollDir, { recursive: true })
const enrollTickets = new TicketStore(path.join(enrollDir, 'tickets.json'), { identity, log: quiet })
const enrollTrust = new TrustStore(path.join(enrollDir, 'peers.json'))
const enrollment = new Enrollment({ tickets: enrollTickets, trust: enrollTrust, log: quiet, options: { pairingTtlMs: 60000 } })
const host = { accountStatus: 'ready', accountTag, hostDeviceId, ttlMs: 30 * 24 * 60 * 60 * 1000 }
checkThrows('enrollment refuses while the account is not ready', () => enrollment.enroll({ body: { pairingCode: '000000', deviceId: 'phone-b', publicKeyPem: phone.publicKey }, address: '1.2.3.4', host: { accountStatus: 'signed-out' } }), 'account-not-ready')
const pairing = enrollment.createPairing()
check('pairing code is six digits with a TTL', /^\d{6}$/.test(pairing.code) && pairing.expiresAt > Date.now())
check('pairing state reports attempts left', enrollment.state().pairing.attemptsLeft === 5)
checkThrows('a wrong pairing code is refused', () => enrollment.enroll({ body: { pairingCode: '999999', deviceId: 'phone-b', publicKeyPem: phone.publicKey }, address: '1.2.3.4', host }), 'pairing-incorrect')
check('a wrong attempt decrements attempts left', enrollment.state().pairing.attemptsLeft === 4, enrollment.state().pairing.attemptsLeft)
checkThrows('a malformed device id is refused', () => enrollment.enroll({ body: { pairingCode: pairing.code, deviceId: 'bad device id!', publicKeyPem: phone.publicKey }, address: '1.2.3.4', host }), 'bad-device-id')
checkThrows('a non-Ed25519 key is refused', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' })
  return enrollment.enroll({ body: { pairingCode: pairing.code, deviceId: 'phone-b', publicKeyPem: rsa }, address: '1.2.3.4', host })
}, 'bad-public-key')
const enrolled = enrollment.enroll({ body: { pairingCode: pairing.code, deviceId: 'phone-b', publicKeyPem: phone.publicKey, name: 'Pixel', platform: 'android' }, address: '1.2.3.4', host })
check('correct pairing code issues a ticket and trusts the device', enrolled.ticket?.subject?.deviceId === 'phone-b' && enrollTrust.get('phone-b')?.via === 'ticket')
check('enrollment reports phone device type', enrolled.peer.deviceType === 'phone')
check('a pairing code is single use', enrollment.state().pairing === null)
checkThrows('a consumed pairing code cannot enroll again', () => enrollment.enroll({ body: { pairingCode: pairing.code, deviceId: 'phone-c', publicKeyPem: identity.publicKey }, address: '1.2.3.4', host }), 'pairing-expired')
const pairing2 = enrollment.createPairing()
enrollTrust.revoke('phone-b')
checkThrows('a revoked device can never be re-enrolled', () => enrollment.enroll({ body: { pairingCode: pairing2.code, deviceId: 'phone-b', publicKeyPem: phone.publicKey }, address: '1.2.3.4', host }), 'device-revoked')
enrollment.cancelPairing()
check('cancel drops the pairing code', enrollment.state().pairing === null)
const direct = enrollment.enrollOwner({ body: { deviceId: 'phone-owner', publicKeyPem: phone.publicKey, name: 'owner phone', platform: 'ios' }, host })
check('owner enrollment needs no pairing code', direct.ticket?.subject?.deviceId === 'phone-owner')

// ─────────────────────────── 4. multi-fragment signaling (A2) ───────────────────────────
console.log('\n## multi-fragment SignalInbox (A2)')
const inbox = new SignalInbox(quiet)
const sender = loadOrCreateIdentity(path.join(root, 'identity-sender'))
const receiver = loadOrCreateIdentity(path.join(root, 'identity-receiver'))
const room = 'room-0123456789abcdef'
const longSdp = 'v=0\r\n' + 'a=candidate:'.repeat(400)
const frames = encodeSignal({ room, from: 'sender-1', kind: 'offer', data: longSdp, privateKey: sender.privateKey })
check('a large payload fragments into multiple frames', frames.length > 1, frames.length)
const peer = { deviceId: 'sender-1', publicKey: sender.publicKey }
let reassembled
let threw = false
try {
  // Deliver every fragment except the last, in reverse order: nothing may be
  // emitted and no sparse-array TypeError may escape.
  for (let index = frames.length - 1; index >= 1; index -= 1) {
    reassembled = inbox.push(JSON.parse(frames[index].toString('utf8')), peer) ?? reassembled
  }
  check('an incomplete set emits nothing', reassembled === undefined)
  reassembled = inbox.push(JSON.parse(frames[0].toString('utf8')), peer)
} catch (error) {
  threw = true
  reassembled = `threw: ${error.message}`
}
check('multi-fragment reassembly does not throw', threw === false, reassembled)
check('reassembled payload is byte-identical', reassembled === longSdp, typeof reassembled === 'string' ? reassembled.slice(0, 80) : reassembled)
const badFrame = JSON.parse(frames[0].toString('utf8'))
badFrame.sig = badFrame.sig.slice(0, -1) + (badFrame.sig.endsWith('A') ? 'B' : 'A')
check('a tampered fragment is dropped', inbox.push(badFrame, peer) === undefined)

// ─────────────────────────── 5. discovery dt / tagless / M3 ───────────────────────────
console.log('\n## discovery announce dt / tagless / requireAccountTag')
function discoveryHarness(requireAccountTag) {
  const seen = []
  const discovery = new Discovery({
    port: 0,
    accountTag,
    deviceId: 'host-0001',
    name: 'host',
    publicKey: identity.publicKey,
    version: '0.1.0-rc.18',
    deviceType: 'desktop',
    requireAccountTag,
    onPeer: peer => seen.push(peer),
  })
  return { discovery, seen }
}
const remote = { address: '192.168.5.9', port: 47831 }
function announce(extra = {}) {
  const publicKey = phone.publicKey
  return Buffer.from(JSON.stringify({ v: 1, t: 'announce', product: 'dsh-account-mesh', tag: accountTag, dev: 'phone-1', name: 'Pixel', port: 47831, addrs: [], pk: b64u(publicKey), ver: 'phone-app', ...extra }))
}
const strict = discoveryHarness(true)
strict.discovery.handleMessage(announce({ tag: undefined }), remote)
check('requireAccountTag drops tagless announce', strict.seen.length === 0 && strict.discovery.otherAccounts === 1)
const lenient = discoveryHarness(false)
lenient.discovery.handleMessage(announce({ tag: undefined, dt: 'phone' }), remote)
check('P0 debug mode admits tagless announce', lenient.seen.length === 1 && lenient.seen[0].tagless === true)
check('announce dt is stored as deviceType', lenient.seen[0].deviceType === 'phone')
check('tagless counter and policy are visible', lenient.discovery.channelState().tagless === 1 && lenient.discovery.channelState().requireAccountTag === false)
const unknownDt = discoveryHarness(false)
unknownDt.discovery.handleMessage(announce({ dt: 'tablet' }), remote)
check('unknown dt values are ignored, not trusted', unknownDt.seen[0].deviceType === undefined)
const wrongTag = discoveryHarness(false)
wrongTag.discovery.handleMessage(announce({ tag: 'OTHERACCOUNT0000000000' }), remote)
check('a different account tag is always dropped', wrongTag.seen.length === 0 && wrongTag.discovery.otherAccounts === 1)
const selfMessage = announce({ dev: 'host-0001' })
const selfHarness = discoveryHarness(false)
selfHarness.discovery.handleMessage(selfMessage, remote)
check('own announce is ignored', selfHarness.seen.length === 0)
check('announceMessage carries dt', discoveryHarness(false).discovery.announceMessage().dt === 'desktop')
check('announceMessage omits dt when no device type is set', new Discovery({ port: 0, accountTag, deviceId: 'x', name: 'x', publicKey: identity.publicKey }).announceMessage().dt === undefined)

// ─────────────────────── 6. two Mesh instances (C-2 + A1) ───────────────────────
console.log('\n## two Mesh instances: ticket auto-trust + inbound transfer accounting')
const meshRoot = path.join(root, 'mesh')
fs.mkdirSync(meshRoot, { recursive: true })

function makeCtx({ workspace, deviceId }) {
  const services = new Map()
  services.set('deepseekAccount', {
    async getPlatformSession() {
      return { origin: 'https://example.invalid', token: 'never-used-token', userId: 'account-1' }
    },
    async getDeviceIdentity() {
      return { deviceId, osVersion: os.release() }
    },
  })
  services.set('sessionQuery', {
    async listSessions() {
      // A main session plus its subagent child: the panel folds children by
      // `parentSessionId` and tags the subagent kind from `origin`.
      return [
        { header: { id: 'session-remote', createdAt: 1000, cwd: workspace }, live: false, persisted: true },
        { header: { id: 'session-child', createdAt: 1100, cwd: workspace, parentSession: 'session-remote', origin: 'subagent' }, live: false, persisted: true },
      ]
    },
    async readTitleSnapshots(ids) {
      return ids.map(sessionId => ({ sessionId, status: 'fulfilled', value: { title: { title: 'Remote session' } } }))
    },
    async readSession() {
      return { session: { id: 'session-remote', cwd: workspace, createdAt: 1000 }, inheritedEventCount: 0, events: [] }
    },
  })
  services.set('workspaceRegistry', { list() { return [{ id: 'ws', title: 'Workspace', path: workspace }] } })
  return { get: name => services.get(name) }
}

const workspaceA = path.join(meshRoot, 'ws-a')
const workspaceB = path.join(meshRoot, 'ws-b')
fs.mkdirSync(workspaceA, { recursive: true })
fs.mkdirSync(workspaceB, { recursive: true })
fs.writeFileSync(path.join(workspaceB, 'hello.txt'), 'hello from the phone workspace\n')

const meshA = new Mesh({
  ctx: makeCtx({ workspace: workspaceA, deviceId: 'device-alpha' }),
  config: { discoveryPort: 48111, staticPeers: ['127.0.0.1:48112'], dataDir: path.join(meshRoot, 'home-a'), autoTrustSameAccount: false },
  log: quiet,
  version: '0.1.0-rc.18',
})
const meshB = new Mesh({
  ctx: makeCtx({ workspace: workspaceB, deviceId: 'device-beta' }),
  // The phone half of this test announces the structured device type M2 adds.
  config: { discoveryPort: 48112, staticPeers: ['127.0.0.1:48111'], dataDir: path.join(meshRoot, 'home-b'), autoTrustSameAccount: false, deviceType: 'phone' },
  log: quiet,
  version: '0.1.0-rc.18',
})

try {
  meshA.start()
  await waitFor('mesh A account ready', () => meshA.account.status === 'ready' && meshA.discovery !== undefined)

  // A4: the account service mounting and mesh.start() can refresh concurrently;
  // both must share one in-flight refresh instead of starting two discovery
  // sockets on the same port (the leaked one keeps announcing).
  const originalRestart = meshA.restartDiscovery.bind(meshA)
  let discoveryStarts = 0
  meshA.restartDiscovery = async () => {
    discoveryStarts += 1
    return originalRestart()
  }
  meshA.accountTag = undefined
  await Promise.all([meshA.refreshAccount(), meshA.refreshAccount()])
  meshA.restartDiscovery = originalRestart
  check('concurrent account refreshes start discovery once (A4)', discoveryStarts === 1, discoveryStarts)

  meshB.start()
  await waitFor('mesh B account ready', () => meshB.account.status === 'ready' && meshB.discovery !== undefined)

  // C-2: A issues a ticket through the pairing-code route path, then B announces.
  const code = meshA.createPairingCode().code
  const enrolled = meshA.enrollDevice({
    body: { pairingCode: code, deviceId: 'device-beta', publicKeyPem: meshB.identity.publicKey, name: 'Pixel', platform: 'android' },
    address: '127.0.0.1',
  })
  check('enrollment via pairing code issues a ticket', enrolled.ticket?.subject?.deviceId === 'device-beta' && enrolled.ticket?.subject?.platform === 'android')
  check('enrollment trusts the phone before its first announce', meshA.trust.isTrusted('device-beta') && meshA.trust.get('device-beta').via === 'ticket')
  check('enrollment ticket is bound to the live account tag', typeof meshA.accountTag === 'string' && enrolled.ticket?.accountTag === meshA.accountTag)

  await waitFor('A discovers B', () => meshA.peers.has('device-beta'))
  await waitFor('B discovers A', () => meshB.peers.has('device-alpha'))
  const peerOnA = meshA.peerViews().find(peer => peer.deviceId === 'device-beta')
  check('A sees the phone device type from announce dt (M2)', peerOnA?.deviceType === 'phone', peerOnA?.deviceType)
  check('A trusts the phone via ticket without a pending dialog', peerOnA?.trusted === true && peerOnA?.via === 'ticket' && peerOnA?.ticketId !== null)
  check('A has no pending trust dialog for the phone', meshA.state().pendingTrust.length === 0, JSON.stringify(meshA.state().pendingTrust))

  // A synthetic peer exercises the announce-time ticket branch (applyDeviceTicket).
  const gamma = loadOrCreateIdentity(path.join(meshRoot, 'identity-gamma'))
  const gammaTicket = meshA.tickets.issue({ accountTag: meshA.accountTag, hostDeviceId: meshA.deviceId, deviceId: 'device-gamma', publicKey: gamma.publicKey, name: 'gamma phone', platform: 'ios' })
  const applied = meshA.applyDeviceTicket({ deviceId: 'device-gamma', name: 'gamma phone', publicKey: gamma.publicKey, deviceType: 'phone' })
  const gammaView = meshA.peerViews().find(peer => peer.deviceId === 'device-gamma')
  check('a ticket presented by an untrusted peer is applied at announce time', applied === true && meshA.trust.isTrusted('device-gamma'))
  check('ticket-backed trust is visible in peerViews', gammaView?.via === 'ticket' && gammaView?.ticketId === gammaTicket.id && gammaView?.deviceType === 'phone')
  meshA.forget('device-gamma')
  check('revoking a device drops its delegation tickets', meshA.tickets.get(gammaTicket.id) === undefined && meshA.trust.get('device-gamma')?.revoked === true)

  // Both sides must trust each other for a link; B answers A's dialog manually.
  meshB.pair('device-alpha')
  await waitFor('A verifies the link to B', () => meshA.peerViews().some(peer => peer.deviceId === 'device-beta' && peer.verified === true), 25000)
  await waitFor('B verifies the link to A', () => meshB.peerViews().some(peer => peer.deviceId === 'device-alpha' && peer.verified === true), 25000)
  check('hello verifies for the ticket-backed phone peer', meshA.peerViews().find(peer => peer.deviceId === 'device-beta')?.verified === true)
  check('B records a manual trust source', meshB.trust.get('device-alpha')?.via === 'manual')

  // A1: the phone (B) is the caller; A must account for the served bytes.
  const before = meshA.peerViews().find(peer => peer.deviceId === 'device-beta')?.transfer ?? { calls: 0, sentBytes: 0, receivedBytes: 0 }
  const sessions = await meshB.call('device-alpha', 'sessions/list', {})
  await meshB.call('device-alpha', 'workspaces/list', {})
  await meshB.call('device-alpha', 'summary', {})
  const after = meshA.peerViews().find(peer => peer.deviceId === 'device-beta')?.transfer
  check('the phone RPC returns data', Array.isArray(sessions?.sessions) && sessions.sessions.length === 2, JSON.stringify(sessions).slice(0, 120))
  // sessions/list carries the parent link and the subagent kind, so the panel
  // can fold child sessions under their parent instead of listing them flat.
  const childEntry = sessions?.sessions?.find(session => session.id === 'session-child')
  const mainEntry = sessions?.sessions?.find(session => session.id === 'session-remote')
  check('sessions/list carries the parent session id', childEntry?.parentSessionId === 'session-remote', JSON.stringify(childEntry))
  check('sessions/list carries the subagent origin', childEntry?.origin === 'subagent', JSON.stringify(childEntry))
  check('a main session reports no parent and no origin', mainEntry?.parentSessionId === null && mainEntry?.origin === null, JSON.stringify(mainEntry))
  check('A counts served calls (A1)', (after?.calls ?? 0) >= before.calls + 3, JSON.stringify(after))
  check('A counts bytes received from the phone (A1)', (after?.receivedBytes ?? 0) > 0, JSON.stringify(after))
  check('A counts bytes sent to the phone (A1)', (after?.sentBytes ?? 0) > 0, JSON.stringify(after))
  check('transfer totals include the serving side', meshA.transferTotals().receivedBytes > 0 && meshA.transferTotals().sentBytes > 0, JSON.stringify(meshA.transferTotals()))

  // M1 formula over two snapshots, exactly what client.js computes.
  const snapshot = mesh => {
    const view = mesh.peerViews().find(peer => peer.deviceId === 'device-beta')
    return { at: Date.now(), transfer: view?.transfer ? { sent: view.transfer.sentBytes, received: view.transfer.receivedBytes } : null }
  }
  const first = snapshot(meshA)
  await sleep(600)
  await meshB.call('device-alpha', 'sessions/list', { limit: 10 })
  await sleep(600)
  const second = snapshot(meshA)
  const elapsedMs = second.at - first.at
  const rate = first.transfer && second.transfer
    ? { sent: Math.max(0, (second.transfer.sent - first.transfer.sent) * 1000 / elapsedMs), received: Math.max(0, (second.transfer.received - first.transfer.received) * 1000 / elapsedMs) }
    : null
  check('panel rate formula yields a positive byte rate from two snapshots (M1)', rate !== null && (rate.sent > 0 || rate.received > 0), JSON.stringify(rate))

  // Ticket expiry in the trust gate (unit-level covered above) plus state view.
  const enrollmentState = meshA.state().enrollment
  check('state exposes issued tickets for the phone', enrollmentState.tickets.some(entry => entry.deviceId === 'device-beta'))
  check('state exposes the policy posture (M3)', meshA.state().policy.requireAccountTag === false && meshA.state().policy.deviceType === 'desktop')
  check('state exposes pairing state after use', enrollmentState.pairing === null)
} finally {
  meshA.stop()
  meshB.stop()
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
