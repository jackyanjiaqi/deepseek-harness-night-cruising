// Loopback-only Responses API bridge for Codex CLI (and other local clients).
// The bridge never adds request limits or retries, forwards the request body
// unchanged, and streams the remote response chunk by chunk.
import { createServer } from 'node:http'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

const SAFE_REQUEST_HEADERS = ['content-type', 'accept', 'openai-beta', 'x-request-id']
const SAFE_RESPONSE_HEADERS = ['content-type', 'cache-control', 'x-request-id']

function bearer(req) {
  const value = req.headers.authorization
  if (typeof value !== 'string' || !value.startsWith('Bearer ')) return ''
  return value.slice(7)
}

export class ResponsesBridge {
  constructor({ phone, peerId, serviceId = 'omlx', logger }) {
    this.phone = phone
    this.peerId = peerId
    this.serviceId = serviceId
    this.logger = logger
    this.token = randomBytes(32).toString('base64url')
    this.tokenDigest = createHash('sha256').update(this.token).digest()
    this.active = new Set()
    this.closed = false
    this.server = createServer((req, res) => {
      this.handle(req, res).catch(error => this.fail(res, error))
    })
    this.server.requestTimeout = 0
    this.server.headersTimeout = 0
    this.server.timeout = 0
  }
  async start() {
    await new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', resolve)
    })
    this.port = this.server.address().port
    this.baseURL = 'http://127.0.0.1:' + this.port + '/v1'
    return { baseURL: this.baseURL, token: this.token }
  }
  authorized(req) {
    const supplied = bearer(req)
    if (typeof supplied !== 'string' || supplied.length === 0) return false
    // Compare fixed-length digests so non-ASCII headers cannot throw RangeError.
    const digest = createHash('sha256').update(supplied).digest()
    return timingSafeEqual(digest, this.tokenDigest)
  }
  fail(res, error) {
    this.logger?.warn?.('bridge request failed: ' + (error?.code ?? 'internal'))
    if (res.headersSent) { res.destroy(error); return }
    this.json(res, error?.status ?? 500, { error: { code: error?.code ?? 'bridge-failed' } })
  }
  async handle(req, res) {
    if (!this.authorized(req)) return this.json(res, 401, { error: { code: 'unauthorized' } })
    const url = new URL(req.url, 'http://127.0.0.1')
    const method = req.method ?? 'GET'
    if (method === 'GET' && (url.pathname === '/health' || url.pathname === '/v1/health')) {
      return this.json(res, 200, { ok: true, bridge: true, peerId: this.peerId, serviceId: this.serviceId })
    }
    if (method === 'GET' && url.pathname === '/v1/models') return await this.forward(req, res, 'GET', '/v1/models')
    if (method === 'POST' && url.pathname === '/v1/responses') return await this.forward(req, res, 'POST', '/v1/responses')
    const match = /^\/v1\/responses\/([\w.-]+)$/.exec(url.pathname)
    if (match && (method === 'GET' || method === 'DELETE')) return await this.forward(req, res, method, '/v1/responses/' + match[1])
    return this.json(res, 404, { error: { code: 'path-not-allowed' } })
  }
  async forward(req, res, method, requestPath) {
    const headers = {}
    for (const name of SAFE_REQUEST_HEADERS) {
      if (typeof req.headers[name] === 'string') headers[name] = req.headers[name]
    }
    const controller = new AbortController()
    const abort = () => controller.abort()
    const onClose = () => { if (!res.writableEnded) abort() }
    req.on('aborted', abort)
    req.on('error', abort)
    res.on('close', onClose)
    let stream
    try {
      stream = await this.phone.open(this.peerId, this.serviceId, {
        method, path: requestPath, headers,
        body: method === 'POST' ? req : undefined,
        signal: controller.signal,
      })
      if (this.closed) throw Object.assign(new Error('bridge-stopped'), { status: 503, code: 'bridge-stopped' })
      this.active.add(stream)
      res.writeHead(stream.status, this.responseHeaders(stream.headers))
      res.flushHeaders?.()
      for await (const chunk of stream.body) {
        if (res.destroyed || res.writableEnded) break
        if (!res.write(chunk)) {
          const drained = await this.waitDrain(res)
          if (!drained) break
        }
      }
      if (!res.writableEnded && !res.destroyed) res.end()
    } catch (error) {
      if (!res.headersSent) {
        this.json(res, error?.status ?? 502, { error: { code: error?.code ?? 'bridge-error', message: 'remote omlx request failed' } })
      } else {
        res.destroy(error)
      }
    } finally {
      res.off('close', onClose)
      req.off('aborted', abort)
      req.off('error', abort)
      if (stream) {
        this.active.delete(stream)
        if (!res.writableEnded) stream.cancel('client-closed')
      }
    }
  }
  waitDrain(res) {
    return new Promise(resolve => {
      const onDrain = () => { cleanup(); resolve(true) }
      const onClose = () => { cleanup(); resolve(false) }
      const cleanup = () => { res.off('drain', onDrain); res.off('close', onClose) }
      res.once('drain', onDrain)
      res.once('close', onClose)
    })
  }
  responseHeaders(headers) {
    const result = {}
    for (const name of SAFE_RESPONSE_HEADERS) {
      if (typeof headers?.[name] === 'string') result[name] = headers[name]
    }
    return result
  }
  json(res, status, value) {
    if (res.headersSent) { res.destroy(); return }
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(value))
  }
  async stop() {
    this.closed = true
    for (const stream of this.active) stream.cancel('bridge-stopped')
    this.active.clear()
    this.server.closeAllConnections?.()
    await new Promise(resolve => this.server.close(() => resolve()))
  }
}
