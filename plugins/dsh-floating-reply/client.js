window.__ModuleLoader__.load({
  id: 'dsh-floating-reply',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'floating-reply'
    const STORE_KEY = 'dsh.floating-reply.v1'
    const EMPTY = {}
    const zh = {
      pin: '悬浮这段回复',
      unpin: '取消悬浮',
      title: '悬浮回复',
      close: '关闭悬浮窗口',
      collapse: '收起窗口',
      expand: '展开窗口',
      drag: '按住标题拖动窗口',
    }
    const en = {
      pin: 'Pin this reply',
      unpin: 'Unpin this reply',
      title: 'Floating reply',
      close: 'Close floating reply',
      collapse: 'Collapse window',
      expand: 'Expand window',
      drag: 'Hold the title to move the window',
    }

    function loadState() {
      try {
        const raw = window.localStorage.getItem(STORE_KEY)
        if (!raw) return EMPTY
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return EMPTY
        const next = {}
        for (const [sessionId, entry] of Object.entries(parsed)) {
          if (!entry || typeof entry !== 'object') continue
          if (typeof entry.messageId !== 'string' || typeof entry.text !== 'string' || entry.text === '') continue
          next[sessionId] = { messageId: entry.messageId, text: entry.text }
        }
        return next
      } catch {
        return EMPTY
      }
    }

    function createStore(initial) {
      let state = initial
      const listeners = new Set()
      return {
        getSnapshot: () => state,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        set(next) {
          state = next
          try { window.localStorage.setItem(STORE_KEY, JSON.stringify(state)) } catch {
            // localStorage can be unavailable or full; the in-memory window still works.
          }
          for (const listener of listeners) listener()
        },
      }
    }

    const POSITION_KEY = 'dsh.floating-reply.position.v1'
    const COLLAPSED_KEY = 'dsh.floating-reply.collapsed.v1'
    function conversationBounds(panel) {
      const content = panel?.closest?.('[data-conversation-content]')
      const rect = content?.getBoundingClientRect?.()
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
      }
      return {
        left: Math.max(0, rect.left),
        top: Math.max(0, rect.top),
        right: Math.min(window.innerWidth, rect.right),
        bottom: Math.min(window.innerHeight, rect.bottom),
      }
    }

    function clampPanelOffset(panel, offset) {
      const bounds = conversationBounds(panel)
      const rect = panel.getBoundingClientRect()
      const margin = 8
      const minLeft = bounds.left + margin
      const minTop = bounds.top + margin
      const maxLeft = Math.max(minLeft, bounds.right - margin - rect.width)
      const maxTop = Math.max(minTop, bounds.bottom - margin - rect.height)
      const left = Math.max(minLeft, Math.min(maxLeft, rect.left))
      const top = Math.max(minTop, Math.min(maxTop, rect.top))
      return { x: offset.x + left - rect.left, y: offset.y + top - rect.top }
    }

    function loadOffset() {
      try {
        const parsed = JSON.parse(window.localStorage.getItem(POSITION_KEY) || 'null')
        if (!parsed || !Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return { x: 0, y: 0 }
        return { x: parsed.x, y: parsed.y }
      } catch {
        return { x: 0, y: 0 }
      }
    }
    function saveOffset(offset) {
      try { window.localStorage.setItem(POSITION_KEY, JSON.stringify(offset)) } catch {
        // The window still moves in memory when storage is unavailable.
      }
    }
    function loadCollapsed() {
      try { return window.localStorage.getItem(COLLAPSED_KEY) === '1' } catch { return false }
    }
    function saveCollapsed(collapsed) {
      try { window.localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0') } catch {
        // The window still collapses in memory when storage is unavailable.
      }
    }

    function finalizedReplyText(snapshot, messageId) {
      let dividerSeq = -1
      let closing = null
      for (const node of snapshot.nodes.values()) {
        if (node.kind === 'inherited-history') { dividerSeq = node.anchorSeq; continue }
        if (node.kind !== 'turn-tail') continue
        const candidate = node.data.closing
        if (candidate && candidate.finalNode.messageId === messageId) closing = candidate
      }
      if (closing === null || closing.finalNode.seq <= dividerSeq) return ''
      return closing.blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('').trim()
    }
    const monoFont = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
    function renderInline(text) {
      const source = String(text ?? '')
      const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g
      const parts = []
      let last = 0
      let index = 0
      let match
      while ((match = pattern.exec(source)) !== null) {
        if (match.index > last) parts.push(h('span', { key: 't' + index++ }, source.slice(last, match.index)))
        const token = match[0]
        if (token.startsWith('`')) {
          parts.push(h('code', {
            key: 'c' + index++,
            style: { fontFamily: monoFont, fontSize: '0.92em', background: 'var(--dsw-alias-bg-layer-1)', padding: '0 4px', borderRadius: '4px' },
          }, token.slice(1, -1)))
        } else if (token.startsWith('**')) {
          parts.push(h('strong', { key: 'b' + index++ }, token.slice(2, -2)))
        } else {
          parts.push(h('em', { key: 'i' + index++ }, token.slice(1, -1)))
        }
        last = pattern.lastIndex
      }
      if (last < source.length) parts.push(h('span', { key: 't' + index++ }, source.slice(last)))
      return parts
    }

    function renderMarkdown(text) {
      const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
      const nodes = []
      let key = 0
      let i = 0
      while (i < lines.length) {
        const line = lines[i]
        if (/^\s*$/.test(line)) { i++; continue }
        if (/^```/.test(line)) {
          const code = []
          i++
          while (i < lines.length && !/^```\s*$/.test(lines[i])) { code.push(lines[i]); i++ }
          if (i < lines.length) i++
          nodes.push(h('pre', {
            key: 'pre' + key++,
            style: {
              margin: '6px 0', padding: '8px 10px', overflowX: 'auto', borderRadius: '6px',
              background: 'var(--dsw-alias-bg-layer-1)', fontFamily: monoFont, fontSize: '12px', lineHeight: 1.5,
            },
          }, h('code', null, code.join('\n'))))
          continue
        }
        const heading = line.match(/^(#{1,6})\s+(.*)$/)
        if (heading) {
          const level = heading[1].length
          const size = level <= 1 ? 16 : level === 2 ? 15 : 14
          nodes.push(h('div', {
            key: 'h' + key++,
            style: { fontSize: size + 'px', fontWeight: 600, lineHeight: 1.4, margin: '10px 0 4px' },
          }, renderInline(heading[2])))
          i++
          continue
        }
        const bullet = line.match(/^(\s*)[-*+]\s+(.*)$/)
        if (bullet) {
          nodes.push(h('div', {
            key: 'li' + key++,
            style: { display: 'flex', alignItems: 'flex-start', gap: '6px', paddingLeft: Math.min(24, bullet[1].length * 6) + 'px', margin: '2px 0' },
          }, h('span', { style: { color: 'var(--dsw-alias-label-tertiary)', flex: 'none' } }, '•'),
            h('span', { style: { flex: '1 1 auto', minWidth: 0 } }, renderInline(bullet[2]))))
          i++
          continue
        }
        const numbered = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/)
        if (numbered) {
          nodes.push(h('div', {
            key: 'ol' + key++,
            style: { display: 'flex', alignItems: 'flex-start', gap: '6px', paddingLeft: Math.min(24, numbered[1].length * 6) + 'px', margin: '2px 0' },
          }, h('span', { style: { color: 'var(--dsw-alias-label-tertiary)', flex: 'none' } }, numbered[2] + '.'),
            h('span', { style: { flex: '1 1 auto', minWidth: 0 } }, renderInline(numbered[3]))))
          i++
          continue
        }
        const paragraph = [line]
        i++
        while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^```/.test(lines[i])
          && !/^#{1,6}\s+/.test(lines[i]) && !/^\s*[-*+]\s+/.test(lines[i]) && !/^\s*\d+[.)]\s+/.test(lines[i])) {
          paragraph.push(lines[i])
          i++
        }
        nodes.push(h('div', { key: 'p' + key++, style: { margin: '3px 0', whiteSpace: 'pre-wrap' } }, renderInline(paragraph.join('\n'))))
      }
      return nodes
    }


    function PinIcon() {
      return h('svg', {
        viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true,
        style: { display: 'block', width: 'calc(15px + var(--dsh-content-font-delta, 0px))', height: 'calc(15px + var(--dsh-content-font-delta, 0px))' },
      }, h('path', {
        d: 'M10.2 1.8l4 4-1.7.5-2.3 2.3.5 2.3-1.4 1.4-2-2-2.9 2.9-1-1 2.9-2.9-2-2 1.4-1.4 2.3.5 2.3-2.3z',
        fill: 'currentColor',
      }))
    }

    function PinAction({ sessionId, messageId, useChat, usePinned, togglePin, t }) {
      const text = useChat(snapshot => finalizedReplyText(snapshot, messageId))
      const pinned = usePinned(state => state[sessionId]?.messageId === messageId)
      if (text === '') return null
      const label = pinned ? t('unpin') : t('pin')
      return h('button', {
        type: 'button',
        title: label,
        'aria-label': label,
        'aria-pressed': pinned,
        onClick: () => togglePin(messageId, text),
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: 'calc(28px + var(--dsh-content-font-delta, 0px))',
          height: 'calc(28px + var(--dsh-content-font-delta, 0px))',
          padding: '6px', border: 'none', borderRadius: 'var(--dsw-radius-sm)',
          background: pinned ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
          color: pinned ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-tertiary)',
          cursor: 'pointer',
        },
      }, h(PinIcon))
    }

    function FloatingReplyPanel({ sessionId, usePinned, unpin, t }) {
      const pinned = usePinned(state => sessionId ? state[sessionId] : undefined)
      const [offset, setOffset] = React.useState(loadOffset)
      const [collapsed, setCollapsed] = React.useState(loadCollapsed)
      const panelRef = React.useRef(null)
      const dragRef = React.useRef(null)
      const offsetRef = React.useRef(offset)
      offsetRef.current = offset
      React.useEffect(() => {
        if (!sessionId || !pinned || !pinned.text) return
        const panel = panelRef.current
        if (!panel) return
        const next = clampPanelOffset(panel, offsetRef.current)
        if (next.x !== offsetRef.current.x || next.y !== offsetRef.current.y) {
          setOffset(next)
          saveOffset(next)
        }
      }, [sessionId, pinned, collapsed, offset])
      if (!sessionId || !pinned || !pinned.text) return null
      const startDrag = event => {
        if (event.button !== 0) return
        const panel = panelRef.current
        if (!panel) return
        const rect = panel.getBoundingClientRect()
        dragRef.current = { pointerX: event.clientX, pointerY: event.clientY, rect, origin: offsetRef.current }
        event.currentTarget.setPointerCapture?.(event.pointerId)
        event.preventDefault()
      }
      const moveDrag = event => {
        const drag = dragRef.current
        if (!drag) return
        const dx = event.clientX - drag.pointerX
        const dy = event.clientY - drag.pointerY
        const bounds = conversationBounds(panelRef.current)
        const margin = 8
        const minLeft = bounds.left + margin
        const minTop = bounds.top + margin
        const maxLeft = Math.max(minLeft, bounds.right - margin - drag.rect.width)
        const maxTop = Math.max(minTop, bounds.bottom - margin - drag.rect.height)
        const left = Math.max(minLeft, Math.min(maxLeft, drag.rect.left + dx))
        const top = Math.max(minTop, Math.min(maxTop, drag.rect.top + dy))
        setOffset({
          x: drag.origin.x + (left - drag.rect.left),
          y: drag.origin.y + (top - drag.rect.top),
        })
      }
      const endDrag = event => {
        if (!dragRef.current) return
        dragRef.current = null
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
          event.currentTarget.releasePointerCapture?.(event.pointerId)
        }
        saveOffset(offsetRef.current)
      }
      const toggleCollapsed = () => {
        const next = !collapsed
        setCollapsed(next)
        saveCollapsed(next)
      }
      const headerButtonStyle = {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: '24px', height: '24px', padding: 0, border: 'none', borderRadius: '6px',
        background: 'transparent', color: 'var(--dsw-alias-label-tertiary)', cursor: 'pointer', fontSize: '15px',
      }
      return h('div', {
        ref: panelRef,
        className: 'fr-panel',
        role: 'region',
        'aria-label': t('title'),
        'data-floating-reply': '',
        style: {
          position: 'absolute', left: '0', bottom: 'calc(100% + 8px)', zIndex: 10,
          transform: `translate(${offset.x}px, ${offset.y}px)`,
          width: 'min(440px, calc(100vw - 32px))', maxHeight: 'min(50vh, 520px)',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
          pointerEvents: 'auto', color: 'var(--dsw-alias-label-primary)',
          background: 'var(--dsw-alias-bg-layer-2)',
          border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '12px',
          boxShadow: 'var(--dsw-elevation-prominent)',
        },
      },
        h('div', {
          title: t('drag'),
          onPointerDown: startDrag,
          onPointerMove: moveDrag,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
          style: {
            display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px',
            borderBottom: collapsed ? 'none' : '1px solid var(--dsw-alias-border-l2)', flex: 'none',
            cursor: 'grab', touchAction: 'none', userSelect: 'none',
          },
        },
          h('strong', { style: { flex: 1, fontSize: '12px', fontWeight: 600 } }, t('title')),
          h('button', {
            type: 'button',
            title: collapsed ? t('expand') : t('collapse'),
            'aria-label': collapsed ? t('expand') : t('collapse'),
            'aria-expanded': !collapsed,
            onClick: toggleCollapsed,
            onPointerDown: event => event.stopPropagation(),
            style: headerButtonStyle,
          }, collapsed ? '▸' : '▾'),
          h('button', {
            type: 'button', title: t('close'), 'aria-label': t('close'),
            onClick: () => unpin(sessionId),
            onPointerDown: event => event.stopPropagation(),
            style: headerButtonStyle,
          }, '×')),
        collapsed ? null : h('div', {
          style: {
            padding: '10px 12px', overflowY: 'auto', overscrollBehavior: 'contain',
            wordBreak: 'break-word',
            fontSize: '13px', lineHeight: 1.55, flex: '1 1 auto', minHeight: 0,
          },
        }, renderMarkdown(pinned.text)))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, 'zh', zh), 'floating-reply: zh dictionary')
        ctx.effect(() => ctx.locale.register(NS, 'en', en), 'floating-reply: en dictionary')
        const store = createStore(loadState())
        const togglePin = (sessionId, messageId, text) => {
          const current = store.getSnapshot()
          const next = { ...current }
          if (current[sessionId]?.messageId === messageId) delete next[sessionId]
          else next[sessionId] = { messageId, text }
          store.set(next)
        }
        const unpin = sessionId => {
          const current = store.getSnapshot()
          if (!current[sessionId]) return
          const next = { ...current }
          delete next[sessionId]
          store.set(next)
        }
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'floating-reply',
          order: 5,
          locale: NS,
          inject: sessionId => ({
            hooks: { pinned: store },
            togglePin: (messageId, text) => togglePin(sessionId, messageId, text),
          }),
        }, PinAction))
        ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
          name: 'conversation.input.overlay',
          id: 'floating-reply.panel',
          order: 10,
          locale: NS,
          inject: () => ({
            hooks: { pinned: store },
            unpin,
          }),
        }, FloatingReplyPanel))
      },
    }
  },
})
