/**
 * Browser half of dsh-mesh-safe-command.
 *
 * Owner-plane UI only: a settings section (global enable + open set + draft
 * area + security policy + audit) and slash-menu discoverability for
 * functional commands. All reads/writes go through this Host's own
 * `/mesh-safe-command/api/*` routes (owner principal re-checked host-side);
 * the client never opens a peer connection and never sees agent-plane tools.
 *
 * NOTE (v1): the session composer's top-right quick-reply dropdown needs the
 * composer-header slot name, which is not yet pinned; it is tracked as a
 * follow-up. Slash contributions and the settings panel are live.
 */
window.__ModuleLoader__.load({
  id: 'dsh-mesh-safe-command',
  factory(require) {
    const React = require('react')
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store')
    const h = React.createElement
    const NS = 'mesh-safe-command'
    const API = '/mesh-safe-command/api'
    let CTX = null

    const TEXT = {
      zh: {
        title: '本地指令库',
        enable: '全局启用（对外）',
        enableHint: '开=远端可调用选中指令；关=远端一律 not allowed。本机下拉/斜线不受影响。',
        openSet: '远端开放集（全局选中）',
        drafts: '全局草稿区',
        policy: '安全策略',
        audit: '调用案底',
        bind: '绑定到会话',
        apply: '应用',
        select: '从草稿区选中',
        delete: '删除',
        empty: '（空）',
      },
      en: {
        title: 'Local command library',
        enable: 'Globally enabled (external)',
        enableHint: 'On = remote may invoke selected commands; Off = remote gets not allowed. Local dropdown/slash unaffected.',
        openSet: 'Remote open set (global selection)',
        drafts: 'Global draft area',
        policy: 'Security policy',
        audit: 'Invocation audit',
        bind: 'Bind to session',
        apply: 'Apply',
        select: 'Select from draft area',
        delete: 'Delete',
        empty: '(empty)',
      },
    }

    async function api(route, body) {
      const res = await fetch(API + route, {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      return res.json()
    }

    function SessionEditor({ sessionId, library, onDone }) {
      const [binding, setBinding] = React.useState(null)
      const [sessionDrafts, setSessionDrafts] = React.useState([])
      const [newQr, setNewQr] = React.useState('')
      const reload = React.useCallback(async () => {
        const [b, d] = await Promise.all([api('/binding', { sessionId }), api('/drafts/session', { sessionId })])
        setBinding(b ?? null)
        setSessionDrafts(d ?? [])
      }, [sessionId])
      React.useEffect(() => { reload() }, [reload])
      if (!binding) return h('div', { style: { fontSize: 12, color: '#888' } }, '（未绑定）')
      const selected = new Set(binding.sessionSelected ?? [])
      const cmds = (library ?? []).filter(r => r.hasTextOutput && !r.deleted)
      return h('div', { style: { marginTop: 8, borderTop: '1px dashed #555', paddingTop: 8, fontSize: 12, display: 'grid', gap: 6 } },
        h('div', { style: { fontWeight: 600 } }, '会话级编辑 · ' + sessionId),
        h('div', null, '开放集（本会话选中）:',
          cmds.map(r => h('label', { key: r.id, style: { display: 'block' } },
            h('input', {
              type: 'checkbox',
              checked: selected.has(r.id),
              onChange: async e => {
                const next = new Set(selected)
                if (e.target.checked) next.add(r.id); else next.delete(r.id)
                await api('/binding/save', { sessionId, sessionSelected: [...next] }); reload(); onDone?.()
              },
            }), ' ', r.title))),
        h('div', null, '快捷回复:',
          (binding.quickReplies ?? []).map((t, i) => h('div', { key: i },
            t, ' ',
            h('button', {
              onClick: async () => {
                const next = (binding.quickReplies ?? []).filter((_, j) => j !== i)
                await api('/binding/save', { sessionId, quickReplies: next }); reload(); onDone?.()
              },
            }, '×'))),
          h('div', { style: { display: 'flex', gap: 4 } },
            h('input', { type: 'text', value: newQr, onChange: e => setNewQr(e.target.value), placeholder: '新增快捷回复' }),
            h('button', {
              onClick: async () => {
                if (!newQr.trim()) return
                await api('/binding/save', { sessionId, quickReplies: [...(binding.quickReplies ?? []), newQr.trim()] }); setNewQr(''); reload(); onDone?.()
              },
            }, '添加'))),
        h('div', null, '本会话草稿:',
          sessionDrafts.filter(d => !d.deleted).map(d => h('div', { key: d.id },
            d.title, ' ',
            h('button', { onClick: async () => { await api('/draft/apply', { draftId: d.id }); reload(); onDone?.() } }, '应用')))),
        h('div', null,
          h('button', { onClick: async () => { await api('/binding/delete', { sessionId }); onDone?.() } }, '解绑（内容迁入草稿区）')))
    }

    function Panel() {
      const [snap, setSnap] = React.useState({ state: null, library: [], drafts: [], audit: [], bindings: [] })
      const [openEditor, setOpenEditor] = React.useState(null)
      const [auditFilter, setAuditFilter] = React.useState('all')
      const refresh = React.useCallback(async () => {
        const [state, library, drafts, audit, bindings] = await Promise.all([
          api('/state'), api('/library'), api('/drafts'), api('/audit'), api('/bindings'),
        ])
        setSnap({ state: state.state ?? state, library: library ?? [], drafts: drafts ?? [], audit: audit ?? [], bindings: bindings ?? [] })
      }, [])
      React.useEffect(() => { refresh() }, [refresh])
      const t = TEXT.zh
      const state = snap.state ?? {}
      const selected = new Set(state.remoteSelected ?? [])
      return h('div', { style: { padding: 16, display: 'grid', gap: 16 } },
        h('h2', null, t.title),
        h('label', null,
          h('input', {
            type: 'checkbox',
            checked: state.enabled === true,
            onChange: async e => {
              const want = e.target.checked
              // 04 §2.1: enabling is a blocking, acknowledged action (safety hint).
              if (want && !window.confirm('启用后，已信任的远端设备可以合法调用下列指令，把指令文本送入本机会话并发送。请只登记你愿意让远端触发的文本。确认启用？')) {
                refresh(); return
              }
              await api('/enable', { enabled: want }); refresh()
            },
          }),
          ' ', t.enable),
        h('div', { style: { color: '#888', fontSize: 12 } }, t.enableHint),
        h('section', null, h('h3', null, t.openSet),
          (snap.library ?? []).filter(r => r.hasTextOutput && !r.deleted).map(r =>
            h('label', { key: r.id, style: { display: 'block' } },
              h('input', {
                type: 'checkbox',
                checked: selected.has(r.id),
                onChange: async e => {
                  const next = new Set(selected)
                  if (e.target.checked) next.add(r.id); else next.delete(r.id)
                  await api('/remote-selected', { ids: [...next] }); refresh()
                },
              }), ' ', r.title))),
        h('section', null, h('h3', null, t.drafts),
          (snap.drafts ?? []).filter(d => !d.deleted).map(d =>
            h('div', { key: d.id, style: { display: 'flex', gap: 8, alignItems: 'center' } },
              h('span', null, d.title),
              h('span', { style: { color: '#888', fontSize: 12 } }, d.boundSessionId ? `→ ${d.boundSessionId}` : t.empty),
              h('button', { onClick: async () => { await api('/draft/apply', { draftId: d.id }); refresh() } }, t.apply),
              h('button', { onClick: async () => { await api('/draft/delete', { id: d.id }); refresh() } }, t.delete)))),
        h('section', null, h('h3', null, '会话绑定'),
          (snap.bindings ?? []).map(b =>
            h('div', { key: b.sessionId, style: { border: '1px solid #444', borderRadius: 6, padding: 8, marginBottom: 8 } },
              h('div', { style: { fontWeight: 600 } }, b.sessionId),
              h('label', null,
                h('input', {
                  type: 'checkbox',
                  checked: b.sessionEnabled === true,
                  onChange: async e => { await api('/binding/save', { sessionId: b.sessionId, sessionEnabled: e.target.checked }); refresh() },
                }), ' 会话启用'),
              h('label', null,
                h('input', {
                  type: 'checkbox',
                  checked: b.disable === 'force-off',
                  onChange: async e => { await api('/binding/save', { sessionId: b.sessionId, disable: e.target.checked ? 'force-off' : 'inherit' }); refresh() },
                }), ' 远端禁用(force-off)'),
              h('div', { style: { fontSize: 12, color: '#888' } }, '开放集: ' + (b.sessionSelected ?? []).join(', ')),
              h('div', { style: { fontSize: 12, color: '#888' } }, '快捷回复: ' + (b.quickReplies ?? []).join(' / ')),
              h('button', { onClick: () => setOpenEditor(openEditor === b.sessionId ? null : b.sessionId) }, openEditor === b.sessionId ? '收起编辑' : '编辑'),
              openEditor === b.sessionId && h(SessionEditor, { sessionId: b.sessionId, library: snap.library, onDone: refresh })))),
        h('section', null, h('h3', null, t.policy),
          h('div', { style: { display: 'grid', gap: 6, fontSize: 12 } },
            ...[
              ['perPeerDailyCap', '每设备每日上限'],
              ['perCommandPerPeerCap', '每指令×设备每日上限'],
              ['offCommandCapCount', '禁用指令每设备次数'],
              ['offCommandCapWindowMs', '禁用指令窗口(ms)'],
              ['messageIdTtlMs', 'messageid TTL(ms)'],
            ].map(([key, label]) => h('label', { key, style: { display: 'flex', gap: 6, alignItems: 'center' } },
              h('span', { style: { minWidth: 140 } }, label),
              h('input', {
                type: 'number',
                defaultValue: (state.policy ?? {})[key],
                onBlur: async e => { await api('/policy/save', { [key]: Number(e.target.value) }); refresh() },
              }))),
            h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
              h('span', { style: { minWidth: 140 } }, '设备白名单(逗号)'),
              h('input', {
                type: 'text',
                defaultValue: (state.policy ?? {}).allowDevices == null ? '' : (state.policy.allowDevices).join(','),
                onBlur: async e => {
                  const v = e.target.value.trim()
                  await api('/policy/save', { allowDevices: v ? v.split(',').map(s => s.trim()) : null }); refresh()
                },
              })))),
        h('section', null, h('h3', null, t.audit),
          h('div', { style: { display: 'flex', gap: 6, marginBottom: 6, fontSize: 12 } },
            ...['all', 'ok', 'denied', 'error'].map(f =>
              h('button', { key: f, onClick: () => setAuditFilter(f), style: { fontWeight: auditFilter === f ? 700 : 400 } }, f))),
          h('table', { style: { fontSize: 11, borderCollapse: 'collapse', width: '100%' } },
            h('thead', null, h('tr', null, ...['时间', '结果', '码', 'gate', 'op'].map(x =>
              h('th', { key: x, style: { textAlign: 'left', borderBottom: '1px solid #444' } }, x)))),
            h('tbody', null, (snap.audit ?? []).slice(-20)
              .filter(r => auditFilter === 'all' || r.outcome === auditFilter)
              .map((r, i) => h('tr', { key: i },
                h('td', null, String(r.at ?? '').slice(11, 19)),
                h('td', null, r.outcome ?? ''),
                h('td', null, r.code ?? ''),
                h('td', null, r.gate ?? ''),
                h('td', null, r.op ?? '')))))),
      )
    }

    function QuickRepliesDock(props) {
      // Guarded: any missing API renders nothing rather than breaking the composer.
      try {
        const sessionId = props?.session?.id ?? props?.binding?.sessionId ?? props?.sessionId ?? null
        const [open, setOpen] = React.useState(false)
        const [items, setItems] = React.useState([])
        React.useEffect(() => {
          if (!sessionId) return
          let cancelled = false
          // Local dropdown shows the FULL local set (rev4): all hasTextOutput
          // commands (with their text) + this session's quick replies.
          Promise.all([api('/library'), api('/binding', { sessionId }).catch(() => null)])
            .then(([library, binding]) => {
              if (cancelled) return
              const cmds = (library ?? []).filter(r => r.hasTextOutput && !r.deleted).map(r => ({ id: r.id, text: r.text, title: r.title }))
              const qrs = (binding?.quickReplies ?? []).map((t, i) => ({ id: 'qr' + i, text: t, title: t }))
              setItems([...cmds, ...qrs])
            })
            .catch(() => {})
          return () => { cancelled = true }
        }, [sessionId])
        if (!sessionId || !items.length) return null
        const fill = async text => {
          // Local select = fill only, never auto-send (rev5). Best-effort via
          // the composer input actions when reachable; clipboard as fallback.
          try {
            const binding = props?.binding ?? props?.session ?? (CTX?.sessions?.binding?.(props?.sessionId))
            const source = CTX?.uiSession?.adapter?.bindingSource?.(binding)
            const actions = source?.getSnapshot?.()?.props?.inputActions
            if (actions?.setDraft) { actions.setDraft(text); return }
            if (actions?.insertText) { actions.insertText(text, { draftRev: 0 }); return }
          } catch { /* fall through */ }
          try { await navigator.clipboard?.writeText(text) } catch { /* ignore */ }
        }
        return h('div', { style: { position: 'relative' } },
          h('button', { onClick: () => setOpen(o => !o), title: '快捷回复' }, '⚡'),
          open && h('div', { style: { position: 'absolute', bottom: '110%', right: 0, background: '#222', color: '#eee', borderRadius: 6, padding: 4, minWidth: 160, zIndex: 10 } },
            items.map(it => h('div', { key: it.id, style: { padding: '4px 8px', cursor: 'pointer' }, onClick: () => { fill(it.text ?? it.title); setOpen(false) } }, it.title))))
      } catch { return null }
    }

    return {
      name: 'dsh-mesh-safe-command',
      inject: ['slots', 'commandUi'],
      apply(ctx) {
        CTX = ctx
        ctx.inject(['slots'], scope => {
          scope.effect(() => scope.slots.inject('settings.section', () => scope.slots.register({
            name: 'settings.section',
            id: 'mesh-safe-command',
            order: 30,
            label: () => TEXT.zh.title,
          }, Panel)), 'mesh-safe-command: settings section')
          scope.effect(() => scope.slots.inject('conversation.composer.dock', () => scope.slots.register({
            name: 'conversation.composer.dock',
            id: 'mesh-safe-command-quick-replies',
            order: 50,
          }, QuickRepliesDock)), 'mesh-safe-command: composer quick replies')
        })
        // Slash discoverability for functional commands (A3/rev19): the row
        // surfaces intent; actual param-bearing execution goes through the
        // agent tool, so the slash action is a no-op hint for functional kinds.
        ctx.inject(['commandUi'], scope => {
          scope.effect(() => {
            for (const [name, label] of [['msc-off', '禁用本会话远端调用'], ['msc-untrust', '断开设备信任链']]) {
              scope.commandUi.register({
                name, label: () => label, description: () => '功能性指令：由 agent 带参调用（mesh_safe_command_*）',
                available: () => true,
                ui: { kind: 'action', run: () => {} },
              })
            }
          }, 'mesh-safe-command: slash discoverability')
        })
      },
    }
  },
})