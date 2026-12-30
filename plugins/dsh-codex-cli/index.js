// Host half of dsh-codex-cli: Codex discovery/version checks, the
// codex app-server JSON-RPC front end, the first-version codex exec --json task
// runner, catalog generation and owner-only web routes.
import os from 'node:os'
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { CodexAppServer } from './src/app-server.js'
import { buildProviderArgs, createRunner } from './src/runner.js'

export const name = 'codex-cli'
export const inject = ['subprocess']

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
  // Prompts are model input; do not impose a character/byte cap here.
  const chunks = []
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  throw problem(400, 'invalid-json')
}

function waitDrain(res) {
  return new Promise(resolve => {
    const onDrain = () => { cleanup(); resolve(true) }
    const onClose = () => { cleanup(); resolve(false) }
    const cleanup = () => { res.off('drain', onDrain); res.off('close', onClose) }
    res.once('drain', onDrain)
    res.once('close', onClose)
  })
}

export function createCodexCliRoutes({ codexCli, getRemote }) {
  return async (req, res, peer) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (peer?.principal?.kind !== 'owner') return json(res, 403, { ok: false, code: 'owner-required' })
    if (!sameOrigin(req)) return json(res, 403, { ok: false, code: 'origin-rejected' })
    const url = new URL(req.url, 'http://localhost')
    const route = url.pathname.slice('/codex-cli'.length) || '/'
    if (req.method === 'GET') {
      try {
        if (route === '/api/state' || route === '/') {
          const refresh = url.searchParams.get('refresh') === '1'
          return json(res, 200, {
            ok: true,
            status: await codexCli.status(),
            remote: getRemote()?.status?.() ?? null,
            candidates: await codexCli.candidates({ refresh }),
            selection: codexCli.selection(),
            configCodex: codexCli.configCodex ?? null,
          })
        }
        if (route === '/api/models') {
          return json(res, 200, { ok: true, models: await codexCli.models({ remote: url.searchParams.get('remote') === '1' }) })
        }
        return json(res, 404, { ok: false, code: 'unknown-route' })
      } catch (error) {
        return json(res, error.status ?? 500, { ok: false, code: error.code ?? 'codex-cli-failed' })
      }
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, code: 'method-not-allowed' })
    if (!localOwner(req, peer)) return json(res, 403, { ok: false, code: 'local-owner-required' })
    if (route === '/api/run') {
      // Bind disconnection to this request before any asynchronous setup. A
      // different browser tab or app-server turn may be running concurrently.
      const controller = new AbortController()
      const { signal } = controller
      let task
      const pendingStderr = []
      let streaming = false
      const queueStderr = text => {
        if (!streaming) { pendingStderr.push(text); return }
        if (!signal.aborted && !res.writableEnded) res.write(JSON.stringify({ type: 'stderr', text }) + '\n')
      }
      const onClose = () => {
        if (res.writableEnded) return
        controller.abort()
        task?.cancel?.()
      }
      if (res.destroyed) return
      res.once('close', onClose)
      try {
        const body = await readJson(req)
        if (signal.aborted) return
        task = await codexCli.runTask({
          cwd: body.cwd, model: body.model, prompt: body.prompt,
          sandbox: body.sandbox ?? 'read-only', provider: body.provider,
          skipGitRepoCheck: body.skipGitRepoCheck !== false, signal,
          onStderr: queueStderr,
        })
        if (signal.aborted) return task.cancel?.()
        res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' })
        res.flushHeaders?.()
        streaming = true
        for (const text of pendingStderr.splice(0)) {
          if (signal.aborted) return
          res.write(JSON.stringify({ type: 'stderr', text }) + '\n')
        }
        for await (const event of task.events) {
          if (signal.aborted) return
          if (!res.write(JSON.stringify({ type: 'event', event }) + '\n')) {
            if (signal.aborted) return
            if (!await waitDrain(res)) break
          }
        }
        const outcome = await task.outcome
        if (!signal.aborted && !res.writableEnded) res.write(JSON.stringify({ type: 'outcome', outcome }) + '\n')
      } catch (error) {
        if (signal.aborted || res.writableEnded) return
        task?.cancel?.()
        const code = error.code ?? 'codex-run-failed'
        if (!res.headersSent) return json(res, error.status ?? 500, { ok: false, code })
        res.write(JSON.stringify({ type: 'error', code }) + '\n')
      } finally {
        res.off('close', onClose)
        if (!signal.aborted && !res.writableEnded) res.end()
      }
      return
    }
    try {
      const body = await readJson(req)
      if (route === '/api/cli') {
        const selected = body.auto === true ? null : body.codexBin
        if (selected !== null && (typeof selected !== 'string' || !selected)) throw problem(400, 'invalid-codex')
        await codexCli.selectCodex(selected)
        return json(res, 200, {
          ok: true,
          status: await codexCli.status(),
          candidates: await codexCli.candidates({ refresh: true }),
          selection: codexCli.selection(),
        })
      }
      if (route === '/api/cancel') return json(res, 200, { ok: true, result: await codexCli.cancel() })
      if (route === '/api/thread/start') {
        const thread = await codexCli.startThread({
          cwd: body.cwd, model: body.model, provider: body.provider,
          sandbox: body.sandbox, approvalPolicy: body.approvalPolicy ?? 'never',
        })
        return json(res, 200, { ok: true, thread })
      }
      if (route === '/api/turn/start') {
        const turn = await codexCli.startTurn(body.threadId, body.text)
        return json(res, 200, { ok: true, turn })
      }
      return json(res, 404, { ok: false, code: 'unknown-route' })
    } catch (error) {
      return json(res, error.status ?? 500, { ok: false, code: error.code ?? 'codex-cli-failed' })
    }
  }
}

export function apply(ctx, config = {}) {
  const dataDir = config.dataDir ?? path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'codex-cli')
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  let remote = null
  let server = null
  let serverKey = null
  let opening = null
  let disposed = false
  let active = { thread: null, turnId: null }
  const listeners = new Map()
  const emit = (event, value) => {
    for (const listener of listeners.get(event) ?? []) {
      try { listener(value) } catch {}
    }
  }
  const runner = createRunner({ ctx, dataDir, config, getRemote: () => remote, emit })
  runner.onStderr = chunk => emit('stderr', chunk)

  async function openThread(input) {
    if (disposed) throw problem(409, 'codex-disposed')
    if (active.turnId || active.starting) throw problem(409, 'turn-in-progress')
    if (typeof input.cwd !== 'string' || !input.cwd) throw problem(400, 'invalid-cwd')
    const sandbox = input.sandbox ?? config.defaultSandbox ?? 'read-only'
    if (!['read-only', 'workspace-write', 'danger-full-access'].includes(sandbox)) throw problem(400, 'invalid-sandbox')
    const approvalPolicy = input.approvalPolicy ?? 'on-request'
    const codex = await runner.resolveCodex()
    await runner.checkVersion(codex)
    const source = input.provider ?? (remote ? 'remote' : 'local')
    let built = null
    if (source === 'remote') {
      if (!remote) throw problem(503, 'remote-unavailable')
      built = await buildProviderArgs({
        ctx, codex, remote, dataDir, model: input.model, template: await runner.readTemplate(codex),
        env: config.codexHome ? { CODEX_HOME: config.codexHome } : undefined,
      })
    } else if (source !== 'local') {
      throw problem(400, 'invalid-provider')
    }
    const env = {
      ...(config.codexHome ? { CODEX_HOME: config.codexHome } : {}),
      ...(built?.token ? { DSH_OMLX_BRIDGE_TOKEN: built.token } : {}),
    }
    const key = JSON.stringify({ codex, args: built?.args ?? [], env })
    if (server && serverKey !== key) {
      const previous = server
      server = null
      serverKey = null
      active = { thread: null, turnId: null }
      await previous.close().catch(() => {})
    }
    if (disposed) throw problem(409, 'codex-disposed')
    if (!server) {
      const next = new CodexAppServer({
        ctx, codex, args: built?.args ?? [], cwd: input.cwd, env,
        onEvent: event => {
          if (server !== next) return
          const sameThread = !event.params?.threadId || event.params.threadId === active.thread?.id
          if (sameThread && (event.method === 'turn/completed' || event.method === 'turn/failed')) {
            const turn = event.params?.turn
            const id = turn?.id ?? event.params?.turnId
            const status = event.method === 'turn/failed' ? 'failed' : turn?.status ?? 'completed'
            if (active.turnId && (!id || id === active.turnId)) {
              active.turnId = null
              emit('status', { type: 'turn-completed', status })
            } else if (id && active.starting) {
              active.starting.terminals.set(id, status)
            }
          }
          emit('event', event)
        },
        onApproval: (method, params) => {
          if (active.server !== next || (params?.threadId && params.threadId !== active.thread.id)) return
          return active.onApproval?.(method, params)
        },
        logger: ctx.logger,
        onExit: error => {
          if (server === next) { server = null; serverKey = null; active = { thread: null, turnId: null } }
          emit('exit', { code: error?.code ?? 'codex-app-server-exited' })
        },
      })
      // Publish before initialize so disposal can terminate a pending start.
      server = next
      serverKey = key
      try {
        await next.start()
      } catch (error) {
        if (server === next) {
          server = null
          serverKey = null
          await next.close().catch(() => {})
        }
        throw error
      }
      if (server !== next) throw problem(409, 'codex-app-server-closed')
    }
    const current = server
    const thread = await current.startThread({
      cwd: input.cwd, model: input.model, modelProvider: built?.provider ?? null,
      sandbox, approvalPolicy,
    })
    if (server !== current) throw problem(409, 'codex-app-server-closed')
    active = { thread, turnId: null, server, onApproval: input.onApproval }
    emit('thread', thread)
    return thread
  }

  const codexCli = {
    async status() {
      const info = {
        codex: config.codexBin ?? null, version: null, error: null,
        remote: !!remote, server: !!server,
        threadId: active.thread?.id ?? null, turnId: active.turnId ?? null,
        task: !!runner.active,
      }
      try {
        const codex = await runner.resolveCodex()
        info.codex = codex
        const checked = await runner.checkVersion(codex)
        info.version = checked.raw
      } catch (error) { info.error = error.code ?? 'codex-unavailable' }
      return info
    },
    async candidates(options) { return await runner.candidates(options) },
    selection() { return runner.selection() },
    async selectCodex(codexBin) { return await runner.selectCodex(codexBin) },
    configCodex: config.codexBin ?? null,
    async models({ remote: useRemote = false } = {}) {
      if (useRemote) return remote ? remote.models() : []
      return await runner.localModels()
    },
    async startThread(input = {}) {
      // The host has one interactive session. Serialize changes to its
      // app-server so overlapping starts cannot leave an orphan process.
      const pending = (opening ?? Promise.resolve()).catch(() => {}).then(() => openThread(input))
      opening = pending
      try { return await pending }
      finally { if (opening === pending) opening = null }
    },
    async startTurn(threadId, text) {
      if (opening) throw problem(409, 'thread-changing')
      if (!server || !active.thread) throw problem(409, 'no-active-thread')
      if (threadId && threadId !== active.thread.id) throw problem(409, 'thread-mismatch')
      if (typeof text !== 'string') throw problem(400, 'invalid-text')
      if (active.starting || active.turnId) throw problem(409, 'turn-in-progress')
      const session = active
      // A terminal notification may arrive in the same stdout chunk as the
      // reply. Only this pending start needs to remember early notifications.
      const pending = { terminals: new Map() }
      session.starting = pending
      try {
        pending.reply = server.startTurn(session.thread.id, text)
        const response = await pending.reply
        if (active !== session) throw problem(409, 'thread-changed')
        const turnId = response?.turn?.id ?? response?.turnId ?? response?.id ?? null
        const terminal = pending.terminals.get(turnId)
        session.turnId = terminal ? null : turnId
        emit('turn', { threadId: session.thread.id, turnId })
        if (terminal) emit('status', { type: 'turn-completed', status: terminal })
        return response
      } finally {
        session.starting = null
      }
    },
    async runTask(input = {}) {
      const task = await runner.run(input)
      const events = (async function* () {
        for await (const event of task.events) yield event
      })()
      const outcome = task.outcome.then(result => { emit('task', result); return result })
      return { provider: task.provider, events, cancel: task.cancel, outcome }
    },
    async cancel() {
      if (active.starting) {
        const session = active
        await session.starting.reply.catch(() => {})
        if (active !== session || !session.turnId) return { ok: false, code: 'no-active-task' }
      }
      if (server && active.thread && active.turnId) {
        const session = active
        const turnId = session.turnId
        try {
          await server.interrupt(session.thread.id, turnId)
          if (active === session && session.turnId === turnId) {
            session.turnId = null
            emit('status', { type: 'interrupted' })
          }
          return { ok: true, target: 'app-server' }
        } catch (error) {
          return { ok: false, code: error.code ?? 'interrupt-failed' }
        }
      }
      if (runner.active) {
        runner.cancel()
        emit('status', { type: 'cancelled' })
        return { ok: true, target: 'exec' }
      }
      return { ok: false, code: 'no-active-task' }
    },
    on(event, listener) {
      if (typeof listener !== 'function') throw problem(400, 'invalid-listener')
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {
        const current = listeners.get(event) ?? []
        const index = current.indexOf(listener)
        if (index >= 0) current.splice(index, 1)
      }
    },
  }
  ctx.provide('codexCli', codexCli)
  ctx.inject(['remoteOmlx'], child => {
    child.effect(() => {
      remote = child.remoteOmlx ?? child.get?.('remoteOmlx')
      return () => { remote = null }
    }, 'codex-cli: remoteOmlx')
  })
  ctx.inject(['webServer'], child => {
    child.effect(() => child.webServer.register({
      kind: 'prefix', path: '/codex-cli', auth: 'required',
      handler: createCodexCliRoutes({ codexCli, getRemote: () => remote }),
    }), 'codex-cli: routes')
  })
  ctx.effect(() => () => {
    disposed = true
    const current = server
    server = null
    serverKey = null
    active = { thread: null, turnId: null }
    void current?.close()
    runner.dispose()
  }, 'codex-cli: dispose')
}
