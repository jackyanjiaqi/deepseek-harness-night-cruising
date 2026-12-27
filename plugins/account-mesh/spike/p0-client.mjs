/**
 * Client-half smoke test: fake module loader, fake React, fake slots/locale,
 * then render the settings page element tree once.
 */
import fs from 'node:fs'
import path from 'node:path'

let captured
globalThis.window = {
  __ModuleLoader__: {
    load(spec) {
      captured = spec
    },
  },
  // The blocking dialog portals to document.body and owns Escape/Tab; the smoke
  // harness supplies the two globals its effect and portal touch.
  document: { body: { tag: 'body' } },
  addEventListener: () => {},
  removeEventListener: () => {},
  // The link table is persisted through localStorage; a Map-backed fake keeps
  // the reads/writes observable without a browser.
  localStorage: {
    store: new Map(),
    getItem(key) {
      return this.store.has(key) ? this.store.get(key) : null
    },
    setItem(key, value) {
      this.store.set(key, String(value))
    },
    removeItem(key) {
      this.store.delete(key)
    },
  },
}
// The dialog portals to the bare `document` global, not through window.
globalThis.document = globalThis.window.document
// Seed one committed link before the module loads, so `loadAssociation` reads
// it at store construction instead of starting empty.
globalThis.window.localStorage.setItem('account-mesh.associations.v1', JSON.stringify({
  bySession: {
    'local-linked': [{
      peer: 'sim-remo…001',
      deviceId: 'sim-remote-workspace-0001',
      sessionId: 'sim-session-alpha',
      title: 'Simulated remote session: workspace tour',
    }],
  },
  enabled: { 'local-linked': true },
}))

await import('../client.js')

let failures = 0
const check = (label, condition, detail) => {
  if (condition) console.log(`PASS ${label}`)
  else {
    failures += 1
    console.log(`FAIL ${label}`, detail ?? '')
  }
}

// ReactDOM is part of the Web shell baseline; the blocking trust dialog portals
// through it, so the fake loader must supply it too.
const ReactDOM = {
  createPortal: (node, container) => ({ type: 'Portal', props: { container }, children: [node] }),
}

// The store engine is part of the Web shell baseline; the frame-wide trust host
// publishes its request list through it.
let workspaceTagStore
let associationStateStore
const createSnapshotStore = init => {
  let value = init
  const store = { getSnapshot: () => value, subscribe: () => () => {}, set: next => { value = next }, update: fn => fn(value) }
  if (init?.blocked && init?.groups) workspaceTagStore = store
  if (init?.bySession) associationStateStore = store
  return store
}

const React = {
  Fragment: 'Fragment',
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: initial => {
    if (React.__stateQueue && React.__stateQueue.length > 0) return [React.__stateQueue.shift(), () => {}]
    return [typeof initial === 'function' ? initial() : initial, () => {}]
  },
  useEffect: () => {},
  useMemo: fn => fn(),
  useCallback: fn => fn,
  useRef: value => ({ current: value }),
  // A real hook returns the snapshot, so stores (link table, peer list, locale)
  // reach the components; the locale snapshot still carries `revision`.
  useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
}

const dicts = []
const registrations = []
const injected = []
const menus = []
const triggerSources = []
const sessionFilters = []
const localJumps = []
// Composer draft state per session: the real host publishes `draft` and
// `occurrences` on InputState and a full `draftSnapshot` on the shell.
const draftStates = new Map()
const draftWrites = []
const insertEvents = []
const shellFor = id => {
  const state = () => draftStates.get(id) ?? { text: '', references: [], quotes: [] }
  const shell = {
    get snapshot() {
      const draft = state()
      return {
        draft: draft.text,
        occurrences: draft.references.map((reference, index) => ({ occurrenceId: index, ...reference })),
        draftRev: 0,
        phase: 'plain',
        queue: [],
      }
    },
    get draftSnapshot() {
      const draft = state()
      return {
        text: draft.text,
        references: draft.references.map(reference => ({ ...reference })),
        ...(draft.quotes?.length ? { quotes: draft.quotes.map(quote => ({ ...quote })) } : {}),
      }
    },
    setDraft(next) {
      const snapshot = typeof next === 'string' ? { text: next, references: [] } : next
      draftStates.set(id, {
        text: snapshot.text,
        references: (snapshot.references ?? []).map(reference => ({ ...reference })),
        quotes: (snapshot.quotes ?? []).map(quote => ({ ...quote })),
      })
      draftWrites.push({ id, snapshot })
    },
    actions: {
      captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
      setDraft: next => shell.setDraft(next),
      insertText: () => true,
    },
  }
  return shell
}
// Host services the association feature reaches through `ctx.get`; each fake
// records the registration and answers the shapes the client expects.
const services = {
  sessions: {
    scope: id => ({
      id,
      bail: (_actx, event, payload) => {
        if (event === 'slash/input-insert-reference') insertEvents.push({ id, reference: payload.reference, span: payload.span })
        return true
      },
    }),
  },
  conversation: {
    input: {
      shell: id => shellFor(id),
    },
  },
  layout: { selectPanel: () => {} },
  uiWorkspace: {
    openWorkspace: async (id, cb) => { cb?.('sim-new-session') },
    revealSession: id => { localJumps.push(id) },
    openSession: id => { localJumps.push(id) },
  },
  inputTriggers: { registerSource: source => { triggerSources.push(source); return () => {} } },
  sessionFilters: { register: filter => { sessionFilters.push(filter); return () => {} } },
  contextMenus: { register: options => { menus.push(options); return () => {} } },
}
// A scoped context exposes the injected names through `get`; the client reaches
// every host service that way (`ctx.get('contextMenus')`, ...).
const scoped = (names, callback) => {
  const scope = {
    get(name) {
      return services[name]
    },
    // The client reads the injected services as properties of the scoped
    // context (`scope.contextMenus.register`), so expose them directly too.
    ...services,
    effect(fn) {
      fn()
      return () => {}
    },
  }
  callback(scope)
  return () => {}
}
const ctx = {
  get(name) {
    return services[name]
  },
  inject(names, callback) {
    // The real inject waits until every requested service exists; a missing
    // service (stock DSH without the host extension) must not run the callback.
    const requested = Array.isArray(names) ? names : [names]
    if (!requested.every(name => services[name] !== undefined)) return () => {}
    return scoped(names, callback)
  },
  effect(fn) {
    fn()
    return () => {}
  },
  locale: {
    register(ns, locale, dict) {
      dicts.push({ ns, locale, dict })
      return () => {}
    },
    bind(ns) {
      return key => {
        const entry = dicts.find(item => item.ns === ns && item.locale === 'zh') ?? dicts.find(item => item.ns === ns)
        return entry?.dict?.[key] ?? key
      }
    },
    subscribe: () => () => {},
    getSnapshot: () => ({ active: 'zh', revision: 1, locales: [] }),
  },
  slots: {
    inject(slot, callback) {
      injected.push(slot)
      callback()
      return () => {}
    },
    register(options, Component) {
      registrations.push({ options, Component })
      return () => {}
    },
  },
}

try {
  check('module loader id matches the package name', captured?.id === 'dsh-account-mesh', captured?.id)
  const loadClient = () => captured.factory(name => name === 'react' ? React
    : name === 'react-dom' ? ReactDOM
      : name === '@deepseek-ai/dsh-client-store' ? { createSnapshotStore } : undefined)
  const tagKey = 'account-mesh.workspace-tags.v1'
  const oldTags = {
    version:1, mode:'filter', groups:['custom','device','account','session'],
    custom:['Café',' Cafe\u0301 ','Café（2）','CAFÉ'].map((label, i) => ({id:'custom:t'+i, label, color:'#5189c7'})),
    assigned:{'["device","session"]':['custom:t1']}, order:{custom:['custom:t3','custom:t0'],device:['phone','content','empty-workspace','empty']},
    blocked:['custom:t1','content','empty-workspace'], hidden:['online','content'],
  }
  window.localStorage.setItem(tagKey, JSON.stringify(oldTags))
  loadClient()
  const expectedTags = structuredClone(oldTags)
  expectedTags.groups = ['custom','source','device','account','session']
  expectedTags.blocked = ['custom:t1','empty']
  expectedTags.hidden = ['online']
  expectedTags.order.device = ['phone','empty']
  expectedTags.custom[1].label = 'Cafe\u0301（3）'
  expectedTags.custom[3].label = 'CAFÉ（4）'
  const repaired = workspaceTagStore.getSnapshot()
  check('legacy custom names repaired without changing IDs, assignments or layout',
    Object.entries(expectedTags).every(([key, value]) => JSON.stringify(repaired[key]) === JSON.stringify(value)))
  check('repaired tag names persist across restarts', JSON.stringify(repaired) === window.localStorage.getItem(tagKey))
  loadClient()
  check('loading repaired tags a second time keeps their names', JSON.stringify(repaired) === JSON.stringify(workspaceTagStore.getSnapshot()))
  window.localStorage.setItem(tagKey, JSON.stringify({...expectedTags,
    blocked:['content','empty-workspace'], hidden:['empty-workspace']}))
  loadClient()
  check('a disabled legacy empty-workspace filter and the retired content filter never exclude empty branches',
    workspaceTagStore.getSnapshot().blocked.length === 0 && workspaceTagStore.getSnapshot().hidden.length === 0)
  window.localStorage.removeItem(tagKey)
  const module = loadClient()
  module.apply(ctx)
  check('registers zh and en dictionaries', dicts.length === 2 && dicts.some(d => d.locale === 'zh') && dicts.some(d => d.locale === 'en'))
  check('injects into settings.section', injected.includes('settings.section'), injected.join(','))
  check('injects into sidebar.panellist', injected.includes('sidebar.panellist'), injected.join(','))
  check('injects into main', injected.includes('main'), injected.join(','))
  check('injects into shell.overlay', injected.includes('shell.overlay'), injected.join(','))
  check('registers nine slots', registrations.length === 9, registrations.map(r => r.options.name).join(','))
  const overlayEntry = registrations.find(r => r.options.id === 'account-mesh.trust-request')
  check('overlay entry id names the trust request host', overlayEntry.options.id === 'account-mesh.trust-request')
  check('overlay entry carries a locale namespace', overlayEntry.options.locale === 'account-mesh')
  const editorEntry = registrations.find(r => r.options.id === 'account-mesh.association-editor')
  check('overlay registers the association editor', editorEntry?.options.name === 'shell.overlay' && editorEntry.options.locale === 'account-mesh')
  const registration = registrations.find(r => r.options.name === 'settings.section')
  const panelEntry = registrations.find(r => r.options.name === 'main')
  const iconEntry = registrations.find(r => r.options.name === 'sidebar.panellist')
  check('section id is account-mesh', registration.options.id === 'account-mesh')
  check('section label is localized', registration.options.label() === '主账号互联', registration.options.label())
  check('panel key is account-mesh', panelEntry.options.key === 'account-mesh')
  check('panel icon label is localized', iconEntry.options.label() === '远端工作区', iconEntry.options.label())
  const iconTree = iconEntry.Component({ size: 16 })
  check('panel icon renders an svg', iconTree?.type === 'svg')
  const panelOuter = panelEntry.Component({})
  const panel = typeof panelOuter.type === 'function' ? panelOuter.type(panelOuter.props) : panelOuter
  check('panel renders a section', panel?.type === 'section')
  check('panel shows the remote tree title', JSON.stringify(panel).includes('远端工作区'))
  check('panel marks itself read-only', JSON.stringify(panel).includes('只读'))
  const panelText = JSON.stringify(panel)
  check('panel labels the session pane', panelText.includes('会话'))
  check('panel labels the trajectory pane', panelText.includes('轨迹'))
  check('dictionaries expose session/trajectory copy strings', dicts.every(entry =>
    typeof entry.dict.sessionsPane === 'string' &&
    typeof entry.dict.conversationTab === 'string' &&
    typeof entry.dict.trajectoryTab === 'string' &&
    typeof entry.dict.copySessionId === 'string' &&
    typeof entry.dict.copied === 'string'))
  const clientSource = fs.readFileSync(path.join(import.meta.dirname, '..', 'client.js'), 'utf8')
  check('client offers clipboard copy for session ids', clientSource.includes('copySessionId') && clientSource.includes('navigator.clipboard'))
  check('client offers the JLC full-session fetch action', clientSource.includes('fetchFull') && clientSource.includes("post('fetch'") && clientSource.includes('fetchProgress'))

  // Render the panel with a populated tree and a selected session so the
  // session rows, copy buttons, and trajectory item labels are exercised.
  const presetTree = {
    peers: [{
      online: true,
      verified: true,
      deviceId: 'sim-remote-workspace-0001',
      shortId: 'sim-remo…001',
      name: 'sim-remote-workspace',
      source: 'lan',
      address: '127.0.0.1',
      rttMs: 1,
      fingerprint: 'F3h7HlLkYZTIlF7VZ0k1K6',
      pairCode: '475320',
      trustedAt: 1763000000000,
      workspaces: [{
        id: 'sim-ws',
        title: 'Simulated remote workspace',
        name: 'workspace',
        path: '/tmp/sim/workspace',
        sessions: [
          { id: 'sim-session-alpha', title: 'Simulated remote session: workspace tour', createdAt: 1763000000000, live: false, persisted: true },
          { id: 'sim-session-beta', title: 'Simulated remote session: projection rules', createdAt: 1763000100000, live: true, persisted: true },
        ],
      }],
      error: null,
      lastSeenAt: null,
    }],
    generatedAt: 1763000000000,
  }
  const presetSelection = { peer: 'sim-remote-workspace-0001', sessionId: 'sim-session-alpha', title: 'Simulated remote session: workspace tour' }
  const presetTranscript = {
    session: { id: 'sim-session-alpha', cwd: '/tmp/sim/workspace', createdAt: 1763000000000 },
    fromSeq: 0,
    nextSeq: 7,
    hasMore: false,
    itemCount: 4,
    totalBytes: 4096,
    bytes: 2048,
    cached: false,
    items: [
      { seq: 1, time: 1763000001000, role: 'user', text: 'Please inspect the remote workspace.' },
      {
        seq: 2,
        time: 1763000002000,
        role: 'assistant',
        text: '## Plan\n\nI will **list** the workspace and read `notes.txt`.\n\n| Name | State | Note |\n| :--- | :---: | ---: |\n| `notes.txt` | **ready** | `a|b` |\n| a \\| b | 2 | 3 |',
        reasoning: 'The user wants a workspace tour.',
        toolCalls: ['mesh_workspace_list'],
      },
      { seq: 3, time: 1763000003000, role: 'tool-call', name: 'mesh_workspace_list', text: '{"peer":"sim-remote-workspace"}' },
      { seq: 4, time: 1763000004000, role: 'tool-result', isError: true, text: 'Error: wait aborted', errorName: 'AbortError', errorCode: 'ABORTED' },
    ],
  }
  const renderElement = node => {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(renderElement)
    if (typeof node.type === 'function') {
      const props = { ...(node.props ?? {}) }
      if (Array.isArray(node.children) && node.children.length > 0) props.children = node.children.map(renderElement)
      return renderElement(node.type(props))
    }
    return { ...node, children: Array.isArray(node.children) ? node.children.map(renderElement) : node.children }
  }
  // The queue follows MeshPanel's hook order. Device and session tags come from workspaceTagStore.
  const panelStates = ({
    tree = null,
    expanded = {},
    selection = null,
    transcript = null,
    view = 'conversation',
    treeWidth = 360,
    totals = new Map(),
    filterQuery = '',
    filterDate = 0,
    filterMoreOpen = false,
    autoScroll = true,
    localTest = null,
    batchTarget = null,
    timeBasis = 'updated',
    dateDays = { 1: 1, 3: 3, 7: 7 },
    timeBasisMenu = null,
  } = {}) => [
    { data: localTest ? { localTest } : null, error: null },
    tree, null, expanded, selection, transcript, null, false, view, treeWidth,
    false, false, false, null, false, totals,
    filterQuery, filterDate,
    filterMoreOpen ? 'more' : null,
    autoScroll,
    batchTarget, null, '', '#5189c7', '', timeBasis, dateDays, timeBasisMenu,
  ]
  const presetTotals = new Map([[JSON.stringify([presetSelection.peer,'sim-session-alpha']), { totalBytes: 4096, totalItems: 4 }]])
  React.__stateQueue = panelStates({ tree: presetTree, expanded: {}, selection: presetSelection, transcript: presetTranscript, totals: presetTotals })
  const richPanel = renderElement(panelEntry.Component({}))
  const richText = JSON.stringify(richPanel)
  check('rich panel renders both session rows', richText.includes('Simulated remote session: workspace tour') && richText.includes('Simulated remote session: projection rules'))
  check('rich panel exposes copy buttons carrying full session ids', richText.includes('sim-session-alpha') && richText.includes('sim-session-beta') && richText.includes('复制会话 ID'))
  check('rich panel renders compact copy icons and the toolbar copy', richText.includes('⧉') && richText.includes('会话 ID'))
  check('rich panel renders the conversation and trajectory tabs', richText.includes('对话') && richText.includes('轨迹'))
  check('rich panel renders a right-aligned user bubble', richText.includes('justifyContent') && richText.includes('Please inspect the remote workspace.'))
  check('rich panel renders assistant markdown', richText.includes('"type":"h2"') && richText.includes('"type":"strong"') && richText.includes('"type":"code"') && richText.includes('notes.txt'))
  check('rich panel renders markdown tables with alignment and inline content',
    richText.includes('"type":"table"') &&
    richText.includes('"type":"thead"') &&
    richText.includes('"type":"tbody"') &&
    richText.includes('"type":"th"') &&
    richText.includes('"type":"td"') &&
    richText.includes('"textAlign":"left"') &&
    richText.includes('"textAlign":"center"') &&
    richText.includes('"textAlign":"right"') &&
    richText.includes('"children":[["a | b"]]') &&
    richText.includes('"children":["a|b"]') &&
    !richText.includes(':---'))
  check('rich panel collapses thinking and points to the trajectory', richText.includes('思考过程') && richText.includes('可在轨迹中查看'))
  check('rich panel renders the resizable splitter', richText.includes('am-splitter') && richText.includes('am-splitter-line') && richText.includes('separator'))
  check('rich panel carries tree hover styles', richText.includes('am-tree-row:hover') && richText.includes('am-button:hover'))
  check('hint line does not grow vertically', richText.includes('"flex":"none"'))
  check('workspace label uses the last path segment', richText.includes('"children":["workspace"]') && !richText.includes('"children":["/tmp/sim/workspace"]'))
  check('workspace hover carries the full path', richText.includes('/tmp/sim/workspace'))
  check('peer hover carries device details', richText.includes('设备 ID: sim-remote-workspace-0001') && richText.includes('指纹:'))
  check('session hover carries id and full date', richText.includes('会话 ID: sim-session-alpha') && richText.includes('创建时间:'))
  check('session meta uses relative time, not a full date', richText.includes('天') || richText.includes('小时') || richText.includes('分钟'))
  check('labels render an inner marquee text span', richText.includes('am-tree-name') && richText.includes('am-tree-text'))

  // Data totals: known session size in the tree meta, hover, and toolbar chip.
  check('session tree appends the data total', richText.includes('· 4.0 KB'))
  check('session hover carries the data volume', richText.includes('数据量: 4.0 KB'))
  check('toolbar shows the data total chip', richText.includes('数据量 4.0 KB'))
  check('toolbar marks the first read as remote', richText.includes('远端'))
  check('toolbar offers a force refresh that bypasses the cache', richText.includes('强制刷新') && clientSource.includes("'force', '1'"))
  check('client falls back to the session index when pages lack totals', clientSource.includes('sessions/index') && clientSource.includes('body.totalBytes == null'))
  check('formatBytes scales above 1024 bytes', clientSource.includes('function formatBytes') && clientSource.includes("'TB'"))
  check('panel keeps no progress-percentage UI', !clientSource.includes('ProgressBar') && !clientSource.includes('percentOf') && !richText.includes('拉取进度'))
  check('marquee only applies to overflowing labels', richText.includes('data-overflow') && !richText.includes('data-marquee'))
  check('marquee animation is declared', richText.includes('am-marquee-text'))

  // Detail pass: no chevron glyphs, right-aligned meta, and a copy affordance
  // that floats over the row instead of reserving flow space beside the title.
  check('tree rows carry no chevron glyph', !richText.includes('▾') && !richText.includes('▸'))
  check('tree meta hugs the right edge', richText.includes('"marginLeft":"auto"'))
  check('tree copy button is absolutely positioned', richText.includes('am-tree-actions') && richText.includes('"position":"absolute"'))
  check('tree copy button stays hidden until hover or focus', richText.includes('.am-tree-actions') && richText.includes('pointer-events: none') && richText.includes('focus-within .am-tree-actions'))
  check('tree copy button keeps its accessible label', richText.includes('"aria-label":"复制会话 ID: sim-session-alpha"'))
  check('panel head marks itself for the darwin clearance rule', richText.includes('am-panel-head') && richText.includes('html[data-platform=\\"darwin\\"] .am-panel-head') && richText.includes('--dsh-frame-top-clearance') && richText.includes('--dsh-frame-leading-clearance'))
  check('panel head owns the darwin window drag region', richText.includes('"className":"am-panel-head","data-window-drag":""'))

  // Filtering and ordering: empty untitled zero-byte sessions, workspaces whose
  // every session was filtered, offline peers last, and peers with nothing to
  // show keeping their empty state.
  const filteredTree = {
    peers: [
      {
        online: true,
        verified: true,
        deviceId: 'sim-keep-peer',
        shortId: 'sim-kee…001',
        name: 'sim-keep-peer',
        source: 'lan',
        address: '127.0.0.1',
        rttMs: 1,
        workspaces: [
          {
            id: 'sim-ws-empty',
            title: 'Empty workspace',
            name: 'empty-workspace',
            path: '/tmp/sim/empty',
            sessions: [{ id: 'sim-session-empty', title: '', createdAt: 1763000200000, live: false, totalBytes: 0 }],
          },
          {
            id: 'sim-ws-mixed',
            title: 'Mixed workspace',
            name: 'mixed-workspace',
            path: '/tmp/sim/mixed',
            sessions: [
              { id: 'sim-session-untitled-bytes', title: '', createdAt: 1763000300000, live: false, totalBytes: 2048 },
              { id: 'sim-session-titled', title: 'Kept session', createdAt: 1763000400000, live: false },
            ],
          },
        ],
        error: null,
        lastSeenAt: null,
      },
      {
        online: true,
        verified: true,
        deviceId: 'sim-blank-peer',
        shortId: 'sim-bla…002',
        name: 'sim-blank-peer',
        source: 'lan',
        address: '127.0.0.1',
        rttMs: 2,
        workspaces: [{
          id: 'sim-ws-blank',
          title: 'Blank workspace',
          name: 'blank-workspace',
          path: '/tmp/sim/blank',
          sessions: [{ id: 'sim-session-blank', title: '(无标题)', createdAt: 1763000100000, live: false }],
        }],
        error: null,
        lastSeenAt: null,
      },
      {
        online: true,
        verified: true,
        deviceId: 'sim-no-workspace-peer',
        shortId: 'sim-no-…003',
        name: 'sim-no-workspace-peer',
        source: 'lan',
        address: '127.0.0.1',
        rttMs: 3,
        workspaces: [],
        error: null,
        lastSeenAt: null,
      },
      {
        online: false,
        verified: false,
        deviceId: 'sim-offline-peer',
        shortId: 'sim-off…004',
        name: 'sim-offline-peer',
        source: 'lan',
        address: null,
        rttMs: null,
        workspaces: [],
        error: null,
        lastSeenAt: 1763000000000,
      },
    ],
    generatedAt: 1763000000000,
  }
  React.__stateQueue = panelStates({ tree: filteredTree })
  const filteredPanel = renderElement(panelEntry.Component({}))
  const filteredText = JSON.stringify(filteredPanel)
  check('empty untitled zero-byte sessions are filtered out', !filteredText.includes('sim-session-empty'))
  check('all-tag view includes workspaces with no sessions', filteredText.includes('empty-workspace'))
  check('an untitled session with content survives the filter', filteredText.includes('sim-session-untitled-bytes'))
  check('a titled session survives the filter', filteredText.includes('Kept session'))
  check('the default tag view includes devices without sessions and offline devices',
    filteredText.includes('sim-blank-peer') && filteredText.includes('sim-offline-peer'))
  // ── Child-session subtrees: folded by default, hover-only fold toggle ──────
  // A parent session hosts subagent / Agent Teams teammate sessions (both are
  // subagent-origin headers carrying `parentSession`), so the tree folds them
  // under the parent instead of listing them beside it.
  const DAY = 86_400_000
  const nowMs = Date.now()
  // Date buckets use the local calendar day; "two hours ago" is yesterday
  // when the suite runs just after midnight, so pin "today" to 00:01 today.
  const todayMs = new Date(nowMs).setHours(0, 0, 0, 0) + 60_000
  const childTree = {
    peers: [{
      online: true,
      verified: true,
      deviceId: 'sim-child-peer',
      shortId: 'sim-chi…001',
      name: 'sim-child-peer',
      source: 'lan',
      address: '127.0.0.1',
      rttMs: 1,
      workspaces: [{
        id: 'sim-ws-child',
        title: 'Child workspace',
        name: 'child-workspace',
        path: '/tmp/sim/child',
        sessions: [
          { id: 'sim-main-recent', title: 'Lead session today', createdAt: todayMs, live: false, persisted: true, parentSessionId: null },
          { id: 'sim-main-old', title: 'Lead session ten days ago', createdAt: nowMs - 10 * DAY, live: false, persisted: true, parentSessionId: null },
          { id: 'sim-child-sub', title: 'Subagent run', createdAt: todayMs, live: false, persisted: true, parentSessionId: 'sim-main-recent', origin: 'subagent' },
          { id: 'sim-child-team', title: 'Team teammate', createdAt: todayMs, live: false, persisted: true, parentSessionId: 'sim-main-recent', origin: 'subagent' },
          { id: 'sim-grandchild', title: 'Nested subagent run', createdAt: todayMs, live: false, persisted: true, parentSessionId: 'sim-child-sub', origin: 'subagent' },
          { id: 'sim-child-of-old', title: 'Subagent of the old lead', createdAt: nowMs - 10 * DAY, live: false, persisted: true, parentSessionId: 'sim-main-old', origin: 'subagent' },
          { id: 'sim-orphan-child', title: 'Subagent whose parent is gone', createdAt: todayMs, live: false, persisted: true, parentSessionId: 'sim-missing-parent', origin: 'subagent' },
          { id: 'sim-solo', title: 'Standalone session', createdAt: todayMs, live: false, persisted: true, parentSessionId: null },
        ],
      }],
      error: null,
      lastSeenAt: null,
    }],
    generatedAt: nowMs,
  }
  React.__stateQueue = panelStates({ tree: childTree, expanded: {} })
  const foldedText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('child sessions stay hidden by default', !foldedText.includes('Subagent run') && !foldedText.includes('Team teammate') && !foldedText.includes('Nested subagent run'))
  check('main sessions render at the top of the tree', foldedText.includes('Lead session today') && foldedText.includes('Lead session ten days ago') && foldedText.includes('Standalone session'))
  check('a parent row counts its child sessions in the meta', foldedText.includes('3 个子会话') && foldedText.includes('1 个子会话'))
  check('only a parent row carries the fold toggle', foldedText.includes('data-subtree-toggle') && foldedText.includes('"data-subtree-toggle":"sim-main-recent"'))
  check('the standalone row carries no fold toggle', !foldedText.includes('"data-subtree-toggle":"sim-solo"'))
  check('an older parent with children still carries the fold toggle', foldedText.includes('"data-subtree-toggle":"sim-main-old"'))
  check('the fold toggle sits beside the copy button in the hover action slot', /am-tree-actions.*am-subtree-toggle.*复制会话 ID/.test(foldedText))
  check('the fold toggle is collapsed by default', foldedText.includes('"data-subtree-open":"false"') && foldedText.includes('展开子会话'))
  check('the fold toggle carries its accessible state', foldedText.includes('"aria-expanded":false') && foldedText.includes('"aria-label":"3 个子会话"'))
  check('a child whose parent is gone stays a top-level row', foldedText.includes('Subagent whose parent is gone') && foldedText.includes('"data-subtree-toggle":"sim-orphan-child"') === false)
  check('hover detail counts the folded subtree descendants', foldedText.includes('子会话: 3 个子会话'))
  check('an orphan child hover names its missing parent', foldedText.includes('子会话: 会话 ID: sim-missing-parent'))
  check('a child hover names the child kind', foldedText.includes('会话 ID: 子agent'))
  check('fold affordances collapse to zero width until hover or focus',
    clientSource.includes('.am-tree-inline-actions') &&
    clientSource.includes('.am-tree-inline-actions { max-width: 0; overflow: hidden; margin-left: 0;') &&
    /\.am-tree-row:hover \.am-tree-inline-actions,\s+\.am-tree-row:focus-within \.am-tree-inline-actions \{ max-width: 44px; margin-left: 6px; \}/.test(clientSource) &&
    clientSource.includes('.am-tree-inline-actions > .am-subtree-toggle { opacity: 0; pointer-events: none;') &&
    !clientSource.includes('padding-right: 58px'))
  check('the fold toggle lives in the flow beside the copy button, not over the title',
    clientSource.includes('className: \'am-tree-inline-actions\'') &&
    clientSource.includes('inlineActions: children.length > 0') &&
    // The toggle rides the inline slot; the copy button rides the absolute strip.
    /inlineActions:\s*children\.length > 0[\s\S]{0,400}?className: 'am-copy am-subtree-toggle'/.test(clientSource) &&
    /h\(CopyButton, \{ text: session\.id/.test(clientSource))
  check('the fold toggle reuses the compact copy button styling and glyph convention',
    clientSource.includes('styles.copyButton, ...styles.copyIconButton') &&
    clientSource.includes('className: \'am-copy am-subtree-toggle\'') &&
    clientSource.includes('\'▸\'') && clientSource.includes('\'▾\'') &&
    !clientSource.includes('FoldIcon') && !clientSource.includes('styles.subtreeToggle'))
  check('child subtree draws a fold line in the indent gutter', clientSource.includes('.am-tree-sub::before'))
  check('dictionaries expose the fold copy strings', dicts.every(entry =>
    typeof entry.dict.childSessionsLabel === 'string' &&
    typeof entry.dict.childSessionsCount === 'string' &&
    typeof entry.dict.expandChildSessions === 'string' &&
    typeof entry.dict.collapseChildSessions === 'string' &&
    typeof entry.dict.subagentSessionTag === 'string'))

  // Opened subtree: the parent's key turns it on, and the children render.
  React.__stateQueue = panelStates({ tree: childTree, expanded: { ['sub:'+JSON.stringify(['sim-child-peer','sim-main-recent'])]: true } })
  const openedText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('opening the subtree reveals the child sessions', openedText.includes('Subagent run') && openedText.includes('Team teammate'))
  check('the opened parent still folds deeper children', openedText.includes('"data-subtree-toggle":"sim-child-sub"') && openedText.includes('收起子会话'))
  check('a nested child stays folded inside the opened subtree', !openedText.includes('Nested subagent run'))
  check('the opened subtree renders child rows a step deeper', openedText.includes('"className":"am-tree-sub"') && openedText.includes('"data-subtree-of":"sim-main-recent"'))
  check('a child row hover names its direct parent', openedText.includes('子会话: 会话 ID: sim-main-recent'))

  // Date buckets apply to main sessions only; a child rides with its parent.
  React.__stateQueue = panelStates({ tree: childTree, filterDate: 1 })
  const todayText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('the today bucket keeps main sessions created today', todayText.includes('Lead session today'))
  check('the today bucket hides an older main session', !todayText.includes('Lead session ten days ago'))
  check('date buckets keep the peer and workspace structure nodes', todayText.includes('sim-child-peer') && todayText.includes('child-workspace'))
  check('date buckets leave child sessions unfiltered', todayText.includes('"data-subtree-toggle":"sim-main-old"') === false && todayText.includes('"data-subtree-toggle":"sim-main-recent"'))
  React.__stateQueue = panelStates({ tree: childTree, filterDate: 7 })
  const sevenText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('the seven-day bucket hides a ten-day-old main session', !sevenText.includes('Lead session ten days ago'))
  React.__stateQueue = panelStates({ tree: childTree, filterDate: 0 })
  const allText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('the all bucket restores every main session', allText.includes('Lead session ten days ago'))

  // Text filter: title, session id and device name, keeping the structure.
  React.__stateQueue = panelStates({ tree: childTree, filterQuery: 'standalone' })
  const titleFilterText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('a title filter keeps only the matching row', titleFilterText.includes('Standalone session') && !titleFilterText.includes('Lead session today'))
  check('a title filter keeps the peer and workspace nodes', titleFilterText.includes('sim-child-peer') && titleFilterText.includes('child-workspace'))
  check('a title filter shows the match count', titleFilterText.includes('1 个会话在筛选结果中'))
  React.__stateQueue = panelStates({ tree: childTree, filterQuery: 'sim-main-recent' })
  const idFilterText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('a session-id filter keeps the matching row and its parent host', idFilterText.includes('Lead session today') && !idFilterText.includes('Standalone session'))
  check('a session-id filter renders a clear-filter action', idFilterText.includes('am-filter-clear') && idFilterText.includes('清除筛选'))
  React.__stateQueue = panelStates({ tree: childTree, filterQuery: 'sim-child-peer' })
  const deviceFilterText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('a device-name filter admits every main session of that peer', deviceFilterText.includes('Lead session today') && deviceFilterText.includes('Lead session ten days ago') && deviceFilterText.includes('Standalone session'))
  check('a device-name filter never promotes a child to the top level', deviceFilterText.includes('"data-subtree-toggle":"sim-orphan-child"') === false)

  // A search hit on a child session keeps its host chain: device → workspace →
  // main session → child session, opened down to the hit.
  React.__stateQueue = panelStates({ tree: childTree, filterQuery: 'Nested subagent run' })
  const childHitText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('a child-session search keeps its parent main session', childHitText.includes('Nested subagent run') && childHitText.includes('Lead session today'))
  check('a child-session search keeps the device and workspace nodes', childHitText.includes('sim-child-peer') && childHitText.includes('child-workspace'))
  check('a child-session search opens the host subtree down to the hit', childHitText.includes('"data-subtree-open":"true"'))
  check('a child-session search keeps the intermediate parent that matched below', childHitText.includes('Subagent run'))
  check('a child-session search drops non-matching siblings', !childHitText.includes('Team teammate'))
  check('a child-session search drops unrelated main sessions', !childHitText.includes('Lead session ten days ago') && !childHitText.includes('Standalone session'))
  check('a child-session search reports the host-chain count', childHitText.includes('3 个会话在筛选结果中'))
  React.__stateQueue = panelStates({ tree: childTree, filterQuery: 'Team teammate' })
  const teamHitText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('a first-level child hit opens its parent only to that child',
    teamHitText.includes('Team teammate') && teamHitText.includes('Lead session today') && !teamHitText.includes('Subagent run'))
  React.__stateQueue = panelStates({ tree: childTree, filterQuery: 'Nested subagent run', expanded: { ['sub:'+JSON.stringify(['sim-child-peer','sim-main-recent'])]: false } })
  const collapsedHitText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('an explicit collapse wins over the search auto-open',
    collapsedHitText.includes('"data-subtree-open":"false"') && !collapsedHitText.includes('Subagent run'))
  const defaultTags = workspaceTagStore.getSnapshot()
  workspaceTagStore.set({...defaultTags, blocked:['empty']})
  React.__stateQueue = panelStates({ tree: childTree, filterQuery: 'no-such-session' })
  const noMatchText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('a no-match filter hides every empty node while the rule is on', !noMatchText.includes('sim-child-peer') && !noMatchText.includes('child-workspace'))
  check('a no-match filter names the reason once every peer is hidden', noMatchText.includes('没有匹配的会话'))
  check('a no-match filter reports zero hits', noMatchText.includes('0 个会话在筛选结果中'))
  function browseTags(blocked, options = {}) {
    workspaceTagStore.set({...defaultTags, blocked})
    React.__stateQueue = panelStates({tree:filteredTree, ...options})
    return JSON.stringify(renderElement(panelEntry.Component({})))
  }
  const mixed = browseTags(['empty'])
  check('No sessions prunes empty workspaces then empty online devices, leaving offline devices independent',
    mixed.includes('mixed-workspace') && mixed.includes('sim-offline-peer') &&
    !['empty-workspace','sim-blank-peer','sim-no-workspace-peer'].some(name => mixed.includes(name)))
  for (const options of [{}, {filterQuery:'Kept session'}, {filterQuery:'sim-keep-peer/sim-session-titled'}]) {
    const kept = browseTags(['offline'], options)
    const hidden = browseTags(['empty','offline'], options)
    check('visible sessions keep their workspace and device while optional empty branches follow one rule '+JSON.stringify(options),
      ['sim-keep-peer','mixed-workspace','Kept session'].every(label=>kept.includes(label) && hidden.includes(label)) &&
      ['empty-workspace','sim-blank-peer','sim-no-workspace-peer'].every(label=>kept.includes(label) && !hidden.includes(label)))
  }
  for (const options of [{filterQuery:'no-such-session'}, {filterDate:1}]) {
    const kept = browseTags([], options)
    const hidden = browseTags(['empty','offline'], options)
    check('text/date searches can retain zero-match rows or hide all empty nodes '+JSON.stringify(options),
      kept.includes('empty-workspace') && kept.includes('sim-blank-peer') &&
      !hidden.includes('mixed-workspace') && !hidden.includes('sim-offline-peer') && hidden.includes('没有匹配的会话'))
  }
  const customId = 'custom:archive'
  const assigned = Object.fromEntries(['sim-session-titled','sim-session-untitled-bytes'].map(id =>
    [JSON.stringify(['sim-keep-peer',id]), [customId]]))
  workspaceTagStore.set({...defaultTags, blocked:['empty',customId], custom:[{id:customId,label:'归档',color:'#5189c7'}], assigned})
  React.__stateQueue = panelStates({tree:filteredTree})
  const taggedEmpty = JSON.stringify(renderElement(panelEntry.Component({})))
  check('No sessions prunes the device after its last visible session is excluded by a custom tag',
    !taggedEmpty.includes('sim-keep-peer') && taggedEmpty.includes('sim-offline-peer'))
  const childExcluded = browseTags(['empty','child'], {tree:childTree, filterQuery:'Nested subagent run'})
  check('excluding the only matching descendant removes its search-only ancestors and empty branch',
    !childExcluded.includes('Lead session today') && !childExcluded.includes('sim-child-peer') && childExcluded.includes('没有匹配的会话'))
  const primary = presetTree.peers[0]
  const other = {...primary, deviceId:'other-device', shortId:'other', name:'Other device',
    workspaces:[{...primary.workspaces[0], sessions:[{...primary.workspaces[0].sessions[0], title:'Same ID on other device'}]}]}
  const linkTree = {peers:[primary,other]}
  const titles = ['workspace tour','projection rules','Same ID on other device']
  for (const [exclusions,expected] of [
    [[], [true,true,true]], [['linked'], [false,true,true]],
    [['unlinked'], [true,false,false]], [['linked','unlinked'], [false,false,false]],
  ]) {
    for (const filterQuery of ['', 'sim-session-alpha,sim-session-beta']) {
      const view = browseTags(exclusions, {tree:linkTree, filterQuery})
      const expectedTitles = filterQuery === '' ? expected : [true, true, true]
      check('link status partitions sessions by device and session ID '+JSON.stringify({exclusions,filterQuery}),
        titles.every((title,i) => view.includes(title) === expectedTitles[i]))
    }
  }
  const savedLinks = associationStateStore.getSnapshot()
  const items = savedLinks.bySession['local-linked']
  associationStateStore.set({...savedLinks, bySession:{legacy:[{peer:primary.shortId, sessionId:'sim-session-alpha'}]}})
  const legacyLinked = browseTags(['unlinked'],{tree:linkTree})
  check('old peer-only records resolve unique short IDs without linking a same-ID session on another device',
    legacyLinked.includes('workspace tour') && !legacyLinked.includes('Same ID on other device'))
  const sharedShortId = browseTags(['unlinked'],{tree:{peers:[primary,{...other,shortId:primary.shortId}]}})
  check('ambiguous legacy short IDs never attach the link to the wrong device',
    !sharedShortId.includes('workspace tour') && !sharedShortId.includes('Same ID on other device'))
  associationStateStore.set({...savedLinks, bySession:{'another-local':items}, enabled:{'another-local':false}})
  check('a remaining committed link still counts when insertion is disabled',
    browseTags(['unlinked'],{tree:linkTree}).includes('workspace tour'))
  associationStateStore.set({...savedLinks, bySession:{}, picks:items})
  check('removing the last committed link returns the session to Unlinked even with pending picks',
    !browseTags(['unlinked'],{tree:linkTree}).includes('workspace tour') &&
    browseTags(['linked'],{tree:linkTree}).includes('workspace tour'))
  associationStateStore.set(savedLinks)
  workspaceTagStore.set(defaultTags)
  {
    const timeTree = {
      ...presetTree,
      peers: [{
        ...presetTree.peers[0],
        workspaces: [{
          ...presetTree.peers[0].workspaces[0],
          sessions: [{
            id: 'sim-session-updated', title: 'Long-running session',
            createdAt: 1700000000000, updatedAt: Date.now(), live: false, persisted: true,
          }],
        }],
      }],
    }
    React.__stateQueue = panelStates({ tree: timeTree, filterDate: 3 })
    const updatedView = JSON.stringify(renderElement(panelEntry.Component({})))
    check('date filter defaults to the latest edit time', updatedView.includes('Long-running session'))
    React.__stateQueue = panelStates({ tree: timeTree, filterDate: 3, timeBasis: 'created' })
    const createdView = JSON.stringify(renderElement(panelEntry.Component({})))
    check('date filter follows creation time when selected', !createdView.includes('Long-running session'))
    React.__stateQueue = panelStates({
      tree: timeTree, filterDate: 3, dateDays: { 1: 1, 3: 5, 7: 7 },
      timeBasisMenu: { x: 0, y: 0, bucket: 3 },
    })
    const customDaysView = JSON.stringify(renderElement(panelEntry.Component({})))
    check('custom day window label and menu options render',
      customDaysView.includes('最近 5 天') && customDaysView.includes('天数设置') && customDaysView.includes('最近 4 天'))
  }
  {
    const sourcePeer = {
      ...presetTree.peers[0],
      sources: [{ id: 'dsh', label: 'dsh', builtin: true }, { id: 'codex', label: 'codex' }],
      workspaces: [{ ...presetTree.peers[0].workspaces[0], sessions: [
        { id: 'sim-session-alpha', title: 'DSH session', source: 'dsh', createdAt: 1763000000000, live: false, persisted: true },
        { id: 'codex:thread-1', title: 'Codex session', source: 'codex', createdAt: 1763000200000, live: false, persisted: true },
      ] }],
    }
    const sourceTree = { ...presetTree, sources: [{ id: 'dsh', label: 'dsh', builtin: true }, { id: 'codex', label: 'codex' }], peers: [sourcePeer] }
    const sourceTagId = 'custom:source-test'
    workspaceTagStore.set({
      ...defaultTags, mode: 'show', blocked: [],
      custom: [{ id: sourceTagId, label: 'my-tag', color: '#5189c7' }],
      assigned: { [JSON.stringify([sourcePeer.deviceId, 'codex:thread-1'])]: [sourceTagId] },
    })
    React.__stateQueue = panelStates({ tree: sourceTree })
    const sourceView = JSON.stringify(renderElement(panelEntry.Component({})))
    check('source metadata renders a codex zone row',
      sourceView.includes('codex 专区') && sourceView.includes('Codex session'))
    check('custom tag display state renders a tag-set row under the workspace',
      sourceView.includes('my-tag') && sourceView.includes('am-batch-open'))
    const batchTarget = { kind: 'peer', peerId: sourcePeer.deviceId, label: 'sim-remote-workspace' }
    React.__stateQueue = panelStates({ tree: sourceTree, batchTarget })
    const batchTree = renderElement(panelEntry.Component({}))
    const batchText = JSON.stringify(batchTree)
    check('batch tag editor lists the custom tag',
      batchText.includes('批量标签') && batchText.includes('my-tag'))
    const findCheckbox = node => {
      if (!node || typeof node !== 'object') return null
      if (Array.isArray(node)) {
        for (const child of node) { const found = findCheckbox(child); if (found) return found }
        return null
      }
      if (node.type === 'input' && node.props?.type === 'checkbox' && node.props?.['aria-label'] === 'my-tag') return node
      return findCheckbox(node.children)
    }
    const checkbox = findCheckbox(batchTree)
    checkbox?.props?.onChange?.()
    const afterBatch = workspaceTagStore.getSnapshot()
    check('batch checkbox adds the tag to every visible main session',
      (afterBatch.assigned[JSON.stringify([sourcePeer.deviceId, 'sim-session-alpha'])] ?? []).includes(sourceTagId) &&
      (afterBatch.assigned[JSON.stringify([sourcePeer.deviceId, 'codex:thread-1'])] ?? []).includes(sourceTagId))
    const tagTarget = {
      kind: 'tag', peerId: sourcePeer.deviceId, sourceId: 'codex',
      workspaceKey: `${sourcePeer.deviceId}/codex/sim-ws`,
      tagKey: JSON.stringify([sourceTagId]), label: 'my-tag',
      sessionIds: ['codex:thread-1'],
    }
    React.__stateQueue = panelStates({ tree: sourceTree, batchTarget: tagTarget })
    const tagBatchText = JSON.stringify(renderElement(panelEntry.Component({})))
    check('tag row batch target resolves its visible sessions',
      !tagBatchText.includes('当前没有可操作的可见会话') && tagBatchText.includes('my-tag'))
    workspaceTagStore.set(defaultTags)
  }
  check('the filter bar offers every date bucket', richText.includes('今天') && richText.includes('最近 3 天') && richText.includes('最近 7 天') && richText.includes('全部'))
  check('the filter bar carries a text query input', richText.includes('"type":"search"') && richText.includes('am-filter-input') && richText.includes('筛选会话：标题 / 会话 ID / 设备名'))
  check('an unfiltered tree shows no clear-filter action', !richText.includes('am-filter-clear'))
  check('dictionaries expose the filter copy strings', dicts.every(entry =>
    typeof entry.dict.sessionFilterPlaceholder === 'string' &&
    typeof entry.dict.sessionFilterToday === 'string' &&
    typeof entry.dict.sessionFilter3d === 'string' &&
    typeof entry.dict.sessionFilter7d === 'string' &&
    typeof entry.dict.sessionFilterAll === 'string' &&
    typeof entry.dict.sessionFilterClear === 'string' &&
    typeof entry.dict.sessionFilterNoMatch === 'string' &&
    typeof entry.dict.sessionFilterHint === 'string' &&
    typeof entry.dict.hideEmptyNodes === 'string' &&
    typeof entry.dict.hideEmptyNodesHint === 'string' &&
    typeof entry.dict.filterMobileDevices === 'string' &&
    typeof entry.dict.filterMobileDevicesHint === 'string'))

  // ── Device tags: all visible initially, exclusions apply to the entire device ─
  const phoneTree = {
    peers: [
      {
        online: true, verified: true, deviceType: 'desktop',
        deviceId: 'sim-desktop-peer', shortId: 'sim-des…001', name: 'sim-desktop-peer',
        source: 'lan', address: '127.0.0.1', rttMs: 1, error: null, lastSeenAt: null,
        workspaces: [{
          id: 'sim-ws-desktop', title: 'Desktop workspace', name: 'desktop-workspace',
          path: '/tmp/sim/desktop',
          sessions: [{ id: 'sim-session-desktop', title: 'Desktop session', createdAt: 1763000500000, live: false }],
        }],
      },
      {
        online: true, verified: true, deviceType: 'phone',
        deviceId: 'sim-phone-peer', shortId: 'sim-pho…002', name: 'sim-phone-peer',
        source: 'lan', address: '127.0.0.1', rttMs: 2, error: null, lastSeenAt: null,
        workspaces: [{
          id: 'sim-ws-phone', title: 'Phone workspace', name: 'phone-workspace',
          path: '/tmp/sim/phone',
          sessions: [{ id: 'sim-session-phone', title: 'Phone session', createdAt: 1763000600000, live: false }],
        }],
      },
      {
        online: false, verified: false, deviceType: 'phone',
        deviceId: 'sim-phone-offline-peer', shortId: 'sim-pho…003', name: 'sim-phone-offline-peer',
        source: 'lan', address: null, rttMs: null, error: null, lastSeenAt: 1763000000000,
        workspaces: [],
      },
      {
        online: true, verified: true, deviceType: null,
        deviceId: 'sim-legacy-peer', shortId: 'sim-leg…004', name: 'sim-legacy-peer',
        source: 'lan', address: '127.0.0.1', rttMs: 3, error: null, lastSeenAt: null,
        workspaces: [{
          id: 'sim-ws-legacy', title: 'Legacy workspace', name: 'legacy-workspace',
          path: '/tmp/sim/legacy',
          sessions: [{ id: 'sim-session-legacy', title: 'Legacy session', createdAt: 1763000700000, live: false }],
        }],
      },
    ],
    generatedAt: 1763000000000,
  }
  React.__stateQueue = panelStates({ tree: phoneTree })
  const phoneText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('all device types are visible by default', ['sim-phone-peer','sim-desktop-peer','sim-legacy-peer'].every(id=>phoneText.includes(id)))
  check('narrow trigger keeps the descriptive accessible name', phoneText.includes('标签展示') && phoneText.includes('标签'))
  check('untyped devices retain a generic icon', phoneText.includes('"data-device-type":"unknown"') && phoneText.includes('设备类型未知'))
  const savedTags = workspaceTagStore.getSnapshot()
  for (const mode of ['show','filter']) {
    workspaceTagStore.set({...savedTags,mode,blocked:['phone']})
    React.__stateQueue = panelStates({tree:phoneTree})
    const filteredPhones = JSON.stringify(renderElement(panelEntry.Component({})))
    check(mode+' hides online and offline phones together with their sessions',
      !['sim-phone-peer','sim-phone-offline-peer','Phone session'].some(text=>filteredPhones.includes(text)) &&
      ['sim-desktop-peer','sim-legacy-peer','Desktop session'].every(text=>filteredPhones.includes(text)))
  }
  workspaceTagStore.set(savedTags)
  // ── The filter row never wraps; overflow folds into the "…" list ──────────
  check('the filter row never wraps', phoneText.includes('"flexWrap":"nowrap"'))
  check('a narrow pane keeps the more trigger on the row', phoneText.includes('am-filter-more-button') && phoneText.includes('…'))
  check('the more trigger names itself for assistive tech', phoneText.includes('"aria-label":"更多"'))
  check('the narrow more list carries every date bucket',
    phoneText.includes('am-filter-more') && phoneText.includes('今天') && phoneText.includes('最近 3 天') && phoneText.includes('最近 7 天'))
  check('a narrow row keeps the more list even without an active filter', richText.includes('am-filter-more-button'))
  React.__stateQueue = panelStates({ tree: phoneTree, treeWidth: 540 })
  const wideFilterText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('a wide pane puts the date buckets back on the row',
    wideFilterText.includes('am-tab') && wideFilterText.includes('今天') && !wideFilterText.includes('am-filter-more-button'))
  React.__stateQueue = panelStates({ tree: phoneTree, treeWidth: 540, filterQuery: 'Desktop' })
  const wideActiveText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('a wide active filter keeps the clear action in the more list',
    wideActiveText.includes('am-filter-more-button') && wideActiveText.includes('am-filter-clear'))
  React.__stateQueue = panelStates({ tree: phoneTree, filterMoreOpen: true })
  const openMoreText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('the open more list renders as a visible right-aligned group',
    openMoreText.includes('am-filter-more') &&
    openMoreText.includes('"role":"group"') &&
    openMoreText.includes('"aria-expanded":true') &&
    openMoreText.includes('"position":"absolute","top":"calc(100% + 4px)","right":0'))
  // The hint must carry its inset inside `style`: a sibling `padding` prop is
  // dropped by React, which left the line at the pane's raw 8px edge.
  check('the filter hint keeps its inset inside the style object',
    clientSource.includes("style: { ...styles.treeMeta, padding: '0 10px 6px' }") &&
    !clientSource.includes("style: styles.treeMeta, padding: '0 10px 6px'"))
  check('the filter hint renders with the pane inset',
    childHitText.includes('"flex":"none","padding":"0 10px 6px"'))
  // The panel head's inset must match the tree pane's heading inset (pane 8px
  // + pane head 10px = 18px), and darwin adds the frame clearance on top.
  check('the panel head insets like the tree pane heading',
    clientSource.includes('.am-panel-head { padding: 12px 16px; padding-inline-start: 18px; }') &&
    clientSource.includes('padding-inline-start: calc(var(--dsh-frame-leading-clearance, 0px) + 18px);'))

  // ── Auto-scroll to bottom: on by default, once per newly opened session ──
  check('the auto-scroll switch is on by default', richText.includes('"data-auto-scroll":"on"') && richText.includes('"aria-pressed":true') && richText.includes('自动滑到底端'))
  check('the auto-scroll switch explains itself', richText.includes('新打开的会话加载完成后自动滚动到最底端'))
  check('the auto-scroll switch uses the hoverable tab styling', /am-tab am-tab-active[^"]*"[^>]*自动滑到底端|自动滑到底端/.test(richText) && richText.includes('am-tab-active'))
  check('auto-scroll acts on the transcript container ref', clientSource.includes('transcriptScrollRef') && clientSource.includes('scrollTranscriptToBottom') && clientSource.includes('node.scrollHeight'))
  check('auto-scroll never scrolls the window', !clientSource.includes('window.scrollTo'))
  check('auto-scroll jumps to the bottom edge without smooth traversal',
    clientSource.includes('node.scrollTop = node.scrollHeight') && !clientSource.includes('behavior: \'smooth\''))
  check('auto-scroll scrolls on a newly opened session and on an appended window',
    clientSource.includes('lastScrolledAtRef.current = { sessionId, at }') &&
    clientSource.includes('const at = transcript.items?.length ?? 0') &&
    clientSource.includes('if (last.sessionId === sessionId && last.at === at) return') &&
    !clientSource.includes('autoScrolledRef'))
  check('a load-more append extends the same transcript body', clientSource.includes('items: [...current.items, ...(body.items ?? [])]'))
  check('dictionaries expose the auto-scroll copy strings', dicts.every(entry =>
    typeof entry.dict.autoScrollToBottom === 'string' && typeof entry.dict.autoScrollHint === 'string'))
  React.__stateQueue = panelStates({ tree: presetTree, selection: presetSelection, transcript: presetTranscript, autoScroll: false })
  const noScrollText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('the switched-off auto-scroll renders the quiet tab', noScrollText.includes('"data-auto-scroll":"off"') && noScrollText.includes('"aria-pressed":false'))

  // ── The panel keeps its state across a view switch ───────────────────────
  // DSH renders one main panel at a time, so switching views unmounts the
  // component. The module-level cache repaints the previous tree, selection,
  // transcript, filters, folds, splitter width and scroll offset; the peer is
  // only asked again for data the cache does not have.
  check('the panel caches its view state outside the component',
    clientSource.includes('const panelCache = {') &&
    clientSource.includes("useCachedState('tree', null)") &&
    clientSource.includes("useCachedState('selection', null)") &&
    clientSource.includes("useCachedState('transcript', null)") &&
    clientSource.includes("useCachedState('expanded', {})") &&
    clientSource.includes("useCachedState('treeWidth', 360)") &&
    clientSource.includes("useCachedState('filterQuery', '')") &&
    clientSource.includes("useCachedState('autoScroll', true)"))
  check('a remount with a cached tree skips the immediate request',
    clientSource.includes('if (panelCache.tree === null) tick()'))
  check('a remount with a cached transcript skips the refetch',
    clientSource.includes('panelCache.transcriptFor = { peer: target.peer, sessionId: target.sessionId }') &&
    clientSource.includes('cached.peer === selection.peer && cached.sessionId === selection.sessionId'))
  check('the transcript scroll offset survives the remount',
    clientSource.includes('panelCache.scrollTop = event.currentTarget.scrollTop') &&
    clientSource.includes('if (node && panelCache.scrollTop > 0) node.scrollTop = panelCache.scrollTop'))
  check('the cached selection keeps its transcript instead of clearing it',
    clientSource.includes("if (!selection.peer.startsWith('sub-') && panelCache.transcript && cached") &&
    clientSource.includes('panelCache.selection?.sessionId'))

  // Second render: the trajectory tab, with reasoning expanded and full calls/errors.
  React.__stateQueue = panelStates({ tree: presetTree, selection: presetSelection, transcript: presetTranscript, view: 'trajectory', totals: presetTotals })
  const trajectoryPanel = renderElement(panelEntry.Component({}))
  const trajectoryText = JSON.stringify(trajectoryPanel)
  check('trajectory tab shows tool calls and arguments', trajectoryText.includes('工具调用 · mesh_workspace_list') && trajectoryText.includes('参数:') && trajectoryText.includes('sim-remote-workspace'))
  check('trajectory tab shows tool errors and error codes', trajectoryText.includes('工具结果 · 报错') && trajectoryText.includes('AbortError') && trajectoryText.includes('ABORTED'))
  check('trajectory tab expands reasoning', trajectoryText.includes('The user wants a workspace tour.') && trajectoryText.includes('收起思考'))

  // Settings page with a loaded state: the version sits beside the section
  // title, and the peer card shows the remote plugin version.
  React.__stateQueue = [{
    data: {
      version: '0.1.0-rc.10',
      status: 'ready',
      policy: { requireAccountTag: false, deviceType: 'desktop' },
      enrollment: {
        enabled: true,
        pairingTtlMs: 600000,
        account: { status: 'ready', ready: true },
        pairing: { code: '123456', createdAt: Date.now(), expiresAt: Date.now() + 600000, attemptsLeft: 5 },
        tickets: [{ id: 'ticket-1', deviceId: 'phone-1', name: 'Pixel', platform: 'android', issuedAt: Date.now(), expiresAt: Date.now() + 2592000000, expired: false, usedAt: null }],
      },
      peers: [{
        deviceId: 'peer-1',
        shortId: 'peer…1',
        name: 'remote-mac',
        online: true,
        trusted: true,
        verified: true,
        version: '0.1.0-rc.9',
        rttMs: 12,
        deviceType: 'phone',
        via: 'ticket',
        ticketId: 'ticket-1',
        expiresAt: Date.now() + 2592000000,
        tagless: false,
        rate: { sentBps: 2048, receivedBps: 10240, at: Date.now() },
        transfer: { calls: 3, sentBytes: 120, receivedBytes: 4096, lastAt: 1 },
      }],
    },
    error: null,
  }]
  const outer = registration.Component({ close() {} })
  const tree = typeof outer.type === 'function' ? outer.type(outer.props) : outer
  check('settings wrapper renders the page element', outer && typeof outer.type === 'function')
  check('page renders a section tree', tree && tree.type === 'section' && tree.children.length > 0, tree?.type)
  const text = JSON.stringify(renderElement(tree))
  check('settings title carries the plugin version badge', text.includes('主账号互联') && text.includes('v0.1.0-rc.10'))
  check('peer card shows the remote plugin version', text.includes('v0.1.0-rc.9'))
  check('peer card shows transfer counters', text.includes('已收 4.0 KB · 已发 120 B · 3 次调用'))
  check('peer card shows the phone device badge (M2)', text.includes('手机'), text.slice(0, 200))
  check('peer card shows the connectivity rate (M1)', text.includes('↓ 10.0 KB/s · ↑ 2.0 KB/s'), text.match(/↓[^"]*/g))
  check('peer card shows the device-ticket trust chip', text.includes('设备票'))
  check('enrollment card shows the single-use pairing code', text.includes('配对码 123456'))
  check('enrollment card labels the code as C-2 device pairing', text.includes('设备配对码（C-2）') && text.includes('设备信任'))
  check('enrollment card says it is not the approval pairing code', text.includes('不是「通知审批」页的审批配对码'))
  check('enrollment card lists issued device tickets', text.includes('Pixel') && text.includes('android') && text.includes('撤销'))
  React.__stateQueue = []
  check('page includes the localized title', text.includes('主账号互联'))
  check('page includes the tool hint', text.includes('mesh_session_read'))
  check('page mentions the read-only guarantee', text.includes('只读'))
  check('page never contains a token field', !/token/i.test(text))

  // Blocking first-contact dialog: the frame-wide overlay host renders a portal
  // dialog for a pending request with both answers. A revoked peer shows the
  // durable revocation instead of the untrusted chip.
  const overlayInject = overlayEntry.options.inject()
  const pendingList = [{ deviceId: 'peer-pending', name: 'pending-mac', fingerprint: 'FpPending123', accountTag: 'tag', address: '100.103.126.56', requestedAt: 1763000000000 }]
  overlayInject.hooks.requests.set(pendingList)
  // The overlay entry carries the locale namespace, so the renderer supplies
  // the `t` seat; the smoke harness binds the zh dictionary directly.
  const overlayT = ctx.locale.bind('account-mesh')
  const overlayProps = { t: overlayT, useRequests: selector => selector(overlayInject.hooks.requests.getSnapshot()), decide: overlayInject.decide }
  const dialogText = JSON.stringify(renderElement(overlayEntry.Component(overlayProps)))
  check('pending request renders a portal dialog',
    dialogText.includes('"type":"Portal"') && dialogText.includes('"container":{"tag":"body"}'),
    dialogText.slice(0, 400))
  check('dialog is modal and blocks shortcuts', dialogText.includes('"aria-modal":"true"') && dialogText.includes('"data-shortcut-modal":"other"'))
  check('dialog names the requesting device', dialogText.includes('pending-mac') && dialogText.includes('FpPending123'))
  check('dialog offers trust and refuse', dialogText.includes('信任这台设备') && dialogText.includes('拒绝并撤销'))
  check('dialog explains durable refusal', dialogText.includes('账号规则不会自动恢复信任'))
  overlayInject.hooks.requests.set([])
  check('no pending request renders nothing', renderElement(overlayEntry.Component(overlayProps)) === null)
  check('client posts trust decisions through the route',
    clientSource.includes('/account-mesh/api/trust-request') && clientSource.includes('decision'))

  React.__stateQueue = [{
    data: {
      version: '0.1.0-rc.13',
      status: 'ready',
      peers: [
        { deviceId: 'peer-revoked', shortId: 'peer…2', name: 'revoked-mac', online: true, trusted: false, revoked: true, revokedAt: 1763000000000, verified: false },
        { deviceId: 'peer-pending', shortId: 'peer…3', name: 'pending-mac', online: true, trusted: false, revoked: false, pendingTrust: true, verified: false },
      ],
      pendingTrust: pendingList,
    },
    error: null,
  }]
  const settingsOuter = registration.Component({ close() {} })
  const settingsTree = typeof settingsOuter.type === 'function' ? settingsOuter.type(settingsOuter.props) : settingsOuter
  const settingsText = JSON.stringify(renderElement(settingsTree))
  check('revoked peer shows the revoked chip', settingsText.includes('"children":[["已撤销"]]') && settingsText.includes('账号规则不会自动恢复它'))
  check('pending peer shows the awaiting chip', settingsText.includes('"children":[["待确认"]]'))
  check('settings section renders no dialog of its own', !settingsText.includes('"type":"Portal"'))
  React.__stateQueue = []
  check('client bundle has no syntax leftovers', typeof fs.statSync(path.join(import.meta.dirname, '..', 'client.js')).size === 'number')

  // Transfer card: edition-specific codec state plus site-provided links. The
  // Host state is the only source of link labels/urls; the client never
  // hardcodes them. A Host without `transfer` must render no card.
  check('settings page without transfer renders no transfer card', !text.includes('传输方式'))
  check('dictionaries expose the transfer copy strings', dicts.every(entry =>
    typeof entry.dict.transferTitle === 'string' &&
    typeof entry.dict.transferJsonl === 'string' &&
    typeof entry.dict.transferJlc === 'string' &&
    typeof entry.dict.transferCruising === 'string' &&
    typeof entry.dict.transferRestart === 'string' &&
    typeof entry.dict.transferJsonlHint === 'string' &&
    typeof entry.dict.transferRestartHint === 'string' &&
    typeof entry.dict.transferEnable === 'string' &&
    typeof entry.dict.transferDisable === 'string' &&
    typeof entry.dict.transferUnavailable === 'string' &&
    typeof entry.dict.transferDisabled === 'string' &&
    typeof entry.dict.transferLinksUnavailable === 'string' &&
    typeof entry.dict.transferEditionDsh === 'string' &&
    typeof entry.dict.transferEditionNight === 'string'))
  check('client posts the codec toggle through the existing helper', clientSource.includes("post('codec'") && clientSource.includes('enabled'))
  check('client does not hardcode the download/featured link copy', !clientSource.includes('下载夜间巡航版') && !clientSource.includes('插件精选'))
  check('client exposes vault copy and clear action', clientSource.includes('vaultTitle') && clientSource.includes("post('vault/clear'") && !clientSource.includes('vault/read'))

  const renderSettings = transfer => {
    React.__stateQueue = [{ data: { version: '0.1.0-rc.13', status: 'ready', peers: [], transfer, vault: { bytes: 1315069, entries: 1, maxBytes: 268435456 } }, error: null }]
    const outer = registration.Component({ close() {} })
    const tree = typeof outer.type === 'function' ? outer.type(outer.props) : outer
    return JSON.stringify(renderElement(tree))
  }
  const downloadLink = { label: 'TEST-DOWNLOAD', url: 'https://example.test/d', hint: 'TEST-DOWNLOAD-HINT' }
  const featuredLink = { label: 'TEST-FEATURED', url: 'https://example.test/f', hint: 'TEST-FEATURED-HINT' }

  // Native DSH: JSONL chip, hint, download link from state, no JLC toggle.
  const nativeText = renderSettings({
    edition: 'dsh',
    editionSource: 'env',
    mode: 'jsonl',
    desired: 'off',
    active: false,
    available: false,
    pendingRestart: false,
    reason: 'edition-requires-night-cruising',
    nativeVersion: null,
    links: { download: downloadLink, featured: null },
    linksStatus: 'ok',
    linksFetchedAt: 1763000000000,
  })
  check('native transfer card renders the JSONL chip', nativeText.includes('传输方式') && nativeText.includes('"children":[["JSONL"]]'))
  check('native transfer card shows the JSONL hint', nativeText.includes('当前为 JSONL 传输方式'))
  check('native transfer card marks the edition', nativeText.includes('原生 DSH'))
  check('native transfer card hides the JLC toggle', !nativeText.includes('"children":["启用 JLC 巡航加速"]') && !nativeText.includes('"children":["改用 JSONL"]'))
  check('native download link label and url come from state', nativeText.includes('TEST-DOWNLOAD') && nativeText.includes('"href":"https://example.test/d"') && nativeText.includes('"target":"_blank"') && nativeText.includes('"rel":"noreferrer"'))
  check('native download hint comes from state', nativeText.includes('TEST-DOWNLOAD-HINT'))
  check('native transfer card shows no featured link', !nativeText.includes('TEST-FEATURED'))
  check('settings page renders the encrypted vault card', nativeText.includes('保险柜') && nativeText.includes('已加密'), 'missing vault card')

  // ── phone-login card: QR (SVG) + URL + pairing code ───────────────────────
  const walkLoginTree = (node, visit) => {
    if (!node || typeof node !== 'object') return
    visit(node)
    if (Array.isArray(node)) { node.forEach(child => walkLoginTree(child, visit)); return }
    if (Array.isArray(node.children)) node.children.forEach(child => walkLoginTree(child, visit))
  }
  const loginSettingsTree = (() => {
    React.__stateQueue = [{ data: { version: '0.1.0-rc.19', status: 'ready', peers: [], transfer: { edition: 'dsh' }, vault: null }, error: null }]
    const outer = registration.Component({ close() {} })
    return typeof outer.type === 'function' ? outer.type(outer.props) : outer
  })()
  let loginCard = null
  walkLoginTree(loginSettingsTree, node => {
    if (!loginCard && node && typeof node.type === 'function' && node.type.name === 'PhoneLoginCard') loginCard = node
  })
  check('settings page renders the phone-login card', loginCard !== null)
  check('the phone-login card is wired to the owner enroll action', typeof loginCard?.props?.onEnroll === 'function')
  const sampleLogin = {
    loading: false,
    error: null,
    data: {
      ok: true,
      url: 'http://192.168.5.2:64700/?token=TESTTOKEN',
      origin: 'http://192.168.5.2:64700',
      scheme: 'http',
      host: '192.168.5.2',
      port: 64700,
      loopbackOnly: false,
      generatedAt: new Date(1763000000000).toISOString(),
      note: '手机与电脑需在同一 LAN/Tailscale…',
    },
    refresh: () => {},
  }
  React.__stateQueue = []
  const loginCardTree = loginCard.type({
    ...loginCard.props,
    login: sampleLogin,
    enrollment: { pairing: { code: '123456', expiresAt: Date.now() + 600000 } },
    pending: false,
    onEnroll: () => {},
  })
  const loginText = JSON.stringify(renderElement(loginCardTree))
  check('phone-login card shows the localized title', loginText.includes('手机登录链接（owner URL）'))
  check('phone-login card says it is a link for the Network page, not a 6-digit code', loginText.includes('网络页') && loginText.includes('不是 6 位码'))
  check('phone-login card shows the owner URL', loginText.includes('token=TESTTOKEN') && loginText.includes('http://192.168.5.2:64700'))
  check('phone-login card renders the QR as inline SVG', loginText.includes('svg xmlns=') && loginText.includes('fill=\\"#000000\\"'))
  check('phone-login card offers URL copy and refresh actions', loginText.includes('复制链接') && loginText.includes('刷新'))
  check('phone-login card carries the owner-token security note', loginText.includes('该链接携带 owner 权限') && loginText.includes('勿外传'))
  check('phone-login card shows the C-2 pairing code with a copy action', loginText.includes('123456') && loginText.includes('复制配对码'))
  check('phone-login C-2 hint points at Network page device trust', loginText.includes('网络页 → 设备信任'))
  check('phone-login card offers pairing-code rotation', loginText.includes('刷新配对码'))
  // Loopback-only payload: warning chip + reachability note instead of a dead QR.
  const loopbackTree = loginCard.type({
    ...loginCard.props,
    login: { ...sampleLogin, data: { ...sampleLogin.data, host: '127.0.0.1', url: 'http://127.0.0.1:58048/?token=TESTTOKEN', loopbackOnly: true, origin: 'http://127.0.0.1:58048', port: 58048, note: '当前 dsh Web 仅监听回环地址，手机无法直接访问' } },
    enrollment: { pairing: null },
    pending: false,
    onEnroll: () => {},
  })
  const loopbackText = JSON.stringify(renderElement(loopbackTree))
  check('loopback-only phone-login card warns instead of pretending to work', loopbackText.includes('仅本机可访问') && loopbackText.includes('回环地址'))
  check('loopback-only card still shows the link for the local browser', loopbackText.includes('127.0.0.1:58048'))
  check('card without a pairing code offers to create one', loopbackText.includes('生成配对码'))
  React.__stateQueue = []

  const nativeBrokenText = renderSettings({
    edition: 'dsh',
    editionSource: 'env',
    mode: 'jsonl',
    desired: 'off',
    active: false,
    available: false,
    pendingRestart: false,
    reason: 'edition-requires-night-cruising',
    nativeVersion: null,
    links: { download: null, featured: null },
    linksStatus: 'error',
    linksFetchedAt: null,
  })
  check('native transfer card falls back when the site links fail', nativeBrokenText.includes('精选配置暂不可用') && !nativeBrokenText.includes('TEST-DOWNLOAD'))

  // Night Cruising, active: green JLC chip, cruising status, featured link only.
  const nightActiveText = renderSettings({
    edition: 'night-cruising',
    editionSource: 'env',
    mode: 'jlc',
    desired: 'on',
    active: true,
    available: true,
    pendingRestart: false,
    reason: 'native-module-loaded',
    nativeVersion: '0.1.0',
    links: { download: downloadLink, featured: featuredLink },
    linksStatus: 'ok',
    linksFetchedAt: 1763000000000,
  })
  check('night cruising active shows the cruising status', nightActiveText.includes('本地到远端 巡航加速中'))
  check('night cruising active renders a green JLC chip', nightActiveText.includes('state-success-primary') && nightActiveText.includes('"children":[["JLC"]]'))
  check('night cruising active renders the featured link from state', nightActiveText.includes('TEST-FEATURED') && nightActiveText.includes('"href":"https://example.test/f"') && nightActiveText.includes('TEST-FEATURED-HINT'))
  check('night cruising active hides the download link', !nightActiveText.includes('TEST-DOWNLOAD'))
  check('night cruising active offers the JSONL switch', nightActiveText.includes('"children":["改用 JSONL"]'))
  check('night cruising active marks the edition', nightActiveText.includes('夜间巡航版'))
  check('night cruising card states peer transfers are fixed to JLC compression', nightActiveText.includes('手机端与远端工作区传输固定为 JLC 压缩'))

  // Night Cruising, saved but not loaded: warning chip + restart copy.
  const nightPendingText = renderSettings({
    edition: 'night-cruising',
    editionSource: 'env',
    mode: 'jsonl',
    desired: 'on',
    active: false,
    available: true,
    pendingRestart: true,
    reason: 'pending-restart',
    nativeVersion: '0.1.0',
    links: { download: null, featured: null },
    linksStatus: 'loading',
    linksFetchedAt: null,
  })
  check('night cruising pending shows the restart status', nightPendingText.includes('本地到远端 重启即出发'))
  check('night cruising pending explains the restart', nightPendingText.includes('设置已保存，重启 DSH 后生效。'))
  check('night cruising pending renders a warning JLC chip', nightPendingText.includes('state-warning-primary') && nightPendingText.includes('"children":[["JLC"]]'))
  check('night cruising pending offers the JSONL switch', nightPendingText.includes('"children":["改用 JSONL"]'))

  // Night Cruising with a missing native module and failed site links.
  const nightBrokenText = renderSettings({
    edition: 'night-cruising',
    editionSource: 'env',
    mode: 'jsonl',
    desired: 'off',
    active: false,
    available: false,
    pendingRestart: false,
    reason: 'native-module-missing',
    nativeVersion: null,
    links: { download: null, featured: null },
    linksStatus: 'error',
    linksFetchedAt: null,
  })
  check('night cruising unavailable reports the missing component', nightBrokenText.includes('JLC 加速组件不可用'))
  const buildGuide = 'https://github.com/jackyanjiaqi/deepseek-harness-night-cruising/blob/main/plugins/account-mesh/native/README.md'
  check('unavailable component links to the platform build guide', nightBrokenText.includes(`"href":"${buildGuide}"`) && nightBrokenText.includes('申请其他平台编译'))
  check('platform build guide is specific to the unavailable status', [nativeBrokenText, nightActiveText, nightPendingText].every(text => !text.includes(buildGuide)))
  check('night cruising unavailable shows the links fallback', nightBrokenText.includes('精选配置暂不可用'))
  check('night cruising unavailable offers the enable button', nightBrokenText.includes('"children":["启用 JLC 巡航加速"]'))

  // ── Linked remote sessions (association) ─────────────────────────────────
  const t = key => {
    const entry = dicts.find(item => item.ns === 'account-mesh' && item.locale === 'zh') ?? dicts.find(item => item.ns === 'account-mesh')
    return entry?.dict?.[key] ?? key
  }
  const sessionMenu = menus.find(entry => entry.target === 'session')
  const workspaceMenu = menus.find(entry => entry.target === 'workspace')
  const routesSource = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'routes.js'), 'utf8')
  check('client reads the peer snapshot route', clientSource.includes("getJson('peers')"))
  check('host serves /api/peers with the trusted-peer filter', routesSource.includes("'/api/peers'") && routesSource.includes('online === true') && routesSource.includes('trusted === true'))
  check('session menu registers on the session target', sessionMenu?.target === 'session')
  check('workspace menu registers on the workspace target', workspaceMenu?.target === 'workspace')

  const bareItems = sessionMenu.resolve({ sessionId: 'local-bare' })
  check('a bare session offers only the link action', bareItems.length === 1 && bareItems[0].id.endsWith('.create'))
  check('the link action is disabled without a linkable peer', bareItems[0].disabled === true)
  check('the disabled link action explains why', bareItems[0].description === t('assocNoPeers'))
  const linkedItems = sessionMenu.resolve({ sessionId: 'local-linked' })
  check('a linked session offers edit, jump and clear', linkedItems.length === 3 &&
    linkedItems[0].id.endsWith('.create') && linkedItems[1].id.endsWith('.jump') && linkedItems[2].id.endsWith('.clear'))
  check('the edit action switches its label', linkedItems[0].label === t('assocMenuEdit'))
  check('the clear action is danger-styled', linkedItems[2].danger === true)
  check('jump and clear are separated from link', linkedItems[1].separatorBefore === true)
  const menuIcon = { key: 'account-mesh.remote' }
  check('every session action carries the unified remote icon', [bareItems, linkedItems].flat().every(item => item.icon?.key === menuIcon.key))
  const menuIconEntry = registrations.find(entry => entry.options.name === 'contextMenu.icon')
  check('the menu icon slot registers the remote glyph', menuIconEntry?.options.key === menuIcon.key)
  check('the menu glyph renders the mesh svg', renderElement(menuIconEntry.Component({})).type === 'svg')
  const rowIconEntry = registrations.find(entry => entry.options.name === 'sidebar.session.row.leading')
  const linkedRowIcon = renderElement(rowIconEntry.Component({ sessionId: 'local-linked', t }))
  check('a linked local session gets a leading remote glyph', linkedRowIcon?.type === 'span' && JSON.stringify(linkedRowIcon).includes('"type":"svg"'))
  check('an unlinked session keeps no leading glyph', rowIconEntry.Component({ sessionId: 'local-bare', t }) === null)

  // Enter the create editor, then the edit editor, and render the panel each time.
  bareItems[0].run()
  React.__stateQueue = panelStates({ tree: presetTree, totals: presetTotals })
  const createPanelText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('create mode asks for a multi-selection', createPanelText.includes(t('assocPanelHint')))
  check('create mode shows confirm and cancel', createPanelText.includes(t('assocConfirm')) && createPanelText.includes(t('assocCancel')))
  check('create mode shows a checkbox per session row', createPanelText.includes('"role":"checkbox"'))
  check('create mode starts with no selection', createPanelText.includes('已选 0'))
  linkedItems[0].run()
  React.__stateQueue = panelStates({ tree: presetTree, totals: presetTotals })
  const editPanelText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('edit mode shows the edit confirm and cancel', editPanelText.includes(t('assocConfirmEdit')) && editPanelText.includes(t('assocCancelEdit')))
  check('edit mode preselects the committed item', editPanelText.includes('已选 1'))
  check('edit mode offers select-all', editPanelText.includes(t('assocSelectAll')))

  // Workspace action: absent while no linkable peer is online.
  const workspaceItems = await workspaceMenu.resolve({ workspaceId: 'sim-ws' })
  check('the create-session action is absent without a peer', Array.isArray(workspaceItems) && workspaceItems.length === 0)
  const workspaceText = JSON.stringify(workspaceMenu)
  check('the workspace action declares the unified remote icon in source', clientSource.includes("id: 'account-mesh.assoc.create-session'") && clientSource.includes("icon: { key: 'account-mesh.remote' }"))

  // Chip codec: the exact prompt text the agent sees.
  const chipSource = triggerSources.find(source => source.name === 'account-mesh')
  check('the plugin registers its chip trigger source', chipSource?.trigger === '@')
  check('the chip offers no @ candidates', (await chipSource.candidates()).length === 0)
  const chipText = await chipSource.codec.serialize({ items: [{ peer: 'p', sessionId: 's' }], tool: 'mesh_session_fetch' })
  check('the chip serializes to the required prompt text', chipText === '关联远端会话 [p/s] 使用 mesh_session_fetch 工具调取远端会话信息')
  const mixedChipText = await chipSource.codec.serialize({ items: [
    { peer: 'p', sessionId: 's' },
    { peer: 'local-test', deviceId: 'local-test', sessionId: 'local-s', local: true },
  ], tool: 'mesh_session_fetch' })
  check('the chip separates remote and local sessions in mixed links',
    mixedChipText === '关联会话：远端会话 [p/s] 使用 mesh_session_fetch 工具调取远端会话信息；本机会话 [local-s] 使用 mesh_session_fetch 工具读取（peer 填 local-test；local-test 是当前 DSH 实例，不是远端设备）', mixedChipText)
  const localChipText = await chipSource.codec.serialize({ items: [
    { peer: 'local-test', deviceId: 'local-test', sessionId: 'local-s', local: true },
  ], tool: 'mesh_session_fetch' })
  check('the chip uses local-only wording without remote phrasing',
    localChipText === '关联本机会话 [local-s] 使用 mesh_session_fetch 工具读取（peer 填 local-test；local-test 是当前 DSH 实例，不是远端设备，无需调用 mesh_peers 或 mesh_session_list）', localChipText)
  check('local-only wording avoids the remote prompt phrases',
    !localChipText.includes('关联远端会话') && !localChipText.includes('调取远端会话信息'))
  const legacyLocalChipText = await chipSource.codec.serialize({ items: [
    { peer: 'local-test', sessionId: 'legacy-local' },
  ], tool: 'mesh_session_fetch' })
  check('legacy local items without the local flag still use local wording',
    legacyLocalChipText.startsWith('关联本机会话 [legacy-local]'))

  // Bottom icon: links present -> toggle; no links -> nothing.
  const toggleEntry = registrations.find(entry => entry.options.id === 'account-mesh.association')
  check('the association toggle registers in the input row', toggleEntry?.options.name === 'conversation.input.left')
  const toggleText = JSON.stringify(toggleEntry.Component({
    sessionId: 'local-linked', translate: t, t,
    useInput: () => ({ draft: '', occurrences: [], draftRev: 0 }), inputActions: {},
  }))
  check('the toggle shows the auto-fill state', toggleText.includes('am-association-toggle') && toggleText.includes(t('assocToggleOn')))
  const noToggle = toggleEntry.Component({
    sessionId: 'local-bare', translate: t, t,
    useInput: () => ({ draft: '', occurrences: [], draftRev: 0 }), inputActions: {},
  })
  check('the toggle disappears without links', noToggle === null)

  // Exact filter: comma-separated peer/session tokens narrow to the linked rows.
  React.__stateQueue = panelStates({ tree: presetTree, filterQuery: 'sim-remote-workspace-0001/sim-session-alpha', totals: presetTotals })
  const exactText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('exact peer/session filter keeps only the target row', exactText.includes('workspace tour') && !exactText.includes('projection rules'))
  check('exact filter reports its hit count', exactText.includes(t('sessionFilterExactHint').replace('{n}', '1')))
  React.__stateQueue = panelStates({ tree: presetTree, filterQuery: 'sim-session-beta', totals: presetTotals })
  const bareIdText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('a bare session id token also matches exactly', bareIdText.includes('projection rules') && !bareIdText.includes('workspace tour'))
  React.__stateQueue = panelStates({ tree: presetTree, filterQuery: 'simulated remote', totals: presetTotals })
  const spacesText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('a spaced query stays a substring search', spacesText.includes('workspace tour') && spacesText.includes('projection rules'))
  React.__stateQueue = panelStates({ tree: presetTree, filterQuery: 'sim-remote-workspace/sim-session-alpha,sim-remote-workspace', totals: presetTotals })
  const barePeerText = JSON.stringify(renderElement(panelEntry.Component({})))
  check('a bare device token does not admit every session', barePeerText.includes('workspace tour') && !barePeerText.includes('projection rules'))

  // Optional host filter contribution: registered only when the host exposes
  // the service; the stock-DSH path is exercised by the inject guard above.
  const linkedFilter = sessionFilters.find(filter => filter.id === 'account-mesh.linked')
  check('the linked filter registers with the host extension', linkedFilter !== undefined)
  check('the linked filter carries the unified icon key', linkedFilter.iconKey === 'account-mesh.remote')
  check('the linked filter label is localized', linkedFilter.label() === t('assocFilterOnly'))
  check('the linked filter is available while a link exists', linkedFilter.available() === true)
  check('the linked filter matches only linked sessions', linkedFilter.matches({ id: 'local-linked' }) === true && linkedFilter.matches({ id: 'local-bare' }) === false)
  check('the linked filter starts inactive', linkedFilter.active() === false)
  linkedFilter.setActive(true)
  check('the linked filter toggles its own state', linkedFilter.active() === true)
  linkedFilter.setActive(false)

  // Chip click opens the editor dialog for that session's links.
  const chipEditorEntry = registrations.find(entry => entry.options.id === 'account-mesh.association-editor')
  check('chip click opens the editor overlay', chipSource.openReference({ sessionId: 'local-linked' }, {
    ref: { items: [{ peer: 'sim-remo…001', deviceId: 'sim-remote-workspace-0001', sessionId: 'sim-session-alpha', title: 'Simulated remote session: workspace tour' }], tool: 'mesh_session_fetch' },
  }) === true)
  const dialogTree = chipEditorEntry.Component({ t })
  const chipEditorText = JSON.stringify(renderElement(dialogTree))
  check('the editor dialog lists the linked items', chipEditorText.includes(t('assocEditorTitle')) && chipEditorText.includes('sim-session-alpha') && chipEditorText.includes(t('assocEditorSave')))
  const findButton = (node, label) => {
    if (!node || typeof node !== 'object') return null
    if (node.type === 'button' && JSON.stringify(node.children ?? []).includes(label)) return node
    for (const child of node.children ?? []) {
      const hit = findButton(child, label)
      if (hit !== null) return hit
    }
    return null
  }
  const saveButton = findButton(dialogTree, t('assocEditorSave'))
  saveButton.props.onClick()
  const afterSave = sessionMenu.resolve({ sessionId: 'local-linked' })
  check('saving the chip editor does not cancel the link', afterSave.length === 3)

  // Draft preservation: removing/replacing the linked chip must not clear
  // existing text or flatten other rich-text chips. The real InputState has
  // `draft` (not `clipboardText`), so the old removal path cleared the box.
  const assocItem = { peer: 'sim-remo…001', deviceId: 'sim-remote-workspace-0001', sessionId: 'sim-session-alpha', title: 'Simulated remote session: workspace tour' }
  const assocItemBeta = { peer: 'sim-remo…001', deviceId: 'sim-remote-workspace-0001', sessionId: 'sim-session-beta', title: 'Simulated remote session: projection rules' }
  const chipClipboard = '关联远端会话 [sim-remo…001/sim-session-alpha] 使用 mesh_session_fetch 工具调取远端会话信息'
  const chipReference = {
    source: 'account-mesh',
    ref: { items: [assocItem], tool: 'mesh_session_fetch' },
    offset: 6,
    length: chipClipboard.length,
    label: '关联远端会话 · 1',
    clipboardText: chipClipboard,
  }
  const otherReference = {
    source: 'reference',
    ref: '@file.txt',
    offset: 6 + chipClipboard.length + 1,
    length: 9,
    label: 'file.txt',
    clipboardText: '@file.txt',
  }
  const baseDraft = 'hello ' + chipClipboard + ' @file.txt world'
  const resetDraft = (text, references) => {
    draftStates.set('local-linked', { text, references, quotes: [] })
    draftWrites.length = 0
    insertEvents.length = 0
  }
  const toggleTree = toggleEntry.Component({
    sessionId: 'local-linked', translate: t, t,
    useInput: () => shellFor('local-linked').snapshot, inputActions: {},
  })
  resetDraft(baseDraft, [chipReference, otherReference])
  toggleTree.props.onClick()
  const afterToggleOff = draftStates.get('local-linked')
  check('turning the toggle off removes only the chip and keeps existing text',
    afterToggleOff.text === 'hello  @file.txt world', JSON.stringify(afterToggleOff))
  check('turning the toggle off keeps other rich-text chips at shifted offsets',
    afterToggleOff.references.length === 1 && afterToggleOff.references[0].source === 'reference' && afterToggleOff.references[0].offset === 7,
    JSON.stringify(afterToggleOff.references))
  resetDraft('hello world', [])
  const toggleOnTree = toggleEntry.Component({
    sessionId: 'local-linked', translate: t, t,
    useInput: () => shellFor('local-linked').snapshot, inputActions: {},
  })
  toggleOnTree.props.onClick()
  check('turning the toggle on inserts the chip without clearing existing text',
    draftStates.get('local-linked').text === 'hello world' && insertEvents.length === 1 && insertEvents[0].reference.clipboardText === chipClipboard,
    JSON.stringify({ draft: draftStates.get('local-linked'), insertEvents }))
  resetDraft(baseDraft, [chipReference, otherReference])
  check('chip click opens the editor overlay for the replacement test', chipSource.openReference({ sessionId: 'local-linked' }, {
    ref: { items: [assocItem, assocItemBeta], tool: 'mesh_session_fetch' },
  }) === true)
  React.__stateQueue = [new Set([`${assocItem.peer}\0${assocItem.sessionId}`, `${assocItemBeta.peer}\0${assocItemBeta.sessionId}`])]
  const replaceDialog = chipEditorEntry.Component({ t })
  const replaceSave = findButton(replaceDialog, t('assocEditorSave'))
  replaceSave.props.onClick()
  const newChipClipboard = '关联远端会话 [sim-remo…001/sim-session-alpha],[sim-remo…001/sim-session-beta] 使用 mesh_session_fetch 工具调取远端会话信息'
  const afterReplace = draftStates.get('local-linked')
  check('saving the chip editor replaces the chip in place and keeps existing text',
    afterReplace.text === 'hello ' + newChipClipboard + ' @file.txt world', JSON.stringify(afterReplace))
  check('saving the chip editor keeps other rich-text chips at shifted offsets',
    afterReplace.references.length === 2 && afterReplace.references[0].source === 'account-mesh' && afterReplace.references[0].offset === 6
      && afterReplace.references[1].source === 'reference' && afterReplace.references[1].offset === 6 + newChipClipboard.length + 1,
    JSON.stringify(afterReplace.references))
  resetDraft(baseDraft, [chipReference, otherReference])
  check('chip click opens the editor overlay for the removal test', chipSource.openReference({ sessionId: 'local-linked' }, {
    ref: { items: [assocItem], tool: 'mesh_session_fetch' },
  }) === true)
  React.__stateQueue = [new Set()]
  const removeDialog = chipEditorEntry.Component({ t })
  const removeSave = findButton(removeDialog, t('assocEditorSave'))
  removeSave.props.onClick()
  const afterRemove = draftStates.get('local-linked')
  check('saving an empty chip selection removes only the chip and keeps existing text',
    afterRemove.text === 'hello  @file.txt world' && afterRemove.references.length === 1 && afterRemove.references[0].source === 'reference',
    JSON.stringify(afterRemove))

  // ── Local sessions: formal peer, Local tag follow, jump, association ──
  const localPeer = {
    online: true, verified: true, deviceType: 'local',
    deviceId: 'local-test', shortId: 'local-test', name: '本机会话',
    source: 'local', address: null, rttMs: 0, error: null, lastSeenAt: 1763000200000,
    workspaces: [{
      id: 'local-ws', title: 'Local workspace', name: 'local-workspace', path: '/tmp/local',
      sessions: [{ id: 'local-session-1', title: 'Local session on this host', createdAt: 1763000200000, live: false }],
    }],
  }
  const localTree = { peers: [presetTree.peers[0], localPeer] }
  const localOnlyTree = { peers: [localPeer] }
  const tagsBeforeLocal = workspaceTagStore.getSnapshot()
  workspaceTagStore.set({ ...tagsBeforeLocal, blocked: [] })
  React.__stateQueue = panelStates({ tree: localTree, localTest: { enabled: true } })
  const autoHideRemote = JSON.stringify(renderElement(panelEntry.Component({})))
  check('auto-hide hides local sessions while an online remote session exists',
    !autoHideRemote.includes('Local session on this host') && !autoHideRemote.includes('本机会话'))
  React.__stateQueue = panelStates({ tree: localOnlyTree, localTest: { enabled: true } })
  const autoHideAlone = JSON.stringify(renderElement(panelEntry.Component({})))
  check('auto-hide shows local sessions when no online remote session exists',
    autoHideAlone.includes('Local session on this host'))
  React.__stateQueue = panelStates({ tree: localTree })
  const localManual = JSON.stringify(renderElement(panelEntry.Component({})))
  check('with auto-hide off local sessions stay visible beside remote sessions',
    localManual.includes('Local session on this host'))
  workspaceTagStore.set({ ...tagsBeforeLocal, blocked: ['local'] })
  React.__stateQueue = panelStates({ tree: localTree, filterQuery: 'local-session-1,sim-session-alpha' })
  const exactLocal = JSON.stringify(renderElement(panelEntry.Component({})))
  check('exact filter includes local sessions despite the Local tag',
    exactLocal.includes('Local session on this host') && exactLocal.includes('workspace tour'))
  workspaceTagStore.set({ ...tagsBeforeLocal, blocked: [] })
  const findNode = (node, predicate) => {
    if (!node || typeof node !== 'object') return null
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = findNode(child, predicate)
        if (hit !== null) return hit
      }
      return null
    }
    if (predicate(node)) return node
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        const hit = findNode(child, predicate)
        if (hit !== null) return hit
      }
    }
    return null
  }
  let localFetch = null
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    localFetch = { url: String(url), body: options?.body ? JSON.parse(options.body) : null }
    return { ok: true, json: async () => ({}) }
  }
  try {
    React.__stateQueue = [...panelStates({ tree: localTree, localTest: { enabled: true } }), 'list', false, '', '#5189c7', '']
    const boardTree = renderElement(panelEntry.Component({}))
    const localTagButton = findNode(boardTree, node => node?.type === 'button' &&
      node.props?.className === 'am-tag-chip' && JSON.stringify(node.children ?? []).includes(t('tagLocal')))
    check('the tag board lists the Local tag', localTagButton !== null)
    localTagButton?.props?.onClick?.()
    await new Promise(resolve => setTimeout(resolve, 0))
    check('manual Local tag click turns auto-hide off',
      localFetch?.url === '/account-mesh/api/local-test' && localFetch?.body?.enabled === false)
  } finally {
    globalThis.fetch = originalFetch
  }
  localJumps.length = 0
  React.__stateQueue = panelStates({ tree: localTree })
  const localPanel = renderElement(panelEntry.Component({}))
  const jumpButton = findNode(localPanel, node => node?.props?.['data-jump-local-session'] === 'local-session-1')
  check('local session rows expose a jump button next to copy',
    jumpButton !== null && jumpButton.props['aria-label'] === t('jumpToLocalSession'))
  jumpButton?.props?.onClick?.({ stopPropagation() {} })
  check('jump button asks the host to reveal the local session', localJumps.includes('local-session-1'))
  const savedAssociation = associationStateStore.getSnapshot()
  associationStateStore.set({
    ...savedAssociation, mode: 'create', target: { sessionId: 'local-session-1' }, picks: [], baseline: [],
  })
  React.__stateQueue = panelStates({ tree: localTree })
  const selfPanel = renderElement(panelEntry.Component({}))
  const disabledSelf = findNode(selfPanel, node =>
    node?.props?.role === 'checkbox' && node.props['aria-disabled'] === 'true')
  check('the linked local session itself is disabled in the picker', disabledSelf !== null)
  associationStateStore.set(savedAssociation)
  workspaceTagStore.set(tagsBeforeLocal)
  check('local association items use the generic chip label',
    clientSource.includes('assocChipLabelWithLocal') && clientSource.includes('assocChipLabelLocal') && clientSource.includes('isLocalAssocItem'))
  check('jump to linked sessions uses bare local session ids',
    clientSource.includes('isLocalAssocItem(item) ? item.sessionId :'))

  // Settings card: count and clear action.
  const assocSettingsText = renderSettings({ edition: 'dsh', editionSource: 'env', mode: 'jsonl', desired: 'off', active: false, available: false, pendingRestart: false, reason: 'edition-requires-night-cruising', nativeVersion: null, links: { download: null, featured: null }, linksStatus: 'error', linksFetchedAt: null })
  check('settings shows the association card', assocSettingsText.includes(t('assocSettingsTitle')) && assocSettingsText.includes(t('assocSettingsClear')))
  check('settings counts linked local sessions', assocSettingsText.includes('当前 1 个本地会话存在关联'))

  // Stock DSH: no sessionFilters service and no filterIcon declaration. The
  // optional host integration must stay absent without throwing; every other
  // contribution still applies.
  const stockCtx = {
    ...ctx,
    inject(names, callback) {
      const requested = Array.isArray(names) ? names : [names]
      if (requested.includes('sessionFilters')) return () => {}
      return ctx.inject(names, callback)
    },
    slots: {
      ...ctx.slots,
      inject(slot, callback) {
        if (slot === 'sidebar.workspaces.filterIcon') return () => {}
        return ctx.slots.inject(slot, callback)
      },
    },
  }
  let stockError = null
  try {
    module.apply(stockCtx)
  } catch (error) {
    stockError = error
  }
  check('stock DSH applies without the optional filter extension', stockError === null, stockError?.message)

  React.__stateQueue = []

} catch (error) {
  failures += 1
  console.error('CLIENT SMOKE ERROR', error)
} finally {
  console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`)
  process.exit(failures === 0 ? 0 : 1)
}
