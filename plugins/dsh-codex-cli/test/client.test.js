import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const event = '{"type":"event","event":{"type":"item.completed","item":{"type":"agent_message","text":"中文🌞"}}}\n'
const success = '{"type":"outcome","outcome":{"ok":true}}'

// Mount the real registered panel, retaining hook state between button clicks.
async function mount(post) {
  let Panel, cursor, controls, stateReads = 0
  const state = [], effects = []
  const React = {
    useState(initial) {
      const i = cursor++
      if (!(i in state)) state[i] = initial
      return [state[i], next => { state[i] = typeof next === 'function' ? next(state[i]) : next }]
    },
    useRef: current => React.useState({ current })[0],
    useCallback: fn => React.useState(fn)[0],
    useEffect(fn, deps) {
      const i = cursor++
      if (!state[i] || deps.some((d, j) => d !== state[i][j])) effects.push(fn)
      state[i] = deps
    },
    createElement(type, props, child) {
      if (type === 'button') controls[child] = props
      if (props?.onChange) controls[type] = props
      if (type === 'p' && typeof child === 'string' && child.startsWith('remote: ')) controls.link = child
      if (props?.role === 'status') controls.status = child
      if (props?.role === 'log') controls.log = child.join('')
      return child
    },
  }
  const ctx = {
    effect: fn => fn(),
    locale: { register() {}, bind: () => key => key },
    slots: { inject: (_, fn) => fn(), register: (_, component) => { Panel = component } },
  }
  runInNewContext(source, {
    window: { __ModuleLoader__: { load: module => module.factory(() => React).apply(ctx) } },
    AbortController, TextDecoder,
    fetch: (url, options) => {
      if (options.method === 'POST') return post(url, options)
      if (url.endsWith('/state')) return Response.json({
        ok: true, status: {}, remote: { selected: 'peer', carrier: stateReads++ ? 'relay' : 'peer-online' },
      })
      return Response.json({ ok: true, models: [{ id: 'test' }] })
    },
  })
  function render() {
    cursor = 0
    controls = {}
    Panel()
    return controls
  }
  // First load state, then load the models for the selected provider.
  for (let pass = 0; pass < 2; pass++) {
    render()
    for (const effect of effects.splice(0)) effect()
    await setImmediate()
  }
  render().input.onChange({ target: { value: '/tmp' } })
  controls.textarea.onChange({ target: { value: 'test' } })
  assert.equal(render().run.disabled, false)
  return render
}

async function run(...chunks) {
  const panel = await mount(() => new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(Buffer.from(chunk))
      controller.close()
    },
  })))
  assert.equal(panel().link, 'remote: peer · online')
  await panel().run.onClick()
  await setImmediate()
  assert.equal(panel().link, 'remote: peer · relay')
  return panel()
}

test('a split UTF-8 event and a final outcome without a newline complete the task', async () => {
  const bytes = Buffer.from(event)
  const split = bytes.indexOf('🌞') + 1
  const result = await run(bytes.subarray(0, split), bytes.subarray(split), success)
  assert.equal(result.status, 'done')
  assert.equal(result.log, '中文🌞')
})

test('a stream with no outcome is incomplete', async () => {
  assert.match((await run(event)).status, /incomplete-task-stream/)
})

test('malformed lines, trailing data and invalid UTF-8 cannot yield success', async () => {
  assert.match((await run('bad\n', success + '\n')).status, /invalid-task-stream/)
  assert.match((await run(success + '\n', '{"type":')).status, /invalid-task-stream/)
  assert.match((await run(success + '\n', [0xe4, 0xb8])).status, /invalid-task-stream/)
  assert.match((await run('{"type":"event","event":{"type":"msg","text":"', [0xff], '"}}\n', success + '\n')).status, /invalid-task-stream/)
})

test('cancel aborts only the panel’s run request without posting a global cancel', async () => {
  const requests = []
  const panel = await mount((url, { signal }) => {
    requests.push({ url, signal })
    if (signal) return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
  })
  const pending = panel().run.onClick()
  assert.equal(panel().cancel.disabled, false)
  await panel().cancel.onClick()
  assert.equal(requests[0].signal.aborted, true)
  await pending
  assert.deepEqual(requests.map(req => req.url), ['/codex-cli/api/run'])
  assert.equal(panel().status, 'cancelled')
})

test('stderr lines are shown in output without invalidating the stream', async () => {
  const result = await run('{"type":"stderr","text":"diagnostic\\n"}\n', success + '\n')
  assert.equal(result.status, 'done')
  assert.match(result.log, /diagnostic/)
})
