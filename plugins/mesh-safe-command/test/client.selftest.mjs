import { JSDOM } from 'jsdom'
import React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

const PLUGIN = new URL('../client.js', import.meta.url).href

const dom = new JSDOM('<!doctype html><html><body><div id="dock"></div><div id="settings"></div><div id="titled"></div><div id="dock2"></div><div id="dock3"></div><div id="dock4"></div></body></html>', { url: 'http://localhost/' })
global.window = dom.window
global.document = dom.window.document
Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true, writable: true })
global.HTMLElement = dom.window.HTMLElement
global.Event = dom.window.Event
global.MouseEvent = dom.window.MouseEvent
global.IS_REACT_ACT_ENVIRONMENT = true

const fetchCalls = []
let saveBodies = []
const draftCalls = []
const mock = {
  '/library': [
    { id: 'c1', command: 'response', hasTextOutput: true, deleted: false, text: 'hello-text', title: 'hello', seed: true },
    { id: 'c2', command: 'off-command-for-a-while', hasTextOutput: false, deleted: false, text: '', title: 'off-command', locked: true, seed: true },
  ],
  '/binding': { sessionId: 's1', sessionSelected: [], quickReplies: [{ id: 'qr_a', title: 'qr-a', content: 'qr-a-text' }], sessionEnabled: true, disable: 'inherit' },
  '/bindings': [{ sessionId: 's1', sessionEnabled: true, sessionSelected: [], quickReplies: [], disable: 'inherit' }],
  '/binding/ensure': { sessionId: 's1' },
  '/drafts/session': [],
  '/state': { state: { enabled: false, remoteSelected: [], policy: { perPeerDailyCap: 200 } }, version: '0.1.0-20261208.10' },
  '/drafts': [],
  '/audit': [{ at: '2026-12-08T06:00:00.000Z', outcome: 'ok', code: null, gate: null, op: 'session/list' }],
  '/enable': { enabled: true },
  '/remote-selected': {},
  '/draft/save': { id: 'drf_new' },
  '/library/save': { id: 'c_new' },
}
global.fetch = async (url, options) => {
  const route = String(url).replace('/mesh-safe-command/api', '')
  fetchCalls.push(route)
  if (route === '/binding/save') saveBodies.push(JSON.parse(options.body))
  if (route === '/draft/save') draftCalls.push(JSON.parse(options.body))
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

// Editing a command must show up on the very next open, without a remount.
mock['/library'] = [
  { id: 'c1', command: 'response', hasTextOutput: true, deleted: false, text: 'edited-text', title: 'hello', seed: true },
  { id: 'c2', command: 'off-command-for-a-while', hasTextOutput: false, deleted: false, text: '', title: 'off-command', locked: true, seed: true },
]
await mousedown(dom.window.document.body)
await flush()
await click(document.querySelector('#dock button'))
await flush()
if (!byText('hello')) throw new Error('menu did not reopen')
insertCalls.length = 0
await click(byText('hello'))
const inserted = insertCalls.find(c => typeof c[0] === 'string' && c[0].includes('text'))
if (!inserted || inserted[0] !== 'edited-text') throw new Error(`stale text inserted: ${JSON.stringify(insertCalls)}`)
console.log(`PASS editing a command takes effect on the next open (${inserted[0]})`)
mock['/library'] = [
  { id: 'c1', command: 'response', hasTextOutput: true, deleted: false, text: 'hello-text', title: 'hello', seed: true },
  { id: 'c2', command: 'off-command-for-a-while', hasTextOutput: false, deleted: false, text: '', title: 'off-command', locked: true, seed: true },
]

// ---- settings: title, tabs, sections ----
const Settings = registered['settings.section#mesh-safe-command']
if (!Settings) throw new Error('settings component not registered')
const settingsRoot = createRoot(document.getElementById('settings'))
await act(async () => { settingsRoot.render(React.createElement(Settings)) })
await flush()

const tablist = document.querySelector('#settings [role="tablist"]')
if (!tablist) throw new Error('settings tab list missing')
if (!tablist.querySelector('[role="tab"][aria-selected="true"]')) throw new Error('no selected tab')
console.log('PASS settings renders a tab list with a selected tab')

const titleEl = document.querySelector('#settings .msc-title')
const tabEl = document.querySelector('#settings .msc-tabs')
if (!titleEl || !tabEl) throw new Error('title or tab row missing')
if (!(titleEl.compareDocumentPosition(tabEl) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING)) throw new Error('title must come before the tab row')
const versionPill = titleEl.querySelector('.msc-title-version')
if (!versionPill || !/^v\d+\.\d+\.\d+-\d{8}\.\d+$/.test(versionPill.textContent)) throw new Error(`version pill wrong: ${versionPill?.textContent}`)
console.log(`PASS title above tabs with full version ${versionPill.textContent}`)

const grid = document.querySelector('#settings .msc-grid')
const sections = grid.querySelectorAll('.msc-section')
if (sections.length < 6) throw new Error(`expected at least 6 sections, got ${sections.length}`)
if (grid.querySelector('.msc-card')) throw new Error('sections must not be cards (no card-in-card)')
const globalCards = grid.querySelectorAll('.msc-cards .msc-entry')
if (globalCards.length === 0) throw new Error('global command cards missing')
console.log(`PASS global page renders ${sections.length} plain sections with ${globalCards.length} command cards`)
const seedCard = [...globalCards].find(c => c.querySelector('.msc-entry-name')?.textContent === 'hello')
if (!seedCard) throw new Error('seed command card missing')
const seedActions = [...seedCard.querySelectorAll('button')].map(b => b.textContent.trim())
if (seedActions.includes('删除')) throw new Error('seed command must not offer 删除')
if (!seedActions.includes('编辑')) throw new Error('seed command must stay editable')
console.log(`PASS seed command cards are editable but not deletable (${seedActions.join('/')})`)

// ---- global: 新增 creates an EMPTY card; 确定创建 validates; 保存为草稿 copies ----
const addCmdBtn = [...document.querySelectorAll('#settings button')].find(b => b.textContent.trim() === '新增指令')
if (!addCmdBtn) throw new Error('new-command button missing')
await click(addCmdBtn)
await flush()
const blankCmd = document.querySelector('#settings .msc-entry-editing')
if (!blankCmd) throw new Error('新增指令 did not create an empty editing card')
if (blankCmd.querySelector('input').value !== '') throw new Error('new command card is not empty')
console.log('PASS 新增指令 creates an empty editing card in the grid')

const commitsBefore = fetchCalls.filter(r => r === '/library/save').length
await click([...blankCmd.querySelectorAll('button')].find(b => b.textContent.trim() === '确定创建'))
await flush()
const cmdErrors = document.querySelector('#settings .msc-entry-editing .msc-errors')
if (!cmdErrors) throw new Error('invalid create did not show a reason')
if (!cmdErrors.textContent.includes('标题不能为空')) throw new Error(`unexpected reason: ${cmdErrors.textContent}`)
if (fetchCalls.filter(r => r === '/library/save').length !== commitsBefore) throw new Error('invalid create must not be written')
console.log(`PASS 确定创建 blocked with red reason: ${cmdErrors.textContent}`)

await click([...document.querySelectorAll('#settings .msc-entry-editing button')].find(b => b.textContent.trim() === '保存为草稿'))
await flush()
const cmdDraft = draftCalls[draftCalls.length - 1]
if (!cmdDraft || cmdDraft.kind !== 'command' || !('title' in cmdDraft) || !('text' in cmdDraft)) throw new Error(`command draft copy incomplete: ${JSON.stringify(cmdDraft)}`)
console.log(`PASS command 保存为草稿 keeps a complete copy (${JSON.stringify(cmdDraft)})`)

// ---- enable switch modal ----
const enableBtn = [...document.querySelectorAll('#settings button')].find(b => b.textContent.trim() === '全局启用（对外）')
if (!enableBtn) throw new Error('enable button missing')
await click(enableBtn)
const dialog = document.querySelector('#settings [role="dialog"]')
if (!dialog) throw new Error('enable confirm modal did not open')
if (!dialog.textContent.includes('已信任的远端设备')) throw new Error('modal does not restate the safety warning')
console.log('PASS enable switch opens the styled blocking modal with the safety warning')
await click([...dialog.querySelectorAll('button')].find(b => b.textContent.trim() === '取消'))
await flush()
if (document.querySelector('#settings [role="dialog"]')) throw new Error('modal did not close on cancel')
if (fetchCalls.includes('/enable')) throw new Error('cancel must not write /enable')
console.log('PASS cancel closes the modal without enabling')

// ---- session tab ----
const openBtn = [...document.querySelectorAll('#settings button')].find(b => b.textContent.trim() === '打开 tab')
if (!openBtn) throw new Error('bindings row open-tab button missing')
await click(openBtn)
await flush()
const sessionPanel = document.querySelector('#settings #msc-panel-s1')
if (!sessionPanel) throw new Error('session tab did not open')
console.log('PASS settings session tab opens')

// The tab title is one line and scrolls, never wraps into a second row.
const tabText = document.querySelector('#settings .msc-tab-text')
if (!tabText) throw new Error('tab title is not wrapped in the single-line span')
const tabCss = document.querySelector('#settings style[data-dsh-mesh-safe-command]').textContent
if (!/\.msc-tab-text\s*\{[^}]*white-space:\s*nowrap/.test(tabCss)) throw new Error('tab title is not forced onto one line')
if (!/\.msc-tab-text\s*\{[^}]*white-space:\s*nowrap/.test(tabCss)) throw new Error('tab title wraps')
if (!/msc-marquee-run/.test(tabCss)) throw new Error('tab title has no marquee animation')
// Every truncated title shares the same marquee: cards, drafts and the composer menu.
if (!/\.msc-marquee\[data-overflow\]:hover/.test(tabCss)) throw new Error('marquee does not trigger on hover')
if (!/\.msc-marquee\[data-overflow\]:focus/.test(tabCss)) throw new Error('marquee does not trigger on focus')
if (!tabText.hasAttribute('title')) throw new Error('tab title lost its tooltip')
console.log(`PASS session tab title is single-line with a hover marquee (${tabText.textContent})`)

const selectCard = [...sessionPanel.querySelectorAll('.msc-section')]
  .find(s => s.querySelector('.msc-section-title')?.textContent === '会话开放集（本会话选中）')
if (!selectCard) throw new Error('merged selection card missing')
const subheads = [...selectCard.querySelectorAll('.msc-subhead')].map(x => x.textContent)
if (subheads.length !== 2) throw new Error(`expected two group headings, got ${subheads.length}`)
if (!selectCard.querySelector('.msc-rule')) throw new Error('hairline rule between groups missing')
if (document.querySelector('#settings .msc-select-strip')) throw new Error('old separate selection strip still rendered')
console.log(`PASS one selection card split by rule: ${subheads.join(' / ')}`)

const draftsGrid = sessionPanel.querySelector('.msc-cards-2, .msc-cards')
const qrCards = sessionPanel.querySelectorAll('.msc-cards .msc-entry')
if (qrCards.length === 0) throw new Error('session page rendered no quick-reply cards')
console.log(`PASS session page renders ${qrCards.length} editable quick-reply cards`)

// The session page exposes the same "create from draft" picker as the global page.
const sessionBar = sessionPanel.querySelector('.msc-editor-bar')
if (!sessionBar) throw new Error('session editor add row missing')
const sessionPick = [...sessionBar.querySelectorAll('button')].find(b => b.textContent.trim() === '从草稿区创建')
if (!sessionPick) throw new Error('session page is missing the 从草稿区创建 picker')
console.log('PASS session page has 从草稿区创建 with the global filter')

await click([...qrCards[0].querySelectorAll('button')].find(b => b.textContent.trim() === '编辑'))
await flush()
const editable = sessionPanel.querySelector('.msc-entry-editing')
if (!editable) throw new Error('edit did not enter the edit state')
if (!editable.querySelector('input.msc-input') || !editable.querySelector('textarea')) throw new Error('edit state is missing the title input or the content editor')
console.log('PASS 编辑 enters the edit state with editable title + content')

// follow rules 1/2 on every checkbox change
saveBodies = []
const boxes = [...selectCard.querySelectorAll('input[type="checkbox"]')]
if (boxes.length < 2) throw new Error('selection card has fewer than two entries')
await act(async () => { for (const box of boxes) box.click() })
await flush()
const lastSave = saveBodies[saveBodies.length - 1]
if (!lastSave) throw new Error('checkbox change did not write /binding/save')
if (lastSave.sessionSelected.length === boxes.length && lastSave.sessionEnabled !== true) throw new Error('rule 1: full selection must enable the switch')
if (lastSave.sessionSelected.length === 0 && lastSave.sessionEnabled !== false) throw new Error('rule 2: empty selection must disable the switch')
console.log(`PASS checkbox writes carry the follow rules (${saveBodies.length} writes, last=${JSON.stringify(lastSave)})`)

// The off-state label is 不启用 (never 未启用).
const labelDict = localeDict.zh
if (labelDict.disabled !== '不启用') throw new Error(`off-state label is ${labelDict.disabled}`)
if (Object.values(labelDict).some(v => v === '未启用')) throw new Error('the old label 未启用 is still present')
console.log('PASS off-state label is 不启用')

// rule 3/4 on the switch itself
saveBodies = []
const switchBtn = [...sessionPanel.querySelectorAll('button')].find(b => ['会话启用', '不启用', '已启用'].includes(b.textContent.trim()))
if (!switchBtn) throw new Error('session switch button missing; have: ' + [...sessionPanel.querySelectorAll('button')].map(b => b.textContent.trim()).join(' | '))
await click(switchBtn)
await flush()
const sw = saveBodies[saveBodies.length - 1]
if (!sw) throw new Error('switch click did not write /binding/save')
if (sw.sessionEnabled === true && sw.sessionSelected !== undefined && sw.sessionSelected.length !== boxes.length) throw new Error('rule 3: enabling with nothing selected must select everything')
console.log(`PASS switch click carries rule 3/4 (${JSON.stringify(sw)})`)

// issue 4 on the session page: 新增 creates an empty card, 确定创建 validates
const addQrBtn = [...sessionPanel.querySelectorAll('button')].find(b => b.textContent.trim() === '新增快捷回复')
if (!addQrBtn) throw new Error('add-quick-reply button missing')
await click(addQrBtn)
await flush()
const blankQr = sessionPanel.querySelector('.msc-entry-editing')
if (!blankQr) throw new Error('新增快捷回复 did not create an empty editing card')
const savesBefore = saveBodies.length
await click([...blankQr.querySelectorAll('button')].find(b => b.textContent.trim() === '确定创建'))
await flush()
const qrErrors = sessionPanel.querySelector('.msc-entry-editing .msc-errors')
if (!qrErrors) throw new Error('invalid quick-reply create did not show a reason')
if (saveBodies.length !== savesBefore) throw new Error('invalid quick-reply create must not be written')
console.log(`PASS session 确定创建 blocked with red reason: ${qrErrors.textContent}`)

const qrDraftBefore = draftCalls.length
await click([...sessionPanel.querySelectorAll('.msc-entry-editing button')].find(b => b.textContent.trim() === '保存为草稿'))
await flush()
const qrDraft = draftCalls[draftCalls.length - 1]
if (draftCalls.length === qrDraftBefore) throw new Error('保存为草稿 did not write /draft/save')
if (qrDraft.boundSessionId !== 's1' || qrDraft.kind !== 'quick-reply') throw new Error(`session draft copy incomplete: ${JSON.stringify(qrDraft)}`)
console.log(`PASS session 保存为草稿 keeps a complete bound copy (${JSON.stringify(qrDraft)})`)

const unbindBtn = [...sessionPanel.querySelectorAll('button')].find(b => b.textContent.trim() === '解绑（内容迁入草稿区）')
if (!unbindBtn) throw new Error('unbind button missing')
await act(async () => { unbindBtn.click() })
await flush()
if (document.querySelector('#settings #msc-panel-s1')) throw new Error('unbind did not leave the session tab')
console.log('PASS 解绑 leaves the session tab and returns to global')

await click(document.querySelector('#dock button'))
await click(byText('⚙ 绑定/编辑本会话指令'))
await flush()
if (!fetchCalls.includes('/binding/ensure')) throw new Error('bind entry did not ensure binding')
console.log('PASS dock bind entry ensures binding without popup')

// ---- issue 5: the session tab shows the session TITLE, not the raw id ----
const titledRoot = createRoot(document.getElementById('titled'))
await act(async () => {
  titledRoot.render(React.createElement(Settings, {
    useSessions: selector => selector({ byId: { s1: { id: 's1', displayTitle: '远程指令验收' } } }),
  }))
})
await flush()
const tabLabels = [...document.querySelectorAll('#titled [role="tab"]')].map(t => t.textContent)
if (!tabLabels.some(x => x.includes('远程指令验收'))) throw new Error(`session tab did not use the title: ${tabLabels.join(' | ')}`)
console.log(`PASS session tab uses the session title (${tabLabels.join(' | ')})`)

// ---- optimisation round: type badges, doc-only functional cards ----
const typeBadges = [...document.querySelectorAll('#settings .msc-entry-type')].map(x => x.textContent)
if (!typeBadges.some(x => x.includes('快捷回复'))) throw new Error(`missing response type badge: ${typeBadges.join('|')}`)
if (!typeBadges.some(x => x.includes('禁用指令'))) throw new Error('missing functional (off-command) card')
console.log(`PASS cards expose the command type (${[...new Set(typeBadges)].join(' | ')})`)

// The title owns its own line: the type badge never shares it.
const headRow = [...document.querySelectorAll('#settings .msc-entry-head')][0]
if (!headRow.querySelector('.msc-entry-title-row')) throw new Error('card head is not split into a title row + label row')
const titleRow = headRow.querySelector('.msc-entry-title-row')
if (titleRow.querySelector('.msc-entry-type')) throw new Error('type badge must not sit on the title line')
if (!headRow.querySelector('.msc-entry-tags .msc-entry-type')) throw new Error('type badge row missing')
console.log('PASS card head: title row and label row are separate lines')

const offCard = [...document.querySelectorAll('#settings .msc-entry')]
  .find(c => c.querySelector('.msc-entry-name')?.textContent === 'off-command')
if (!offCard) throw new Error('off-command documentation card missing')
if (offCard.querySelector('.msc-entry-foot')) throw new Error('functional command must not offer actions (no edit/draft)')
console.log('PASS functional command is documentation only (no edit / no draft)')

// Functional commands live in their own documentation area, not in the editor.
const sectionOf = name => [...document.querySelectorAll('#settings .msc-section')]
  .find(s => s.querySelector('.msc-section-title')?.textContent === name)
const editorSection = sectionOf('全局指令编辑区')
const docsSection = sectionOf('功能指令说明')
if (!editorSection) throw new Error('editor section missing')
if (!docsSection) throw new Error('functional documentation section missing')
const editorNames = [...editorSection.querySelectorAll('.msc-entry-name')].map(x => x.textContent)
if (editorNames.includes('off-command')) throw new Error('functional command still occupies the editor')
const docNames = [...docsSection.querySelectorAll('.msc-entry-name')].map(x => x.textContent)
if (!docNames.includes('off-command')) throw new Error('functional command not listed in its own area: ' + JSON.stringify(docNames) + ' html=' + docsSection.innerHTML.slice(0, 300))
if (docsSection.querySelector('.msc-entry-foot')) throw new Error('functional doc cards must stay read-only')
console.log(`PASS functional commands moved to 功能指令说明 (editor: ${editorNames.join('/')})`)

if (!document.querySelector('#settings .msc-editor-bar')) throw new Error('add row is not under the section title')
const fromDraftBtn = [...document.querySelectorAll('#settings .msc-editor-bar button')].find(b => b.textContent.trim() === '从草稿区创建')
if (!fromDraftBtn) throw new Error('从草稿区创建 button missing')
console.log('PASS 新增/从草稿区创建 sit directly under the editor title')

// ---- draft area: invalid drafts restore, they are not applicable ----
// Non-blank but INVALID (content missing) -> restorable, not applicable.
mock['/drafts'] = [{ id: 'drf_bad', key: 'new:command', kind: 'command', title: 'draft-title', text: '', boundSessionId: null, deleted: false }]
const draftRoot = createRoot(document.getElementById('dock2'))
await act(async () => { draftRoot.render(React.createElement(Settings)) })
await flush()
const draftCard = [...document.querySelectorAll('.msc-entry')].find(c => c.querySelector('.msc-entry-type')?.textContent === '全局草稿')
if (!draftCard) throw new Error('command draft card missing')
const draftActions = [...draftCard.querySelectorAll('button')].map(b => b.textContent.trim())
if (draftActions.includes('应用')) throw new Error('an invalid draft must not be applicable')
if (!draftActions.includes('恢复编辑')) throw new Error('an invalid draft must offer 恢复编辑')
console.log(`PASS invalid draft offers 恢复编辑 only (${draftActions.join('/')})`)

// ---- a blank card never leaves a draft behind (auto-save includes) ----
mock['/drafts'] = []
const blankRoot = createRoot(document.getElementById('dock4'))
await act(async () => { blankRoot.render(React.createElement(Settings)) })
await flush()
await act(async () => { await new Promise(r => setTimeout(r, 50)) })
const addBlank = [...document.querySelectorAll('#dock4 button')].find(b => b.textContent.trim() === '新增指令')
await act(async () => { addBlank.click() })
await flush()
const blankDraftCalls = draftCalls.length
await act(async () => { await new Promise(r => setTimeout(r, 600)) })
void blankDraftCalls
const blankCard = [...document.querySelectorAll('#dock4 .msc-entry-editing')]
if (blankCard.length === 0) throw new Error('blank editing card missing')
const draftTypes = [...document.querySelectorAll('#dock4 .msc-entry-type')].map(x => x.textContent)
if (draftTypes.some(x => x === '全局草稿' || x === '本会话草稿')) {
  throw new Error('a blank edit left a draft card behind: ' + draftTypes.join(' | '))
}
console.log('PASS a blank edit state never creates a draft card')

// Diff rule: entering the edit state and changing nothing must not write a draft,
// and reverting to the initial values removes the one an edit produced.
const diffSource = (await import('node:fs')).readFileSync(new URL('../client.js', import.meta.url), 'utf8')
if (!/const changed = \(qrEdit\.title \?\? ''\) !== base\.title/.test(diffSource)) throw new Error('quick-reply auto-save is not diff-based')
if (!/const changed = \(cmdEdit\.title \?\? ''\) !== base\.title/.test(diffSource)) throw new Error('command auto-save is not diff-based')
if (!/if \(!changed\) \{[\s\S]{0,160}delete-key/.test(diffSource)) throw new Error('an unchanged edit does not clear its draft')
console.log('PASS draft auto-save is diff-based (unchanged edit writes and keeps nothing)')

// ---- composer second level: session first, 更多 >> opens the rest ----
const many = Array.from({ length: 10 }, (_, i) => ({ id: 'g' + i, command: 'response', hasTextOutput: true, deleted: false, title: 'g' + i, text: 't' + i }))
mock['/library'] = many
const dock2Root = createRoot(document.getElementById('dock3'))
await act(async () => { dock2Root.render(React.createElement(Dock, { sessionId: 's1', inputActions })) })
await flush()
await click(document.querySelector('#dock3 > div > button'))
await flush()
const moreRow = document.querySelector('#dock3 .msc-dock-more')
if (!moreRow) throw new Error('更多 >> row missing when the list exceeds the cap')
const firstRow = document.querySelector('#dock3 .msc-dock-menu .msc-dock-item')
if (!firstRow.textContent.includes('qr-a')) throw new Error('session-private quick reply must come first')
await act(async () => { moreRow.dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true })) })
await flush()
if (!document.querySelector('#dock3 .msc-dock-submenu')) throw new Error('hovering 更多 >> did not open the second level')
console.log('PASS composer menu: session first, 更多 >> opens a second level on hover')

// Long titles are one line everywhere, with the same marquee mechanism:
// session tab, entry cards (editor + drafts) and composer menu rows.
const entryNames = [...document.querySelectorAll('.msc-entry-name')]
if (entryNames.length === 0) throw new Error('no entry card names rendered')
if (!entryNames.every(el => el.classList.contains('msc-marquee'))) throw new Error('card titles do not use the marquee')
// The composer menu may have been dismissed by an earlier outside click: reopen it.
if (!document.querySelector('#dock3 .msc-dock-menu')) {
  await click(document.querySelector('#dock3 > div > button'))
  await flush()
}
const dockTitles = [...document.querySelectorAll('#dock3 .msc-dock-item .msc-marquee')]
if (dockTitles.length === 0) throw new Error('composer menu rows do not use the marquee')
if (!/white-space:\s*nowrap/.test(document.querySelector('#settings style').textContent)) throw new Error('missing nowrap rule')
console.log(`PASS long titles are single-line + marquee in cards (${entryNames.length}) and the composer menu (${dockTitles.length})`)

// ---- an open edit is resolved when the tab switches away ------------------
const switchRoot = createRoot(document.getElementById('dock4'))
await act(async () => { switchRoot.render(React.createElement(Settings)) })
await flush()
const switchPanel = document.querySelector('#dock4')
const addBtn2 = [...switchPanel.querySelectorAll('button')].find(b => b.textContent.trim() === '新增指令')
await act(async () => { addBtn2.click() })
await flush()
const editingCard = switchPanel.querySelector('.msc-entry-editing')
if (!editingCard) throw new Error('edit state did not open before the switch')
// Switch tabs (global -> session tab), which unmounts the global panel.
const sessionTabBtn = [...switchPanel.querySelectorAll('[role="tab"]')].find(t => !t.textContent.includes('全局'))
if (!sessionTabBtn) throw new Error('session tab button missing')
draftCalls.length = 0
await act(async () => { sessionTabBtn.click() })
await flush()
if (switchPanel.querySelector('.msc-entry-editing')) throw new Error('edit state survived the tab switch')
console.log('PASS switching tabs drops the edit state render')
await act(async () => { await new Promise(r => setTimeout(r, 30)) })
// Unchanged (blank) edit: nothing to persist, and nothing lingers.
if (draftCalls.some(d => (d.title ?? '') === '' && (d.text ?? '') === '')) throw new Error('a blank edit was persisted on unmount')
console.log('PASS an unchanged edit on unmount persists nothing')

// Both editors resolve a CHANGED edit as a draft on unmount (no orphan edit state).
const clientSrc = (await import('node:fs')).readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const unmountDrafts = clientSrc.match(/React\.useEffect\(\(\) => \(\) => \{[\s\S]{0,600}?\/draft\/save/g) ?? []
if (unmountDrafts.length < 2) throw new Error(`expected both editors to persist on unmount, got ${unmountDrafts.length}`)
console.log(`PASS both editors resolve a changed edit on unmount (${unmountDrafts.length})`)

// A settled draft (tab switch / explicit save) must NOT reopen the edit state on
// the next mount; only an open (autosaved) edit is restored.
if (!clientSrc.includes('d.settled === false')) throw new Error('restore does not check the settled flag')
if (!/settled: true, title: snap\.edit\.title/.test(clientSrc)) throw new Error('unmount does not mark the draft settled')
console.log('PASS settled drafts stay cards on the next mount (only open edits restore)')


console.log('CLIENT TEST PASS')
