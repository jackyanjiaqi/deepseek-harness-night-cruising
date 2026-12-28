// Host half of dsh-mesh-omlx: selects a remote omlx service over the
// subaccount mesh, exposes its model metadata and runs a loopback-only
// Responses API bridge for local consumers (dsh-codex-cli, DSH itself).
import { ResponsesBridge } from './src/bridge.js'
import { fetchRemoteModels } from './src/models.js'

export const name = 'mesh-omlx'
export const inject = []

const problem = (status, code) => Object.assign(new Error(code), { status, code })
const json = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

export function sameOrigin(req) {
  const site = req.headers['sec-fetch-site']
  if (site && site !== 'same-origin' && site !== 'none') return false
  const origin = req.headers.origin
  if (!origin) return true
  const expected = (req.socket?.encrypted ? 'https://' : 'http://') + req.headers.host
  try { return new URL(origin).origin === expected } catch { return false }
}

export function localOwner(req, peer) {
  return peer?.principal?.kind === 'owner' &&
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress) &&
    req.method === 'POST' &&
    req.headers['content-type']?.split(';')[0].trim() === 'application/json' &&
    (!req.headers.origin || req.headers.origin === (req.socket?.encrypted ? 'https://' : 'http://') + req.headers.host) &&
    (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin')
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 16384) throw problem(413, 'request-too-large')
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  throw problem(400, 'invalid-json')
}

export function createRemoteOmlx({ getPhone, logger, bridgeFactory }) {
  let selected = null
  let models = []
  let bridge = null
  let starting = null
  let selectionVersion = 0
  let lastError = null
  const makeBridge = bridgeFactory ?? (options => new ResponsesBridge(options))
  const requirePhone = () => {
    const phone = getPhone()
    if (!phone) throw problem(503, 'mesh-offline')
    return phone
  }
  const status = () => ({
    selected: selected?.peerId ?? null,
    serviceId: selected?.serviceId ?? null,
    carrier: selected ? (getPhone()?.linkState?.(selected.peerId) ?? 'offline') : 'offline',
    modelCount: models.length,
    bridge: bridge ? { baseURL: bridge.baseURL, port: bridge.port } : null,
    error: lastError,
  })
  const stopBridge = async () => {
    const current = bridge
    const pending = starting
    bridge = null
    starting = null
    if (current) await current.stop()
    // A bridge still binding its port closes itself before rejecting its callers.
    if (pending) await pending.catch(() => {})
  }
  const clearSelection = () => {
    selectionVersion++
    selected = null
    models = []
    lastError = null
  }
  const select = async (peerId, serviceId = 'omlx') => {
    if (typeof peerId !== 'string' || !peerId || peerId.length > 256) throw problem(400, 'invalid-peer')
    if (typeof serviceId !== 'string' || !serviceId || serviceId.length > 64) throw problem(400, 'invalid-service')
    const phone = requirePhone()
    clearSelection()
    const version = selectionVersion
    const assertCurrent = () => {
      if (version !== selectionVersion) throw problem(409, 'selection-changed')
    }
    await stopBridge()
    try {
      assertCurrent()
      const services = await phone.describe(peerId)
      assertCurrent()
      if (!services.some(service => service.id === serviceId)) throw problem(404, 'service-unavailable')
      const list = await fetchRemoteModels(phone, peerId, serviceId)
      assertCurrent()
      selected = { peerId, serviceId }
      models = list
      // Start punching in the background; selection itself only needs the
      // relay-reachable describe/models paths and must not block on ICE.
      try { void Promise.resolve(phone.connect?.(peerId)).catch(() => {}) } catch {}
      return status()
    } catch (error) {
      if (version === selectionVersion) lastError = error.code ?? 'select-failed'
      throw error
    }
  }
  const refreshModels = async () => {
    const phone = requirePhone()
    if (!selected) throw problem(409, 'no-remote')
    const target = selected
    try {
      const next = await fetchRemoteModels(phone, target.peerId, target.serviceId)
      if (target !== selected) throw problem(409, 'selection-changed')
      models = next
      lastError = null
      return models
    } catch (error) {
      if (target !== selected) throw error
      // Revocation invalidates the selection. An upstream outage alone should
      // allow a refresh retry without interrupting unrelated model requests.
      const denied = [401, 403, 404].includes(error.status)
      if (denied) clearSelection()
      lastError = error.code ?? 'refresh-failed'
      if (denied) await stopBridge()
      throw error
    }
  }
  const ensureBridge = async () => {
    const phone = requirePhone()
    if (!selected) throw problem(409, 'no-remote')
    if (bridge) return bridge
    if (starting) return starting
    const next = makeBridge({ phone, peerId: selected.peerId, serviceId: selected.serviceId, logger })
    const pending = next.start().then(async () => {
      if (starting !== pending) {
        await next.stop()
        throw problem(409, 'bridge-stopped')
      }
      bridge = next
      return next
    }).finally(() => {
      if (starting === pending) starting = null
    })
    starting = pending
    return pending
  }
  const service = {
    status,
    select,
    models: () => models,
    bridge: async () => {
      const current = await ensureBridge()
      if (current !== bridge) throw problem(409, 'bridge-stopped')
      return { baseURL: current.baseURL, token: current.token, providerId: 'dsh_omlx', models }
    },
    refreshModels,
  }
  const stop = async () => {
    clearSelection()
    await stopBridge()
  }
  return { service, status, select, refreshModels, ensureBridge, stopBridge, stop, getBridge: () => bridge }
}

export function createMeshOmlxRoutes({ getPhone, remote }) {
  const state = async () => {
    const phone = getPhone()
    const peers = phone ? await phone.peers().catch(() => []) : []
    return {
      ok: true,
      ...remote.status(),
      models: remote.service.models(),
      peers: peers.map(peer => ({
        peerId: peer.peerId, subId: peer.subId,
        displayName: peer.displayName ?? peer.peerId, carrier: peer.carrier ?? 'peer-online',
      })),
    }
  }
  return async (req, res, peer) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (peer?.principal?.kind !== 'owner') return json(res, 403, { ok: false, code: 'owner-required' })
    if (!sameOrigin(req)) return json(res, 403, { ok: false, code: 'origin-rejected' })
    const url = new URL(req.url, 'http://localhost')
    const route = url.pathname.slice('/mesh-omlx'.length) || '/'
    if (req.method === 'GET') {
      if (route === '/api/state' || route === '/') return json(res, 200, await state())
      return json(res, 404, { ok: false, code: 'unknown-route' })
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, code: 'method-not-allowed' })
    if (!localOwner(req, peer)) return json(res, 403, { ok: false, code: 'local-owner-required' })
    try {
      const body = await readJson(req)
      if (route === '/api/connect') {
        const phone = getPhone()
        if (!phone) return json(res, 503, { ok: false, code: 'mesh-offline' })
        if (typeof body.peerId !== 'string' || !body.peerId) return json(res, 400, { ok: false, code: 'invalid-peer' })
        const controller = new AbortController()
        const onClose = () => { if (!res.writableEnded) controller.abort() }
        res.on('close', onClose)
        try {
          const result = await phone.connect(body.peerId, { signal: controller.signal })
          return json(res, 200, { ok: true, transport: result.transport, state: await state() })
        } finally { res.off('close', onClose) }
      }
      if (route === '/api/select') {
        await remote.select(body.peerId, body.serviceId ?? 'omlx')
        return json(res, 200, await state())
      }
      if (route === '/api/refresh') {
        await remote.refreshModels()
        return json(res, 200, await state())
      }
      if (route === '/api/bridge') {
        if (body.action === 'start') await remote.ensureBridge()
        else if (body.action === 'stop') await remote.stopBridge()
        else return json(res, 400, { ok: false, code: 'invalid-action' })
        return json(res, 200, await state())
      }
      return json(res, 404, { ok: false, code: 'unknown-route' })
    } catch (error) {
      return json(res, error.status ?? 500, { ok: false, code: error.code ?? 'mesh-omlx-failed' })
    }
  }
}

export function apply(ctx) {
  let phone = null
  const remote = createRemoteOmlx({ getPhone: () => phone, logger: ctx.logger })
  ctx.provide('remoteOmlx', remote.service)
  ctx.inject(['phoneMeshServices'], child => {
    child.effect(() => {
      phone = child.phoneMeshServices ?? child.get?.('phoneMeshServices')
      return () => {
        phone = null
        void remote.stop()
      }
    }, 'mesh-omlx: phone')
  })
  ctx.inject(['webServer'], child => {
    child.effect(() => child.webServer.register({
      kind: 'prefix', path: '/mesh-omlx', auth: 'required',
      handler: createMeshOmlxRoutes({ getPhone: () => phone, remote }),
    }), 'mesh-omlx: routes')
  })
  ctx.effect(() => () => { void remote.stop() }, 'mesh-omlx: dispose')
}
