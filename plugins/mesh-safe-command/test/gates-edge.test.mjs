import test from 'node:test'
import assert from 'node:assert/strict'

import { runGates } from '../src/gates.js'
import { defaultState } from '../src/state.js'
import { ERR, KIND } from '../src/protocol.js'

const base = () => {
  const state = defaultState()
  state.enabled = true
  state.remoteSelected = ['c1']
  return state
}
const peer = { deviceId: 'd1', trusted: true }
const response = { id: 'c1', command: KIND.RESPONSE, hasTextOutput: true }

test('gates: device whitelist (P1)', () => {
  const state = base()
  state.policy.allowDevices = ['d2']
  const v = runGates({ state, binding: null, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: 1 })
  assert.equal(v.code, ERR.SAFE_STRATEGY)
  assert.equal(v.gate, 'device')
})

test('gates: kind whitelist (P2)', () => {
  const state = base()
  state.policy.allowKinds = [KIND.RESPONSE]
  const off = { id: 'c2', command: KIND.OFF_COMMAND, hasTextOutput: false }
  const v = runGates({ state, binding: null, command: off, kind: KIND.OFF_COMMAND, peer, messageId: { ok: true }, now: 1 })
  assert.equal(v.gate, 'kind')
})

test('gates: time window (P3)', () => {
  const state = base()
  // 2026-12-08 is a Tuesday (getDay()===2); window limited to Monday.
  state.policy.allowWindow = { days: [1] }
  const tuesday = new Date('2026-12-08T10:00:00').getTime()
  const v = runGates({ state, binding: null, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: tuesday })
  assert.equal(v.gate, 'window')
  const monday = new Date('2026-12-07T10:00:00').getTime()
  assert.equal(runGates({ state, binding: null, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: monday }).ok, true)
})

test('gates: daily caps (P5/P6)', () => {
  const state = base()
  state.policy.perPeerDailyCap = 1
  let v = runGates({ state, binding: null, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: 1, dailyCount: 1 })
  assert.equal(v.gate, 'cap')
  v = runGates({ state, binding: null, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: 1, dailyCount: 0, perCommandCount: 50 })
  assert.equal(v.gate, 'cap')
})

test('gates: active remote lock blocks (gate 7)', () => {
  const state = base()
  state.locks.s1 = { sessionId: 's1', until: Date.now() + 1000, byDevice: 'd1', at: Date.now() }
  const v = runGates({ state, binding: null, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: Date.now(), sessionId: 's1' })
  assert.equal(v.gate, 'lock')
})

test('gates: untrust same-domain (P12)', () => {
  const state = base()
  state.policy.allowKinds = [KIND.UNTRUST]
  state.remoteSelected = []
  const untrust = { id: 'c3', command: KIND.UNTRUST, hasTextOutput: false }
  const cross = runGates({ state, binding: null, command: untrust, kind: KIND.UNTRUST, peer: { deviceId: 'd1', trusted: true, accountDomain: 'domA' }, messageId: { ok: true }, now: 1, accountid: 'domB' })
  assert.equal(cross.gate, 'untrust-domain')
  const same = runGates({ state, binding: null, command: untrust, kind: KIND.UNTRUST, peer: { deviceId: 'd1', trusted: true, accountDomain: 'domA' }, messageId: { ok: true }, now: 1, accountid: 'domA' })
  assert.equal(same.ok, true)
})
test('gates: empty open set exposes nothing (bound and unbound)', () => {
  const state = base()
  state.remoteSelected = []
  const v1 = runGates({ state, binding: null, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: 1 })
  assert.equal(v1.gate, 'expose')
  const binding = { sessionId: 's1', sessionEnabled: true, sessionEnabledFollowsGlobal: false, sessionSelected: [], disable: 'inherit' }
  const v2 = runGates({ state, binding, command: response, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: 1 })
  assert.equal(v2.gate, 'expose')
})
