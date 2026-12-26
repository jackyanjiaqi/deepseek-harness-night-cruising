/** Session source seam smoke test: merge, metadata, and per-source dispatch. */
import assert from 'node:assert/strict'
import { DataPlane } from '../src/data.js'
import { SessionSourceRegistry } from '../src/session-sources.js'

const calls = []
const dshSnapshot = { session: { id: 'session-dsh', cwd: '/work', createdAt: 1 }, events: [] }
const ctx = {
  get(name) {
    if (name !== 'sessionQuery') return undefined
    return {
      listSessions: async () => [{ header: { id: 'session-dsh', cwd: '/work', createdAt: 2 }, live: false, persisted: true }],
      readTitleSnapshots: async () => [{ status: 'fulfilled', sessionId: 'session-dsh', value: { title: { title: 'DSH session' } } }],
      readSession: async () => dshSnapshot,
    }
  },
}
const registry = new SessionSourceRegistry()
assert.throws(() => registry.register({ id: 'dsh' }), /invalid session source id/)
const source = {
  id: 'codex',
  label: 'codex',
  list: async () => ({ sessions: [{ id: 'codex:t1', title: 'Codex session', cwd: '/work', createdAt: 3, source: 'codex' }] }),
  events: async (sessionId, input) => { calls.push(['events', sessionId, input]); return { session: { id: sessionId }, fromSeq: input.fromSeq, nextSeq: 1, hasMore: false, itemCount: 0, totalBytes: 0, pageBytes: 0, items: [] } },
  index: async (sessionId) => { calls.push(['index', sessionId]); return { session: { id: sessionId }, totalItems: 0, totalBytes: 0, items: [] } },
}
registry.register(source)
const plane = new DataPlane(ctx, {}, { warn() {} }, registry)
const list = await plane.listSessions({ limit: 10 })
assert.equal(list.sessions.length, 2)
assert.deepEqual(list.sessions.map(session => [session.id, session.source]), [['codex:t1', 'codex'], ['session-dsh', 'dsh']])
assert.deepEqual(list.sources.map(item => item.id), ['dsh', 'codex'])
assert.equal(list.sessions[1].title, 'DSH session')
await plane.sessionEvents({ sessionId: 'codex:t1', fromSeq: 0, limit: 100 })
await plane.sessionIndex({ sessionId: 'codex:t1' })
assert.deepEqual(calls, [['events', 'codex:t1', { fromSeq: 0, limit: 100 }], ['index', 'codex:t1']])
const catalog = await plane.sessionCatalog()
assert.deepEqual(catalog.sources.map(item => item.id), ['dsh', 'codex'])
console.log('PASS session source merge and dispatch')
