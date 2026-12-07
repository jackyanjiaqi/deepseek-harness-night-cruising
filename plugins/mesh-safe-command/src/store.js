/**
 * Storage for dsh-mesh-safe-command.
 *
 * Confidential stores (commands / bindings / drafts / state) live under
 * dataDir with 0700 dir + 0600 files, outside the session workspace so the
 * DSH file sandbox confines sandboxed agents away from them (10 §8 D3).
 *
 * Optional encryption-at-rest (10 §8 D2): when `encryptAtRest` and a key is
 * available from the injected keyProvider, confidential payloads are sealed
 * with AES-256-GCM; the key never touches disk. audit.jsonl stays plaintext
 * (must stay greppable) but only ever holds ids / hashes / masks.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import zlib from 'node:zlib'

export const CONFIDENTIAL = new Set(['commands', 'bindings', 'drafts', 'state'])

export function defaultDataDir() {
  return process.env.DSH_HOME
    ? path.join(process.env.DSH_HOME, 'mesh-safe-command')
    : path.join(os.homedir(), '.dsh', 'mesh-safe-command')
}

/** Best-effort OS-keychain key lookup; returns null when unavailable. */
export function makeKeychainKeyProvider(service = 'dsh-mesh-safe-command') {
  let cached = null
  let tried = false
  return {
    getKey() {
      if (tried) return cached
      tried = true
      if (process.platform !== 'darwin') return null
      try {
        const out = execFileSync('security', ['find-generic-password', '-s', service, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        const raw = out.trim()
        cached = raw ? Buffer.from(raw, 'base64url') : null
        if (!cached) {
          const key = crypto.randomBytes(32)
          execFileSync('security', ['add-generic-password', '-s', service, '-w', key.toString('base64url'), '-U'], { stdio: 'ignore' })
          cached = key
        }
        return cached
      } catch {
        return null
      }
    },
  }
}

export class Store {
  constructor({ dataDir, log, keyProvider = null, encryptAtRest = true, auditMaxLines = 5000, auditRotations = 4 }) {
    this.dataDir = dataDir || defaultDataDir()
    this.log = log
    this.keyProvider = keyProvider
    this.encryptAtRest = encryptAtRest !== false
    this.auditMaxLines = auditMaxLines
    this.auditRotations = auditRotations
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 })
    try { fs.chmodSync(this.dataDir, 0o700) } catch { /* best effort */ }
  }

  file(name) { return path.join(this.dataDir, `${name}.json`) }
  auditFile() { return path.join(this.dataDir, 'audit.jsonl') }

  #key() {
    if (!this.encryptAtRest || !CONFIDENTIAL.has(this._name)) return null
    return this.keyProvider?.getKey?.() ?? null
  }

  #seal(plaintext) {
    const key = this.#key()
    if (!key) return { enc: 0, body: plaintext }
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
    const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    return { enc: 1, iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), body: body.toString('base64url') }
  }

  #open(envelope) {
    if (!envelope || envelope.enc !== 1) return envelope?.body ?? null
    const key = this.keyProvider?.getKey?.()
    if (!key) return null
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(envelope.body, 'base64url')), decipher.final()]).toString('utf8')
  }

  read(name, fallback) {
    const file = this.file(name)
    this._name = name
    if (!fs.existsSync(file)) return structuredClone(fallback)
    try {
      const raw = fs.readFileSync(file, 'utf8')
      const envelope = JSON.parse(raw)
      const text = this.#open(envelope)
      if (text == null) { this.log?.warn?.(`store: cannot decrypt ${name} (key unavailable); treating as empty`); return structuredClone(fallback) }
      return JSON.parse(text)
    } catch (error) {
      this.log?.warn?.(`store: read ${name} failed: ${error.message}`)
      return structuredClone(fallback)
    }
  }

  write(name, value) {
    const file = this.file(name)
    this._name = name
    const envelope = this.#seal(JSON.stringify(value))
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(envelope), { mode: 0o600 })
    fs.renameSync(tmp, file)
    try { fs.chmodSync(file, 0o600) } catch { /* best effort */ }
  }

  appendAudit(entry) {
    const line = JSON.stringify(entry)
    fs.appendFileSync(this.auditFile(), line + '\n', { mode: 0o600 })
    // 03 §6: rotate + compress when the audit exceeds the line cap.
    try {
      const count = fs.readFileSync(this.auditFile(), 'utf8').split('\n').filter(Boolean).length
      if (count > this.auditMaxLines) this.rotateAudit()
    } catch { /* rotation is best-effort */ }
  }

  /** Compress audit.jsonl into audit.jsonl.1.gz, shifting older gz, cap at auditRotations. */
  rotateAudit() {
    const file = this.auditFile()
    if (!fs.existsSync(file)) return
    const oldest = `${file}.${this.auditRotations}.gz`
    if (fs.existsSync(oldest)) fs.unlinkSync(oldest)
    for (let i = this.auditRotations - 1; i >= 1; i--) {
      const from = `${file}.${i}.gz`
      if (fs.existsSync(from)) fs.renameSync(from, `${file}.${i + 1}.gz`)
    }
    const raw = fs.readFileSync(file)
    fs.writeFileSync(`${file}.1.gz`, zlib.gzipSync(raw), { mode: 0o600 })
    fs.writeFileSync(file, '', { mode: 0o600 })
  }

  readAudit({ limit = 200 } = {}) {
    const file = this.auditFile()
    if (!fs.existsSync(file)) return []
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
    return lines.slice(-limit).map(line => { try { return JSON.parse(line) } catch { return null } }).filter(Boolean)
  }
}