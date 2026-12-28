// Thin JSON-RPC line transport for `codex app-server --listen stdio://`.
// The transport has no request/idle timeout: only process exit, protocol
// errors or an explicit user cancel settle pending work.

export class CodexAppServer {
  constructor({ ctx, codex, args = [], cwd, env, onEvent, onApproval, logger, onExit }) {
    this.ctx = ctx
    this.codex = codex
    this.args = args
    this.cwd = cwd
    this.env = env
    this.onEvent = onEvent
    this.onApproval = onApproval
    this.logger = logger
    this.onExitHook = onExit
    this.pending = new Map()
    this.nextId = 0
    this.buffer = ''
    this.decoder = new TextDecoder('utf-8', { fatal: true })
    this.closed = false
    this.exited = false
    this.exitPromise = Promise.withResolvers()
    this.exitPromise.promise.catch(() => {})
  }
  async start() {
    const env = this.env && Object.keys(this.env).length ? this.env : undefined
    this.handle = this.ctx.subprocess.spawn({
      argv: [this.codex, 'app-server', '--listen', 'stdio://', ...this.args],
      cwd: this.cwd,
      stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
      graceMs: 5000,
      ...(env ? { env } : {}),
    })
    this.handle.stdout.on('data', chunk => this.onData(chunk))
    this.handle.stdout.on('error', () => this.protocolError())
    this.handle.stdin.on?.('error', () => {})
    if (this.handle.stderr) {
      void (async () => {
        try { for await (const chunk of this.handle.stderr) this.logger?.debug?.(Buffer.from(chunk).toString()) } catch {}
      })()
    }
    this.handle.done.then(
      () => this.onExit(Object.assign(new Error('codex app-server exited'), { code: 'codex-app-server-exited' })),
      error => this.onExit(error),
    )
    await this.request('initialize', {
      clientInfo: { name: 'dsh-codex-cli', title: 'DSH Codex', version: '0.1.0' },
      capabilities: { experimentalApi: false },
    })
    this.notify('initialized')
    return this
  }
  onExit(error) {
    if (this.exited) return
    this.exited = true
    this.closed = true
    for (const job of this.pending.values()) job.reject(error)
    this.pending.clear()
    try { this.onExitHook?.(error) } catch {}
    this.exitPromise.resolve()
  }
  protocolError() {
    if (this.closed) return
    this.onExit(Object.assign(Error('invalid codex app-server message'), { code: 'codex-protocol-error' }))
    this.handle?.terminate()
  }
  onData(chunk) {
    if (this.closed) return
    try { this.buffer += this.decoder.decode(Buffer.from(chunk), { stream: true }) }
    catch { return this.protocolError() }
    let index
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 1)
      if (!line.trim()) continue
      let message
      try { message = JSON.parse(line) } catch { return this.protocolError() }
      if (!message || typeof message !== 'object' || Array.isArray(message)) return this.protocolError()
      if (message.method === undefined) {
        if (message.id == null || (message.result === undefined && !message.error)) return this.protocolError()
        const job = this.pending.get(message.id)
        if (!job) continue
        this.pending.delete(message.id)
        if (message.error) job.reject(Object.assign(new Error(message.error.message ?? 'codex error'), { code: message.error.code }))
        else job.resolve(message.result)
      } else if (typeof message.method !== 'string' || !message.method) {
        return this.protocolError()
      } else if (message.id !== undefined) {
        void this.handleServerRequest(message)
      } else {
        this.onEvent?.(message)
      }
    }
  }
  async handleServerRequest(message) {
    try {
      const decision = await this.onApproval?.(message.method, message.params)
      if (decision !== undefined) {
        this.write({ jsonrpc: '2.0', id: message.id, result: decision })
        return
      }
      if (String(message.method).includes('requestApproval')) {
        this.write({ jsonrpc: '2.0', id: message.id, result: { decision: 'decline' } })
      } else {
        this.write({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'server request not supported' } })
      }
    } catch {
      this.write({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'approval failed' } })
    }
  }
  request(method, params) {
    if (this.closed) return Promise.reject(Object.assign(new Error('codex app-server closed'), { code: 'codex-app-server-closed' }))
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      try { this.write({ jsonrpc: '2.0', id, method, params }) }
      catch (error) { this.pending.delete(id); reject(error) }
    })
  }
  notify(method, params) {
    if (this.closed) return
    this.write({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })
  }
  write(message) {
    this.handle.stdin.write(JSON.stringify(message) + '\n')
  }
  async startThread({ cwd, model, modelProvider, sandbox = 'read-only', approvalPolicy = 'on-request' }) {
    const params = {
      cwd,
      ...(model ? { model } : {}),
      ...(modelProvider ? { modelProvider } : {}),
      sandbox,
      approvalPolicy,
    }
    const response = await this.request('thread/start', params)
    return response?.thread ?? response
  }
  async resumeThread(threadId, params = {}) {
    const response = await this.request('thread/resume', { threadId, ...params })
    return response?.thread ?? response
  }
  async startTurn(threadId, text) {
    return await this.request('turn/start', {
      threadId,
      input: [{ type: 'text', text, text_elements: [] }],
    })
  }
  async steerTurn(threadId, turnId, text) {
    return await this.request('turn/steer', {
      threadId, turnId,
      input: [{ type: 'text', text, text_elements: [] }],
    })
  }
  async interrupt(threadId, turnId) {
    return await this.request('turn/interrupt', { threadId, turnId })
  }
  async close() {
    if (!this.handle) return
    this.handle.terminate()
    await this.exitPromise.promise
  }
}
