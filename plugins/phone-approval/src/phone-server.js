/**
 * Phone-facing HTTP channel — a plugin-owned listener on a concrete LAN or
 * Tailscale address. It never touches the dsh webServer, its cookie/session
 * authentication, or the account-mesh data plane: every request after pairing
 * must carry a signature from the paired device key.
 *
 * Transport is deliberately plain HTTP + short poll: the phone needs no WebRTC
 * stack for the approval loop, and the channel can later be replaced (or
 * mirrored) by the v2 P2P link without changing the relay state machine.
 */
import http from 'node:http'
import os from 'node:os'
import { json, readJsonBody } from './util.js'

const MAX_BODY = 64 * 1024
const PROTOCOL = 1
/** Long-poll bounds: default 25s, hard cap 30s (the phone re-opens after 204). */
const DEFAULT_WAIT_MS = 25000
const MAX_WAIT_MS = 30000
const MAX_WAITERS = 8

/** IPv4 Tailscale addresses live in the CGNAT range 100.64.0.0/10. */
function isTailscaleAddress(address) {
  if (!address.startsWith('100.')) return false
  const second = Number.parseInt(address.split('.')[1] ?? '', 10)
  return Number.isFinite(second) && second >= 64 && second <= 127
}

/**
 * Normalise a configured listener list. `phoneHosts` may be an array or a
 * comma/space separated string; one entry per listener. Wildcards are refused
 * (the channel never binds 0.0.0.0/::); loopback stays accepted for tests, the
 * shipping profile always lists concrete LAN/Tailscale IPv4 literals.
 * @param {unknown} configured
 * @returns {string[]}
 */
export function normalisePhoneHosts(configured) {
  const raw = Array.isArray(configured) ? configured : [configured]
  const hosts = []
  for (const entry of raw) {
    for (const part of String(entry ?? '').split(/[,\s]+/)) {
      const host = part.trim()
      if (host === '') continue
      if (host === '0.0.0.0' || host === '::' || host === '[::]') continue
      if (!hosts.includes(host)) hosts.push(host)
    }
  }
  return hosts
}

/**
 * Resolve the listeners the phone channel should bind. An explicit
 * `phoneHosts`/`phoneHost` config value wins (exactly those addresses); with no
 * config, prefer a Tailscale IPv4 and fall back to the first private
 * non-internal IPv4 — one address, the old single-host behaviour.
 * @param {string | string[] | undefined} configured
 * @returns {string[] | null} null when nothing usable exists (channel stays disabled)
 */
export function resolvePhoneHosts(configured) {
  const explicit = normalisePhoneHosts(configured)
  if (explicit.length > 0) return explicit
  const candidates = []
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family !== 'IPv4' || address.internal) continue
      if (address.address === '0.0.0.0') continue
      candidates.push(address.address)
    }
  }
  const automatic = candidates.find(isTailscaleAddress) ?? candidates[0] ?? null
  return automatic === null ? null : [automatic]
}

/**
 * Backward-compatible single-address helper: the first resolved listener.
 * @param {string | string[] | undefined} configured
 * @returns {string | null}
 */
export function resolvePhoneHost(configured) {
  return resolvePhoneHosts(configured)?.[0] ?? null
}

function sendError(res, status, code) { json(res, status, { error: code }) }

function setCors(res) {
  // The phone is a native client; a Tauri/Flutter WebView may send an Origin.
  // Authentication is the per-request signature, so a permissive CORS header
  // does not widen authority.
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
  res.setHeader('access-control-allow-headers', 'content-type, x-pa-device, x-pa-ts, x-pa-nonce, x-pa-sig')
  res.setHeader('access-control-max-age', '600')
  res.setHeader('access-control-expose-headers', 'x-pa-cursor, x-pa-wait')
}

/**
 * Start the phone channel.
 * @param {object} options
 * @param {import('./relay.js').Relay} options.relay
 * @param {import('./pairing.js').PairingStore} options.pairing
 * @param {object} [options.config]
 * @param {object} [options.log]
 * @param {string} [options.version]
 * @returns {{close: () => Promise<void>, address: () => {host: string, port: number} | null, disabled: boolean, reason?: string}}
 */
export function startPhoneServer({ relay, pairing, config = {}, log, version = '0.0.0' }) {
  const hosts = resolvePhoneHosts(config.phoneHosts ?? config.phoneHost)
  if (hosts === null) {
    log?.warn('phone channel disabled: no usable LAN/Tailscale IPv4 address (set config.phoneHosts)')
    return { close: async () => {}, address: () => null, addresses: () => [], disabled: true, reason: 'no-address' }
  }
  const port = Number.isInteger(config.phonePort) ? config.phonePort : 47920
  /** Bound listeners, primary first (each host binds the same port). */
  const addresses = []
  const makeServer = () => http.createServer((req, res) => {
    setCors(res)
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return }
    handle(req, res).catch(error => {
      const status = typeof error?.status === 'number' ? error.status : 500
      log?.warn(`phone channel request failed: ${error instanceof Error ? error.message : String(error)}`)
      if (!res.headersSent) json(res, status, { error: status === 500 ? 'internal' : 'bad-request' })
      else res.destroy()
    })
  })
  const servers = hosts.map(() => makeServer())

  // ── long-poll waiters (GET /pa/v1/wait) ────────────────────────────────────
  // One outstanding waiter per paired device, at most MAX_WAITERS globally. A
  // waiter holds no timer scan: Relay.subscribe wakes it on the next mutation.
  /** @type {Map<string, {deviceId: string, after: number, res: http.ServerResponse, timer: NodeJS.Timeout | null, done: boolean, onClose: (() => void) | null}>} */
  const waiters = new Map()
  /** Last state snapshot handed to a device: `{signature, after}`. */
  const delivered = new Map()
  let relayUnsubscribe = null

  /** Stable signature of what a phone would see: pending identity/state + ack cursor. */
  function waitSignature(state) {
    return JSON.stringify({
      pending: state.pending.map(entry => `${entry.relayId}:${entry.state}`),
      cursor: state.cursor,
    })
  }

  /** Whether a freshly read state contains something this device has not received. */
  function waitChanged(deviceId, after, state) {
    if (state.acks.length > 0) return true
    const last = delivered.get(deviceId)
    if (last === undefined) return true
    // A changed client cursor means the phone lost/rebuilt its snapshot: hand it
    // the full state once instead of hanging on a stale watermark.
    if (last.after !== after) return true
    return last.signature !== waitSignature(state)
  }

  function takeWaiter(waiter) {
    if (waiter.done === true) return false
    waiter.done = true
    if (waiter.timer !== null) {
      clearTimeout(waiter.timer)
      waiter.timer = null
    }
    if (waiters.get(waiter.deviceId) === waiter) waiters.delete(waiter.deviceId)
    if (waiter.onClose !== null) waiter.res.off?.('close', waiter.onClose)
    return true
  }

  function respondPhoneState(res, state) {
    return json(res, 200, { ok: true, ...state, serverTime: new Date().toISOString() })
  }

  function finishWait(waiter, kind, state) {
    if (takeWaiter(waiter) === false) return
    const res = waiter.res
    if (res.writableEnded === true || res.destroyed === true) return
    if (kind === 'revoked') return sendError(res, 401, 'revoked')
    if (kind === 'aborted') return
    if (kind === 'event') {
      delivered.set(waiter.deviceId, { signature: waitSignature(state), after: waiter.after })
      return respondPhoneState(res, state)
    }
    // Timeout: re-check before answering 204 so an event that raced the timer is
    // still delivered instead of being lost until the next wait.
    const current = relay.phoneState(waiter.after)
    if (waitChanged(waiter.deviceId, waiter.after, current)) {
      delivered.set(waiter.deviceId, { signature: waitSignature(current), after: waiter.after })
      return respondPhoneState(res, current)
    }
    res.statusCode = 204
    res.setHeader('x-pa-cursor', String(current.cursor))
    res.setHeader('x-pa-wait', 'timeout')
    res.end()
  }

  function wakeWaiters() {
    for (const waiter of [...waiters.values()]) {
      if (waiter.done === true) continue
      const state = relay.phoneState(waiter.after)
      if (waitChanged(waiter.deviceId, waiter.after, state)) finishWait(waiter, 'event', state)
    }
  }

  function startWait(res, { deviceId, after, timeoutMs }) {
    if (waiters.has(deviceId) === true) return sendError(res, 429, 'wait-in-flight')
    if (waiters.size >= MAX_WAITERS) return sendError(res, 429, 'wait-capacity')
    const state = relay.phoneState(after)
    if (waitChanged(deviceId, after, state)) {
      delivered.set(deviceId, { signature: waitSignature(state), after })
      return respondPhoneState(res, state)
    }
    /** @type {{deviceId: string, after: number, res: http.ServerResponse, timer: NodeJS.Timeout | null, done: boolean, onClose: (() => void) | null}} */
    const waiter = { deviceId, after, res, timer: null, done: false, onClose: null }
    waiter.onClose = () => finishWait(waiter, 'aborted')
    waiters.set(deviceId, waiter)
    res.on('close', waiter.onClose)
    waiter.timer = setTimeout(() => finishWait(waiter, 'timeout'), timeoutMs)
    waiter.timer.unref?.()
    log?.info(`phone wait pending device=${deviceId} after=${after} timeoutMs=${String(timeoutMs)}`)
  }

  /** Cancel this device's outstanding wait (revoke/unpair): the phone sees 401 revoked. */
  function cancelWaiters(deviceId, payload = { status: 401, error: 'revoked' }) {
    const waiter = waiters.get(deviceId)
    if (waiter === undefined) return false
    if (payload.status === 401) { finishWait(waiter, 'revoked'); return true }
    takeWaiter(waiter)
    if (waiter.res.writableEnded !== true && waiter.res.destroyed !== true) {
      sendError(waiter.res, payload.status ?? 401, payload.error ?? 'revoked')
    }
    return true
  }

  if (typeof relay.subscribe === 'function') relayUnsubscribe = relay.subscribe(wakeWaiters)

  /**
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   */
  async function handle(req, res) {
    // The request authority is irrelevant to routing; fall back to the primary
    // listener when a raw client omits Host.
    const authority = typeof req.headers.host === 'string' && req.headers.host !== '' ? req.headers.host : `${hosts[0]}:${String(port)}`
    const url = new URL(req.url ?? '/', `http://${authority}`)
    const route = url.pathname

    if (route === '/pa/v1/health' && req.method === 'GET') {
      return json(res, 200, {
        ok: true,
        protocol: PROTOCOL,
        name: 'dsh-phone-approval',
        version,
        serverTime: new Date().toISOString(),
        addresses: addresses.map(entry => `http://${entry.host}:${String(entry.port)}`),
        capabilities: { wait: true, maxWaitMs: MAX_WAIT_MS, defaultWaitMs: DEFAULT_WAIT_MS },
      })
    }
    if (route === '/pa/v1/pair/info' && req.method === 'GET') {
      return json(res, 200, {
        pairRequired: true,
        protocol: PROTOCOL,
        auth: 'ed25519',
        name: 'dsh-phone-approval',
        version,
      })
    }
    if (route === '/pa/v1/pair' && req.method === 'POST') {
      const body = await readJsonBody(req, MAX_BODY)
      const result = pairing.pair(body)
      if (!result.ok) return sendError(res, 401, result.code)
      return json(res, 200, {
        ok: true,
        deviceId: result.deviceId,
        protocol: PROTOCOL,
        server: { name: 'dsh-phone-approval', version, serverTime: new Date().toISOString() },
      })
    }

    // Everything below is signed by the paired device key. Read the body once:
    // it is both the signed bytes and (for POST routes) the JSON payload.
    const rawBody = req.method === 'GET' || req.method === 'HEAD' ? '' : await readRawBody(req)
    const auth = pairing.verifyRequest({
      method: req.method ?? 'GET',
      pathWithQuery: req.url ?? '/',
      ts: req.headers['x-pa-ts'],
      nonce: req.headers['x-pa-nonce'],
      body: rawBody,
      deviceId: req.headers['x-pa-device'],
      signature: req.headers['x-pa-sig'],
    })
    if (!auth.ok) return sendError(res, 401, auth.code)

    if (route === '/pa/v1/ping' && req.method === 'GET') {
      return json(res, 200, { ok: true, serverTime: new Date().toISOString() })
    }
    if (route === '/pa/v1/state' && req.method === 'GET') {
      const after = Number.parseInt(url.searchParams.get('after') ?? '0', 10)
      const state = relay.phoneState(Number.isFinite(after) ? after : 0)
      // The phone consumed this snapshot; a following wait with the same cursor
      // hangs instead of echoing the same pending list back (avoids busy loops).
      delivered.set(auth.deviceId, { signature: waitSignature(state), after: Number.isFinite(after) ? after : 0 })
      return respondPhoneState(res, state)
    }
    if (route === '/pa/v1/wait' && req.method === 'GET') {
      const after = parseWaitInteger(url.searchParams.get('after'), 0)
      if (after === null) return sendError(res, 400, 'bad-request')
      const timeoutMs = parseWaitInteger(url.searchParams.get('timeoutMs'), DEFAULT_WAIT_MS)
      if (timeoutMs === null || timeoutMs < 1 || timeoutMs > MAX_WAIT_MS) return sendError(res, 400, 'bad-request')
      return startWait(res, { deviceId: auth.deviceId, after, timeoutMs })
    }
    if (route === '/pa/v1/decision' && req.method === 'POST') {
      let body
      try { body = rawBody === '' ? {} : JSON.parse(rawBody) } catch { return sendError(res, 400, 'bad-json') }
      const result = relay.decide(body?.relayId, body?.decision, auth.deviceId)
      if (result.result === 'bad-request') return json(res, 400, { ok: false, error: 'bad-request' })
      log?.info(`phone decision ${String(body?.relayId)} -> ${result.result} device=${auth.deviceId}`)
      return json(res, 200, { ok: true, result: result.result })
    }
    return sendError(res, 404, 'not-found')
  }

  /** Parse a non-negative decimal query integer, or null when malformed. */
  function parseWaitInteger(raw, fallback) {
    if (raw === null) return fallback
    if (!/^\d+$/.test(raw)) return null
    const value = Number(raw)
    return Number.isSafeInteger(value) ? value : null
  }

  /** Read the raw request body once for signature verification. */
  async function readRawBody(req) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_BODY) throw Object.assign(new Error('request body is too large'), { status: 413 })
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8')
  }

  /** Bind every configured address on the same port (shared relay/pairing). */
  async function start() {
    try {
      const bound = await Promise.all(servers.map((server, index) => new Promise((resolve, reject) => {
        const host = hosts[index]
        const onError = error => reject(Object.assign(new Error(`${host}:${String(port)}: ${error instanceof Error ? error.message : String(error)}`), { host }))
        server.once('error', onError)
        server.listen(port, host, () => {
          server.off('error', onError)
          const info = server.address()
          resolve(typeof info === 'object' && info !== null ? { host, port: info.port } : { host, port })
        })
      })))
      addresses.push(...bound)
      for (const entry of bound) log?.info(`phone channel listening on http://${entry.host}:${String(entry.port)} (pairing required)`)
      return { disabled: false }
    } catch (error) {
      log?.warn(`phone channel bind failed on ${error?.host ?? hosts.join(',')}:${String(port)}: ${error instanceof Error ? error.message : String(error)}`)
      await Promise.all(servers.map(server => new Promise(resolve => (server.listening ? server.close(resolve) : resolve()))))
      addresses.length = 0
      return { disabled: true, reason: 'bind-failed' }
    }
  }

  return {
    disabled: false,
    start,
    /** Primary listener (kept for the bridge/state compatibility contract). */
    address: () => addresses[0] ?? null,
    /** Every listener, so callers can show LAN + Tailscale dial addresses. */
    addresses: () => addresses.map(entry => ({ ...entry })),
    /** Cancel one device's outstanding long-poll (bridge revoke). */
    cancelWaiters,
    /** Outstanding long-poll count (tests/observability). */
    waiterCount: () => waiters.size,
    close: () => new Promise(resolve => {
      for (const waiter of [...waiters.values()]) finishWait(waiter, 'aborted')
      if (relayUnsubscribe !== null) {
        relayUnsubscribe()
        relayUnsubscribe = null
      }
      let pending = servers.length
      if (pending === 0) { resolve(); return }
      for (const server of servers) {
        if (!server.listening) { pending -= 1; if (pending === 0) resolve(); continue }
        server.close(() => {
          pending -= 1
          if (pending === 0) resolve()
        })
      }
    }),
  }
}
