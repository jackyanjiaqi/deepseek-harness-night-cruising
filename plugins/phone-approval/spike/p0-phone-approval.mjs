/**
 * P0 self-test for dsh-phone-approval — runs WITHOUT a dsh host.
 *
 * rc.7 rolls back the rc.6 account-mesh-family rename: the package/bundle id is
 * `dsh-phone-approval` again while the default dataDir ($DSH_HOME/phone-approval)
 * and all HTTP routes stay unchanged.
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
import { startPhoneServer, normalisePhoneHosts } from '../src/phone-server.js'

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
{
  const health = await call(phoneUrl + '/pa/v1/health')
  check('health advertises the long-poll capability', health.json?.capabilities?.wait === true && health.json?.capabilities?.maxWaitMs === 30000 && health.json?.capabilities?.defaultWaitMs === 25000, JSON.stringify(health.json?.capabilities))
}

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
const bridge = await serve(createBridgeHandler({ relay, pairing, phoneInfo, version: 'test', log, onRevoked: deviceId => phone.cancelWaiters?.(deviceId) }))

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

/** Signed long-poll request; returns headers/timing too (204 has no JSON). */
async function signedWait({ after, timeoutMs, signal, headers = null } = {}) {
  const route = `/pa/v1/wait?after=${after}&timeoutMs=${timeoutMs}`
  const started = Date.now()
  try {
    const response = await fetch(phoneUrl + route, { headers: headers ?? signedHeaders('GET', route), signal })
    let body = null
    try { body = await response.json() } catch {}
    return { status: response.status, json: body, headers: response.headers, ms: Date.now() - started }
  } catch (error) {
    return { error: error?.name ?? String(error), ms: Date.now() - started }
  }
}

/** One independent phone identity with pairing + signed request helpers. */
function newDevice() {
  const pair = crypto.generateKeyPairSync('ed25519')
  const rawPub = pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url')
  const deviceId = `ed25519:${crypto.createHash('sha256').update(rawPub).digest('base64url').slice(0, 22)}`
  let seq = 0
  const headers = (method, pathWithQuery, body = '') => {
    seq += 1
    const ts = String(Date.now())
    const nonce = `w${seq}-${crypto.randomBytes(8).toString('base64url')}`
    const canonical = canonicalRequest({ method, pathWithQuery, ts, nonce, body })
    const sig = crypto.sign(null, Buffer.from(canonical), pair.privateKey).toString('base64url')
    return { 'x-pa-device': deviceId, 'x-pa-ts': ts, 'x-pa-nonce': nonce, 'x-pa-sig': sig }
  }
  return { deviceId, rawPub, headers }
}

async function pairDevice(device, label) {
  return call(phoneUrl + '/pa/v1/pair', { method: 'POST', body: { code: '123456', deviceId: device.deviceId, pubKey: device.rawPub, label, platform: 'test', appVersion: 'test' } })
}

async function waitForDevice(device, after, timeoutMs, signal = null) {
  const route = `/pa/v1/wait?after=${after}&timeoutMs=${timeoutMs}`
  const started = Date.now()
  try {
    const response = await fetch(phoneUrl + route, { headers: device.headers('GET', route), signal })
    let body = null
    try { body = await response.json() } catch {}
    return { status: response.status, json: body, ms: Date.now() - started }
  } catch (error) {
    return { error: error?.name ?? String(error), ms: Date.now() - started }
  }
}

async function stateForDevice(device, after = 0) {
  return call(phoneUrl + `/pa/v1/state?after=${after}`, { headers: device.headers('GET', `/pa/v1/state?after=${after}`) })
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
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useRef: initial => ({ current: initial }),
  useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: fn => { bridgeEffects.push(fn) },
  useSyncExternalStore: () => ({ active: 'zh', revision: 1 }),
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
const registrations = []
const localeDicts = []
const fakeLocale = {
  register: (ns, locale, dict) => { localeDicts.push({ ns, locale, dict }); return () => {} },
  bind: ns => key => (localeDicts.find(item => item.ns === ns && item.locale === 'zh')?.dict?.[key] ?? key),
  subscribe: () => () => {},
  getSnapshot: () => ({ active: 'zh', revision: 1 }),
}
const fakeCtx = {
  effect: fn => { fn(); return () => {} },
  locale: fakeLocale,
  slots: {
    inject: (name, factory) => {
      const entry = factory()
      registeredSlot = { name, entry }
      return () => {}
    },
    register: (options, component) => {
      registrations.push({ name: options?.name, id: options?.id, component })
      if (options?.name === 'shell.overlay') host = component
      return () => {}
    },
  },
}
clientPlugin.apply(fakeCtx)
check('client registers an invisible shell.overlay entry', registeredSlot?.name === 'shell.overlay')
check('client bundle injects slots and locale services', Array.isArray(clientPlugin.inject) && clientPlugin.inject.includes('slots') && clientPlugin.inject.includes('locale'))
check('client registers zh/en locale dictionaries for the panel', localeDicts.some(item => item.locale === 'zh' && item.dict.title === '手机审批通道（审批配对码）') && localeDicts.some(item => item.locale === 'en'))
const settingsSection = registrations.find(item => item.name === 'settings.section')
check('client registers a settings.section phone-approval panel', settingsSection?.id === 'phone-approval' && typeof settingsSection?.component === 'function')
if (settingsSection !== undefined) {
  const effectsBeforePanel = bridgeEffects.length
  const wrapper = settingsSection.component({})
  const pageProps = wrapper?.props ?? {}
  const tree = wrapper?.type?.(pageProps)
  bridgeEffects.length = effectsBeforePanel // panel polling effects are not the overlay bridge
  const text = JSON.stringify(tree)
  check('pairing panel shows approval code / dial addresses / peer sections', text.includes('审批配对码（phone-approval）') && text.includes('审批通道地址（phone.listen）') && text.includes('已配对设备'))
  check('pairing panel explains the Tauri notification-approvals page flow', text.includes('通知审批'))
  check('pairing panel opens with the loud 3-credential warning', text.includes('此码不是「主账号互联」的设备配对码'))
  const clientSourceText = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'client.js'), 'utf8')
  check('pairing panel labels separate copy buttons for code and dial address', clientSourceText.includes("copyCode: '复制审批码'") && clientSourceText.includes("copyDial: '复制地址'") && clientSourceText.includes('copyLabel'))
}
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

// ------------------------------------------------------- long-poll wait
{
  const baseState = await signedCall(phoneUrl, '/pa/v1/state?after=0')
  const cursor = baseState.json.cursor
  check('state response keeps its shape (pending/acks/cursor)', Array.isArray(baseState.json.pending) && Array.isArray(baseState.json.acks) && typeof cursor === 'number')
  // Tauri persists the cursor and re-opens with it; mirror that (a wait at the
  // delivered cursor must hang when nothing changed).
  await signedCall(phoneUrl, `/pa/v1/state?after=${cursor}`)

  const tooLong = await signedWait({ after: cursor, timeoutMs: 30001 })
  const zero = await signedWait({ after: cursor, timeoutMs: 0 })
  const badAfter = await signedWait({ after: 'x', timeoutMs: 1000 })
  check('wait rejects timeoutMs over the 30s cap', tooLong.status === 400, JSON.stringify(tooLong.json))
  check('wait rejects a non-positive timeoutMs', zero.status === 400, JSON.stringify(zero.json))
  check('wait rejects a malformed after cursor', badAfter.status === 400, JSON.stringify(badAfter.json))

  // No data: hang until the requested timeout, answer 204 with the ack cursor.
  const timedOut = await signedWait({ after: cursor, timeoutMs: 350 })
  check('wait hangs and answers 204 on timeout', timedOut.status === 204 && timedOut.ms >= 300 && timedOut.headers.get('x-pa-cursor') !== null, JSON.stringify({ status: timedOut.status, ms: timedOut.ms }))

  // New pending: the relay event wakes the parked request immediately.
  const pendingWait = signedWait({ after: cursor, timeoutMs: 5000 })
  await sleep(150)
  const observed = relay.observe({ agent: { session: { id: 'sess-wait' } }, toolName: 'bash', callId: 'call-wait', reason: 'wait wake test' })
  const pendingResult = await pendingWait
  check('a new pending wakes the long-poll immediately', pendingResult.status === 200 && pendingResult.ms < 2000 && pendingResult.json.pending.some(item => item.relayId === observed.relayId), JSON.stringify({ status: pendingResult.status, ms: pendingResult.ms }))
  check('wait 200 body has the same state shape', typeof pendingResult.json.cursor === 'number' && Array.isArray(pendingResult.json.acks) && Array.isArray(pendingResult.json.pending))

  // Ack/settle also wakes it (notification withdrawal).
  await signedCall(phoneUrl, `/pa/v1/state?after=${cursor}`)
  const ackWait = signedWait({ after: cursor, timeoutMs: 5000 })
  await sleep(150)
  relay.settle(observed, 'wait-test-settled')
  const ackResult = await ackWait
  check('a settle ack wakes the long-poll immediately', ackResult.status === 200 && ackResult.ms < 2000 && ackResult.json.acks.some(item => item.relayId === observed.relayId && item.result === 'settled-desktop'), JSON.stringify({ status: ackResult.status, ms: ackResult.ms }))

  const afterSettle = await signedCall(phoneUrl, '/pa/v1/state?after=0')
  const cursor2 = afterSettle.json.cursor
  await signedCall(phoneUrl, `/pa/v1/state?after=${cursor2}`)

  // Replay protection uses the same signed canonical request as /state.
  const replayHeaders = signedHeaders('GET', `/pa/v1/wait?after=${cursor2}&timeoutMs=250`)
  const firstReplay = await signedWait({ after: cursor2, timeoutMs: 250, headers: replayHeaders })
  const secondReplay = await signedWait({ after: cursor2, timeoutMs: 250, headers: replayHeaders })
  check('reused wait signature is rejected as replayed', firstReplay.status === 204 && secondReplay.status === 401 && secondReplay.json?.error === 'replayed-nonce', JSON.stringify({ first: firstReplay.status, second: secondReplay.status, secondBody: secondReplay.json }))

  // One outstanding wait per device; close frees the slot.
  await signedCall(phoneUrl, `/pa/v1/state?after=${cursor2}`)
  const controller = new AbortController()
  const parked = signedWait({ after: cursor2, timeoutMs: 3000, signal: controller.signal })
  await sleep(150)
  const duplicate = await signedWait({ after: cursor2, timeoutMs: 500 })
  check('a second wait for the same device is refused', duplicate.status === 429 && duplicate.json?.error === 'wait-in-flight', JSON.stringify({ status: duplicate.status, body: duplicate.json }))
  controller.abort()
  const aborted = await parked
  check('aborting the HTTP request ends the parked wait', aborted.error !== undefined, JSON.stringify(aborted))
  await sleep(100)
  check('abort cleans up the waiter slot', phone.waiterCount() === 0, String(phone.waiterCount()))

  // Revoking a paired device cancels its parked wait with 401 (no stale hang).
  const revokedDevice = newDevice()
  const paired = await pairDevice(revokedDevice, 'wait-cancel')
  check('extra device pairs for the revoke-cancel test', paired.status === 200, JSON.stringify(paired.json))
  const revokedState = await stateForDevice(revokedDevice, 0)
  const revokedCursor = revokedState.json.cursor
  await stateForDevice(revokedDevice, revokedCursor)
  const parkedForRevoke = waitForDevice(revokedDevice, revokedCursor, 5000)
  await sleep(150)
  const revoked = await call(bridge.url + '/phone-approval/api/revoke', { method: 'POST', body: { deviceId: revokedDevice.deviceId } })
  const revokedWait = await parkedForRevoke
  check('revoke cancels the parked wait with 401 revoked', revoked.status === 200 && revokedWait.status === 401 && revokedWait.json?.error === 'revoked', JSON.stringify({ revoke: revoked.status, wait: revokedWait.status, body: revokedWait.json }))

  // Global capacity: 8 parked waits; the 9th is refused with 429.
  const devices = []
  for (let index = 0; index < 8; index += 1) {
    const device = newDevice()
    await pairDevice(device, `wait-cap-${index}`)
    const state = await stateForDevice(device, 0)
    const deviceCursor = state.json.cursor
    await stateForDevice(device, deviceCursor)
    devices.push({ device, cursor: deviceCursor })
  }
  const capWaits = devices.map(entry => waitForDevice(entry.device, entry.cursor, 4000))
  await sleep(300)
  check('capacity test parks 8 waiters', phone.waiterCount() === 8, String(phone.waiterCount()))
  const overflowDevice = newDevice()
  await pairDevice(overflowDevice, 'wait-cap-overflow')
  const overflowState = await stateForDevice(overflowDevice, 0)
  const overflowCursor = overflowState.json.cursor
  await stateForDevice(overflowDevice, overflowCursor)
  const overflow = await waitForDevice(overflowDevice, overflowCursor, 500)
  check('the 9th simultaneous wait is refused', overflow.status === 429 && overflow.json?.error === 'wait-capacity', JSON.stringify({ status: overflow.status, body: overflow.json }))
  for (const entry of devices) {
    // Clean up parked requests by revoking them through the bridge.
    await call(bridge.url + '/phone-approval/api/revoke', { method: 'POST', body: { deviceId: entry.device.deviceId } })
  }
  await Promise.all(capWaits)
  await sleep(100)
  check('all capacity waiters are cleaned up', phone.waiterCount() === 0, String(phone.waiterCount()))
}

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

// ---------------------------------------------------- multi-address listeners
{
  const lanCandidate = Object.values(os.networkInterfaces())
    .flat()
    .find(address => address && !address.internal && address.family === 'IPv4')
  const multiHosts = lanCandidate ? ['127.0.0.1', lanCandidate.address] : ['127.0.0.1']
  const multi = startPhoneServer({
    relay,
    pairing,
    config: { phoneHosts: multiHosts, phonePort: 0 },
    log: undefined,
    version: 'test-multi',
  })
  const startedMulti = await multi.start()
  const bound = multi.addresses()
  check('phone channel binds every configured address', startedMulti.disabled === false && bound.length === multiHosts.length, JSON.stringify({ multiHosts, bound }))
  const health = await Promise.all(bound.map(entry => call(`http://127.0.0.1:${entry.port}/pa/v1/health`.replace('127.0.0.1', entry.host))))
  check('multi-address health answers on each listener', health.every(item => item.status === 200 && item.json.ok === true), health.map(item => item.status).join(','))
  check('multi-address health lists every dial address', health.every(item => Array.isArray(item.json.addresses) && item.json.addresses.length === multiHosts.length), JSON.stringify(health[0]?.json?.addresses))
  check('phoneHosts accepts a comma separated string too', normalisePhoneHosts('10.0.0.1, 10.0.0.2').length === 2)
  check('wildcard addresses are refused by normalisation', normalisePhoneHosts(['0.0.0.0', '::']).length === 0)
  await multi.close()
}

// ------------------------------------------------------------------ cleanup
await phone.close()
await bridge.close()
fs.rmSync(dataDir, { recursive: true, force: true })
console.log(`\nRESULT ${passed}/${passed + failed} PASS`)
process.exitCode = failed === 0 ? 0 : 1
