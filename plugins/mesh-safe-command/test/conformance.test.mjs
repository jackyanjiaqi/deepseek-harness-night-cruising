import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8') }

// Conformance regression guard: the design concepts (01–10) must remain wired
// into the implementation. If a concept is deleted, this test fails.
test('conformance: design concepts remain wired into code', () => {
  const host = read('index.js')
  const gates = read('src/gates.js')
  const store = read('src/store.js')
  const bindings = read('src/bindings.js')
  const drafts = read('src/drafts.js')
  const protocol = read('src/protocol.js')
  const client = read('client.js')

  // 01/06: ops + error codes
  assert.ok(protocol.includes('safe-command/session/invoke'))
  assert.ok(host.includes('OP.SESSION_INVOKE'))
  assert.ok(protocol.includes('against invoking safe-strategy'))
  assert.ok(protocol.includes('frequently invoke remote method'))
  // 03: storage + audit + drafts
  assert.ok(store.includes('audit.jsonl'))
  assert.ok(store.includes('rotateAudit'))
  assert.ok(drafts.includes('orphanFromSession'))
  assert.ok(host.includes('orphanFromSession'))
  // 04/05: client surfaces
  assert.ok(client.includes('settings.section'))
  assert.ok(client.includes('conversation.composer.dock'))
  assert.ok(client.includes('SessionEditor'))
  // 10: gates pipeline + policy
  assert.ok(gates.includes('allowDevices'))
  assert.ok(gates.includes('denyCommands'))
  assert.ok(gates.includes('untrust-domain'))
  // rev13: bound sessions ignore global enable
  assert.ok(gates.includes('!bound && state.enabled'))
  // rev19: functional kinds exempt from open set
  assert.ok(gates.includes('isFunctional'))
  assert.ok(host.includes('isFunctional'))
})