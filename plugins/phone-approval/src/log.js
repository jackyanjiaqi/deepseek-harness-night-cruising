/**
 * Append-only plugin log in the plugin data directory. One line per event, no
 * approval content bodies: relay ids, tool names, device ids and outcomes only.
 */
import fs from 'node:fs'
import path from 'node:path'

const MAX_BYTES = 2 * 1024 * 1024

export function createLog({ dir, logger } = {}) {
  const file = dir === undefined ? undefined : path.join(dir, 'relay.log')
  let lines = 0
  const write = (level, message) => {
    const line = `${new Date().toISOString()} ${level} ${message}\n`
    if (file !== undefined) {
      try {
        const size = fs.existsSync(file) ? fs.statSync(file).size : 0
        if (size > MAX_BYTES) fs.truncateSync(file, 0)
        fs.appendFileSync(file, line, { mode: 0o600 })
        lines += 1
      } catch {
        // Logging must never break the approval path.
      }
    }
    if (logger !== undefined) {
      const target = level === 'error' ? logger.error : level === 'warn' ? logger.warn : logger.info
      target?.call(logger, `[phone-approval] ${message}`)
    }
  }
  return {
    info: message => write('info', message),
    warn: message => write('warn', message),
    error: message => write('error', message),
    get file() { return file },
    get lines() { return lines },
  }
}
