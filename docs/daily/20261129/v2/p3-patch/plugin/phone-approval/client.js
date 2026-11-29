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
    const BASE = '/phone-approval/api'
    const POLL_MS = 1500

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
      inject: ['slots'],
      apply(ctx) {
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
