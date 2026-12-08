/**
 * Verification: a cached (vault) session archive is reused ONLY while the peer's
 * artifact fingerprint is unchanged. When the peer gains new turns, the fetch
 * must re-pull instead of serving the stale copy.
 */
import assert from 'node:assert/strict'
import { TransferManager } from '../src/transfer.js'

const silent = { info() {}, warn() {}, error() {} }

// A minimal codec: the "archive" is `JLC1` + the raw JSONL, so decode is trivial.
const native = {
  encode(raw) { return Buffer.concat([Buffer.from('JLC1'), Buffer.from(raw)]) },
  async encodeAsync(raw) { return Buffer.concat([Buffer.from('JLC1'), Buffer.from(raw)]) },
  manifest(archive) { return JSON.stringify({ blocks: [] }) },
  decode(archive) { return archive.subarray(4) },
  decodePartial(archive) { return archive.subarray(4) },
}

const vaultStore = new Map()
const vault = {
  async get(key) { return vaultStore.get(key) ?? null },
  async put(key, value) { vaultStore.set(key, value) },
}

const line = (seq, text) => JSON.stringify({ type: 'user/message', seq, time: 1, data: { content: [{ type: 'text', text }] } })
const events = text => `${JSON.stringify({ type: 'session', version: 4, id: 's-1' })}\n${line(1, text)}\n`
let raw = events('12月7日第一条')

const tm = new TransferManager({
  ctx: { get: name => (name === 'sessionQuery' ? { readSession: async () => JSON.parse('{}') } : undefined) },
  config: {},
  log: silent,
  codec: { getPeerNative: () => native },
  vault,
})

let fingerprint = { bytes: 100, mtimeMs: 1000, live: false }
const calls = []
const call = async (peerId, op, params) => {
  calls.push(op)
  if (op === 'sessions/export/stat') return { ...fingerprint }
  if (op === 'sessions/export/prepare') {
    const archive = Buffer.concat([Buffer.from('JLC1'), Buffer.from(raw)])
    return { transferId: 't-' + Math.random(), manifest: { blocks: [] }, headerBase64: archive.toString('base64') }
  }
  throw new Error('unexpected op ' + op)
}

const base = { peerId: 'peer-b', sessionId: 's-1', priority: 'dialog', call }

// 1) first fetch pulls from the peer and stores the archive.
const first = await tm.fetch({ ...base })
assert.equal(first.items.length, 1)
assert.match(first.items[0].text ?? '', /12月7日/)
assert.equal(vaultStore.size, 1, 'archive stored in the vault')

// 2) same fingerprint: the cached archive is served (no prepare refetch).
calls.length = 0
const second = await tm.fetch({ ...base })
assert.equal(second.vaultHit, true, 'unchanged artifact reuses the cache')
assert.equal(calls.includes('sessions/export/prepare'), false, 'no re-pull while the artifact is unchanged')

// 3) the peer gains 12月8日 turns: the fingerprint changes and the cache is bypassed.
raw = events('12月8日新的一条') + line(2, '12月8日第二条') + '\n'
fingerprint = { bytes: 200, mtimeMs: 2000, live: false }
calls.length = 0
const third = await tm.fetch({ ...base })
assert.equal(calls.includes('sessions/export/prepare'), true, 'a changed artifact re-pulls from the peer')
assert.notEqual(third.vaultHit, true, 'the stale archive is not served')
const text = third.items.map(i => i.text ?? '').join('\n')
assert.match(text, /12月8日新的一条/, 'new turns are visible')
assert.match(text, /12月8日第二条/)
assert.equal(third.items.length, 2)

// 4) the refreshed archive is cached under the new fingerprint.
calls.length = 0
const fourth = await tm.fetch({ ...base })
assert.equal(fourth.vaultHit, true, 'the refreshed archive is cached again')
assert.equal(calls.includes('sessions/export/prepare'), false)

console.log('PASS stale remote session cache is invalidated when the peer artifact changes')
console.log('ALL PASS')
