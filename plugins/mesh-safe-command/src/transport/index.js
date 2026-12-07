/**
 * Transport adapters (02 §4 / 08 §3). The plugin never touches mesh internals;
 * it depends on the narrow extension points the two mesh plugins expose:
 *   accountMesh          = { registerOps, call, peers, isTrusted }
 *   phoneMeshCommands    = { register(type, handler, devicePub) }
 * When neither is present the plugin degrades to local-only (remote ops are
 * never registered; remote calls would fail not-allowed anyway).
 */

export class NullAdapter {
  constructor() { this.name = 'null'; this.available = false }
  registerOps() { return () => {} }
  async call() { throw Object.assign(new Error('no mesh transport'), { code: 'peer-offline' }) }
  peers() { return [] }
  isTrusted() { return false }
}

export function selectAdapter(ctx) {
  const accountMesh = ctx.get?.('accountMesh')
  if (accountMesh?.registerOps) return new AccountMeshAdapter(accountMesh)
  const phone = ctx.get?.('phoneMeshCommands')
  if (phone?.register) return new PhoneAdapter(phone)
  return new NullAdapter()
}

export class AccountMeshAdapter {
  constructor(accountMesh) { this.name = 'account-mesh'; this.available = true; this.accountMesh = accountMesh }
  registerOps(op, handler) { return this.accountMesh.registerOps(op, handler) }
  call(peer, op, params, signal) { return this.accountMesh.call(peer, op, params, signal) }
  peers() { return this.accountMesh.peers?.() ?? [] }
  isTrusted(deviceId) { return this.accountMesh.isTrusted?.(deviceId) ?? false }
}

export class PhoneAdapter {
  constructor(phone) { this.name = 'phone'; this.available = true; this.phone = phone }
  registerOps(op, handler) {
    // phone mesh routes by inbound frame type; map op -> type 1:1.
    return this.phone.register(op, handler)
  }
  async call() { throw Object.assign(new Error('phone adapter is inbound-only in v1'), { code: 'peer-offline' }) }
  peers() { return [] }
  isTrusted() { return true }
}