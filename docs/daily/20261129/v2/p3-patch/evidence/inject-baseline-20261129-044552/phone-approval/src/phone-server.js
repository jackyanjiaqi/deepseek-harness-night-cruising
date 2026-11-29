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

/** IPv4 Tailscale addresses live in the CGNAT range 100.64.0.0/10. */
function isTailscaleAddress(address) {
  if (!address.startsWith('100.')) return false
  const second = Number.parseInt(address.split('.')[1] ?? '', 10)
  return Number.isFinite(second) && second >= 64 && second <= 127
}

/**
 * Pick the address the phone should dial: an explicit config value wins, else a
 * Tailscale IPv4, else the first private non-internal IPv4. Returns null when
 * no usable address exists (then the channel stays disabled, never wildcard).
 * @param {string | undefined} configured
 * @returns {string | null}
 */
export function resolvePhoneHost(configured) {
  if (typeof configured === 'string' && configured.trim() !== '') return configured.trim()
  const candidates = []
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family !== 'IPv4' || address.internal) continue
      candidates.push(address.address)
    }
  }
  return candidates.find(isTailscaleAddress) ?? candidates[0] ?? null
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
  const host = resolvePhoneHost(config.phoneHost)
  if (host === null) {
    log?.warn('phone channel disabled: no usable LAN/Tailscale IPv4 address (set config.phoneHost)')
    return { close: async () => {}, address: () => null, disabled: true, reason: 'no-address' }
  }
  const port = Number.isInteger(config.phonePort) ? config.phonePort : 47920
  let address = null

  const server = http.createServer((req, res) => {
    setCors(res)
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return }
    handle(req, res).catch(error => {
      const status = typeof error?.status === 'number' ? error.status : 500
      log?.warn(`phone channel request failed: ${error instanceof Error ? error.message : String(error)}`)
      if (!res.headersSent) json(res, status, { error: status === 500 ? 'internal' : 'bad-request' })
      else res.destroy()
    })
  })

  /**
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   */
  async function handle(req, res) {
    const url = new URL(req.url ?? '/', `http://${host}`)
    const route = url.pathname

    if (route === '/pa/v1/health' && req.method === 'GET') {
      return json(res, 200, {
        ok: true,
        protocol: PROTOCOL,
        name: 'dsh-phone-approval',
        version,
        serverTime: new Date().toISOString(),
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
      return json(res, 200, { ok: true, ...state, serverTime: new Date().toISOString() })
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

  /** Expose the bound address for logs, the bridge snapshot and tests. */
  function start() {
    return new Promise(resolve => {
      const onError = error => {
        log?.warn(`phone channel bind failed on ${host}:${String(port)}: ${error instanceof Error ? error.message : String(error)}`)
        resolve({ disabled: true, reason: 'bind-failed' })
      }
      server.once('error', onError)
      server.listen(port, host, () => {
        server.off('error', onError)
        const info = server.address()
        address = typeof info === 'object' && info !== null ? { host, port: info.port } : null
        log?.info(`phone channel listening on http://${host}:${String(address?.port ?? port)} (pairing required)`)
        resolve({ disabled: false })
      })
    })
  }

  return {
    disabled: false,
    start,
    address: () => address,
    close: () => new Promise(resolve => {
      if (!server.listening) { resolve(); return }
      server.close(() => { resolve() })
    }),
  }
}
