/**
 * Browser half of dsh-codex-cli: settings panel for Codex status, model source,
 * working directory, sandbox, task prompt and streaming output.
 */
window.__ModuleLoader__.load({
  id: 'dsh-codex-cli',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState, useCallback, useRef } = React
    const NS = 'codex-cli'
    const API = '/codex-cli/api'
    const TEXT = {
      zh: {
        direct: '直连', relay: '中继', punching: '打洞中', offline: '离线', online: '在线',
        writeWarning: '允许修改工作目录内的文件。非交互任务不会逐项请求确认。',
        fullWarning: '已关闭沙箱限制。任务可以修改工作目录外的文件，执行前请确认你信任任务内容。',
        title: 'Codex CLI', loading: '加载中…', refresh: '刷新', run: '运行任务', cancel: '取消',
        codex: 'Codex', version: '版本', remote: '远端 oMLX', available: '已连接', unavailable: '未连接',
        source: '模型来源', local: '本地 Codex', remoteSource: '远端 oMLX', model: '模型', cwd: '工作目录',
        sandbox: '沙箱', prompt: '任务内容', output: '输出', running: '运行中…', noModels: '没有可选模型',
        unknown: '元数据未知', idle: '空闲', done: '完成', failed: '失败', cancelled: '已取消', tokenHint: '桥 token 只在 Host 与 Codex 子进程之间传递，不会显示或写入浏览器。',
        cli: 'Codex CLI 程序', cliAuto: '自动（按版本选择）', cliUnsupported: '版本不支持', cliHint: '自动搜索 VS Code 扩展、Codex 客户端、插件依赖与独立安装；按版本手动选择后立即生效。', cliConfigHint: '配置 codexBin 已固定该程序；要改回自动选择请删除 profile 中的 codexBin。',
      },
      en: {
        direct: 'direct', relay: 'relay', punching: 'punching', offline: 'offline', online: 'online',
        writeWarning: 'This task can edit files in the workspace without asking for confirmation.',
        fullWarning: 'The sandbox is disabled. This task can edit files outside the workspace. Run only trusted tasks.',
        title: 'Codex CLI', loading: 'Loading…', refresh: 'Refresh', run: 'Run task', cancel: 'Cancel',
        codex: 'Codex', version: 'Version', remote: 'Remote oMLX', available: 'connected', unavailable: 'not connected',
        source: 'Model source', local: 'Local Codex', remoteSource: 'Remote oMLX', model: 'Model', cwd: 'Working directory',
        sandbox: 'Sandbox', prompt: 'Task prompt', output: 'Output', running: 'Running…',
        cli: 'Codex CLI program', cliAuto: 'Auto (by version)', cliUnsupported: 'unsupported version', cliHint: 'Searches VS Code extensions, the Codex client, plugin dependencies and standalone installs; pick one by version and it applies immediately.', cliConfigHint: 'codexBin in the profile fixes this program; remove it there to return to automatic selection.', noModels: 'No models available',
        unknown: 'metadata unknown', idle: 'idle', done: 'done', failed: 'failed', cancelled: 'cancelled', tokenHint: 'The bridge token travels only between the Host and the Codex child process; it is never shown or stored in the browser.',
      },
    }
    // Commit the outcome only at EOF. A partial or malformed tail invalidates
    // even a previously received success record.
    async function readOutcome(body, onEvent) {
      if (!body) throw Error('incomplete-task-stream')
      const reader = body.getReader()
      const decoder = new TextDecoder('utf-8', { fatal: true })
      let buffer = ''
      let outcome
      const accept = line => {
        if (!line.trim()) return
        if (outcome) throw Error('invalid-task-stream')
        let message
        try { message = JSON.parse(line) } catch { throw Error('invalid-task-stream') }
        if (message?.type === 'error') throw Error(message.code ?? 'run-failed')
        if (message?.type === 'stderr' && typeof message.text === 'string') onEvent({ type: 'stderr', text: message.text })
        else if (message?.type === 'event' && typeof message.event?.type === 'string') onEvent(message.event)
        else if (message?.type === 'outcome' && typeof message.outcome?.ok === 'boolean') outcome = message.outcome
        else throw Error('invalid-task-stream')
      }
      try {
        while (true) {
          const { value, done } = await reader.read()
          try { buffer += decoder.decode(value, { stream: !done }) }
          catch { throw Error('invalid-task-stream') }
          const lines = buffer.split('\n')
          buffer = lines.pop()
          for (const line of lines) accept(line)
          if (done) break
        }
        accept(buffer)
        if (!outcome) throw Error('incomplete-task-stream')
        return outcome
      } catch (error) {
        void reader.cancel().catch(() => {})
        throw error
      } finally { reader.releaseLock() }
    }
    return {
      name: 'dsh-codex-cli',
      inject: ['slots', 'locale'],
      apply(ctx) {
        for (const [locale, dict] of Object.entries(TEXT)) {
          ctx.effect(() => ctx.locale.register(NS, locale, dict), 'codex-cli: ' + locale)
        }
        const t = ctx.locale.bind(NS)
        function Panel() {
          const [state, setState] = useState(null)
          const [models, setModels] = useState([])
          const [source, setSource] = useState('remote')
          const [model, setModel] = useState('')
          const [cwd, setCwd] = useState('')
          const [sandbox, setSandbox] = useState('read-only')
          const [prompt, setPrompt] = useState('')
          const [running, setRunning] = useState(false)
          const [outcome, setOutcome] = useState(null)
          const [error, setError] = useState('')
          const [events, setEvents] = useState([])
          const abortRef = useRef(null)
          const stateRequest = useRef(0)
          const load = useCallback(async (refreshLink = false, refreshCandidates = false) => {
            const revision = ++stateRequest.current
            try {
              const response = await fetch(API + '/state' + (refreshCandidates ? '?refresh=1' : ''), { credentials: 'same-origin' })
              const value = await response.json()
              if (!response.ok || value.ok === false) throw Object.assign(Error(value.code ?? 'failed'), { code: value.code })
              if (revision !== stateRequest.current) return
              // Opening the first request can change the carrier to relay.
              // Updating the link alone must not overwrite the task result.
              if (refreshLink) setState(previous => ({ ...previous, remote: value.remote }))
              else { setState(value); setError('') }
            } catch (e) {
              if (!refreshLink && revision === stateRequest.current) setError(e.code ?? e.message ?? 'failed')
            }
          }, [])
          useEffect(() => { void load() }, [load])
          useEffect(() => {
            if (!state) return
            let current = true
            const loadModels = async () => {
              try {
                const response = await fetch(API + '/models?remote=' + (source === 'remote' ? '1' : '0'), { credentials: 'same-origin' })
                const value = await response.json()
                if (!response.ok || value.ok === false) throw Error(value.code ?? 'failed')
                if (!current) return
                const list = value.models ?? []
                setModels(list)
                setModel(id => list.some(item => item.id === id) ? id : (list[0]?.id ?? ''))
                setError('')
              } catch (error) {
                if (current) { setModels([]); setModel(''); setError(error.message ?? 'failed') }
              }
            }
            void loadModels()
            return () => { current = false }
          }, [state?.status, source])
          const run = async () => {
            setRunning(true); setOutcome(null); setEvents([]); setError('')
            const controller = new AbortController()
            abortRef.current = controller
            try {
              const response = await fetch(API + '/run', {
                method: 'POST', credentials: 'same-origin', signal: controller.signal,
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ cwd, model, prompt, sandbox, provider: source }),
              })
              if (!response.ok) {
                const value = await response.json().catch(() => ({}))
                throw Object.assign(Error(value.code ?? 'run-failed'), { code: value.code ?? 'run-failed' })
              }
              const result = await readOutcome(response.body, event => setEvents(list => [...list, event]))
              if (!controller.signal.aborted) setOutcome(result)
            } catch (e) {
              if (!controller.signal.aborted) setError(e.message ?? 'run-failed')
            } finally {
              setRunning(false)
              abortRef.current = null
              void load(true)
            }
          }
          const selectCli = async value => {
            setError('')
            try {
              const response = await fetch(API + '/cli', {
                method: 'POST', credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(value ? { codexBin: value } : { auto: true }),
              })
              const result = await response.json().catch(() => ({}))
              if (!response.ok || result.ok === false) throw Object.assign(Error(result.code ?? 'failed'), { code: result.code })
              await load()
            } catch (e) { setError(e.message ?? 'failed') }
          }
          const cancel = () => {
            // The Host ties disconnect to this run, including its setup phase.
            // A global /cancel could interrupt a turn owned by a different tab.
            abortRef.current?.abort()
            setOutcome({ ok: false, code: 'cancelled' })
          }
          if (!state) return h('section', { 'data-plugin': 'codex-cli' }, h('h2', null, t('title')), h('p', { role: 'status' }, error || t('loading')))
          const status = state.status ?? {}
          const carrier = state.remote?.carrier
          const carrierLabel = t(['direct', 'relay', 'punching', 'offline'].includes(carrier) ? carrier : 'online')
          const field = { style: { display: 'grid', gap: '0.25rem', minWidth: 0 } }
          const control = { minWidth: 0, width: '100%', boxSizing: 'border-box' }
          return h('section', { 'data-plugin': 'codex-cli', style: { display: 'grid', gap: '0.65rem', gridTemplateColumns: 'minmax(0, 1fr)', overflowWrap: 'anywhere' } },
            h('h2', null, t('title')),
            h('p', null, t('codex') + ': ' + (status.codex ?? '—') + ' · ' + t('version') + ': ' + (status.version ?? status.error ?? '—')),
            h('label', field, t('cli') + ' ',
              h('select', { style: control, value: state.selection ?? '', disabled: running || Boolean(state.configCodex), onChange: e => selectCli(e.target.value) },
                h('option', { value: '' }, t('cliAuto')),
                (state.candidates ?? []).map(candidate => h('option', { key: candidate.path, value: candidate.path },
                  (candidate.label ?? candidate.source) + ' · ' + (candidate.version ?? candidate.error ?? '?') +
                  (candidate.supported ? '' : ' · ' + t('cliUnsupported')) + ' · ' + candidate.path)))),
            h('p', null, state.configCodex ? t('cliConfigHint') : t('cliHint')),
            h('p', null, t('remote') + ': ' + (state.remote?.selected ? state.remote.selected + ' · ' + carrierLabel : t('unavailable'))),
            h('p', null, t('tokenHint')),
            h('div', null,
              h('button', { type: 'button', disabled: running, onClick: () => load(false, true) }, t('refresh'))),
            h('label', field, t('source') + ' ',
              h('select', { style: control, value: source, disabled: running, onChange: e => { setModels([]); setModel(''); setSource(e.target.value) } },
                h('option', { value: 'remote' }, t('remoteSource')),
                h('option', { value: 'local' }, t('local')))),
            h('label', field, t('model') + ' ',
              h('select', { style: control, value: model, disabled: running, onChange: e => setModel(e.target.value) },
                models.length === 0 ? h('option', { value: '' }, t('noModels')) : models.map(item => h('option', { key: item.id, value: item.id },
                  item.id + (item.contextWindow != null ? ' · ' + item.contextWindow + ' ctx' : ' · ' + t('unknown')))))),
            h('label', field, t('cwd') + ' ',
              h('input', { style: control, value: cwd, disabled: running, onChange: e => setCwd(e.target.value) })),
            h('label', field, t('sandbox') + ' ',
              h('select', { style: control, value: sandbox, disabled: running, onChange: e => setSandbox(e.target.value) },
                h('option', { value: 'read-only' }, 'read-only'),
                h('option', { value: 'workspace-write' }, 'workspace-write'),
                h('option', { value: 'danger-full-access' }, 'danger-full-access'))),
            sandbox !== 'read-only' && h('p', { role: 'alert' }, t(sandbox === 'workspace-write' ? 'writeWarning' : 'fullWarning')),
            h('label', field, t('prompt'),
              h('textarea', { style: control, value: prompt, disabled: running, rows: 4, onChange: e => setPrompt(e.target.value) })),
            h('div', null,
              h('button', { type: 'button', disabled: running || !model || !cwd.trim() || !prompt.trim(), onClick: () => run() }, running ? t('running') : t('run')),
              h('button', { type: 'button', disabled: !running, onClick: cancel }, t('cancel'))),
            h('p', { role: 'status' }, running ? t('running') : error ? t('failed') + ' · ' + error : outcome ? (outcome.ok ? t('done') : (outcome.code === 'cancelled' || outcome.code === 'codex-cancelled' ? t('cancelled') : t('failed') + ' · ' + (outcome.code ?? ''))) : t('idle')),
            h('h3', null, t('output')),
            h('div', { role: 'log', 'aria-label': t('output'), style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } },
              events.map((event, index) => event.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string'
                ? h('p', { key: index }, event.item.text)
                : event.type === 'stderr' && typeof event.text === 'string'
                  ? h('pre', { key: index, style: { margin: 0, opacity: 0.75, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, event.text)
                  : h('div', { key: index }, h('code', null, JSON.stringify(event))))),
          )
        }
        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'codex-cli', order: 43, locale: NS, label: () => t('title'),
        }, Panel)), 'codex-cli: settings section')
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: 'codex-cli', locale: NS, label: () => t('title'),
        }, Panel)), 'codex-cli: main panel')
      },
    }
  },
})
