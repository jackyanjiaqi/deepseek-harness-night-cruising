/**
 * Browser half of dsh-phone-approval: a frame-wide invisible component that
 * relays phone decisions into the real pending interaction.
 *
 * It renders nothing. Its only job is to poll the Host bridge (same origin,
 * `/phone-approval/api/state`) and, for each decision the paired phone wrote,
 * call the SAME public settle method the desktop card uses:
 *
 *   PendingApproval.answer('allowed-once' | 'rejected')   (ui-approval)
 *   PendingQuestion.answer({ answers })                   (ui-user-questions, P1)
 *
 * Location is `shell.overlay` (kind:list, scope:root), so it is mounted for the
 * whole shell and receives `GlobalStandardProps`, which declares
 * `useSessionStatus` (see packages/client/ui-session src). The interaction is
 * duck-typed (`kind` + `answer` method) instead of importing another plugin's
 * class, so a version drift degrades to "notification only" instead of crashing:
 * when the hook or the answer method is missing this component stays inert and
 * the phone keeps seeing the request as pending.
 */
window.__ModuleLoader__.load({
  id: 'dsh-phone-approval',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const BASE = '/phone-approval/api'
    const POLL_MS = 1500
    // Instance/slot ids stay `phone-approval` so the persisted settings layout,
    // locale dictionaries and the HTTP bridge keep working across the rename.
    const PANEL_NS = 'phone-approval'
    const NS = PANEL_NS
    const TEXT = {
      zh: {
        title: '手机审批通道（审批配对码）',
        intro: '把 dsh 的审批弹窗转发到已配对手机，并用手机的决定结算同一 pending。',
        loading: '加载中…',
        ready: '通道运行中',
        disabled: '通道未启用',
        pairingTitle: '审批配对码（phone-approval）',
        pairingHint: '手机 Tauri「通知审批」页：填下面任一 dial 地址 + 此 6 位审批配对码。',
        noCode: '还没有配对码（插件未启动手机通道）',
        rotate: '刷新配对码',
        copy: '复制',
        copyCode: '复制审批码',
        copiedCode: '已复制审批码',
        copyDial: '复制地址',
        copiedDial: '已复制地址',
        copied: '已复制',
        copyFailed: '复制失败',
        listenTitle: '审批通道地址（phone.listen）',
        listenHint: '手机与电脑需在同一网络：走 Tailscale 用 100.x，走 Wi-Fi 用 192.168.x。地址与审批配对码是两样东西，各自复制。',
        peersTitle: '已配对设备',
        noPeers: '还没有已配对手机。',
        revoke: '撤销',
        revoked: '已撤销',
        refresh: '刷新',
        error: '错误',
        alert: '6 位码填到手机 App → 通知审批页配对；地址用 phone.listen / tailnet。此码不是「同账号互联」的设备配对码。',
        panelHint: '配对成功后：手机收到审批通知 → 点同意/拒绝 → 与桌面点击同一结算路径（PendingApproval.answer）。',
      },
      en: {
        title: 'Phone approval channel (approval code)',
        intro: 'Relay DSH approval prompts to a paired phone and settle the same pending with the phone decision.',
        loading: 'Loading…',
        ready: 'Channel running',
        disabled: 'Channel disabled',
        pairingTitle: 'Approval pairing code (phone-approval)',
        pairingHint: 'On the phone Tauri Notifications-approvals page: enter one dial address below plus this 6-digit approval code.',
        noCode: 'No pairing code yet (phone channel is not running)',
        rotate: 'New code',
        copy: 'Copy',
        copyCode: 'Copy approval code',
        copiedCode: 'Approval code copied',
        copyDial: 'Copy address',
        copiedDial: 'Address copied',
        copied: 'Copied',
        copyFailed: 'Copy failed',
        listenTitle: 'Approval channel address (phone.listen)',
        listenHint: 'Phone and computer must share a network: Tailscale uses 100.x, Wi-Fi uses 192.168.x. The address and the approval code are different things — copy each separately.',
        peersTitle: 'Paired devices',
        noPeers: 'No paired phone yet.',
        revoke: 'Revoke',
        revoked: 'Revoked',
        refresh: 'Refresh',
        error: 'Error',
        alert: 'Enter the 6-digit code on the phone app → Notifications-approvals page; the dial address uses phone.listen / tailnet. This is NOT the same-account device pairing code.',
        panelHint: 'After pairing: phone gets the approval notification → allow/deny → the same settle path as a desktop click (PendingApproval.answer).',
      },
    }

    /** Owner-session fetch helper for this plugin's bridge routes. */
    async function panelFetch(path, options = {}) {
      const response = await fetch(BASE + path, {
        cache: 'no-store',
        ...options,
        headers: { accept: 'application/json', ...(options.headers ?? {}) },
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
      return body
    }

    function copyText(text) {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(String(text))
      }
      return Promise.reject(new Error('clipboard unavailable'))
    }

    /** Settings section: shows the pairing code, every dial address and paired peers. */
    function PairingPage(props) {
      const t = props.translate
      const [state, setState] = React.useState({ loading: true, data: null, error: null })
      const [pending, setPending] = React.useState(false)
      const [actionError, setActionError] = React.useState('')
      const [copied, setCopied] = React.useState('')
      const timerRef = React.useRef(null)
      const aliveRef = React.useRef(true)

      const refresh = async () => {
        try {
          const body = await panelFetch('/state')
          if (aliveRef.current) setState({ loading: false, data: body, error: null })
        } catch (error) {
          if (aliveRef.current) setState(prev => ({ loading: false, data: prev.data, error: error instanceof Error ? error.message : String(error) }))
        }
      }
      React.useEffect(() => {
        aliveRef.current = true
        const load = async () => {
          await refresh()
          if (aliveRef.current) timerRef.current = setTimeout(load, 2500)
        }
        void load()
        return () => {
          aliveRef.current = false
          if (timerRef.current !== null) clearTimeout(timerRef.current)
        }
      }, [])

      const copy = (kind, text) => {
        copyText(text).then(() => setCopied(kind)).catch(() => setCopied(`${kind}-failed`))
      }
      const rotate = async () => {
        setPending(true); setActionError('')
        try { await panelFetch('/pair-code/rotate', { method: 'POST' }); await refresh() } catch (error) { setActionError(error.message) } finally { setPending(false) }
      }
      const revoke = async deviceId => {
        setPending(true); setActionError('')
        try { await panelFetch('/revoke', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceId }) }); await refresh() } catch (error) { setActionError(error.message) } finally { setPending(false) }
      }

      const data = state.data ?? {}
      const phone = data.phone ?? {}
      const pairing = data.pairing ?? null
      const peers = Array.isArray(data.peers) ? data.peers : []
      const listens = Array.isArray(phone.listens) && phone.listens.length > 0
        ? phone.listens
        : phone.listen ? [phone.listen] : []
      const dials = listens.map(entry => `http://${entry.host}:${entry.port}`)
      const copyLabel = kind => {
        const keys = kind === 'code'
          ? ['copyCode', 'copiedCode']
          : kind.startsWith('dial:')
            ? ['copyDial', 'copiedDial']
            : ['copy', 'copied']
        return copied === kind ? t(keys[1]) : copied === `${kind}-failed` ? t('copyFailed') : t(keys[0])
      }

      return h('section', { style: { padding: '4px 2px 24px', maxWidth: '760px', color: 'var(--dsw-alias-label-primary)', fontSize: '13px', lineHeight: 1.55 } },
        // Loud first line: three different credentials exist in the product; the
        // approval code is only for the phone's Notification-approvals page.
        h('p', { style: alertStyle }, t('alert')),
        h('h2', { style: { fontSize: '16px', fontWeight: 600, margin: '0 0 4px' } }, t('title'),
          data.version ? h('span', { style: { marginLeft: '10px', fontSize: '11px', fontWeight: 400, color: 'var(--dsw-alias-label-secondary)' } }, `v${data.version}`) : null),
        h('p', { style: { color: 'var(--dsw-alias-label-secondary)', margin: '0 0 16px', fontSize: '12px' } }, t('intro')),
        state.error ? h('p', { style: { color: 'var(--dsw-alias-state-error-primary, #d64545)', fontSize: '12px', margin: '8px 0 0' } }, `${t('error')}: ${state.error}`) : null,
        actionError ? h('p', { style: { color: 'var(--dsw-alias-state-error-primary, #d64545)', fontSize: '12px', margin: '8px 0 0' } }, actionError) : null,
        h('div', { style: cardStyle },
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('ready')),
            h('span', { style: chipStyle(phone.disabled ? 'warn' : 'on') }, phone.disabled ? t('disabled') : t('ready'))),
          h('div', { style: rowStyle, marginTop: '8px', alignItems: 'baseline' },
            h('span', { style: labelStyle }, t('pairingTitle')),
            pairing
              ? h('span', { style: { ...monoStyle, fontSize: '20px', letterSpacing: '4px', fontWeight: 600 } }, pairing.code)
              : h('span', { style: hintStyle }, t('noCode')),
            pairing ? h('button', { style: buttonStyle, onClick: () => copy('code', pairing.code) }, copyLabel('code')) : null,
            h('button', { style: buttonStyle, disabled: pending || phone.disabled, onClick: rotate }, t('rotate'))),
          h('p', { style: hintStyle }, t('pairingHint')),
          h('div', { style: rowStyle, marginTop: '10px' }, h('span', { style: labelStyle }, t('listenTitle'))),
          dials.length > 0
            ? dials.map(dial => h('div', { key: dial, style: { ...rowStyle, marginTop: '4px' } },
                h('span', { style: monoStyle }, dial),
                h('button', { style: buttonStyle, onClick: () => copy(`dial:${dial}`, dial) }, copyLabel(`dial:${dial}`))))
            : h('p', { style: hintStyle }, t('disabled')),
          h('p', { style: hintStyle }, t('listenHint')),
          h('div', { style: rowStyle, marginTop: '12px' },
            h('span', { style: labelStyle }, t('peersTitle')),
            h('button', { style: buttonStyle, onClick: () => { void refresh() } }, t('refresh'))),
          peers.length === 0
            ? h('p', { style: hintStyle }, t('noPeers'))
            : peers.map(peer => h('div', { key: peer.deviceId, style: { ...rowStyle, marginTop: '6px' } },
                h('span', { style: monoStyle }, `${peer.deviceId}${peer.label ? ` · ${peer.label}` : ''}${peer.platform ? ` · ${peer.platform}` : ''}`),
                h('span', { style: chipStyle(peer.revoked ? 'warn' : 'on') }, peer.revoked ? 'revoked' : 'paired'),
                peer.revoked ? null : h('button', { style: buttonStyle, disabled: pending, onClick: () => revoke(peer.deviceId) }, t('revoke'))))),
        h('p', { style: hintStyle }, t('panelHint')),
        h('p', { style: hintStyle }, t('intro')))

      // Local style helpers keep this section visually aligned with the shell.
    }

    const alertStyle = { margin: '0 0 12px', padding: '9px 12px', borderRadius: '8px', fontSize: '12.5px', lineHeight: 1.5, background: 'var(--dsw-alias-state-warning-primary, #b26a00)', color: '#fff', fontWeight: 600 }
    const cardStyle = { border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1)', borderRadius: '10px', padding: '12px 14px', marginBottom: '12px' }
    const rowStyle = { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }
    const labelStyle = { color: 'var(--dsw-alias-label-secondary)', minWidth: '92px', fontSize: '12px' }
    const hintStyle = { color: 'var(--dsw-alias-label-secondary)', fontSize: '11.5px', margin: '10px 0 0' }
    const monoStyle = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '12px', wordBreak: 'break-all' }
    const buttonStyle = { font: 'inherit', fontSize: '12px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '7px', padding: '3px 10px' }
    function chipStyle(tone) {
      return {
        display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '1px 8px', borderRadius: '999px', fontSize: '11px',
        border: '1px solid var(--dsw-alias-border-l2)',
        color: tone === 'on' ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-warning-primary, var(--dsw-alias-label-secondary))',
        background: 'var(--dsw-alias-bg-layer-2)',
      }
    }

    /** True when the value exposes the public pending-interaction answer contract. */
    function answerable(interaction) {
      return interaction !== null
        && typeof interaction === 'object'
        && typeof interaction.answer === 'function'
        && interaction.answerable !== false
    }

    /**
     * Find the live pending interaction for one relay entry.
     * `useSessionStatus` yields a Map<SessionId, SessionStatus>; only the
     * highest-precedence interaction per session is visible, which is enough
     * for serialized tool approvals.
     */
    function matchInteraction(statuses, entry) {
      if (!statuses || typeof statuses.forEach !== 'function') return undefined
      let found
      statuses.forEach(status => {
        if (found !== undefined) return
        const interaction = status && status.pendingInteraction
        if (!answerable(interaction)) return
        if (entry.sessionId != null && interaction.sessionId !== entry.sessionId) return
        if (entry.callId != null && interaction.callId !== entry.callId) return
        if (entry.callId == null && entry.toolName != null && interaction.toolName != null
          && interaction.toolName !== entry.toolName) return
        found = interaction
      })
      return found
    }

    /** Report the outcome of applying one decision so the phone can withdraw its notification. */
    async function report(decision, result) {
      try {
        await fetch(BASE + '/settled', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ relayId: decision.relayId, decisionId: decision.decisionId, result }),
        })
      } catch {
        // The next poll retries while the cursor has not advanced.
      }
    }

    /**
     * Apply one phone decision to the live interaction.
     * @returns {Promise<boolean>} true when the decision reached a terminal state.
     */
    async function applyDecision(decision, pending, statusRef) {
      const entry = Array.isArray(pending) ? pending.find(item => item && item.relayId === decision.relayId) : undefined
      // The Host removed the relay entry: the request already ended on the desktop
      // (the observer's next() settled), so this decision can only be stale.
      if (entry === undefined) { await report(decision, 'stale'); return true }
      // Acceptance test-only synthetic pending: the Host-side acceptance answerer
      // owns its settlement, so the browser must not consume the decision as
      // stale (production entries never carry `synthetic`).
      if (entry.synthetic === true) return true
      const interaction = matchInteraction(statusRef.current, entry)
      if (interaction === undefined) return false
      try {
        if (interaction.kind === 'approval') {
          if (decision.decision !== 'allowed-once' && decision.decision !== 'rejected') {
            await report(decision, 'stale')
            return true
          }
          await interaction.answer(decision.decision)
          await report(decision, 'applied')
          return true
        }
        // Structured questions need an answer payload the approval protocol does
        // not carry yet; fail closed instead of inventing an answer.
        await report(decision, 'stale')
        return true
      } catch {
        await report(decision, 'stale')
        return true
      }
    }

    /**
     * Invisible frame-wide host. Renders nothing; polls while mounted.
     * @param {object} props - slot props include `useSessionStatus` from GlobalStandardProps.
     */
    function BridgeHost(props) {
      const useSessionStatus = props.useSessionStatus
      const statusRef = React.useRef(undefined)
      if (typeof useSessionStatus === 'function') {
        statusRef.current = useSessionStatus(snapshot => snapshot)
      }
      React.useEffect(() => {
        let alive = true
        let timer = null
        let cursor = 0
        let warned = false
        const tick = async () => {
          if (!alive) return
          try {
            const response = await fetch(BASE + '/state?afterDecision=' + String(cursor), {
              headers: { accept: 'application/json' },
            })
            if (response.ok) {
              const state = await response.json()
              const decisions = Array.isArray(state.decisions) ? state.decisions : []
              if (decisions.length > 0 && statusRef.current === undefined && !warned) {
                warned = true
                console.warn('[phone-approval] useSessionStatus is unavailable; phone decisions stay pending (notification-only mode)')
              }
              let complete = true
              for (const decision of decisions) {
                const done = await applyDecision(decision, state.pending, statusRef)
                if (!done) { complete = false; break }
              }
              if (complete) cursor = typeof state.cursor === 'number' ? state.cursor : cursor
            }
          } catch {
            // Transport failure: keep the cursor and retry on the next tick.
          }
          if (alive) timer = setTimeout(tick, POLL_MS)
        }
        void tick()
        return () => {
          alive = false
          if (timer !== null) clearTimeout(timer)
        }
      }, [])
      return null
    }

    return {
      name: 'phone-approval',
      inject: ['slots', 'locale'],
      apply(ctx) {
        for (const [locale, dict] of Object.entries(TEXT)) {
          ctx.effect(() => ctx.locale.register(NS, locale, dict), `phone-approval: ${locale} dictionary`)
        }
        const t = ctx.locale.bind(NS)
        const subscribe = ctx.locale.subscribe.bind(ctx.locale)
        const getSnapshot = ctx.locale.getSnapshot.bind(ctx.locale)
        const localized = Component => props => {
          const snapshot = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
          void snapshot.revision
          return h(Component, { ...props, translate: t })
        }
        const Settings = localized(PairingPage)
        // Settings section: pairing code + every LAN/Tailscale dial address, so the
        // phone (Tauri notification-approval page) can pair without reading logs.
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'phone-approval',
          order: 18,
          locale: NS,
          label: () => t('title'),
        }, Settings))
        // Frame-wide invisible bridge: the overlay list covers every panel and
        // its root scope receives the global standard props (useSessionStatus).
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'phone-approval.bridge',
        }, BridgeHost))
      },
    }
  },
})
