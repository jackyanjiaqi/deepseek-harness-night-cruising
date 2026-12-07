/**
 * state.json model (03 §4) + security policy (10 §2 P1–P12).
 *
 * `enabled` is an ENABLE switch (rev11): on = externally enabled/effective,
 * off = not effective. Default off. `remoteSelected` is the GLOBAL open set
 * (rev10/A2); bound sessions carry their own sessionEnabled/sessionSelected
 * in bindings and are NOT gated by `enabled` (rev13).
 */
import { Store } from './store.js'

export function defaultState() {
  return {
    version: 1,
    enabled: false,
    enabledAt: null,
    remoteSelected: [],
    locks: {},
    offCommandCapWindowMs: 30 * 60 * 1000,
    offCommandCapCount: 1,
    offCommandMaxMs: 3 * 24 * 60 * 60 * 1000,
    policy: {
      allowDevices: null,
      allowKinds: ['response', 'off-command-for-a-while', 'mesh-grant-no-credit'],
      allowWindow: null,
      denyCommands: [],
      perPeerDailyCap: 200,
      perCommandPerPeerCap: 50,
      messageIdTtlMs: 300000,
      defaultExposeNewSessions: false,
      requireTrustedOnly: true,
      allowUntrustFromSameDomain: true,
    },
    throttle: {},
    offHistory: {},
  }
}

export class StateStore {
  constructor(store) {
    this.store = store
    this.cache = null
  }

  get() {
    if (this.cache) return this.cache
    const base = defaultState()
    const loaded = this.store.read('state', null)
    this.cache = mergeDeep(structuredClone(base), loaded ?? {})
    return this.cache
  }

  save(next) {
    this.cache = next
    this.store.write('state', next)
    return next
  }

  mutate(fn) {
    const next = structuredClone(this.get())
    const result = fn(next)
    this.save(next)
    return result
  }
}

function mergeDeep(base, patch) {
  if (patch == null || typeof patch !== 'object' || Array.isArray(patch)) return patch ?? base
  const out = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    out[key] = value && typeof value === 'object' && !Array.isArray(value)
      ? mergeDeep(base[key] ?? {}, value)
      : value
  }
  return out
}