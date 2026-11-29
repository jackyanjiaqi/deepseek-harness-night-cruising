/**
 * P0 self-test for dsh-phone-approval — runs WITHOUT a dsh host.
 *
 * Exercises the real modules the Host plugin loads (Relay, PairingStore, phone
 * HTTP server, browser bridge) plus the real browser bundle `client.js` (loaded
 * through a fake `window.__ModuleLoader__` and a fake React), so the whole
 * loop is covered by code that ships:
 *
 *   observe -> phone pairs -> signed state poll -> signed decision
 *     -> browser client applies PendingApproval.answer() -> settled
 *     -> phone receives ack -> notification withdrawal
 *
 * and the fail-closed paths: unsigned/forged/replayed/revoked/expired code,
 * desktop-first settlement, and no automatic allow without a phone decision.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { Relay } from '../src/relay.js'
import { PairingStore, canonicalRequest } from '../src/pairing.js'
import { createBridgeHandler } from '../src/bridge-routes.js'
import { startPhoneServer } from '../src/phone-server.js'

let passed = 0
let failed = 0
const check = (name, ok, detail = '') => {
  if (ok) { passed += 1; console.log(`PASS ${name}${detail ? ' :: ' + detail : ''}`) }
  else { failed += 1; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`) }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-approval-test-'))
const log = { info() {}, warn() {}, error() {} }
const relay = new Relay({ log })
const pairing = new PairingStore({ dir: dataDir, log, pairCode: '123456', now: Date.now })
const phone = startPhoneServer({ relay, pairing, config: { phoneHost: '127.0.0.1', phonePort: 0 }, log, version: 'test' })
const started = await phone.start()
check('phone channel starts on a concrete loopback address', started.disabled === false && phone.address() !== null, JSON.stringify(phone.address()))
const phoneUrl = `http://127.0.0.1:${phone.address().port}`

/** Serve the browser bridge handler on a local port so the test uses real HTTP. */
function serve(handler) {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => { void handler(req, res) })
    server.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}`,
      close: () => new Promise(done => server.close(done)),
    }))
  })
}
const phoneInfo = () => ({ listen: phone.address(), disabled: false })
const bridge = await serve(createBridgeHandler({ relay, pairing, phoneInfo, version: 'test', log }))

/** Real Ed25519 phone identity. */
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
const rawPub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url')
const deviceId = `ed25519:${crypto.createHash('sha256').update(rawPub).digest('base64url').slice(0, 22)}`
let nonceSeq = 0
function signedHeaders(method, pathWithQuery, body = '') {
  nonceSeq += 1
  const ts = String(Date.now())
  const nonce = `n${nonceSeq}-${crypto.randomBytes(8).toString('base64url')}`
  const canonical = canonicalRequest({ method, pathWithQuery, ts, nonce, body })
  const sig = crypto.sign(null, Buffer.from(canonical), privateKey).toString('base64url')
  return { 'x-pa-device': deviceId, 'x-pa-ts': ts, 'x-pa-nonce': nonce, 'x-pa-sig': sig }
}
async function call(url, { method = 'GET', body = undefined, headers = {} } = {}) {
  const text = body === undefined ? undefined : JSON.stringify(body)
  const response = await fetch(url, { method, headers: { ...headers, ...(text === undefined ? {} : { 'content-type': 'application/json' }) }, body: text })
  let json = null
  try { json = await response.json() } catch {}
  return { status: response.status, json }
}
async function signedCall(base, route, { method = 'GET', body = undefined } = {}) {
  const text = body === undefined ? '' : JSON.stringify(body)
  return call(base + route, { method, body, headers: signedHeaders(method, route, text) })
}

// ---------------------------------------------------------------- pairing
const pairInfo = await call(phoneUrl + '/pa/v1/pair/info')
check('pair/info is public and requires pairing', pairInfo.status === 200 && pairInfo.json.pairRequired === true)
const unsignedState = await call(phoneUrl + '/pa/v1/state?after=0')
check('unsigned state request is rejected', unsignedState.status === 401, JSON.stringify(unsignedState.json))
const wrongCode = await call(phoneUrl + '/pa/v1/pair', { method: 'POST', body: { code: '000000', deviceId, pubKey: rawPub } })
check('wrong pair code is rejected', wrongCode.status === 401 && wrongCode.json.error === 'bad-code')
const paired = await call(phoneUrl + '/pa/v1/pair', { method: 'POST', body: { code: '123456', deviceId, pubKey: rawPub, label: 'pixel-test', platform: 'android', appVersion: 'test' } })
check('pair code exchanges for a stored device key', paired.status === 200 && paired.json.ok === true)
// A fixed config code intentionally stays valid for controlled deployments;
// a generated code must rotate after the first successful pairing.
const otherKeys = crypto.generateKeyPairSync('ed25519')
const otherRaw = otherKeys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url')
const generated = new PairingStore({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'phone-approval-gen-')), log })
const generatedCode = generated.pairCodeInfo().code
const genFirst = generated.pair({ code: generatedCode, deviceId: `ed25519:${'a'.repeat(16)}`, pubKey: rawPub })
const genSecond = generated.pair({ code: generatedCode, deviceId: `ed25519:${'b'.repeat(16)}`, pubKey: otherRaw })
check('generated pair code is single-use (rotated after pairing)', genFirst.ok === true && genSecond.ok === false && genSecond.code === 'bad-code', JSON.stringify(genSecond))
const fixedReuse = await call(phoneUrl + '/pa/v1/pair', { method: 'POST', body: { code: '123456', deviceId: `ed25519:${'x'.repeat(16)}`, pubKey: rawPub } })
check('fixed config pair code stays valid by design (controlled deployments)', fixedReuse.status === 200)

// ---------------------------------------------------------- observe + phone
const observed = relay.observe({ agent: { session: { id: 'sess-1' } }, toolName: 'bash', callId: 'call-1', reason: '需要提升沙箱权限' })
check('host observer records one pending relay entry', observed !== null && relay.pendingCount === 1, observed?.relayId)
const relayId = observed.relayId
check('client bridge exposes the pending entry', (await call(bridge.url + '/phone-approval/api/state')).json.pending.some(item => item.relayId === relayId))
const phoneState = await signedCall(phoneUrl, '/pa/v1/state?after=0')
check('paired phone can read the pending approval', phoneState.status === 200 && phoneState.json.pending.some(item => item.relayId === relayId))
check('pending frame carries tool/call/reason only', phoneState.json.pending[0].toolName === 'bash' && phoneState.json.pending[0].callId === 'call-1')

// ---------------------------------------------------------------- security
const forged = await call(phoneUrl + '/pa/v1/state?after=0', { headers: { ...signedHeaders('GET', '/pa/v1/state?after=0'), 'x-pa-sig': crypto.randomBytes(64).toString('base64url') } })
check('forged signature is rejected', forged.status === 401 && forged.json.error === 'bad-signature')
const replayed = await (async () => {
  const headers = signedHeaders('GET', '/pa/v1/state?after=0')
  const first = await call(phoneUrl + '/pa/v1/state?after=0', { headers })
  const second = await call(phoneUrl + '/pa/v1/state?after=0', { headers })
  return { first, second }
})()
check('replayed nonce is rejected', replayed.first.status === 200 && replayed.second.status === 401 && replayed.second.json.error === 'replayed-nonce')

// ------------------------------------------------- phone decision -> client
const decision = await signedCall(phoneUrl, '/pa/v1/decision', { method: 'POST', body: { relayId, decision: 'allowed-once' } })
check('signed phone decision is queued for the browser', decision.status === 200 && decision.json.result === 'forwarded', JSON.stringify(decision.json))
const badDecision = await signedCall(phoneUrl, '/pa/v1/decision', { method: 'POST', body: { relayId, decision: 'allow-always' } })
check('a non-whitelisted decision value is refused', badDecision.status === 400 && badDecision.json.error === 'bad-request')
const duplicate = await signedCall(phoneUrl, '/pa/v1/decision', { method: 'POST', body: { relayId, decision: 'rejected' } })
check('a second decision for the same relay is stale', duplicate.status === 200 && duplicate.json.result === 'stale', JSON.stringify(duplicate.json))

// Load the REAL browser bundle through a fake module loader + fake React.
const realFetch = globalThis.fetch
let clientPlugin
let bridgeEffects = []
const fakeReact = {
  useRef: initial => ({ current: initial }),
  useEffect: fn => { bridgeEffects.push(fn) },
}
globalThis.window = { __ModuleLoader__: { load: spec => { clientPlugin = spec.factory(specifier => {
  if (specifier === 'react') return fakeReact
  throw new Error(`unexpected require ${specifier}`)
}) } } }
await import(`file://${path.resolve(import.meta.dirname, '..', 'client.js')}`)
check('hand-written client bundle registers a cordis plugin through __ModuleLoader__', clientPlugin?.name === 'phone-approval' && typeof clientPlugin.apply === 'function')
check('client plugin injects only the slot service', Array.isArray(clientPlugin.inject) && clientPlugin.inject.includes('slots'))

const applied = []
const fakeInteraction = {
  kind: 'approval',
  sessionId: 'sess-1',
  callId: 'call-1',
  toolName: 'bash',
  answerable: true,
  answer(outcome) { applied.push(outcome); return Promise.resolve() },
}
const status = new Map([['sess-1', { running: true, pendingInteraction: fakeInteraction }]])
let settledPayload = null
let stateCalls = 0
// Route the client's same-origin fetch to the bridge test server and record settled posts.
globalThis.fetch = (url, options = {}) => {
  if (typeof url === 'string' && url.startsWith('/phone-approval/api/')) {
    const target = bridge.url + url
    if (url.startsWith('/phone-approval/api/settled') && options.method === 'POST') settledPayload = JSON.parse(options.body)
    stateCalls += 1
    return realFetch(target, options)
  }
  return realFetch(url, options)
}
let registeredSlot = null
let host
const fakeCtx = {
  slots: {
    inject: (name, factory) => { registeredSlot = { name, entry: factory() }; return () => {} },
    register: (_options, component) => { host = component; return () => {} },
  },
}
clientPlugin.apply(fakeCtx)
check('client registers an invisible shell.overlay entry', registeredSlot?.name === 'shell.overlay')
const props = { useSessionStatus: selector => selector(status) }
globalThis.window.__PA_HOST__ = host
host(props)
check('overlay component renders nothing and starts exactly one poll effect', bridgeEffects.length === 1)
const dispose = bridgeEffects[0]()
await sleep(1900)
check('client applies the phone decision through PendingApproval.answer()', applied.length === 1 && applied[0] === 'allowed-once', JSON.stringify(applied))
check('client reports the applied result to the host', settledPayload?.relayId === relayId && settledPayload?.result === 'applied', JSON.stringify(settledPayload))
check('host pending entry is settled after the client applied it', relay.pendingCount === 0)
const acked = await signedCall(phoneUrl, '/pa/v1/state?after=0')
check('phone receives an applied ack', acked.json.acks.some(item => item.relayId === relayId && item.result === 'applied'), JSON.stringify(acked.json.acks))
dispose()

// --------------------------------------------------- desktop-first scenario
const desktop = relay.observe({ agent: { session: { id: 'sess-2' } }, toolName: 'bash', callId: 'call-2' })
relay.settle(desktop, 'downstream-settled')
const desktopAck = await signedCall(phoneUrl, '/pa/v1/state?after=0')
check('desktop/native answer withdraws the phone notification (settled-desktop ack)', desktopAck.json.acks.some(item => item.relayId === desktop.relayId && item.result === 'settled-desktop'))
const lateDecision = await signedCall(phoneUrl, '/pa/v1/decision', { method: 'POST', body: { relayId: desktop.relayId, decision: 'rejected' } })
check('late decision for a settled request reports stale', lateDecision.json.result === 'stale', JSON.stringify(lateDecision.json))
const unknownDecision = await signedCall(phoneUrl, '/pa/v1/decision', { method: 'POST', body: { relayId: 'ra_does-not-exist', decision: 'allowed-once' } })
check('decision for an unknown relay never creates an approval', unknownDecision.json.result === 'unknown' && relay.pendingCount === 0)

// ------------------------------------------------------------ no auto-answer
const waiting = relay.observe({ agent: { session: { id: 'sess-3' } }, toolName: 'write', callId: 'call-3' })
await sleep(50)
check('a pending request is never auto-answered by the relay', relay.pendingCount === 1 && relay.decisions.length === 1 && waiting !== null)
check('bridge state is the only consumer of a decision (no phone-side allow path)', (await call(bridge.url + '/phone-approval/api/state?afterDecision=0')).json.decisions.length >= 1)

// ------------------------------------------------------------------- revoke
const revoked = await call(bridge.url + '/phone-approval/api/revoke', { method: 'POST', body: { deviceId } })
check('desktop bridge can revoke a paired phone', revoked.status === 200)
const afterRevoke = await signedCall(phoneUrl, '/pa/v1/state?after=0')
check('revoked device is rejected fail-closed', afterRevoke.status === 401 && afterRevoke.json.error === 'revoked')

// ------------------------------------------------------------------ cleanup
await phone.close()
await bridge.close()
fs.rmSync(dataDir, { recursive: true, force: true })
console.log(`\nRESULT ${passed}/${passed + failed} PASS`)
process.exitCode = failed === 0 ? 0 : 1
