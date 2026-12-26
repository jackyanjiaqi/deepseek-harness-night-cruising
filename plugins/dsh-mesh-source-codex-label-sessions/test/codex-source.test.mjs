import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createCodexSessionSource } from '../src/codex-source.js'
import { apply } from '../index.js'

function metaLine(id, extra = {}) {
  return JSON.stringify({
    timestamp: '2026-12-01T00:00:00.000Z',
    ordinal: 0,
    type: 'session_meta',
    payload: { id, session_id: id, cwd: '/work/project', timestamp: '2026-12-01T00:00:00.000Z', thread_source: 'user', ...extra },
  })
}
function item(ordinal, payload) {
  return JSON.stringify({ timestamp: '2026-12-01T00:00:01.000Z', ordinal, type: 'response_item', payload })
}
async function writeRollout(root, name, lines) {
  const dir = path.join(root, 'sessions', '2026', '12', '01')
  await fsp.mkdir(dir, { recursive: true })
  await fsp.writeFile(path.join(dir, name), lines.join('\n') + '\n')
}

test('indexes active Codex sessions, subagent lineage, and ignores forks as children', async () => {
  const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'codex-source-'))
  try {
    await writeRollout(home, 'rollout-2026-12-01T00-00-00-main.jsonl', [
      metaLine('main'),
      item(1, { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'system instructions' }] }),
      item(2, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Fix the build' }] }),
      item(3, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done' }] }),
    ])
    await writeRollout(home, 'rollout-2026-12-01T00-00-01-sub.jsonl', [
      metaLine('sub', { thread_source: 'subagent', parent_thread_id: 'main', agent_nickname: 'Sartre' }),
      item(1, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Sub task' }] }),
    ])
    await writeRollout(home, 'rollout-2026-12-01T00-00-02-fork.jsonl', [
      metaLine('fork', { forked_from_id: 'main' }),
      item(1, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Forked task' }] }),
    ])
    const archived = path.join(home, 'archived_sessions', '2026', '12', '01')
    await fsp.mkdir(archived, { recursive: true })
    await fsp.writeFile(path.join(archived, 'rollout-2026-12-01T00-00-03-archived.jsonl'), metaLine('archived') + '\n')
    await fsp.writeFile(path.join(home, 'session_index.jsonl'), JSON.stringify({ id: 'main', thread_name: 'Catalog title', updated_at: '2026-12-01T00:00:00Z' }) + '\n')
    const source = createCodexSessionSource({ codexHome: home })
    const { sessions } = await source.list({})
    assert.deepEqual(sessions.map(session => session.threadId).sort(), ['fork', 'main', 'sub'])
    const main = sessions.find(session => session.threadId === 'main')
    assert.equal(main.title, 'Catalog title')
    assert.equal(main.source, 'codex')
    assert.equal(main.parentSessionId, null)
    const sub = sessions.find(session => session.threadId === 'sub')
    assert.equal(sub.parentSessionId, 'codex:main')
    assert.equal(sub.origin, 'subagent')
    const fork = sessions.find(session => session.threadId === 'fork')
    assert.equal(fork.parentSessionId, null)
    assert.equal(fork.origin, null)
    assert.equal(fork.title, 'Forked task')
    assert.equal(sessions.some(session => session.threadId === 'archived'), false)
    assert.equal(await source.cwd('codex:main'), '/work/project')
    assert.deepEqual(await source.fingerprint('codex:main'), { bytes: (await fsp.stat(path.join(home, 'sessions', '2026', '12', '01', 'rollout-2026-12-01T00-00-00-main.jsonl'))).size, mtimeMs: Math.floor((await fsp.stat(path.join(home, 'sessions', '2026', '12', '01', 'rollout-2026-12-01T00-00-00-main.jsonl'))).mtimeMs) })
  } finally {
    await fsp.rm(home, { recursive: true, force: true })
  }
})

test('projects Codex response items into virtual DSH events and export bytes', async () => {
  const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'codex-source-'))
  try {
    await writeRollout(home, 'rollout-2026-12-01T00-00-00-main.jsonl', [
      metaLine('main'),
      item(1, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Run the test' }] }),
      item(2, { type: 'reasoning', summary: [], content: null, encrypted_content: 'secret' }),
      item(3, { type: 'custom_tool_call', call_id: 'call-1', name: 'exec', input: 'await tools.bash({command:"npm test"})' }),
      item(4, { type: 'custom_tool_call_output', call_id: 'call-1', output: [{ type: 'input_text', text: 'ok' }] }),
      item(5, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Tests pass' }] }),
      JSON.stringify({ timestamp: '2026-12-01T00:00:02.000Z', ordinal: 6, type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: 'Run the test' }] } } }),
    ])
    const source = createCodexSessionSource({ codexHome: home })
    const page = await source.events('codex:main', { fromSeq: 0, limit: 100 })
    assert.deepEqual(page.items.map(item => item.role), ['user', 'tool-call', 'tool-result', 'assistant'])
    assert.equal(page.items[1].name, 'exec')
    assert.equal(page.items[2].text, 'ok')
    assert.equal(page.items[3].text, 'Tests pass')
    assert.equal(page.items.some(item => item.text?.includes('secret')), false)
    assert.equal(page.items.some(item => item.role === 'user' && item.text === 'Run the test'), true)
    assert.equal(page.items.filter(item => item.role === 'user').length, 1)
    const index = await source.index('codex:main')
    assert.equal(index.totalItems, 4)
    assert.equal(index.items.some(item => item.role === 'assistant' && item.text === 'Tests pass'), false)
    const bytes = await source.exportBytes('codex:main')
    const lines = bytes.toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line))
    assert.equal(lines[0].type, 'session')
    assert.equal(lines[0].id, 'codex:main')
    assert.deepEqual(lines.slice(1).map(event => event.seq), [0, 1, 2, 3])
    assert.deepEqual(lines.slice(1).map(event => event.type), ['user/message', 'tool/call', 'tool/result', 'assistant/message'])
  } finally {
    await fsp.rm(home, { recursive: true, force: true })
  }
})

test('apply registers the source on account-mesh and phone-subaccount-mesh', () => {
  const registered = []
  const disposers = []
  const ctx = {
    logger: { warn() {} },
    get(name) {
      if (name === 'accountMesh') return { registerSessionSource: source => { registered.push(['account', source]); return () => disposers.push('account') } }
      if (name === 'subaccountSessionSources') return { register: source => { registered.push(['phone', source]); return () => disposers.push('phone') } }
      return undefined
    },
    inject(_names, callback) {
      callback({ effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return () => {} } })
    },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return () => {} },
  }
  apply(ctx, { codexHome: '/tmp/codex-source-test' })
  assert.equal(registered.length, 2)
  assert.equal(registered[0][0], 'account')
  assert.equal(registered[1][0], 'phone')
  assert.equal(registered[0][1].id, 'codex')
  assert.equal(registered[0][1], registered[1][1])
  for (const dispose of disposers) if (typeof dispose === 'function') dispose()
  assert.ok(disposers.includes('account'))
  assert.ok(disposers.includes('phone'))
})
