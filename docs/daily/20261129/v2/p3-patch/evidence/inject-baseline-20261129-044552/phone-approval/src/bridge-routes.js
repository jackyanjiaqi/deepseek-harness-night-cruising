/**
 * Browser bridge routes, served on the host's own webServer under
 * `/phone-approval`. Same-origin + the host's existing connection trust mean the
 * page needs no token injection; the phone never talks to these routes.
 *
 * Flow: phone writes a decision -> the client half polls `/api/state`, applies
 * the decision to the real pending interaction, then posts `/api/settled`.
 */
import { clampInt, json, readJsonBody } from './util.js'

const BASE = '/phone-approval'
const MAX_BODY = 64 * 1024

/**
 * Pure request handler (no dsh imports) so it can be exercised by the plugin
 * self-test without a host instance.
 * @param {object} options
 * @param {import('./relay.js').Relay} options.relay
 * @param {import('./pairing.js').PairingStore} options.pairing
 * @param {() => ({listen: object | null, disabled: boolean, reason?: string})} options.phoneInfo
 * @param {string} [options.version]
 * @param {object} [options.log]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>}
 */
export function createBridgeHandler({ relay, pairing, phoneInfo, version = '0.0.0', log }) {
  return async function handler(req, res) {
    try {
      const url = new URL(req.url ?? '/', 'http://phone-approval.local')
      const route = url.pathname.slice(BASE.length) || '/'
      if (route === '/api/health' && req.method === 'GET') {
        return json(res, 200, { ok: true, version, protocol: 1, pending: relay.pendingCount })
      }
      if (route === '/api/state' && req.method === 'GET') {
        const afterDecision = clampInt(url.searchParams.get('afterDecision'), 0, Number.MAX_SAFE_INTEGER, 0)
        const state = relay.bridgeState(afterDecision)
        return json(res, 200, {
          ...state,
          pairing: pairing.pairCodeInfo(),
          phone: phoneInfo(),
          peers: pairing.list(),
          version,
        })
      }
      if (route === '/api/settled' && req.method === 'POST') {
        const body = await readJsonBody(req, MAX_BODY)
        const result = relay.markSettled(String(body.relayId ?? ''), body.result, body.decisionId)
        return json(res, 200, { ok: true, result: result.result })
      }
      if (route === '/api/pair-code/rotate' && req.method === 'POST') {
        return json(res, 200, { ok: true, pairing: pairing.rotatePairCode() })
      }
      if (route === '/api/peers' && req.method === 'GET') {
        return json(res, 200, { peers: pairing.list() })
      }
      if (route === '/api/revoke' && req.method === 'POST') {
        const body = await readJsonBody(req, MAX_BODY)
        const revoked = pairing.revoke(String(body.deviceId ?? ''))
        return json(res, revoked ? 200 : 404, revoked ? { ok: true } : { error: 'unknown-device' })
      }
      return json(res, 404, { error: 'not-found' })
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500
      log?.warn(`bridge request failed: ${error instanceof Error ? error.message : String(error)}`)
      if (!res.headersSent) json(res, status, { error: status === 500 ? 'internal' : 'bad-request' })
      else res.destroy()
    }
  }
}

/**
 * Register the bridge routes on the host webServer, fenced by the same
 * connection trust every other same-origin route uses.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} options
 */
export function registerBridgeRoutes(ctx, options) {
  const webServer = ctx.get('webServer')
  if (!webServer) {
    options.log?.warn('webServer is not mounted; the browser bridge has no carrier')
    return () => {}
  }
  const handler = createBridgeHandler(options)
  return webServer.register({
    kind: 'prefix',
    path: BASE,
    handler: async (req, res) => {
      const rejection = ctx.get('connection')?.requestRejection?.({ headers: req.headers })
      if (rejection) return json(res, rejection, { error: 'unauthorized' })
      return handler(req, res)
    },
  })
}
