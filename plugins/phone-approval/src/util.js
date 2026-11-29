/** Small shared helpers: JSON responses, bounded body reads, ids and time. */
import { randomUUID } from 'node:crypto'

/** One process-wide monotonically increasing cursor source (no timers, no wall clock). */
export function createCursor() {
  let value = 0
  return {
    next() { value += 1; return value },
    get() { return value },
  }
}

export function nowIso() { return new Date().toISOString() }

export function json(res, status, body) {
  const payload = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(payload)
}

/** Bounded JSON body reader; never buffers an unbounded request. */
export async function readJsonBody(req, maxBytes) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw Object.assign(new Error('request body is too large'), { status: 413 })
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('request body must be JSON'), { status: 400 })
  }
}

export function newRelayId() { return `ra_${randomUUID()}` }

/** Collision-free opaque id for phone decisions and acknowledgements. */
export function newId(prefix) { return `${prefix}_${randomUUID()}` }

export function clampInt(value, min, max, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}
