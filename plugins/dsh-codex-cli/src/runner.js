// Codex CLI task runner (codex exec --json) and shared provider/catalog
// argument construction. No application-level model timeout, output cap,
// retry budget or request-count gate is added here.
import { mkdir } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { discoverCodexCandidates } from './candidates.js'
import { chooseTemplate, providerToml, readCodexModels, writeCatalog } from './catalog.js'

export const MIN_CODEX_VERSION = [0, 180, 0]

export function parseCodexVersion(text) {
  const match = /v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(text ?? ''))
  if (!match) return null
  return {
    major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]),
    prerelease: match[4] ?? null, raw: match[0],
  }
}

export function isSupportedCodexVersion(version) {
  if (!version) return false
  const base = [version.major, version.minor, version.patch]
  for (let i = 0; i < 3; i++) {
    if (base[i] > MIN_CODEX_VERSION[i]) return true
    if (base[i] < MIN_CODEX_VERSION[i]) return false
  }
  return true
}

export function isAgentMessageEvent(event) {
  if (!event || typeof event !== 'object') return false
  const type = String(event.type ?? '')
  const itemType = String(event.item?.type ?? '')
  const message = type === 'item.completed' ? event.item : event
  const agent = /^(agent|assistant)[_-]?message$/i.test(message?.type) ||
    (type === 'item.completed' && message?.role === 'assistant' && /message/i.test(itemType || 'message'))
  if (!agent) return false
  const content = message.text ?? message.message ?? message.content
  if (Array.isArray(content)) return content.some(part => typeof part?.text === 'string' && part.text.length > 0)
  return typeof content === 'string' && content.length > 0
}

export function isErrorEvent(event) {
  if (!event || typeof event !== 'object') return false
  const type = String(event.type ?? '')
  if (['error', 'turn.failed', 'turn_failed', 'task_failed', 'stream_error'].includes(type)) return true
  if (type === 'turn.completed' && ['failed', 'error'].includes(event.turn?.status)) return true
  if (event.error && (type === '' || /error|failed/i.test(type))) return true
  return false
}

export class EventQueue {
  constructor() { this.items = []; this.waiters = []; this.ended = false; this.error = null }
  push(value) {
    if (this.waiters.length) this.waiters.shift().resolve({ value, done: false })
    else this.items.push(value)
  }
  end() {
    this.ended = true
    for (const waiter of this.waiters.splice(0)) waiter.resolve({ value: undefined, done: true })
  }
  fail(error) {
    this.error = error
    for (const waiter of this.waiters.splice(0)) waiter.reject(error)
  }
  async next() {
    if (this.items.length) return { value: this.items.shift(), done: false }
    if (this.error) throw this.error
    if (this.ended) return { value: undefined, done: true }
    return await new Promise((resolve, reject) => this.waiters.push({ resolve, reject }))
  }
  async *[Symbol.asyncIterator]() {
    while (true) {
      const item = await this.next()
      if (item.done) return
      yield item.value
    }
  }
}

async function collect(stream) {
  if (!stream) return ''
  const chunks = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

export async function buildProviderArgs({ ctx, codex, remote, dataDir, model, template, env }) {
  const bridge = await remote.bridge()
  const providerId = bridge.providerId ?? 'dsh_omlx'
  const catalog = await writeCatalog({
    ctx, codex, dataDir, models: bridge.models ?? [], selectedModel: model,
    ...(template ? { template } : {}), ...(env ? { env } : {}),
  })
  const args = [
    '-c', providerToml(bridge, providerId),
    '-c', 'model_provider=' + JSON.stringify(providerId),
    ...(catalog ? ['-c', 'model_catalog_json=' + JSON.stringify(catalog)] : []),
  ]
  return { args, provider: providerId, token: bridge.token, catalog }
}

function versionRank(raw) {
  const version = parseCodexVersion(raw)
  return version ? version.major * 1_000_000 + version.minor * 1_000 + version.patch : -1
}

export function createRunner({ ctx, dataDir, config = {}, getRemote, emit, discover = discoverCodexCandidates }) {
  const baseEnv = config.codexHome ? { CODEX_HOME: config.codexHome } : undefined
  const tasks = new Set()
  let disposed = false
  const selectionFile = path.join(dataDir, 'codex.json')
  const versionCache = new Map()
  let candidatesCache = null
  const CANDIDATES_TTL_MS = 30_000
  function readSelection() {
    try {
      const value = JSON.parse(readFileSync(selectionFile, 'utf8'))
      return typeof value?.codexBin === 'string' && value.codexBin ? value.codexBin : null
    } catch { return null }
  }
  function writeSelection(codexBin) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 })
    const temp = selectionFile + '.' + randomUUID()
    try {
      writeFileSync(temp, JSON.stringify({ codexBin: codexBin ?? null }) + '\n', { mode: 0o600, flag: 'wx' })
      renameSync(temp, selectionFile)
    } finally { rmSync(temp, { force: true }) }
  }
  async function probeVersion(codex) {
    if (versionCache.has(codex)) return versionCache.get(codex)
    let result
    try {
      await mkdir(dataDir, { recursive: true, mode: 0o700 })
      const handle = ctx.subprocess.spawn({
        argv: [codex, '--version'], cwd: dataDir,
        stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
        graceMs: 5000,
        ...(baseEnv ? { env: baseEnv } : {}),
      })
      const [stdout] = await Promise.all([collect(handle.stdout), collect(handle.stderr)])
      let outcome
      try { outcome = await handle.done } catch (error) {
        throw Object.assign(new Error('codex version check failed'), { code: 'codex-version-unknown', cause: error })
      }
      if (outcome.exitCode !== 0) throw Object.assign(new Error('codex version check failed'), { code: 'codex-version-unknown' })
      const version = parseCodexVersion(stdout)
      if (!version) throw Object.assign(new Error('codex version unknown'), { code: 'codex-version-unknown' })
      if (!isSupportedCodexVersion(version)) throw Object.assign(new Error('codex version unsupported: ' + version.raw), { code: 'codex-version-unsupported', version: version.raw })
      result = { ok: true, raw: version.raw, version }
    } catch (error) {
      result = { ok: false, code: error.code ?? 'codex-version-unknown', error }
    }
    versionCache.set(codex, result)
    return result
  }
  const runner = {
    template: null,
    templateCodex: null,
    versionInfo: null,
    get active() { return [...tasks].at(-1) ?? null },
    onStderr: null,
    async candidates({ refresh = false } = {}) {
      if (refresh) versionCache.clear()
      if (!refresh && candidatesCache && Date.now() - candidatesCache.at < CANDIDATES_TTL_MS) return candidatesCache.list
      const entries = []
      const add = (codex, source, label) => { if (typeof codex === 'string' && codex) entries.push({ path: codex, source, label }) }
      if (config.codexBin) add(config.codexBin, 'config', '配置 codexBin')
      const selected = readSelection()
      if (selected) add(selected, 'selected', '手动选择')
      try {
        const executable = await ctx.subprocess.resolveExecutable('codex')
        if (executable) add(executable, 'path', 'PATH')
      } catch {}
      for (const candidate of discover()) add(candidate.path, candidate.source, candidate.label)
      const seen = new Set()
      const list = []
      for (const entry of entries) {
        const resolved = path.resolve(entry.path)
        const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved
        if (seen.has(key)) continue
        seen.add(key)
        const probed = await probeVersion(entry.path)
        list.push({
          ...entry,
          version: probed.ok ? probed.raw : null,
          supported: probed.ok,
          error: probed.ok ? null : probed.code,
        })
      }
      candidatesCache = { at: Date.now(), list }
      return list
    },
    selection() { return readSelection() },
    async selectCodex(codexBin) {
      if (codexBin === null || codexBin === undefined || codexBin === '') {
        writeSelection(null)
        this.versionInfo = null
        candidatesCache = null
        return null
      }
      if (typeof codexBin !== 'string' || !codexBin) throw Object.assign(new Error('invalid-codex'), { status: 400, code: 'invalid-codex' })
      if (!existsSync(codexBin)) throw Object.assign(new Error('codex-not-found'), { status: 400, code: 'codex-not-found' })
      writeSelection(codexBin)
      versionCache.delete(codexBin)
      candidatesCache = null
      this.versionInfo = null
      return codexBin
    },
    async resolveCodex() {
      if (config.codexBin) return config.codexBin
      const selected = readSelection()
      if (selected) return selected
      try {
        const executable = await ctx.subprocess.resolveExecutable('codex')
        if (executable) return executable
      } catch (error) {
        if (error?.code && !['SUBPROCESS_EXECUTABLE_NOT_FOUND', 'ENOENT'].includes(error.code)) throw error
      }
      const candidates = await this.candidates()
      const usable = candidates.filter(candidate => candidate.supported)
      if (usable.length) {
        const ranked = [...usable].sort((left, right) => versionRank(right.version) - versionRank(left.version))
        return ranked[0].path
      }
      if (candidates.length) return candidates[0].path
      throw Object.assign(new Error('codex not found'), { code: 'codex-not-found' })
    },
    async checkVersion(codex) {
      if (this.versionInfo?.codex === codex) {
        if (this.versionInfo.error) throw this.versionInfo.error
        return this.versionInfo
      }
      const probed = await probeVersion(codex)
      if (!probed.ok) {
        this.versionInfo = { codex, error: probed.error }
        throw probed.error
      }
      this.versionInfo = { codex, version: probed.version, raw: probed.raw }
      return this.versionInfo
    },
    async readTemplate(codex) {
      const key = codex + '|' + (this.versionInfo?.raw ?? '')
      if (this.template && this.templateCodex === key) return this.template
      await mkdir(dataDir, { recursive: true, mode: 0o700 })
      const models = await readCodexModels({ ctx, codex, dataDir, env: baseEnv })
      const template = chooseTemplate(models)
      if (!template) throw Object.assign(new Error('codex model template missing'), { code: 'codex-template-failed' })
      this.template = template
      this.templateCodex = key
      return template
    },
    async localModels() {
      const codex = await this.resolveCodex()
      await this.checkVersion(codex)
      const models = await readCodexModels({ ctx, codex, dataDir, env: baseEnv })
      return models.map(model => ({
        id: model.slug,
        displayName: model.display_name ?? model.slug,
        source: 'codex',
        visibility: model.visibility ?? null,
        contextWindow: Number.isInteger(model.context_window) ? model.context_window : null,
        maxOutputTokens: null,
        inputModalities: Array.isArray(model.input_modalities) ? model.input_modalities : ['text'],
        reasoningLevels: [],
      }))
    },
    async run(input) {
      if (disposed) throw Object.assign(new Error('codex runner disposed'), { code: 'codex-disposed' })
      const controller = new AbortController()
      const signal = input.signal ? AbortSignal.any([controller.signal, input.signal]) : controller.signal
      const task = { cancel: () => controller.abort(Object.assign(new Error('cancelled'), { code: 'codex-cancelled' })) }
      // Register before checking the binary or building the catalog. A caller
      // may disconnect or unload the plugin while those steps are in flight.
      tasks.add(task)
      try {
        Object.assign(task, await this.startExec(input, signal))
        task.outcome.finally(() => tasks.delete(task))
        return task
      } catch (error) {
        tasks.delete(task)
        throw error
      }
    },
    async startExec({ cwd, model, prompt, sandbox = 'read-only', provider, skipGitRepoCheck = true, onStderr }, signal) {
      signal.throwIfAborted()
      if (!['read-only', 'workspace-write', 'danger-full-access'].includes(sandbox)) {
        throw Object.assign(new Error('invalid sandbox'), { code: 'invalid-sandbox', status: 400 })
      }
      if (typeof cwd !== 'string' || !cwd) throw Object.assign(new Error('invalid cwd'), { code: 'invalid-cwd', status: 400 })
      if (typeof prompt !== 'string') throw Object.assign(new Error('invalid prompt'), { code: 'invalid-prompt', status: 400 })
      const codex = await this.resolveCodex()
      signal.throwIfAborted()
      await this.checkVersion(codex)
      signal.throwIfAborted()
      let source = provider
      if (!source) source = getRemote() ? 'remote' : 'local'
      let built = null
      if (source === 'remote') {
        const remote = getRemote()
        if (!remote) throw Object.assign(new Error('remote omlx unavailable'), { code: 'remote-unavailable', status: 503 })
        const template = await this.readTemplate(codex)
        signal.throwIfAborted()
        built = await buildProviderArgs({ ctx, codex, remote, dataDir, model, template, env: baseEnv })
        signal.throwIfAborted()
      } else if (source !== 'local') {
        throw Object.assign(new Error('invalid provider'), { code: 'invalid-provider', status: 400 })
      }
      const argv = [
        codex,
        ...(built ? built.args : []),
        '-c', 'approval_policy="never"',
        'exec', '--json',
        '-C', cwd,
        '-s', sandbox,
        ...(model ? ['-m', model] : []),
        ...(skipGitRepoCheck ? ['--skip-git-repo-check'] : []),
      ]
      const env = {
        ...(config.codexHome ? { CODEX_HOME: config.codexHome } : {}),
        ...(built ? { DSH_OMLX_BRIDGE_TOKEN: built.token } : {}),
      }
      const handle = ctx.subprocess.spawn({
        argv, cwd,
        stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
        graceMs: 5000,
        env,
      })
      handle.stdin.on?.('error', () => {})
      try { handle.stdin.end(prompt) } catch (error) {
        handle.terminate()
        throw Object.assign(new Error('codex stdin failed'), { code: 'codex-spawn-failed', cause: error })
      }
      const terminate = () => handle.terminate()
      signal.addEventListener('abort', terminate, { once: true })
      if (handle.stderr) {
        void (async () => {
          try {
            for await (const chunk of handle.stderr) {
              const text = Buffer.from(chunk).toString()
              this.onStderr?.(text)
              onStderr?.(text)
            }
          } catch {}
        })()
      }
      const queue = new EventQueue()
      const state = { sawAgentMessage: false, errorEvent: null, turnCompleted: false, terminalFailed: false, parseError: false }
      const parsed = (async () => {
        let buffer = ''
        const accept = line => {
          if (!line.trim()) return
          let event
          try { event = JSON.parse(line) } catch {
            state.parseError = true
            event = { type: 'raw', line }
          }
          if (!event || typeof event.type !== 'string') state.parseError = true
          if (event?.type === 'turn.started') {
            state.turnCompleted = false
            state.sawAgentMessage = false
          }
          if (event?.type === 'turn.completed') {
            const status = event.turn?.status ?? event.status
            if (status == null || status === 'completed') state.turnCompleted = true
            else state.terminalFailed = true
          }
          if (event?.type === 'turn.failed') state.terminalFailed = true
          if (isAgentMessageEvent(event)) {
            state.sawAgentMessage = true
            state.turnCompleted = false
          }
          if (isErrorEvent(event)) state.errorEvent = event
          queue.push(event)
          emit?.('event', event)
        }
        try {
          const decoder = new TextDecoder('utf-8', { fatal: true })
          for await (const chunk of handle.stdout) {
            buffer += decoder.decode(Buffer.from(chunk), { stream: true })
            let index
            while ((index = buffer.indexOf('\n')) >= 0) {
              const line = buffer.slice(0, index)
              buffer = buffer.slice(index + 1)
              accept(line)
            }
          }
          buffer += decoder.decode()
          if (buffer.trim()) accept(buffer)
          queue.end()
        } catch (error) {
          state.parseError = true
          // A broken stdout can no longer complete the task. Do not leave a
          // child waiting for the consumer to drain a stream it cannot read.
          handle.terminate?.()
          queue.fail(error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA'
            ? Object.assign(Error('invalid Codex UTF-8'), { code: 'codex-output-invalid' })
            : error)
        }
      })()
      const outcome = (async () => {
        let facts
        let failure = null
        try { facts = await handle.done } catch (error) { failure = error; facts = { exitCode: null, signal: null } }
        signal.removeEventListener('abort', terminate)
        await parsed
        const ok = !failure && !signal.aborted && facts.exitCode === 0 && !facts.signal && state.sawAgentMessage &&
          !state.errorEvent && !state.parseError && state.turnCompleted && !state.terminalFailed
        let code = null
        if (!ok) {
          if (signal.aborted) code = 'codex-cancelled'
          else if (failure) code = 'codex-spawn-failed'
          else if (facts.signal) code = 'codex-cancelled'
          else if (facts.exitCode !== 0) code = 'codex-exit-nonzero'
          else if (state.parseError) code = 'codex-output-invalid'
          else if (state.errorEvent) code = 'codex-error-event'
          else if (state.terminalFailed) code = 'codex-turn-incomplete'
          else if (!state.sawAgentMessage) code = 'no-agent-message'
          else if (!state.turnCompleted) code = 'codex-no-terminal-event'
        }
        return {
          exitCode: facts.exitCode ?? null, signal: facts.signal ?? null, ok, code,
          sawAgentMessage: state.sawAgentMessage, errorEvent: state.errorEvent ?? null,
          turnCompleted: state.turnCompleted, parseError: state.parseError,
        }
      })()
      return { provider: source, events: queue, outcome }
    },
    cancel() { this.active?.cancel() },
    dispose() {
      disposed = true
      for (const task of tasks) task.cancel()
    },
  }
  return runner
}
