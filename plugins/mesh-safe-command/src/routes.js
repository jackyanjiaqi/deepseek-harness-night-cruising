/**
 * Owner-plane HTTP routes for the client half (`/mesh-safe-command/api/*`).
 *
 * Mirrors account-mesh's panel routes: webServer prefix route, auth required,
 * owner principal re-checked. The browser client reads/writes confidential
 * stores ONLY through here (owner-plane); agent tools and remote ops never
 * return raw confidential text (10 §8 D1).
 */

export function registerRoutes(ctx, service, log) {
  ctx.inject(['webServer'], child => {
    child.effect(() => child.webServer.register({
      kind: 'prefix',
      path: '/mesh-safe-command/api',
      auth: 'required',
      handler: async (req, res, peer) => {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        const json = (status, value) => {
          res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify(value))
        }
        try {
          if (peer?.principal?.kind !== 'owner') return json(403, { error: 'owner-required' })
          const url = new URL(req.url, 'http://localhost')
          const route = url.pathname.replace('/mesh-safe-command/api', '') || '/'
          const body = req.method === 'POST' ? await readJson(req) : {}
          switch (route) {
            // `version` is the plugin's package version, read host-side; the client
            // title shows it verbatim so a stale installed package is obvious.
            case '/state': return json(200, { state: service.state(), version: service.version })
            case '/enable': return json(200, service.setEnabled(body.enabled))
            case '/remote-selected': return json(200, service.setRemoteSelected(body.ids ?? []))
            case '/policy': return json(200, service.policy())
            case '/policy/save': return json(200, service.savePolicy(body))
            case '/library': return json(200, service.library({ includeDeleted: body.includeDeleted === true }))
            case '/library/save': return json(200, service.saveCommand(body))
            case '/library/delete': return json(200, service.deleteCommand(body.id))
            case '/bindings': return json(200, service.bindings())
            case '/binding': return json(200, service.binding(body.sessionId))
            case '/binding/ensure': return json(200, service.ensureFirstBind(body.sessionId))
            case '/binding/save': return json(200, service.saveBinding(body.sessionId, body))
            case '/binding/delete': return json(200, service.deleteBinding(body.sessionId))
            case '/drafts': return json(200, service.drafts({ includeDeleted: body.includeDeleted === true }))
            case '/drafts/session': return json(200, service.draftsForSession(body.sessionId))
            case '/draft/save': return json(200, service.saveDraft(body))
            case '/draft/delete': return json(200, service.deleteDraft(body.id))
            case '/draft/bind': return json(200, service.bindDraft(body.draftId, body.sessionId))
            case '/draft/apply': return json(200, service.applyDraft(body.draftId))
            case '/session-menu': return json(200, service.sessionMenu(body.sessionId))
            case '/audit': return json(200, service.audit({ limit: body.limit ?? 200 }))
            default: return json(404, { error: 'unknown-route' })
          }
        } catch (error) {
          log?.warn?.(`routes: ${error.message}`)
          // Validation failures carry their reasons so the client can show why
          // a create/edit was refused (red text under the card).
          const status = error.code === 'invalid' ? 400 : error.code === 'locked' ? 409 : 500
          return json(status, { error: error.code || 'internal', reasons: error.reasons ?? [] })
        }
      },
    }), 'mesh-safe-command: panel routes')
  })
}

async function readJson(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  if (!chunks.length) return {}
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return {} }
}