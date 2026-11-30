/**
 * rc.21+: peer transfer compression is never edition-gated.
 *
 * Proves the codec intent only governs the dsh-local/display path:
 *  - Night Cruising + `codec: "off"` → local `native` stays null / `active`
 *    false / state `mode: jsonl`, while `getPeerNative()` is loaded and the
 *    TransferManager uses it (prepare returns a JLC manifest + hosted-vault
 *    fields, a real Mesh pair deposits into the hosted-vault ledger);
 *  - standard DSH + `codec: "off"` → the peer native handle IS loaded (JLC
 *    compression is a plugin capability, not an edition gate), so a standard
 *    DSH can still serve and pull JLC archives; the local display path stays
 *    JSONL and `setEnabled` still refuses;
 *  - standard DSH without the native module → `TransferManager.native()`
 *    fails `jlc-unavailable` and `fetchSession` falls back to JSONL paging;
 *  - Night Cruising + `codec: "auto"` → unchanged active JLC behaviour.
 *
 * The integration half mirrors spike/p0-vault2.mjs with the codec intent off.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Mesh } from '../src/mesh.js'
import { CodecController } from '../src/codec.js'
import { TransferManager } from '../src/transfer.js'
import { verifyBytes } from '../src/identity.js'
import { openLinkBox } from '../src/link-crypto.js'

const root = path.join(import.meta.dirname, '..', '.tmp', 'peer-jlc')
fs.rmSync(root, { recursive: true, force: true })
fs.mkdirSync(root, { recursive: true })
const sessionFile = path.join(root, 'session.v4.jsonl')
const events = [
  { type: 'session', version: 4, id: 'session-peer', createdAt: 1000, cwd: '/remote/workspace/project', isSeeded: false, delegationDepth: 0 },
  { type: 'user/message', seq: 1, time: 1000, data: { content: [{ type: 'text', text: 'phone question' }] } },
  { type: 'assistant/message', seq: 2, time: 2000, data: { message: { content: [{ type: 'reasoning', text: 'private' }, { type: 'text', text: 'phone answer' }] } } },
  { type: 'tool/call', seq: 3, time: 3000, data: { name: 'read', arguments: '{}' } },
  { type: 'tool/result', seq: 4, time: 4000, data: { message: { content: [{ type: 'text', text: 'phone result' }] } } },
]
fs.writeFileSync(sessionFile, events.map(event => JSON.stringify(event)).join('\n') + '\n')
const nativePath = path.join(import.meta.dirname, '..', 'native', `jlc-${process.platform}-${process.arch}.node`)
const here = path.join(import.meta.dirname, '..')
const quiet = { info() {}, warn: (...args) => console.log('[warn]', ...args), debug() {}, error: (...args) => console.log('[error]', ...args) }
process.env.DSH_HOME = path.join(root, 'dsh-home')

let failures = 0
const check = (label, condition, detail) => {
  if (condition) console.log(`PASS ${label}`)
  else {
    failures += 1
    console.log(`FAIL ${label}${detail === undefined ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
  }
}

function makeCodec({ edition, codec, suffix }) {
  return new CodecController({
    config: { codec, nativeModulePath: nativePath, siteBaseUrl: 'https://invalid.example' },
    edition: { edition, source: 'config' },
    dataDir: path.join(root, `codec-${suffix}`),
    here,
    log: quiet,
  })
}

// ── Night Cruising + intent off: local path off, peer path JLC ─────────────
const offCodec = makeCodec({ edition: 'night-cruising', codec: 'off', suffix: 'nc-off' })
const offState = await offCodec.start()
check('NC + codec off keeps the local/dsh display path on JSONL', offState.desired === 'off' && offState.active === false && offState.mode === 'jsonl', JSON.stringify({ desired: offState.desired, active: offState.active, mode: offState.mode }))
check('NC + codec off reports the peer transfer as JLC', offState.peerMode === 'jlc' && offState.peerAvailable === true, JSON.stringify({ peerMode: offState.peerMode, peerAvailable: offState.peerAvailable }))
check('NC + codec off does not load the local native handle', offCodec.getNative() === null)
check('NC + codec off loads the peer native handle', typeof offCodec.getPeerNative()?.encode === 'function' && typeof offCodec.getPeerNative()?.decode === 'function')

// The transfer manager asks getNative() first, then falls back to the peer
// handle, so every peer `prepare/block` path keeps using JLC with intent off.
const offTransfer = new TransferManager({ config: {}, log: quiet, codec: offCodec })
check('TransferManager.native() falls back to the peer handle', typeof offTransfer.native().encode === 'function')

// ── standard DSH + intent off: compression still enabled, display still off ─
const dshCodec = makeCodec({ edition: 'dsh', codec: 'off', suffix: 'dsh-off' })
const dshState = await dshCodec.start()
check('standard DSH loads the peer native handle (compression not edition-gated)', dshState.peerMode === 'jlc' && dshState.peerAvailable === true && typeof dshCodec.getPeerNative()?.encode === 'function', JSON.stringify({ peerMode: dshState.peerMode, peerAvailable: dshState.peerAvailable }))
check('standard DSH keeps the local display path on JSONL', dshState.active === false && dshState.mode === 'jsonl' && dshCodec.getNative() === null, JSON.stringify({ active: dshState.active, mode: dshState.mode }))
check('standard DSH still refuses the local JLC switch', dshCodec.setEnabled(true).code === 'edition-requires-night-cruising')
const dshTransfer = new TransferManager({ config: {}, log: quiet, codec: dshCodec })
check('standard DSH TransferManager.native() uses the peer handle', typeof dshTransfer.native().encode === 'function')

// ── no native module at all: fail closed, JSONL fallback ───────────────────
const missingCodec = new CodecController({
  config: { codec: 'off', nativeModulePath: path.join(root, 'absent-jlc.node'), siteBaseUrl: 'https://invalid.example' },
  edition: { edition: 'dsh', source: 'config' },
  dataDir: path.join(root, 'codec-missing'),
  here,
  log: quiet,
})
const missingState = await missingCodec.start()
check('missing native module reports peerAvailable false', missingState.peerAvailable === false && missingCodec.getPeerNative() === null, JSON.stringify({ peerAvailable: missingState.peerAvailable }))
const missingTransfer = new TransferManager({ config: {}, log: quiet, codec: missingCodec })
let unavailable = null
try { missingTransfer.native() } catch (error) { unavailable = error.code }
check('missing native module fails closed with jlc-unavailable', unavailable === 'jlc-unavailable', unavailable)

// ── Night Cruising + auto: unchanged ───────────────────────────────────────
const autoCodec = makeCodec({ edition: 'night-cruising', codec: 'auto', suffix: 'nc-auto' })
const autoState = await autoCodec.start()
check('NC + codec auto stays active JLC (no regression)', autoState.desired === 'on' && autoState.active === true && autoState.mode === 'jlc' && autoState.peerAvailable === true && typeof autoCodec.getNative()?.encode === 'function', JSON.stringify({ desired: autoState.desired, active: autoState.active }))

// ── integration: NC + codec off pair still exports JLC + deposits vault ────
const vaultRoot = path.join(root, 'local-vault-root')
const makeCtx = ({ deviceId }) => {
  const services = new Map()
  services.set('deepseekAccount', {
    async getPlatformSession() { return { origin: 'https://example.invalid', token: 'never-used', userId: 'account-1' } },
    async getDeviceIdentity() { return { deviceId, osVersion: os.release() } },
  })
  services.set('sessionQuery', {
    async listSessions() { return [] },
    async readTitleSnapshots(ids) { return ids.map(sessionId => ({ sessionId, status: 'fulfilled', value: { title: { title: 'Peer JLC session' } } })) },
  })
  services.set('sessionPersistence', {
    async stat() {
      const stat = fs.statSync(sessionFile)
      return { sizeBytes: stat.size, location: { kind: 'jsonl', path: sessionFile }, header: { cwd: '/remote/workspace/project' } }
    },
  })
  services.set('sessions', { get() { return undefined }, async flush() {} })
  services.set('workspaceRegistry', { list() { return [{ id: 'ws', title: 'Workspace', path: root }] } })
  return { get: name => services.get(name) }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(label, predicate, timeout = 20000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (predicate()) return
    await sleep(100)
  }
  throw new Error(`timeout waiting for ${label}`)
}

const codecA = makeCodec({ edition: 'night-cruising', codec: 'off', suffix: 'mesh-a' })
const codecB = makeCodec({ edition: 'night-cruising', codec: 'off', suffix: 'mesh-b' })
await codecA.start()
await codecB.start()
const dataDirA = path.join(root, 'mesh-a')
const dataDirB = path.join(root, 'mesh-b')
const meshA = new Mesh({
  ctx: makeCtx({ deviceId: 'device-alpha' }),
  config: { discoveryPort: 48911, staticPeers: ['127.0.0.1:48912'], dataDir: dataDirA, vaultMode: 'hosted', vaultRoot, vaultEnabled: true, vaultApprovalTimeoutMs: 60000 },
  log: quiet, version: '0.1.0-test', codec: codecA,
})
const meshB = new Mesh({
  ctx: makeCtx({ deviceId: 'device-beta' }),
  config: { discoveryPort: 48912, staticPeers: ['127.0.0.1:48911'], dataDir: dataDirB, vaultMode: 'hosted', vaultEnabled: true, vaultRelease: 'auto' },
  log: quiet, version: '0.1.0-test', codec: codecB,
})
meshA.start()
meshB.start()
try {
await waitFor('discovered', () => meshA.peerViews().length > 0)
await waitFor('peer online', () => meshA.peerViews().some(peer => peer.online))
meshA.pair('device-beta')
meshB.pair('device-alpha')
await waitFor('verified', () => meshA.peerViews().some(peer => peer.verified))

// Sender-side prepare must return a JLC manifest plus the hosted-vault fields
// even though the sender's local codec intent is off.
const prepared = await meshB.transfer.prepare({ sessionId: 'session-peer', priority: 'dialog' }, { peer: { deviceId: 'device-alpha' } })
check('peer prepare returns a JLC manifest with the intent off', prepared && typeof prepared.manifest === 'object' && Number(prepared.archiveBytes) > 0 && Number(prepared.manifest?.version) >= 1, JSON.stringify({ archiveBytes: prepared?.archiveBytes, manifest: prepared?.manifest && Object.keys(prepared.manifest) }))
check('peer prepare includes hosted-vault fields with the intent off', prepared?.vault && typeof prepared.vault.depositId === 'string' && typeof prepared.vault.key === 'string' && typeof prepared.vault.archiveSha === 'string', JSON.stringify(prepared?.vault))
meshB.transfer.cancel({ transferId: prepared.transferId })

// The phone side calls prepare/block/fetch directly on the receiver transfer
// path; `Mesh.fetchSession` is the dsh-local/panel path and intentionally keeps
// honouring the local codec intent (JSONL when off).
const trustedBeta = meshA.trust.get('device-beta')
const linkEntry = meshA.links.get('device-beta')
const call = (target, op, params) => meshA.call(target, op, params)
const fetched = await meshA.transfer.fetch({
  peerId: 'device-beta',
  sessionId: 'session-peer',
  priority: 'dialog',
  call,
  verifyVault: ack => Boolean(trustedBeta?.publicKey && typeof ack?.payload === 'string' && typeof ack?.sig === 'string'
    && verifyBytes(trustedBeta.publicKey, ack.payload, ack.sig)),
  selfDeviceId: meshA.deviceId,
  unsealVault: (box, aad) => linkEntry?.linkKey ? openLinkBox(linkEntry.linkKey, box, aad) : undefined,
})
check('peer fetch with the intent off still pulls JLC blocks', fetched?.blocks > 0 && fetched?.items?.length === 4, JSON.stringify({ blocks: fetched?.blocks, items: fetched?.items?.length }))
check('peer fetch with the intent off deposits the hosted vault', fetched?.vaultStored === true && fetched?.vaultHit === false, JSON.stringify({ vaultStored: fetched?.vaultStored, vaultHit: fetched?.vaultHit }))
check('the local codec intent stays off after peer transfers', codecA.state().active === false && codecA.state().mode === 'jsonl' && codecA.state().peerMode === 'jlc')
// `prepare` runs on the sender (the owner of the hosted vault), so the
// deposit is registered in the sender's ledger.
const ledgerFile = path.join(dataDirB, 'hosted-vault', 'ledger.json')
const ledgerText = fs.existsSync(ledgerFile) ? fs.readFileSync(ledgerFile, 'utf8') : ''
check('the hosted-vault ledger records the new deposit', ledgerText.includes('device-alpha') && ledgerText.includes('session-peer'), ledgerText.slice(0, 160))
const hostState = await meshA.hostedVaultState()
check('host state reports the peer root after the peer deposit', hostState?.roots?.some(entry => entry.peerId === 'device-beta'), JSON.stringify(hostState?.roots)?.slice(0, 200))

} finally {
  try { await meshA.stop() } catch {}
  try { await meshB.stop() } catch {}
  codecA.stop()
  codecB.stop()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
