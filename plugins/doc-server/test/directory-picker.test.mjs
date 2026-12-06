import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

// Exercise the button registered with DSH. Keep Host calls observable without
// launching an OS file chooser during the plugin's standalone Node test run.
function mount(workspace) {
  let view, choose, spec
  const updates = []
  const starts = []
  const react = {
    Component: class {},
    createElement(type, props, ...children) {
      if (type === 'button' && children.includes('view.chooseDirectory')) choose = props.onClick
      return { type, props, children }
    },
    useSyncExternalStore: (_, read) => read(),
    useState: initial => [initial, next => updates.push(next)],
    useRef: current => ({ current }),
    useMemo: read => read(),
    useEffect() {},
  }
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load: value => { spec = value } } },
    AbortController, URL,
    fetch: async (url, init) => {
      assert.equal(url, '/doc-server/api/start')
      starts.push(JSON.parse(init.body))
      return { ok: true, json: async () => ({ ok: true }) }
    },
  })
  spec.factory(() => react).apply({
    get: key => key === 'uiWorkspace' ? workspace : undefined,
    effect() {}, inject() {},
    locale: { bind: () => key => key },
    slots: {
      inject: (name, enter) => { if (name === 'conversation.view') enter() },
      register: (_, component) => { view = component },
    },
  })
  const shell = view({ sessionId: 'S', t: key => key, useSessions: read => read({ byId: { S: { cwd: '/docs' } } }) })
  const body = shell.children[0]
  body.type(body.props)
  return { choose, starts, updates }
}

test('browse-only Host selects a listed directory without calling native pick', async () => {
  const listing = { path: '/docs/chosen', entries: [], crumbs: [] }
  const entry = mount({
    listDirectory: async path => { assert.equal(path, '/docs'); return listing },
    pickDirectory() { assert.fail('browse Hosts cannot open a native picker') },
  })
  const pending = entry.choose()
  await new Promise(resolve => setImmediate(resolve))
  const browser = entry.updates.find(update => update?.request)
  assert.equal(browser.initial, listing)
  browser.request.onPicked(listing.path)
  await pending
  assert.deepEqual(entry.starts, [{ sessionId: 'S', directory: listing.path }])
})

test('a Host reporting native capability uses its picker and preserves cancellation', async () => {
  let picks = 0
  const entry = mount({
    async listDirectory() {
      throw Object.assign(new Error('native'), {
        rpcError: { code: 'directory-picker/unavailable', details: { capability: 'native' } },
      })
    },
    async pickDirectory() { return ++picks === 1 ? null : '/native' },
  })
  await entry.choose()
  assert.deepEqual(entry.starts, [])
  await entry.choose()
  assert.deepEqual(entry.starts, [{ sessionId: 'S', directory: '/native' }])
})

test('a denied directory listing surfaces the denial without opening a native chooser', async () => {
  const entry = mount({
    async listDirectory() { throw new Error('permission denied') },
    pickDirectory() { assert.fail('unexpected native picker') },
  })
  await entry.choose()
  assert.ok(entry.updates.includes('permission denied'))
  assert.deepEqual(entry.starts, [])
})

test('NC settles a mounted picker once, including a synchronous callback', async () => {
  let disposals = 0
  const entry = mount({
    requestDirectoryPick(request) {
      request.onPicked('/nc')
      request.onCancel()
      return () => { disposals++ }
    },
  })
  await entry.choose()
  assert.deepEqual(entry.starts, [{ sessionId: 'S', directory: '/nc' }])
  assert.equal(disposals, 1)
})
