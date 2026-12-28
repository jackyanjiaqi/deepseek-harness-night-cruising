// Local omlx discovery and Responses-API-only proxy.
// The upstream key stays on this machine; consumers only see the whitelisted
// Responses API surface and normalized model metadata.
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { Agent, fetch } from 'undici'

// Model streams have no application-level request/idle timeout. Connection
// failures still reject immediately.
export const OMLX_DISPATCHER_OPTIONS = { headersTimeout: 0, bodyTimeout: 0 }
export const OMLX_DISPATCHER = new Agent(OMLX_DISPATCHER_OPTIONS)

const fail = (status, code) => Object.assign(new Error(code), { status, code })
const loopback = host => ['127.0.0.1', 'localhost', '::1'].includes(host)

export async function resolveBasePath(env = process.env) {
  if (env.OMLX_BASE_PATH) return env.OMLX_BASE_PATH
  try {
    const pointer = await readFile(path.join(os.homedir(), 'Library/Application Support/oMLX/base-path'), 'utf8')
    if (pointer.trim()) return pointer.trim()
  } catch {}
  return path.join(os.homedir(), '.omlx')
}

export async function resolveOmlx(env = process.env) {
  const basePath = await resolveBasePath(env)
  let settings = {}
  try { settings = JSON.parse(await readFile(path.join(basePath, 'settings.json'), 'utf8')) } catch {}
  const host = env.OMLX_HOST ?? settings.host ?? '127.0.0.1'
  const port = Number(env.OMLX_PORT ?? settings.port ?? 8000)
  if (!loopback(host)) throw fail(503, 'omlx-non-loopback')
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail(503, 'invalid-omlx-port')
  const apiKey = env.OMLX_API_KEY ?? settings.auth?.api_key ?? null
  const urlHost = host === '::1' ? '[::1]' : (host === 'localhost' ? '127.0.0.1' : host)
  const origin = 'http://' + urlHost + ':' + port
  return {
    baseURL: origin + '/v1', origin, apiKey: typeof apiKey === 'string' && apiKey ? apiKey : null,
    basePath, host, port,
  }
}

function streamBody(body) {
  if (!body) return []
  if (typeof body[Symbol.asyncIterator] === 'function') return body
  if (typeof body.getReader === 'function') {
    return (async function* () {
      const reader = body.getReader()
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) return
          yield Buffer.from(value)
        }
      } finally {
        try { await reader.cancel() } catch {}
      }
    })()
  }
  return []
}

const levelOf = level => {
  if (typeof level === 'string') return level
  if (level && typeof level.effort === 'string') return level.effort
  return null
}

export class OmlxClient {
  constructor(config) {
    this.config = config
    this.lastModels = null
  }
  headers(extra = {}) {
    const headers = { ...extra }
    if (this.config.apiKey) headers.authorization = 'Bearer ' + this.config.apiKey
    return headers
  }
  async request(url, options = {}) {
    try {
      return await fetch(url, { ...options, dispatcher: OMLX_DISPATCHER })
    } catch (error) {
      if (options.signal?.aborted) throw error
      throw fail(503, 'omlx-unavailable')
    }
  }
  async health() {
    try {
      const response = await this.request(this.config.origin + '/health')
      await response.body?.cancel?.().catch?.(() => {})
      return { ok: response.ok, status: response.status, loading: response.status === 503 }
    } catch (error) {
      return { ok: false, status: 0, loading: false, code: error.code ?? 'omlx-unavailable' }
    }
  }
  async models() {
    const response = await this.request(this.config.baseURL + '/models', { headers: this.headers() })
    if (!response.ok) {
      await response.body?.cancel?.().catch?.(() => {})
      throw fail(response.status, 'omlx-models-failed')
    }
    return await response.json()
  }
  async status() {
    try {
      const response = await this.request(this.config.baseURL + '/models/status', { headers: this.headers() })
      if (!response.ok) {
        await response.body?.cancel?.().catch?.(() => {})
        return null
      }
      return await response.json()
    } catch {
      return null
    }
  }
  async normalizedModels() {
    const [list, status] = await Promise.all([this.models(), this.status()])
    const statusById = new Map((status?.models ?? []).map(model => [model.id, model]))
    const models = (list.data ?? []).map(model => {
      const detail = statusById.get(model.id) ?? {}
      const type = model.model_type ?? detail.model_type
      const inputModalities = type === 'vlm' || type === 'vision' ? ['text', 'image'] : ['text']
      const reasoningLevels = Array.isArray(detail.reasoning_levels)
        ? [...new Set(detail.reasoning_levels.map(levelOf).filter(level => typeof level === 'string' && level))]
        : []
      const contextWindow = Number.isInteger(detail.max_context_window)
        ? detail.max_context_window
        : (Number.isInteger(model.max_model_len) ? model.max_model_len : null)
      return {
        id: model.id,
        displayName: detail.display_name ?? model.display_name ?? model.id,
        contextWindow,
        maxOutputTokens: Number.isInteger(detail.max_tokens) ? detail.max_tokens : null,
        inputModalities,
        reasoningLevels,
        hidden: detail.is_hidden === true,
        favorite: detail.is_favorite === true,
      }
    })
    this.lastModels = models
    return models
  }
  async handle({ method, path: requestPath, headers = {}, body, signal }) {
    if (method === 'GET' && requestPath === '/dsh/models') {
      const models = await this.normalizedModels()
      return {
        status: 200, headers: { 'content-type': 'application/json; charset=utf-8' },
        body: [Buffer.from(JSON.stringify({ models }))],
      }
    }
    const allowed = new Map([
      ['GET /v1/models', '/models'],
      ['POST /v1/responses', '/responses'],
    ])
    let targetPath = allowed.get(method + ' ' + requestPath)
    const match = /^\/v1\/responses\/([\w.-]+)$/.exec(requestPath)
    if (!targetPath && match && (method === 'GET' || method === 'DELETE')) targetPath = '/responses/' + match[1]
    if (!targetPath) {
      return {
        status: 404, headers: { 'content-type': 'application/json' },
        body: [Buffer.from(JSON.stringify({ error: { code: 'path-not-allowed' } }))],
      }
    }
    const requestBody = method === 'POST' && body ? Readable.toWeb(Readable.from(body)) : undefined
    const upstream = await this.request(this.config.baseURL + targetPath, {
      method,
      headers: this.headers({
        ...(headers['content-type'] ? { 'content-type': headers['content-type'] } : {}),
        ...(headers.accept ? { accept: headers.accept } : {}),
        ...(headers['openai-beta'] ? { 'openai-beta': headers['openai-beta'] } : {}),
        ...(headers['x-request-id'] ? { 'x-request-id': headers['x-request-id'] } : {}),
      }),
      ...(requestBody ? { body: requestBody, duplex: 'half' } : {}),
      signal,
    })
    const responseHeaders = {}
    for (const name of ['content-type', 'cache-control', 'x-request-id']) {
      const value = upstream.headers.get(name)
      if (value) responseHeaders[name] = value
    }
    return { status: upstream.status, headers: responseHeaders, body: streamBody(upstream.body) }
  }
}
