/** Host half of dsh-floating-reply: a small state mirror plus the floating_reply_get tool. */

const BASE = '/floating-reply'

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('request body must be JSON'), { status: 400 })
  }
}

function cleanState(input) {
  const next = {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) return next
  for (const [sessionId, entry] of Object.entries(input)) {
    if (typeof sessionId !== 'string' || !sessionId) continue
    if (!entry || typeof entry !== 'object') continue
    if (typeof entry.text !== 'string' || entry.text === '') continue
    next[sessionId] = {
      messageId: typeof entry.messageId === 'string' ? entry.messageId : '',
      text: entry.text,
      ...(typeof entry.question === 'string' && entry.question !== '' ? { question: entry.question } : {}),
    }
  }
  return next
}

function registerRoutes(ctx, getState) {
  const webServer = ctx.get('webServer')
  if (!webServer) return () => {}
  return webServer.register({
    kind: 'prefix',
    path: BASE,
    handler: async (req, res) => {
      try {
        const url = new URL(req.url ?? '/', 'http://floating-reply.local')
        const route = url.pathname.slice(BASE.length) || '/'
        if (route !== '/api/state' || req.method !== 'POST') return json(res, 404, { error: 'not found' })
        const rejection = ctx.get('connection')?.requestRejection?.({ headers: req.headers })
        if (rejection) return json(res, rejection, { error: 'unauthorized' })
        const body = await readBody(req)
        getState.set(cleanState(body?.state))
        return json(res, 200, { ok: true })
      } catch (error) {
        return json(res, error.status ?? 500, { error: error.message })
      }
    },
  })
}

function registerTools(ctx, getState) {
  const tools = ctx.get('tools')
  if (!tools) return () => {}
  const dispose = tools.register({
    name: 'floating_reply_get',
    description: 'Read the pinned floating reply text for one session. Use the sessionId supplied by a floating reply reference.',
    parameters: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Session id whose pinned floating reply should be read.' },
      },
      required: ['sessionId'],
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    execute: async args => {
      const sessionId = args?.sessionId
      if (typeof sessionId !== 'string' || sessionId.trim() === '') throw new Error('sessionId must be a non-empty string')
      const entry = getState.get()[sessionId]
      if (!entry || typeof entry.text !== 'string') throw new Error(`no pinned floating reply for session ${sessionId}`)
      return typeof entry.question === 'string' && entry.question !== ''
        ? entry.question + '\n\n' + entry.text
        : entry.text
    },
  })
  return () => {
    try { dispose() } catch {
      // Already disposed by the owning context.
    }
  }
}

export function apply(ctx) {
  let state = {}
  const getState = () => state
  const setState = next => { state = next }
  const stateHandle = { get: getState, set: setState }
  ctx.inject(['tools'], child => {
    child.effect(() => registerTools(child, stateHandle), 'floating-reply: agent tools')
  })
  ctx.inject(['webServer'], child => {
    child.effect(() => registerRoutes(child, stateHandle), 'floating-reply: state sync route')
  })
}
