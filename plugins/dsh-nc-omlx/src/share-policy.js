// Share policy is fail-closed on every plugin start: sharing is off and both
// allow sets are empty until a local owner explicitly enables/allows them.
// The persisted file only restores deniedPeers and the UI's lastState.
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

const strings = value => Array.isArray(value) ? value.filter(item => typeof item === 'string') : []
const fail = (status, code) => Object.assign(new Error(code), { status, code })
const pendingSaves = new Map()

export class SharePolicy {
  constructor({ config = {}, dataDir, onRevoke, onServiceRevoke, onSubIdRevoke }) {
    this.dataDir = dataDir
    this.file = path.join(dataDir, 'share.json')
    this.onRevoke = onRevoke
    this.onServiceRevoke = onServiceRevoke
    this.onSubIdRevoke = onSubIdRevoke
    this.loadError = null
    this.persistError = null
    // Safe defaults: every start requires explicit local-owner consent.
    this.enabled = false
    this.shareSubId = config.shareSubId ?? null
    this.allowedPeers = new Set()
    this.allowedSubIds = new Set()
    this.deniedPeers = new Set()
    this.lastState = {
      enabled: config.share === true,
      allowedPeers: strings(config.allowedPeers),
      allowedSubIds: strings(config.allowedSubIds),
    }
    if (existsSync(this.file)) {
      try {
        const saved = JSON.parse(readFileSync(this.file, 'utf8'))
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw Error('invalid share policy')
        if (typeof saved.shareSubId === 'string') this.shareSubId = saved.shareSubId
        this.deniedPeers = new Set(strings(saved.deniedPeers))
        // Display only; never auto-enable sharing or restore grants.
        this.lastState = {
          enabled: saved.enabled === true,
          allowedPeers: strings(saved.allowedPeers),
          allowedSubIds: strings(saved.allowedSubIds),
        }
      } catch {
        this.loadError = 'invalid-share-policy'
      }
    }
  }
  allows(peer) {
    if (!peer || typeof peer.peerId !== 'string') return false
    return this.enabled && !this.deniedPeers.has(peer.peerId) &&
      (this.allowedPeers.has(peer.peerId) || this.allowedSubIds.has(peer.subId))
  }
  async save(revocation) {
    const snapshot = {
      enabled: this.enabled, shareSubId: this.shareSubId,
      allowedPeers: [...this.allowedPeers], allowedSubIds: [...this.allowedSubIds],
      deniedPeers: [...this.deniedPeers],
    }
    // Reserve the file in mutation order, even when a revoke hook is still
    // running. A failed predecessor must not prevent a later save.
    const file = path.resolve(this.file)
    const saving = Promise.allSettled([pendingSaves.get(file), revocation]).then(([, revoked]) => {
      if (revoked.status === 'rejected') throw revoked.reason
      return this.#persist(snapshot)
    })
    pendingSaves.set(file, saving)
    try {
      await saving
    } finally {
      if (pendingSaves.get(file) === saving) pendingSaves.delete(file)
    }
  }
  async #persist(snapshot) {
    try {
      await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
      const temp = this.file + '.tmp'
      await writeFile(temp, JSON.stringify(snapshot), { mode: 0o600, flush: true })
      await rename(temp, this.file)
      this.persistError = null
      const { enabled, allowedPeers, allowedSubIds } = snapshot
      this.lastState = { enabled, allowedPeers, allowedSubIds }
    } catch (error) {
      this.persistError = error?.code ?? 'save-failed'
      throw error
    }
  }
  async setEnabled(value) {
    this.enabled = !!value
    // Revoke active streams before persisting; a failed save must not restore sharing.
    await this.save(this.enabled ? undefined : this.onServiceRevoke?.())
  }
  async allow(peerId) {
    if (typeof peerId !== 'string' || !peerId || peerId.length > 256) throw fail(400, 'invalid-peer')
    this.deniedPeers.delete(peerId)
    this.allowedPeers.add(peerId)
    await this.save()
  }
  async disallow(peerId) {
    if (typeof peerId !== 'string' || !peerId || peerId.length > 256) throw fail(400, 'invalid-peer')
    this.allowedPeers.delete(peerId)
    this.deniedPeers.add(peerId)
    // Denied peers override any allowedSubIds grant and active streams end first.
    await this.save(this.onRevoke?.(peerId))
  }
  async allowSubId(subId) {
    if (typeof subId !== 'string' || !subId || subId.length > 128) throw fail(400, 'invalid-subaccount')
    this.allowedSubIds.add(subId)
    await this.save()
  }
  async disallowSubId(subId) {
    if (typeof subId !== 'string' || !subId || subId.length > 128) throw fail(400, 'invalid-subaccount')
    this.allowedSubIds.delete(subId)
    // Removing a subaccount grant must abort its already-running streams
    // before persisting; a failed save still keeps this process revoked.
    await this.save(this.onSubIdRevoke?.(subId))
  }
  dispose() {
    this.onRevoke = null
    this.onServiceRevoke = null
    this.onSubIdRevoke = null
  }
}
