/**
 * Generic read-only session source registry for phone-subaccount-mesh.
 * Mirrors account-mesh's source seam so the same sibling source plugin can
 * expose Codex sessions over subaccount devices without importing internals.
 */
export class SessionSourceRegistry {
  constructor() { this.sources = new Map() }
  register(source) {
    if (!source || typeof source !== 'object') throw Error('session source must be an object')
    const id = String(source.id ?? '')
    if (!/^[a-z][a-z0-9-]*$/.test(id) || id === 'dsh') throw Error('invalid session source id: ' + id)
    for (const method of ['list', 'events', 'index']) {
      if (typeof source[method] !== 'function') throw Error('session source ' + id + ' requires ' + method + '()')
    }
    this.sources.set(id, source)
    return () => { if (this.sources.get(id) === source) this.sources.delete(id) }
  }
  get(id) { return this.sources.get(id) }
  all() { return [...this.sources.values()] }
  list() {
    return [...this.sources.values()].map(source => ({
      id: source.id,
      label: source.label ?? source.id,
      ...(source.color ? { color: source.color } : {}),
      ...(source.meta && typeof source.meta === 'object' ? source.meta : {}),
    }))
  }
  resolve(sessionId) {
    const text = String(sessionId ?? '')
    const colon = text.indexOf(':')
    if (colon <= 0) return undefined
    const source = this.sources.get(text.slice(0, colon))
    if (!source) return undefined
    if (typeof source.owns === 'function' && !source.owns(text)) return undefined
    return source
  }
}
