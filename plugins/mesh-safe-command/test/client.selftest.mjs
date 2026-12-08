import { JSDOM } from 'jsdom'
import React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

const PLUGIN = new URL('../client.js', import.meta.url).href

const dom = new JSDOM('<!doctype html><html><body><div id="dock"></div><div id="settings"></div></body></html>', { url: 'http://localhost/' })
global.window = dom.window
global.document = dom.window.document
Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true, writable: true })
global.HTMLElement = dom.window.HTMLElement
global.Event = dom.window.Event
global.MouseEvent = dom.window.MouseEvent
global.IS_REACT_ACT_ENVIRONMENT = true

const fetchCalls = []
const mock = {
  '/library': [
    { id: 'c1', hasTextOutput: true, deleted: false, text: 'hello-text', title: 'hello' },
    { id: 'c2', hasTextOutput: false, deleted: false, text: '', title: 'off-command', locked: true },
  ],
  '/binding': { sessionId: 's1', sessionSelected: [], quickReplies: [{ id: 'qr_a', title: 'qr-a', content: 'qr-a-text' }], sessionEnabled: true, disable: 'inherit' },
  '/bindings': [{ sessionId: 's1', sessionEnabled: true, sessionSelected: [], quickReplies: [], disable: 'inherit' }],
  '/binding/ensure': { sessionId: 's1' },
  '/drafts/session': [],
  '/state': { state: { enabled: false, remoteSelected: [], version: '0.1.0-test', policy: { perPeerDailyCap: 200 } } },
  '/drafts': [],
  '/audit': [{ at: '2026-12-08T06:00:00.000Z', outcome: 'ok', code: null, gate: null, op: 'session/list' }],
  '/enable': { enabled: true },
  '/remote-selected': {},
}
global.fetch = async url => {
  const route = String(url).replace('/mesh-safe-command/api', '')
  fetchCalls.push(route)
  return { json: async () => mock[route] ?? {} }
}

let captured = null
global.window.__ModuleLoader__ = { load: mod => { captured = mod } }
await import(PLUGIN)

const primitives = {
  SegmentedTabs: ({ items, value, onChange, label }) => React.createElement('div', { role: 'tablist', 'aria-label': label },
    items.map(it => React.createElement('button', {
      key: it.value, role: 'tab', id: it.id, 'aria-selected': value === it.value,
      onClick: () => onChange(it.value),
    }, it.label))),
  Tag: ({ tone, children }) => React.createElement('span', { className: 'tag', 'data-tone': tone }, children),
  Modal: ({ open, title, children, footer }) => open
    ? React.createElement('div', { role: 'dialog', 'aria-label': title }, children, footer)
    : null,
}

const mod = captured.factory(name => {
  if (name === 'react') return React
  if (name === '@deepseek-ai/dsh-client-store') return { createSnapshotStore: () => ({}) }
  if (name === '@deepseek-ai/dsh-client-ui-primitives') return primitives
  throw new Error('unexpected require ' + name)
})

const registered = {}
const localeDict = {}
const ctx = {
  inject: (deps, cb) => cb(ctx),
  effect: fn => fn(),
  locale: {
    register: (ns, locale, dict) => { localeDict[locale] = dict },
    getSnapshot: () => ({ locale: 'zh' }),
  },
  slots: {
    inject: (name, fn) => { fn() },
    register: (def, Comp) => { registered[def.name + '#' + (def.id ?? '')] = Comp; return Comp },
  },
  commandUi: { register: () => {} },
}
mod.apply(ctx)

const click = async el => { await act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) }) }
const mousedown = async el => { await act(async () => { el.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true })) }) }
const byText = t => [...document.querySelectorAll('div,button,span')].find(d => d.textContent.trim() === t)
const flush = async () => { await act(async () => { await new Promise(r => setTimeout(r, 0)) }) }

// ---- locale registration: eight languages, full key parity ----
const LANGS = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']
if (Object.keys(localeDict).length !== LANGS.length) throw new Error('locale dictionaries not registered for all 8 languages')
const keysOf = d => Object.keys(d).sort().join(',')
for (const lang of LANGS) {
  if (keysOf(localeDict[lang]) !== keysOf(localeDict.zh)) throw new Error(`locale ${lang} key set differs from zh`)
}
console.log('PASS locale: 8 dictionaries registered with identical key sets')

// ---- dock ----
const Dock = registered['conversation.composer.dock#mesh-safe-command-quick-replies']
if (!Dock) throw new Error('dock component not registered')
const insertCalls = []
const inputActions = {
  captureInsertion: () => ({ draftRev: 0 }),
  insertText: (t, span) => { insertCalls.push([t, span]); return true },
  setDraft: t => { insertCalls.push(['setDraft', t]); return true },
}
const dockRoot = createRoot(document.getElementById('dock'))
await act(async () => { dockRoot.render(React.createElement(Dock, { sessionId: 's1', inputActions })) })
await flush()

await click(document.querySelector('#dock button'))
if (!byText('hello')) throw new Error('menu did not list command')
if (!byText('qr-a')) throw new Error('menu did not list quick reply')
if (document.querySelector('#dock .msc-dock-menu') === null) throw new Error('dock menu is not styled by the shared CSS block')
console.log('PASS dock menu opens, lists command + quick reply, uses shared menu class')

await mousedown(dom.window.document.body)
if (byText('hello')) throw new Error('menu did not close on outside click')
console.log('PASS dock outside click dismisses')

await click(document.querySelector('#dock button'))
await click(byText('hello'))
if (!insertCalls.some(c => c[0] === 'hello-text')) throw new Error('fill did not insert text')
console.log('PASS dock item click fills via inputActions.insertText')

// ---- settings tabs ----
const Settings = registered['settings.section#mesh-safe-command']
if (!Settings) throw new Error('settings component not registered')
const settingsRoot = createRoot(document.getElementById('settings'))
await act(async () => { settingsRoot.render(React.createElement(Settings)) })
await flush()

const tablist = document.querySelector('#settings [role="tablist"]')
if (!tablist) throw new Error('settings tab list missing')
if (!tablist.querySelector('[role="tab"][aria-selected="true"]')) throw new Error('no selected tab')
console.log('PASS settings renders a tab list with a selected tab')

// wrapping card layout: cards are flex-wrap grid children, not a fixed column
const grid = document.querySelector('#settings .msc-grid')
if (!grid) throw new Error('card grid missing')
const cards = grid.querySelectorAll('.msc-card')
if (cards.length < 6) throw new Error(`expected at least 6 cards, got ${cards.length}`)
if (document.querySelector('#settings style[data-dsh-mesh-safe-command]') === null) throw new Error('shared CSS block not injected')
console.log(`PASS global panel renders ${cards.length} cards in the wrapping grid with shared CSS`)

// enable switch opens the styled blocking modal instead of window.confirm
const enableBtn = [...document.querySelectorAll('#settings button')].find(b => b.textContent.trim() === '全局启用（对外）')
if (!enableBtn) throw new Error('enable button missing')
await click(enableBtn)
const dialog = document.querySelector('#settings [role="dialog"]')
if (!dialog) throw new Error('enable confirm modal did not open')
if (!dialog.textContent.includes('已信任的远端设备')) throw new Error('modal does not restate the safety warning')
console.log('PASS enable switch opens the styled blocking modal with the safety warning')

const cancelBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent.trim() === '取消')
await click(cancelBtn)
if (document.querySelector('#settings [role="dialog"]')) throw new Error('modal did not close on cancel')
if (fetchCalls.includes('/enable')) throw new Error('cancel must not write /enable')
console.log('PASS cancel closes the modal without enabling')

const openBtn = [...document.querySelectorAll('#settings button')].find(b => b.textContent.trim() === '打开 tab')
if (!openBtn) throw new Error('bindings row open-tab button missing')
await click(openBtn)
if (!byText('会话级编辑')) throw new Error('session tab did not open')
if (!document.querySelector('#settings .msc-grid')) throw new Error('session tab lost the card grid')
console.log('PASS settings session tab opens with the same card layout')

const closeBtn = document.querySelector('#settings button[title="关闭 tab"]')
if (!closeBtn) throw new Error('tab close button missing')
await click(closeBtn)
if (byText('会话级编辑')) throw new Error('session tab did not close')
console.log('PASS settings session tab closes back to global')

await click(document.querySelector('#dock button'))
await click(byText('⚙ 绑定/编辑本会话指令'))
if (!fetchCalls.includes('/binding/ensure')) throw new Error('bind entry did not ensure binding')
if (byText('会话级编辑')) throw new Error('dock must NOT open a separate session editor popup')
console.log('PASS dock bind entry ensures binding without popup')

console.log('CLIENT TEST PASS')
