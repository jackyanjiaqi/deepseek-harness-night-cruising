/**
 * Session bindings (bindings.json). 03 §3.
 *
 * A binding exists only for sessions that entered session-level editing
 * (the session tag cannot be created manually). On FIRST bind the session
 * copies the global option list + global selected state and its enable switch
 * follows global (rev12); afterwards sessionEnabled/sessionSelected are
 * independent of the global switch (rev11/rev13).
 */

function newBinding(sessionId, { globalEnabled = false, globalSelected = [] } = {}) {
  return {
    sessionId,
    sessionEnabled: globalEnabled,   // first bind follows global (rev12)
    sessionEnabledFollowsGlobal: true,  // until manually set, tracks global
    sessionSelected: [...globalSelected], // copy global selected (rev16)
    quickReplies: [],
    disable: 'inherit',              // 'inherit' | 'force-off' (remote-only)
    customized: false,
    updatedAt: new Date().toISOString(),
  }
}

export class Bindings {
  constructor(store) { this.store = store }

  #load() { return this.store.read('bindings', { version: 1, bySession: {} }) }
  #save(data) { this.store.write('bindings', data) }

  all() { return Object.values(this.#load().bySession) }
  isBound(sessionId) { return Boolean(this.#load().bySession[sessionId]) }

  get(sessionId) { return this.#load().bySession[sessionId] ?? null }

  /** Create the binding on first entry into session-level editing. */
  ensureFirstBind(sessionId, opts) {
    const data = this.#load()
    if (data.bySession[sessionId]) return data.bySession[sessionId]
    const binding = newBinding(sessionId, opts)
    data.bySession[sessionId] = binding
    this.#save(data)
    return binding
  }

  set(sessionId, patch) {
    const data = this.#load()
    const existing = data.bySession[sessionId] ?? newBinding(sessionId)
    const next = { ...existing, ...patch, sessionId, customized: patch.customized ?? true, updatedAt: new Date().toISOString() }
    if (patch.sessionEnabled !== undefined) next.sessionEnabledFollowsGlobal = false
    data.bySession[sessionId] = next
    this.#save(data)
    return next
  }

  /** Remove the binding; returns it so callers can migrate its content to drafts. */
  delete(sessionId) {
    const data = this.#load()
    const binding = data.bySession[sessionId] ?? null
    if (binding) { delete data.bySession[sessionId]; this.#save(data) }
    return binding
  }

  /** Remote gate for a bound session (rev13): binding state, not global. */
  remoteEnabled(binding) {
    if (!binding) return false
    return binding.sessionEnabled === true && binding.disable !== 'force-off'
  }

  /** Open set for a session: bound → sessionSelected; unbound → caller supplies global. */
  openSet(binding) {
    if (!binding) return null
    return binding.sessionSelected ?? []
  }
}