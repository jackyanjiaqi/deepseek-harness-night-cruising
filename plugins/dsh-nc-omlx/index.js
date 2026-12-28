// Host half of dsh-nc-omlx: discovers the local omlx service, exposes only the
// Responses API to authorized mesh peers, and keeps sharing fail-closed until a
// local owner enables it. No omlx API key ever leaves this process.
import os from 'node:os'
import path from 'node:path'
import { OmlxClient, resolveOmlx } from './src/omlx.js'
import { createShareService } from './src/share.js'
import { SharePolicy } from './src/share-policy.js'

export const name = 'nc-omlx'
export const inject = []

const deny = (status, code) => Object.assign(new Error(code), { status, code })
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
    if (size > 16384) throw deny(413, 'request-too-large')
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  throw deny(400, 'invalid-json')
}

export function createNcOmlxRoutes({ policy, getOmlx, getPhone }) {
  const state = async () => {
    const omlx = getOmlx()
    const phone = getPhone()
    let health = null
    let modelCount = null
    if (omlx) {
      health = await omlx.health()
      const models = await omlx.normalizedModels().catch(() => null)
      modelCount = Array.isArray(models) ? models.length : null
    }
    const peers = phone ? await phone.peers().catch(() => []) : []
    return {
      ok: true,
      enabled: policy.enabled,
      allowedPeers: [...policy.allowedPeers],
      allowedSubIds: [...policy.allowedSubIds],
      deniedPeers: [...policy.deniedPeers],
      lastState: policy.lastState,
      loadError: policy.loadError,
      persistError: policy.persistError,
      shareSubId: policy.shareSubId,
      omlx: {
        available: !!omlx, port: omlx?.config?.port ?? null, health, modelCount,
      },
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
    const route = url.pathname.slice('/nc-omlx'.length) || '/'
    if (req.method === 'GET') {
      if (route === '/api/state' || route === '/') return json(res, 200, await state())
      return json(res, 404, { ok: false, code: 'unknown-route' })
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, code: 'method-not-allowed' })
    if (!localOwner(req, peer)) return json(res, 403, { ok: false, code: 'local-owner-required' })
    if (route !== '/api/state') return json(res, 404, { ok: false, code: 'unknown-route' })
    try {
      const body = await readJson(req)
      if (typeof body.share === 'boolean') await policy.setEnabled(body.share)
      if (typeof body.allowPeer === 'string') await policy.allow(body.allowPeer)
      if (typeof body.disallowPeer === 'string') await policy.disallow(body.disallowPeer)
      if (typeof body.allowSubId === 'string') await policy.allowSubId(body.allowSubId)
      if (typeof body.disallowSubId === 'string') await policy.disallowSubId(body.disallowSubId)
      return json(res, 200, await state())
    } catch (error) {
      return json(res, error.status ?? 500, { ok: false, code: error.code ?? 'nc-omlx-failed' })
    }
  }
}

export function apply(ctx, config = {}) {
  const dataDir = config.dataDir ?? path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'nc-omlx')
  let phone = null
  let omlx = null
  const policy = new SharePolicy({
    config, dataDir,
    onRevoke: peerId => phone?.closePeer(peerId, deny(403, 'sharing-revoked')),
    onServiceRevoke: () => phone?.closeService('omlx', deny(403, 'sharing-disabled')),
    onSubIdRevoke: async subId => {
      const phoneService = phone
      if (!phoneService) return
      if (typeof phoneService.closeSubId === 'function') {
        phoneService.closeSubId(subId, deny(403, 'sharing-revoked'))
        return
      }
      // Compatibility with an older phone-subaccount-mesh without closeSubId.
      let peers = []
      try { peers = await phoneService.peers() } catch { peers = [] }
      for (const peer of peers) {
        if (peer.subId === subId) phoneService.closePeer(peer.peerId, deny(403, 'sharing-revoked'))
      }
    },
  })
  ctx.effect(() => {
    let disposed = false
    void resolveOmlx().then(value => {
      if (!disposed) omlx = new OmlxClient(value)
    }).catch(error => { ctx.logger?.warn?.('omlx: ' + (error.code ?? error.message)) })
    return () => { disposed = true; policy.dispose() }
  }, 'nc-omlx: resolve')
  const service = createShareService({ getOmlx: () => omlx, policy })
  ctx.provide('omlxLocal', { client: () => omlx, policy })
  ctx.inject(['phoneMeshServices'], child => {
    child.effect(() => {
      const phoneService = child.phoneMeshServices ?? child.get?.('phoneMeshServices')
      phone = phoneService
      const dispose = phone.register(service, { subId: policy.shareSubId })
      return () => {
        dispose()
        if (phone === phoneService) phone = null
      }
    }, 'nc-omlx: share')
  })
  ctx.inject(['webServer'], child => {
    child.effect(() => child.webServer.register({
      kind: 'prefix', path: '/nc-omlx', auth: 'required',
      handler: createNcOmlxRoutes({ policy, getOmlx: () => omlx, getPhone: () => phone }),
    }), 'nc-omlx: routes')
  })
}
