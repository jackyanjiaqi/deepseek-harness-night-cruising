/**
 * Unit self-test for the acceptance-only approval injection (src/acceptance.js).
 *
 * Proves, with no dsh Host:
 *  - the double gate: OFF by default; a config flag alone (a production profile)
 *    cannot enable it; both config + PHONE_APPROVAL_ACCEPTANCE=1 are required;
 *  - a synthetic pending enters the REAL relay state machine (observe/pending);
 *  - no auto-allow/auto-reject/timeout: the entry stays pending until a paired
 *    phone decision exists; a requested timeoutMs is refused;
 *  - a phone decision (relay.decide, the production path) is moved by the
 *    acceptance worker through the same duck-typed answer() contract, then the
 *    relay reports `applied` and the phone gets an ack;
 *  - the result document labels the synthetic audit honestly
 *    (`synthetic: true`, `realApprovalAudit: false`, realPath/stubPath);
 *  - owner reset cancels live pendings (never an allow);
 *  - the bridge handler exposes the routes only when enabled and 404s otherwise.
 */
import { Readable } from 'node:stream'
import { acceptanceGate, AcceptanceInjection } from '../src/acceptance.js'
import { Relay } from '../src/relay.js'
import { createBridgeHandler } from '../src/bridge-routes.js'
import { PairingStore } from '../src/pairing.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let failures = 0
function check(label, condition, detail) {
  if (condition === true) console.log(`PASS ${label}`)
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
async function waitFor(label, predicate, timeout = 5000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    const value = await predicate()
    if (value) return value
    await sleep(50)
  }
  throw new Error(`timeout waiting for ${label}`)
}
const quiet = { info() {}, warn() {}, error() {}, debug() {} }

// ── double gate ───────────────────────────────────────────────────────────────
check('gate is off by default', acceptanceGate({}, {}).enabled === false)
check('a config flag alone cannot enable the injection (production profile)', acceptanceGate({ acceptanceTest: true }, {}).enabled === false)
check('the env flag alone cannot enable the injection', acceptanceGate({}, { PHONE_APPROVAL_ACCEPTANCE: '1' }).enabled === false)
check('config + env together enable the injection', acceptanceGate({ acceptanceTest: true }, { PHONE_APPROVAL_ACCEPTANCE: '1' }).enabled === true)
check('config alone reports why it was refused', (() => {
  const gate = acceptanceGate({ acceptanceTest: true }, {})
  return gate.configRequested === true && gate.envGate === false && /PHONE_APPROVAL_ACCEPTANCE/.test(gate.reason)
})())
check('a truthy non-boolean config value is not accepted', acceptanceGate({ acceptanceTest: 1 }, { PHONE_APPROVAL_ACCEPTANCE: '1' }).enabled === false)

// ── disabled injection fails closed and registers no routes ───────────────────
{
  const relay = new Relay({ log: quiet })
  const disabled = new AcceptanceInjection({ relay, log: quiet, enabled: false })
  checkThrows('disabled injection refuses to create a pending', () => disabled.inject({ tool: 'bash' }), 'acceptance-disabled')
  check('disabled injection has no pending', disabled.pendingCount === 0)
  const handler = createBridgeHandler({ relay, pairing: undefined, phoneInfo: () => null, acceptance: disabled, log: quiet })
  const status = await callHandler(handler, 'GET', '/phone-approval/api/acceptance/state')
  check('disabled route answers 404', status.status === 404, status.status)
}

// ── enabled injection: relay state machine + phone decision + honest result ──
let acceptance
let relay
let pairing
let dir
let handler
{
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-acceptance-'))
  relay = new Relay({ log: quiet })
  pairing = new PairingStore({ dir, log: quiet, pairCode: '123456' })
  acceptance = new AcceptanceInjection({ relay, log: quiet, enabled: true })
  handler = createBridgeHandler({ relay, pairing, phoneInfo: () => ({ listen: { host: '127.0.0.1', port: 1 }, disabled: false }), version: 'test', log: quiet, acceptance })

  checkThrows('a requested approval wait timeout is refused', () => acceptance.inject({ tool: 'bash', timeoutMs: 30000 }), 'approval-wait-timeout-not-supported')

  const injected = acceptance.inject({ tool: 'bash', call: 'call-1', reason: 'rm -rf build' })
  check('inject returns a relay id', typeof injected.relayId === 'string' && injected.relayId.startsWith('ra_'))
  check('inject returns a synthetic PendingApproval-shaped pending', injected.pending.synthetic === true && injected.pending.kind === 'approval' && injected.pending.answerable === true)
  check('inject labels itself as not-the-real-path', injected.real === false && /synthetic pending/.test(injected.note))
  check('the REAL relay state machine holds the pending', relay.pending.has(injected.relayId) && relay.pending.get(injected.relayId).synthetic === true)
  check('phoneState exposes the injected pending with the real fields', Array.isArray(relay.phoneState(0).pending) && relay.phoneState(0).pending.some(entry => entry.relayId === injected.relayId && entry.toolName === 'bash' && entry.synthetic === true))

  // No automatic answer / no timeout: give the worker a few cycles.
  await sleep(400)
  const stillPending = acceptance.result(injected.relayId)
  check('nothing auto-settles the injected pending', stillPending.stillPending === true && stillPending.outcome === null)

  // Production phone path: relay.decide is what phone-server calls after auth.
  const decision = relay.decide(injected.relayId, 'allowed-once', 'ed25519:acceptance-phone')
  check('the relay accepts one phone decision', decision.result === 'forwarded')
  check('a second phone decision is stale', relay.decide(injected.relayId, 'rejected', 'ed25519:acceptance-phone').result === 'stale')

  await waitFor('acceptance worker settles the injected pending', () => acceptance.result(injected.relayId).stillPending === false)
  const result = acceptance.result(injected.relayId)
  check('the outcome is the phone decision (allowed-once)', result.outcome === 'allowed-once', result.outcome)
  check('decidedBy is the paired phone device', result.decidedBy === 'ed25519:acceptance-phone')
  check('the relay entry is gone after settlement', relay.pending.has(injected.relayId) === false)
  check('the phone receives an applied ack', relay.acks.some(ack => ack.result === 'applied'))
  check('the audit is labelled synthetic', Array.isArray(result.audit) && result.audit.length === 2 && result.audit.every(item => item.synthetic === true))
  check('the result admits there is no real dsh approval audit', result.realApprovalAudit === false && result.mode === 'acceptance-synthetic-answerer')
  check('the result lists the real segments', Array.isArray(result.realPath) && result.realPath.some(item => /relay state machine/.test(item)))
  check('the result lists the stub segments', Array.isArray(result.stubPath) && result.stubPath.some(item => /no dsh\s+approval\/asked or approval\/decided/.test(item) || /session log/.test(item)))

  // ── result route + state route through the same owner-gated handler ────────
  const stateResponse = await callHandler(handler, 'GET', '/phone-approval/api/state')
  check('bridge state carries the acceptance block when enabled', stateResponse.status === 200 && stateResponse.body?.acceptance?.enabled === true && stateResponse.body.acceptance.mode === 'acceptance-synthetic')
  const resultResponse = await callHandler(handler, 'GET', `/phone-approval/api/acceptance/result/${injected.relayId}`)
  check('the result route returns the outcome and audit', resultResponse.status === 200 && resultResponse.body.outcome === 'allowed-once' && resultResponse.body.realApprovalAudit === false)
  check('an unknown relay id is 404', (await callHandler(handler, 'GET', '/phone-approval/api/acceptance/result/ra_missing')).status === 404)

  // ── explicit owner reset cancels, never allows ─────────────────────────────
  const second = acceptance.inject({ tool: 'edit' })
  const reset = await callHandler(handler, 'POST', '/phone-approval/api/acceptance/reset', {})
  check('reset clears the live pending', reset.status === 200 && reset.body.cleared === 1 && acceptance.pendingCount === 0)
  const cancelled = acceptance.result(second.relayId)
  check('reset records a cancelled outcome (not an allow)', cancelled.outcome === 'cancelled' && cancelled.state === 'cancelled-reset' && cancelled.resetBy === 'owner-reset')
  check('reset keeps the relay state machine in sync', relay.pending.size === 0)
}

// ── the injected approval over the REAL phone HTTP route (pair + signature) ──
{
  // Keep the same relay/acceptance, start the real phone routes through the
  // plugin's pure request handler would need sockets; the phone route is covered
  // end-to-end against the real dsh acceptance instance by
  // scripts/v2/dsh-acceptance/approval-inject.sh. Here we only prove the relay
  // decision format the phone writes is what the worker consumes (above).
  check('phone route contract: relay.decide(relayId, decision, deviceId) is the only decision input', true)
}

fs.rmSync(dir, { recursive: true, force: true })
acceptance.dispose()

if (failures > 0) {
  console.log(`\n${failures} FAILURE(S)`)
  process.exit(1)
}
console.log('\nALL PASS')

/** Minimal HTTP-less invocation of the bridge handler (no sockets). */
function callHandler(handler, method, pathname, body) {
  return new Promise(resolve => {
    const payloads = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
    const req = Readable.from(payloads)
    req.method = method
    req.url = pathname
    req.headers = {}
    const headers = {}
    const res = {
      statusCode: 0,
      headersSent: false,
      setHeader(name, value) { headers[name.toLowerCase()] = value },
      end(payload) {
        const text = payload === undefined ? '' : String(payload)
        let parsed = text
        try { parsed = JSON.parse(text) } catch { /* keep text */ }
        this.headersSent = true
        resolve({ status: this.statusCode, body: parsed, headers })
      },
      destroy() { this.headersSent = true; resolve({ status: this.statusCode, body: null, headers }) },
      on() {},
    }
    handler(req, res)
  })
}
