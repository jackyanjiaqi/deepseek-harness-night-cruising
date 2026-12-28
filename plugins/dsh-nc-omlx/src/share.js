// The omlx service exposed to authorized mesh peers.
// Only Responses API paths are matchable; management/load/unload and Chat
// Completions are never part of the whitelist.
export const OMLX_SERVICE_PATHS = [
  'GET /v1/models', 'GET /dsh/models', 'POST /v1/responses',
  'GET /v1/responses/:id', 'DELETE /v1/responses/:id',
]

const RESPONSE_ID = /^\/v1\/responses\/[\w.-]+$/

export function matchesOmlxPath(method, requestPath) {
  if (method === 'GET' && requestPath === '/dsh/models') return true
  if (OMLX_SERVICE_PATHS.includes(method + ' ' + requestPath)) return true
  return (method === 'GET' || method === 'DELETE') && RESPONSE_ID.test(requestPath)
}

export function createShareService({ getOmlx, policy }) {
  return {
    id: 'omlx',
    title: 'oMLX',
    version: 1,
    protocol: 'dsh-service-stream/v1',
    paths: OMLX_SERVICE_PATHS,
    match(method, requestPath) {
      return matchesOmlxPath(method, requestPath)
    },
    authorize(peer) {
      return policy.enabled === true && policy.allows(peer)
    },
    async handle(request) {
      if (!policy.enabled) {
        return {
          status: 503, headers: { 'content-type': 'application/json' },
          body: [Buffer.from(JSON.stringify({ error: { code: 'sharing-disabled' } }))],
        }
      }
      if (!matchesOmlxPath(request.method, request.path)) {
        return {
          status: 404, headers: { 'content-type': 'application/json' },
          body: [Buffer.from(JSON.stringify({ error: { code: 'path-not-allowed' } }))],
        }
      }
      const client = getOmlx()
      if (!client) {
        return {
          status: 503, headers: { 'content-type': 'application/json' },
          body: [Buffer.from(JSON.stringify({ error: { code: 'omlx-unavailable' } }))],
        }
      }
      return await client.handle(request)
    },
  }
}
