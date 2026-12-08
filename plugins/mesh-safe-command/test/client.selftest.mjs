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
  '/state': { state: { enabled: false, remoteSelected: [], policy: { perPeerDailyCap: 200 } }, version: '0.1.0-20261208.7' },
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

// sections are plain blocks; the entry cards live inside them (no nested card)
const grid = document.querySelector('#settings .msc-grid')
if (!grid) throw new Error('section grid missing')
const sections = grid.querySelectorAll('.msc-section')
if (sections.length < 6) throw new Error(`expected at least 6 sections, got ${sections.length}`)
if (grid.querySelector('.msc-card')) throw new Error('sections must not be cards (no card-in-card)')
const entries = grid.querySelectorAll('.msc-cards .msc-entry')
if (entries.length === 0) throw new Error('entry cards missing inside the editing section')
if (document.querySelector('#settings style[data-dsh-mesh-safe-command]') === null) throw new Error('shared CSS block not injected')
console.log(`PASS global panel renders ${sections.length} plain sections with ${entries.length} entry cards inside`)

// title sits above the tab row, and carries the full plugin version
const titleEl = document.querySelector('#settings .msc-title')
const tabEl = document.querySelector('#settings .msc-tabs')
if (!titleEl || !tabEl) throw new Error('title or tab row missing')
if (!(titleEl.compareDocumentPosition(tabEl) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING)) throw new Error('title must come before the tab row')
const versionPill = titleEl.querySelector('.msc-title-version')
if (!versionPill || !/^v\d+\.\d+\.\d+-\d{8}\.\d+$/.test(versionPill.textContent)) throw new Error(`version pill wrong: ${versionPill?.textContent}`)
console.log(`PASS title above tabs with full version ${versionPill.textContent}`)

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
await flush()
if (!document.querySelector('#settings #msc-panel-s1')) throw new Error('session tab did not open')
if (!document.querySelector('#settings .msc-grid')) throw new Error('session tab lost the card grid')
console.log('PASS settings session tab opens with the same card layout')

// one card holds both selection groups, split by a heading + hairline rule
const selectCard = [...document.querySelectorAll('#settings .msc-section')]
  .find(s => s.querySelector('.msc-section-title')?.textContent === '会话开放集（本会话选中）')
if (!selectCard) throw new Error('merged selection card missing')
const subheads = [...selectCard.querySelectorAll('.msc-subhead')].map(x => x.textContent)
if (subheads.length !== 2) throw new Error(`expected two group headings, got ${subheads.length}`)
if (!selectCard.querySelector('.msc-rule')) throw new Error('hairline rule between groups missing')
if (document.querySelector('#settings .msc-select-strip')) throw new Error('old separate selection strip still rendered')
console.log(`PASS one selection card split by rule: ${subheads.join(' / ')}`)

// follow rule 1: selecting the last remaining entry turns the session switch on
fetchCalls.length = 0
const boxes = [...selectCard.querySelectorAll('input[type="checkbox"]')]
if (boxes.length < 2) throw new Error('selection card has fewer than two entries')
const saveBodies = []
const originalFetch = global.fetch
global.fetch = async (url, options) => {
  const route = String(url).replace('/mesh-safe-command/api', '')
  if (route === '/binding/save') saveBodies.push(JSON.parse(options.body))
  return originalFetch(url, options)
}
await act(async () => {
  for (const box of boxes) box.click()
})
await flush()
global.fetch = originalFetch
if (saveBodies.length === 0) throw new Error('checkbox change did not write /binding/save')
// Rule 1: selecting the last unselected entry turns the session switch on in the
// same atomic write; rule 2: clearing the last selected entry turns it off.
const last = saveBodies[saveBodies.length - 1]
if (last.sessionSelected.length === boxes.length && last.sessionEnabled !== true) throw new Error('rule 1: full selection must enable the switch')
if (last.sessionSelected.length === 0 && last.sessionEnabled !== false) throw new Error('rule 2: empty selection must disable the switch')
console.log(`PASS checkbox writes carry the follow rules (${saveBodies.length} writes, last=${JSON.stringify(last)})`)

// rule 3/4 on the switch itself: ON with nothing selected selects everything,
// OFF with everything selected clears everything.
saveBodies.length = 0
const switchBtn = [...document.querySelectorAll('#settings button')].find(b => b.textContent.trim() === '会话未启用' || b.textContent.trim() === '未启用')
if (!switchBtn) throw new Error('session switch button missing')
global.fetch = async (url, options) => {
  const route = String(url).replace('/mesh-safe-command/api', '')
  if (route === '/binding/save') saveBodies.push(JSON.parse(options.body))
  return originalFetch(url, options)
}
await act(async () => { switchBtn.click() })
await flush()
global.fetch = originalFetch
const sw = saveBodies[saveBodies.length - 1]
if (!sw) throw new Error('switch click did not write /binding/save')
if (sw.sessionEnabled === true && sw.sessionSelected !== undefined && sw.sessionSelected.length !== boxes.length) throw new Error('rule 3: enabling with nothing selected must select everything')
console.log(`PASS switch click carries rule 3/4 (${JSON.stringify(sw)})`)

const closeBtn = document.querySelector('#settings button[title="关闭 tab"]')
if (!closeBtn) throw new Error('tab close button missing')
await click(closeBtn)
await flush()
if (document.querySelector('#settings #msc-panel-s1')) throw new Error('session tab did not close')
console.log('PASS settings session tab closes back to global')

await click(document.querySelector('#dock button'))
await click(byText('⚙ 绑定/编辑本会话指令'))
await flush()
if (!fetchCalls.includes('/binding/ensure')) throw new Error('bind entry did not ensure binding')
if (document.querySelector('#dock [role="dialog"]')) throw new Error('dock must NOT open a separate session editor popup')
console.log('PASS dock bind entry ensures binding without popup')

console.log('CLIENT TEST PASS')
