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
      qaTitle: '悬浮问答',
      close: '关闭悬浮窗口',
      pinQuestion: '悬浮这条问答',
      unpinQuestion: '取消悬浮问答',
      collapse: '收起窗口',
      expand: '展开窗口',
      drag: '按住标题拖动窗口',
      copy: '复制悬浮回复',
      commandLabel: '悬浮内容',
      commandDescription: '把当前会话固定的悬浮内容插入输入框作为引用',
      quoteLabel: '悬浮回复',
      quoteTitle: '当前会话固定的回复',
      noPinned: '当前会话没有悬浮回复',
      quoteFailed: '无法把悬浮回复插入输入框',
      chipLabel: '悬浮回复',
      chipClipboard: '@悬浮回复',
      chipInsert: '在输入框中引用悬浮回复',
      chipRemove: '移除悬浮回复引用',
      chipFailed: '无法插入悬浮回复引用',
      chipMissing: '悬浮回复引用已失效',
      chipReferenceTitle: '悬浮回复引用',
      chipTool: '工具调用',
      chipArgs: '参数',
      chipSession: '会话',
      chipMessage: '消息',
      chipHint: '调用该工具获取悬浮回复全文',
    }
    const en = {
      pin: 'Pin this reply',
      unpin: 'Unpin this reply',
      title: 'Floating reply',
      qaTitle: 'Floating Q&A',
      close: 'Close floating reply',
      pinQuestion: 'Pin this Q&A',
      unpinQuestion: 'Unpin this Q&A',
      collapse: 'Collapse window',
      expand: 'Expand window',
      drag: 'Hold the title to move the window',
      copy: 'Copy floating reply',
      commandLabel: 'Floating content',
      commandDescription: 'Insert the pinned floating content into the composer as a quote',
      quoteLabel: 'Floating reply',
      quoteTitle: 'Reply pinned in this session',
      noPinned: 'This session has no pinned floating reply',
      quoteFailed: 'Could not insert the floating reply into the composer',
      chipLabel: 'Floating reply',
      chipClipboard: '@floating-reply',
      chipInsert: 'Reference the floating reply in the composer',
      chipRemove: 'Remove the floating reply reference',
      chipFailed: 'Could not insert the floating reply reference',
      chipMissing: 'The floating reply reference is no longer available',
      chipReferenceTitle: 'Floating reply reference',
      chipTool: 'Tool call',
      chipArgs: 'Arguments',
      chipSession: 'Session',
      chipMessage: 'Message',
      chipHint: 'Call this tool to read the full floating reply',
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
          next[sessionId] = {
            messageId: entry.messageId,
            text: entry.text,
            ...(typeof entry.question === 'string' && entry.question !== '' ? { question: entry.question } : {}),
          }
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

    const POSITION_KEY = 'dsh.floating-reply.position.v2'
    const LEGACY_POSITION_KEY = 'dsh.floating-reply.position.v1'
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

    function loadLegacyOffset() {
      try {
        const parsed = JSON.parse(window.localStorage.getItem(LEGACY_POSITION_KEY) || 'null')
        if (!parsed || !Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return { x: 0, y: 0 }
        return { x: parsed.x, y: parsed.y }
      } catch {
        return { x: 0, y: 0 }
      }
    }
    function loadSavedPosition() {
      try {
        const parsed = JSON.parse(window.localStorage.getItem(POSITION_KEY) || 'null')
        if (!parsed || !Number.isFinite(parsed.left) || !Number.isFinite(parsed.top)) return null
        return { left: parsed.left, top: parsed.top }
      } catch {
        return null
      }
    }
    function savePosition(position) {
      try { window.localStorage.setItem(POSITION_KEY, JSON.stringify(position)) } catch {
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

    function entryContent(entry) {
      if (!entry || typeof entry.text !== 'string') return ''
      if (typeof entry.question === 'string' && entry.question.trim() !== '') {
        return entry.question + '\n\n' + entry.text
      }
      return entry.text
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

    function contentText(content) {
      if (!Array.isArray(content)) return ''
      return content.flatMap(block => {
        if (!block) return []
        if (block.kind === 'text' && typeof block.text === 'string') return [block.text]
        if (block.type === 'text' && typeof block.text === 'string') return [block.text]
        return []
      }).join('')
    }

    function userNodeFor(snapshot, messageId) {
      if (!snapshot?.nodes || typeof snapshot.nodes.values !== 'function') return undefined
      for (const node of snapshot.nodes.values()) {
        if (node.kind === 'user' && node.data?.messageId === messageId) return node
      }
      return undefined
    }

    function questionFor(snapshot, messageId) {
      const node = userNodeFor(snapshot, messageId)
      if (node) return contentText(node.data.content).trim()
      const legacy = snapshot?.legacy?.nodes ?? []
      const user = legacy.find(entry => entry.kind === 'user' && entry.messageId === messageId)
      return user ? contentText(user.content).trim() : ''
    }

    function answerFor(snapshot, messageId) {
      const userNode = userNodeFor(snapshot, messageId)
      const location = userNode?.location
      const turn = location && (location.kind === 'turn' || location.kind === 'step') ? location.turn?.turn : undefined
      let answer = ''
      if (turn !== undefined && snapshot?.nodes && typeof snapshot.nodes.values === 'function') {
        for (const node of snapshot.nodes.values()) {
          if (node.kind !== 'turn-tail' || node.data?.turn !== turn || !node.data.closing) continue
          const text = contentText(node.data.closing.blocks).trim()
          if (text) answer = text
        }
        if (!answer) {
          for (const node of snapshot.nodes.values()) {
            if (node.kind !== 'assistant-step' || node.data?.turn !== turn) continue
            const text = contentText(node.data.blocks ?? node.data.finalNode?.blocks ?? []).trim()
            if (text) answer = text
          }
        }
      }
      if (!answer) {
        const legacy = snapshot?.legacy?.nodes ?? []
        let start = legacy.findIndex(entry => entry.kind === 'user' && entry.messageId === messageId)
        if (start >= 0) {
          for (let index = start + 1; index < legacy.length; index++) {
            const entry = legacy[index]
            if (entry.kind === 'user') break
            if (entry.kind !== 'assistant') continue
            const text = contentText(entry.blocks).trim()
            if (text) answer = text
          }
        }
      }
      return answer.trim()
    }


    function QuestionPinAction({ sessionId, messageId, useChat, usePinned, toggleQuestionPin, t }) {
      const question = useChat(snapshot => questionFor(snapshot, messageId))
      const answer = useChat(snapshot => answerFor(snapshot, messageId))
      const pinned = usePinned(state => state[sessionId]?.messageId === messageId && typeof state[sessionId]?.question === 'string')
      if (!question || !answer) return null
      const label = pinned ? t('unpinQuestion') : t('pinQuestion')
      return h('button', {
        type: 'button',
        title: label,
        'aria-label': label,
        'aria-pressed': pinned,
        onClick: () => toggleQuestionPin(messageId, question, answer),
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

    function FloatingReplyToggle({ sessionId, usePinned, useInput, toggleChip, t }) {
      const pinned = usePinned(state => sessionId ? state[sessionId] : undefined)
      const input = useInput(snapshot => snapshot)
      if (!pinned || !pinned.text) return null
      const active = (input?.occurrences ?? []).some(occurrence => occurrence.source === NS)
      const label = active ? t('chipRemove') : t('chipInsert')
      return h('button', {
        type: 'button',
        title: label,
        'aria-label': label,
        'aria-pressed': active,
        className: 'fr-chip-toggle',
        onClick: () => toggleChip(),
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: '28px', height: '28px', padding: '6px', border: 'none', borderRadius: 'var(--dsw-radius-sm)',
          background: active ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
          color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-tertiary)',
          cursor: 'pointer',
        },
      }, h(PinIcon))
    }

    function FloatingReplyPanel({ sessionId, usePinned, unpin, t }) {
      const pinned = usePinned(state => sessionId ? state[sessionId] : undefined)
      const [offset, setOffset] = React.useState(() => loadSavedPosition() ? { x: 0, y: 0 } : loadLegacyOffset())
      const [collapsed, setCollapsed] = React.useState(loadCollapsed)
      const panelRef = React.useRef(null)
      const dragRef = React.useRef(null)
      const savedPositionRef = React.useRef(loadSavedPosition())
      const offsetRef = React.useRef(offset)
      offsetRef.current = offset
      React.useLayoutEffect(() => {
        if (!sessionId || !pinned || !pinned.text) return
        const panel = panelRef.current
        if (!panel) return
        const bounds = conversationBounds(panel)
        const saved = savedPositionRef.current
        if (!saved) {
          const rect = panel.getBoundingClientRect()
          savedPositionRef.current = { left: rect.left - bounds.left, top: rect.top - bounds.top }
          savePosition(savedPositionRef.current)
          return
        }
        const rect = panel.getBoundingClientRect()
        const next = {
          x: offsetRef.current.x + (bounds.left + saved.left - rect.left),
          y: offsetRef.current.y + (bounds.top + saved.top - rect.top),
        }
        if (next.x !== offsetRef.current.x || next.y !== offsetRef.current.y) {
          offsetRef.current = next
          setOffset(next)
        }
      }, [sessionId, pinned, collapsed])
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
        const nextOffset = {
          x: drag.origin.x + (left - drag.rect.left),
          y: drag.origin.y + (top - drag.rect.top),
        }
        offsetRef.current = nextOffset
        setOffset(nextOffset)
        savedPositionRef.current = { left: left - bounds.left, top: top - bounds.top }
      }
      const endDrag = event => {
        if (!dragRef.current) return
        dragRef.current = null
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
          event.currentTarget.releasePointerCapture?.(event.pointerId)
        }
        if (savedPositionRef.current) savePosition(savedPositionRef.current)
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
      const title = pinned.question ? t('qaTitle') : t('title')
      return h('div', {
        ref: panelRef,
        className: 'fr-panel',
        role: 'region',
        'aria-label': title,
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
          h('strong', { style: { flex: 1, fontSize: '12px', fontWeight: 600 } }, title),
          h('button', {
            type: 'button', title: t('copy'), 'aria-label': t('copy'),
            onClick: () => {
              try { navigator.clipboard?.writeText?.(entryContent(pinned))?.catch?.(() => {}) } catch {
                // Clipboard access may be unavailable in the embedded client.
              }
            },
            onPointerDown: event => event.stopPropagation(),
            style: headerButtonStyle,
          }, '⧉'),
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
            display: 'flex', flexDirection: 'column', wordBreak: 'break-word',
            fontSize: '13px', lineHeight: 1.55, flex: '1 1 auto', minHeight: 0,
          },
        },
          pinned.question
            ? h('div', {
                style: {
                  alignSelf: 'flex-end', maxWidth: '100%',
                  background: 'var(--dsw-specific-bubble)',
                  borderRadius: 'var(--dsw-radius-xl)',
                  padding: '10px 16px',
                  fontSize: 'var(--dsh-content-font-size, 14px)',
                  lineHeight: 'calc(22px + var(--dsh-content-font-delta, 0px))',
                  color: 'var(--dsw-alias-label-primary)',
                  whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                },
              }, pinned.question)
            : null,
          h('div', { style: { marginTop: pinned.question ? '10px' : 0 } }, renderMarkdown(pinned.text))))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, 'zh', zh), 'floating-reply: zh dictionary')
        ctx.effect(() => ctx.locale.register(NS, 'en', en), 'floating-reply: en dictionary')
        const store = createStore(loadState())
        const t = ctx.locale.bind(NS)
        const floatingReply = {
          get: sessionId => entryContent(store.getSnapshot()[sessionId]),
          entry: sessionId => store.getSnapshot()[sessionId],
          snapshot: () => store.getSnapshot(),
          subscribe: listener => store.subscribe(listener),
        }
        ctx.provide('floatingReply', floatingReply)
        const syncHostState = () => {
          try {
            void fetch('/floating-reply/api/state', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ state: store.getSnapshot() }),
            }).catch(() => {})
          } catch {
            // Host sync is best-effort; the client store stays authoritative.
          }
        }
        ctx.effect(() => {
          syncHostState()
          const unsubscribe = store.subscribe(syncHostState)
          return () => { unsubscribe?.() }
        }, 'floating-reply: host state sync')
        const service = name => {
          try {
            return ctx.get(name) ?? null
          } catch {
            return null
          }
        }
        const draftSnapshotOf = shell => {
          if (!shell) return null
          try {
            const snapshot = shell.draftSnapshot
            if (snapshot && typeof snapshot.text === 'string' && Array.isArray(snapshot.references)) return snapshot
          } catch {
            // Fall through to the published input state.
          }
          const state = shell.snapshot
          if (!state || typeof state.draft !== 'string') return null
          return {
            text: state.draft,
            references: (state.occurrences ?? []).map(occurrence => ({
              source: occurrence.source,
              ref: occurrence.ref,
              offset: occurrence.offset,
              length: occurrence.length,
              label: occurrence.label,
              ...(occurrence.appearance === undefined ? {} : { appearance: occurrence.appearance }),
              clipboardText: occurrence.clipboardText,
              ...(occurrence.invalid === true ? { invalid: true } : {}),
            })),
          }
        }
        const writeDraft = (shell, snapshot) => {
          try {
            if (typeof shell?.setDraft === 'function') {
              shell.setDraft(snapshot)
              return true
            }
            if (typeof shell?.actions?.setDraft === 'function') {
              shell.actions.setDraft(snapshot)
              return true
            }
          } catch {
            // A frozen or disposed editor leaves the draft untouched.
          }
          return false
        }
        const withoutOwnChips = snapshot => {
          const ours = snapshot.references.filter(reference => reference.source === NS).sort((a, b) => a.offset - b.offset)
          if (ours.length === 0) return snapshot
          let text = snapshot.text
          for (const reference of [...ours].reverse()) {
            text = text.slice(0, reference.offset) + text.slice(reference.offset + reference.length)
          }
          const shift = offset => {
            let removed = 0
            for (const reference of ours) if (reference.offset + reference.length <= offset) removed += reference.length
            return offset - removed
          }
          const references = snapshot.references
            .filter(reference => reference.source !== NS)
            .map(reference => ({ ...reference, offset: shift(reference.offset) }))
          const quotes = (snapshot.quotes ?? []).map(quote => ({ ...quote, offset: shift(quote.offset) }))
          return { ...snapshot, text, references, ...(quotes.length > 0 ? { quotes } : {}) }
        }
        const insertPinnedReply = sessionId => {
          const entry = store.getSnapshot()[sessionId]
          const sessions = service('sessions')
          const input = service('conversation')?.input
          const scoped = sessions?.scope?.(sessionId)
          const shell = input?.shell?.(sessionId) ?? (scoped ? input?.for?.(scoped) : null)
          if (!entry) {
            shell?.notify?.('info', t('noPinned'))
            return
          }
          if (!shell) return
          const content = entryContent(entry)
          const firstLine = content.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? ''
          const summary = {
            label: t('quoteLabel'),
            title: t('quoteTitle'),
            body: firstLine.length > 120 ? firstLine.slice(0, 120) + '…' : firstLine,
          }
          if (!shell.insertQuote(content, summary)) shell.notify('error', t('quoteFailed'))
          else shell.focus?.()
        }
        const toggleChip = sessionId => {
          try {
            const sessions = service('sessions')
            const input = service('conversation')?.input
            if (!sessions || !input) return
            const actx = sessions.scope?.(sessionId)
            const shell = input.shell?.(sessionId) ?? (actx ? input.for?.(actx) : null)
            if (!actx || !shell) return
            const snapshot = draftSnapshotOf(shell)
            if (!snapshot) return
            if (snapshot.references.some(reference => reference.source === NS)) {
              if (!writeDraft(shell, withoutOwnChips(snapshot))) shell.notify?.('error', t('chipFailed'))
              return
            }
            if (!store.getSnapshot()[sessionId]) return
            const span = shell.actions?.captureInsertion?.()
            if (!span) return
            const reference = {
              source: NS,
              ref: JSON.stringify({ sessionId, messageId: store.getSnapshot()[sessionId]?.messageId ?? '' }),
              label: t('chipLabel'),
              clipboardText: t('chipClipboard'),
            }
            if (actx.bail(actx, 'slash/input-insert-reference', { reference, span }) !== true) {
              shell.notify?.('error', t('chipFailed'))
            }
          } catch {
            // Keep the composer usable if the host input API is unavailable.
          }
        }
        ctx.inject(['commandUi'], scope => {
          scope.effect(() => scope.commandUi.register({
            name: 'floating',
            label: () => t('commandLabel'),
            description: () => t('commandDescription'),
            available: () => true,
            ui: { kind: 'action', run: session => insertPinnedReply(session.sessionId) },
          }), 'floating-reply: /floating command')
        })
        ctx.inject(['inputTriggers'], scope => scope.effect(() => scope.inputTriggers.registerSource({
          trigger: '@',
          name: NS,
          order: 30,
          showGroupTitle: false,
          candidates: async () => [],
          onPick: () => undefined,
          codec: {
            clipboardText: () => t('chipClipboard'),
            serialize: async (ref, signal) => {
              if (signal?.aborted) throw signal.reason ?? new DOMException('aborted', 'AbortError')
              try {
                const parsed = JSON.parse(ref)
                const sessionId = parsed?.sessionId
                const entry = floatingReply.entry(sessionId)
                const text = floatingReply.get(sessionId)
                if (!sessionId || !entry || !text) return t('chipMissing')
                const args = JSON.stringify({ sessionId })
                const lines = [
                  '> **' + t('chipReferenceTitle') + '**',
                  '> ' + t('chipTool') + '：`floating_reply_get`',
                  '> ' + t('chipArgs') + '：`' + args + '`',
                  '> ' + t('chipSession') + '：`' + sessionId + '`',
                ]
                if (parsed?.messageId || entry.messageId) {
                  lines.push('> ' + t('chipMessage') + '：`' + (parsed?.messageId || entry.messageId) + '`')
                }
                lines.push('> ' + t('chipHint'))
                return lines.join('\n')
              } catch {
                return t('chipMissing')
              }
            },
          },
          openReference: () => false,
        }), 'floating-reply: composer chip source'))
        const togglePin = (sessionId, messageId, text) => {
          const current = store.getSnapshot()
          const next = { ...current }
          if (current[sessionId]?.messageId === messageId) delete next[sessionId]
          else next[sessionId] = { messageId, text }
          store.set(next)
        }
        const toggleQuestionPin = (sessionId, messageId, question, answer) => {
          const current = store.getSnapshot()
          const next = { ...current }
          if (current[sessionId]?.messageId === messageId && typeof current[sessionId]?.question === 'string') {
            delete next[sessionId]
          } else {
            next[sessionId] = { messageId, question, text: answer }
          }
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
        ctx.slots.inject('conversation.chat.user-actions', () => ctx.slots.register({
          name: 'conversation.chat.user-actions',
          id: 'floating-reply.question',
          order: 5,
          locale: NS,
          inject: sessionId => ({
            hooks: { pinned: store },
            toggleQuestionPin: (messageId, question, answer) => toggleQuestionPin(sessionId, messageId, question, answer),
          }),
        }, QuestionPinAction))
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
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'floating-reply.chip-toggle',
          order: 310,
          locale: NS,
          inject: sessionId => ({
            hooks: { pinned: store },
            toggleChip: () => toggleChip(sessionId),
          }),
        }, FloatingReplyToggle))
      },
    }
  },
})
