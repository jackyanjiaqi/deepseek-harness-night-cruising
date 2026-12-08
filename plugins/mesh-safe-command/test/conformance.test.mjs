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
test('conformance: doc rules stay wired (single switch, qr shape, tabs, follow)', () => {
  const client = read('client.js')
  const idx = read('index.js')
  const gates = read('src/gates.js')
  // 单一会话开关：UI 不再有 force-off 开关（仅服务端遗留字段）
  const forceOffUi = /force-off/.test(client.split('SessionEditor')[1] ?? '')
  if (forceOffUi) throw new Error('force-off UI leaked back into SessionEditor')
  // 快捷回复结构 {id,title,content}：编辑态卡片提交时补全 id/title/content
  if (!/content: qrEdit\.text\.trim\(\)/.test(client)) throw new Error('quick reply commit must send {id,title,content}')
  if (!client.includes("title: qrEdit.title.trim()")) throw new Error('quick reply commit must send a trimmed title')
  // 设置 tabs 用 DSH SegmentedTabs 原语
  if (!client.includes('SegmentedTabs')) throw new Error('settings must use SegmentedTabs')
  // 跟随：有效开关（会话未手动=跟随全局）
  if (!idx.includes('effSessionEnabled')) throw new Error('index must use effective session enable')
  if (!gates.includes('sessionEnabledFollowsGlobal')) throw new Error('gates must respect follow-global flag')
  // 新增项默认跟随有效开关
  if (!idx.includes('remoteSelected = [...new Set([...(st.remoteSelected ?? []), record.id])')) throw new Error('new command default-follow missing')
})
