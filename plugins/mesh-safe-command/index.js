/**
 * Host half of dsh-mesh-safe-command.
 *
 * Wires: Store → State/Library/Bindings/Drafts → MessageId → Gates →
 * QuickReplyExecutor → transport ops + agent tools → client service.
 *
 * Deps that need DSH/mesh internals beyond the narrow extension points are
 * injectable (config.seams) so the plugin runs and is testable without them;
 * defaults log to an internal outbox rather than fake success.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Store, makeKeychainKeyProvider, defaultDataDir } from './src/store.js'
import { StateStore, defaultState } from './src/state.js'
import { Library } from './src/library.js'
import { Bindings } from './src/bindings.js'
import { Drafts } from './src/drafts.js'
import { MessageIdRegistry } from './src/messageid.js'
import { recordAudit, readAudit } from './src/audit.js'
import { runGates } from './src/gates.js'
import { QuickReplyExecutor } from './src/quick-reply.js'
import { consumeInvoke, noteSuccess, checkOffCommandCap } from './src/throttle.js'
import { selectAdapter } from './src/transport/index.js'
import { REMOTE_TOOL, listRemoteCommands, sendRemoteCommand } from './src/remote-call.js'
import { registerRoutes } from './src/routes.js'
import { OP, ERR, KIND, isFunctional, codedError, toWireError } from './src/protocol.js'

export const name = 'mesh-safe-command'
export const inject = []

const here = path.dirname(fileURLToPath(import.meta.url))
function readVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8')).version ?? '0.0.0' } catch { return '0.0.0' }
}

export function apply(ctx, config = {}) {
  const log = ctx.logger ?? console
  const dataDir = config.dataDir || defaultDataDir()
  const store = new Store({
    dataDir,
    log,
    keyProvider: config.keyProvider ?? makeKeychainKeyProvider(),
    encryptAtRest: config.encryptAtRest !== false,
  })
  const state = new StateStore(store)
  const library = new Library(store)
  const bindings = new Bindings(store)
  const drafts = new Drafts(store)
  const messageIds = new MessageIdRegistry({ ttlMs: state.get().policy.messageIdTtlMs })
  let transport = selectAdapter(ctx)

  const outbox = []
  const seams = config.seams ?? {}
  // Real admission seam (05 §6): a remote `response` command must land in the
  // target Session as a user message and start a turn — not sit in an outbox.
  // The session controller may be mounted after this row, so it is adopted by
  // injection and resolved at call time.
  let promptSession = null
  // Admission is caller-cancellable: SessionController.prompt(request, signal)
  // reads the signal synchronously (signal.throwIfAborted()) before admitting.
  // Passing only the request made the first live remote invoke fail with
  // "Cannot read properties of undefined (reading 'throwIfAborted')". This is
  // not a request timeout: the controllers are aborted only when this plugin
  // unloads.
  const admissions = new Set()
  // A remote command enters the target Session as an ordinary user message. The
  // Host records no caller for in-process prompts (`principal` is written only
  // for a non-owner Remote caller), so the durable transcript cannot tell a
  // remote delivery from the owner typing the same words — the first live
  // invoke was mistaken for a human instruction for exactly that reason. The
  // body therefore carries a single-line provenance marker naming the sending
  // device; the command text still never crosses the wire, and the marker is
  // built from the mesh identity only (sanitized, capped, no body).
  const ORIGIN_LABEL_MAX = 48
  const originLabel = (value) => String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')   // no newlines or control chars: one line only
    .replace(/[[\]]/g, ' ')                   // the marker itself cannot be forged closed
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, ORIGIN_LABEL_MAX)
  const remoteMarker = origin => `[远端指令 · ${originLabel(origin?.peerName) || originLabel(origin?.peerDeviceId) || 'unknown peer'}]`
  const submitToSession = async (sessionId, text, origin) => {
    const prompt = promptSession
    if (typeof prompt !== 'function') {
      throw codedError(ERR.NOT_ALLOWED, 'session prompt seam unavailable')
    }
    const admission = new AbortController()
    admissions.add(admission)
    const requestId = randomUUID()
    try {
      await prompt({
        requestId,
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: `${remoteMarker(origin)}\n${text}` }],
      }, admission.signal)
    } finally {
      admissions.delete(admission)
    }
    outbox.push({ sessionId, text, at: Date.now() })
    // The transcript echoes this id as `source.rpcId`; returning it lets the
    // audit row link a durable user message back to the peer that caused it.
    return { requestId }
  }
  const executor = new QuickReplyExecutor({
    submit: seams.submit ?? ((sessionId, text, origin) => {
      log.info?.(`mesh-safe-command: submit ${sessionId}`)
      return submitToSession(sessionId, text, origin)
    }),
    setLock: (sessionId, lock) => state.mutate(s => { s.locks[sessionId] = lock }),
    revokeTrust: seams.revokeTrust ?? ((accountid, deviceid) => {
      const accountMesh = ctx.get?.('accountMesh')
      if (accountMesh?.revokeTrust) return accountMesh.revokeTrust(deviceid)
      log.warn?.(`mesh-safe-command: revokeTrust unavailable (no accountMesh seam) ${accountid}/${deviceid}`)
    }),
  })

  library.ensureSeeds()

  // Adopt the Session prompt entry point whenever it appears, regardless of row
  // order; a missing controller makes remote `response` invokes fail honestly
  // instead of reporting an outbox write as success.
  ctx.inject?.(['sessionController'], child => {
    child.effect?.(() => {
      const controller = child.get?.('sessionController')
      promptSession = typeof controller?.prompt === 'function' ? controller.prompt.bind(controller) : null
      return () => {
        promptSession = null
        for (const admission of admissions) admission.abort()
        admissions.clear()
      }
    }, 'mesh-safe-command: session prompt seam')
  })


  // ---- owner-plane service (client UI); never exposes raw text to agent tools ----
  // Universe for the enable <-> selection rules: TEXT commands only. Functional
  // commands (off-command-for-a-while / mesh-grant-no-credit) stay in the
  // library and keep working, but they never count as a selectable member and
  // never gate the switch (A3/rev10).
  const isSelectable = r => r.hasTextOutput === true && r.command === 'response'
  const allTextIds = () => library.list().filter(r => isSelectable(r) && !r.deleted).map(r => r.id)
  /**
   * Strip ids that are not live TEXT commands from a binding's selections (plus
   * that session's own quick replies). Legacy stores may still carry the
   * functional seed, and a selection larger than the universe would make the
   * "all selected" rule impossible to fire.
   */
  const sanitiseBinding = b => {
    if (!b) return b
    const live = new Set([...allTextIds(), ...(b.quickReplies ?? []).map(q => qrNorm(q).id)])
    return { ...b, sessionSelected: (b.sessionSelected ?? []).filter(id => live.has(id)) }
  }
  // Session universe for the enable <-> selection closed loop (04 §3.3.1):
  // global text commands PLUS that session's quick replies, so newly added
  // quick replies join both the select-all and clear-all follow.
  const sessionIds = sessionId => {
    const qr = (bindings.get(sessionId)?.quickReplies ?? []).map(qrNorm).map(q => q.id)
    return [...new Set([...allTextIds(), ...qr])]
  }
  const qrNorm = q => (q && typeof q === 'object' ? { id: q.id ?? 'qr_' + String(q.title ?? '').slice(0, 6), title: q.title ?? '', content: q.content ?? '' } : { id: 'qr_' + String(q).slice(0, 6), title: String(q).slice(0, 20), content: String(q) })
  const effSessionEnabled = (binding, st) => (binding?.sessionEnabledFollowsGlobal === false
    ? binding.sessionEnabled === true
    : st.enabled === true)
  const qrTextOf = (sessionId, id) => {
    const b = bindings.get(sessionId)
    const q = (b?.quickReplies ?? []).map(qrNorm).find(q => q.id === id)
    return q?.content ?? null
  }
  const saveBindingImpl = (sessionId, patch) => {
      const next = { ...patch }
      const cur = bindings.get(sessionId) ?? {}
      // The session universe (global text commands + THIS session's quick
      // replies) is recomputed from the patched value, never from the stale
      // one. Adding or deleting a quick reply therefore redefines "all" and
      // re-evaluates the switch<->selection rules exactly once, atomically.
      const nextQuickReplies = next.quickReplies !== undefined
        ? next.quickReplies.map(qrNorm)
        : (cur.quickReplies ?? []).map(qrNorm)
      const universe = [...new Set([...allTextIds(), ...nextQuickReplies.map(q => q.id)])]
      const total = universe.length
      const pruned = (ids) => [...new Set(ids)].filter(id => universe.includes(id))

      if (next.sessionSelected !== undefined) {
        next.sessionSelected = pruned(next.sessionSelected)
      }
      // A deleted entry disappears from the selection too, so the remaining set
      // is re-judged against the new total.
      if (next.quickReplies !== undefined) {
        next.sessionSelected = pruned(next.sessionSelected ?? cur.sessionSelected ?? [])
      }
      if (next.sessionSelected !== undefined) {
        if (next.sessionSelected.length === 0) next.sessionEnabled = false
        else if (total > 0 && next.sessionSelected.length === total) next.sessionEnabled = true
      } else if (next.sessionEnabled !== undefined) {
        const curSel = pruned(cur.sessionSelected ?? [])
        if (next.sessionEnabled === true && curSel.length === 0) next.sessionSelected = universe
        else if (next.sessionEnabled === false && total > 0 && curSel.length === total) next.sessionSelected = []
      }
      // Follow system: newly added quick replies default-select when the
      // session is effectively enabled; the merged set then re-judges the two
      // "full" rules once more.
      if (next.quickReplies !== undefined) {
        const oldIds = new Set((cur.quickReplies ?? []).map(qrNorm).map(q => q.id))
        const newIds = nextQuickReplies.map(q => q.id).filter(id => !oldIds.has(id))
        const enabled = effSessionEnabled({ ...cur, ...next, sessionEnabledFollowsGlobal: next.sessionEnabledFollowsGlobal ?? cur.sessionEnabledFollowsGlobal }, state.get())
        if (newIds.length && enabled === true) {
          const merged = [...new Set([...(next.sessionSelected ?? pruned(cur.sessionSelected ?? [])), ...newIds])]
          next.sessionSelected = merged
          if (total > 0 && merged.length === total) next.sessionEnabled = true
        }
      }
      return bindings.set(sessionId, next)
    }

  /**
   * A brand-new text command follows every session's switch: sessions that are
   * effectively enabled select it immediately (and re-evaluate the two "full"
   * rules), disabled sessions are left alone.
   */
  const adoptNewCommand = record => {
    if (!(record.hasTextOutput === true && record.command === 'response')) return
    const live = new Set(allTextIds())
    for (const b of bindings.all()) {
      if (effSessionEnabled(b, state.get()) !== true) continue
      const next = [...new Set([...(b.sessionSelected ?? []), record.id])].filter(id => live.has(id) || (b.quickReplies ?? []).map(qrNorm).some(q => q.id === id))
      saveBindingImpl(b.sessionId, { sessionSelected: next })
    }
  }

  const service = {
    version: readVersion(),
    state: () => {
      const s = state.get()
      const live = new Set(allTextIds())
      // Functional commands (off-command / untrust) never take part in enabling.
      return { ...s, remoteSelected: (s.remoteSelected ?? []).filter(id => live.has(id)) }
    },
    setEnabled(enabled) {
      const next = state.mutate(s => {
        s.enabled = enabled === true
        s.enabledAt = enabled ? new Date().toISOString() : s.enabledAt
        // Atomic forward follow (04 §2.1.1): ON+empty selects all; OFF+full clears.
        const ids = allTextIds()
        if (s.enabled && (s.remoteSelected ?? []).length === 0) s.remoteSelected = [...ids]
        else if (!s.enabled && ids.length > 0 && (s.remoteSelected ?? []).length === ids.length) s.remoteSelected = []
      })
      recordAudit(store, { outcome: 'ok', op: 'local/enable', gate: null })
      return next
    },
    setRemoteSelected(ids) {
      return state.mutate(s => {
        const live = new Set(allTextIds())
        s.remoteSelected = [...new Set(ids)].filter(id => live.has(id))
        // Atomic reverse follow: empty open set disables; full open set enables.
        const total = allTextIds().length
        if (s.remoteSelected.length === 0) s.enabled = false
        else if (total > 0 && s.remoteSelected.length === total) s.enabled = true
      })
    },
    policy: () => state.get().policy,
    savePolicy(patch) { return state.mutate(s => { s.policy = { ...s.policy, ...patch } }) },
    library: (opts) => library.list(opts),
    saveCommand(input) {
      const record = library.save(input)
      if (!input.id) {
        // Follow system: a newly added command default-selects when global is
        // enabled, and every enabled session selects it as well.
        if (record.hasTextOutput === true && record.command === 'response' && state.get().enabled === true) {
          state.mutate(st => { st.remoteSelected = [...new Set([...(st.remoteSelected ?? []), record.id])] })
        }
        adoptNewCommand(record)
      }
      return record
    },
    deleteCommand: (id) => {
      const record = library.softDelete(id)
      // A deleted command leaves every open set, so the counts stay consistent
      // and the follow rules re-evaluate against the new total.
      state.mutate(s => {
        s.remoteSelected = (s.remoteSelected ?? []).filter(x => x !== id)
        const total = allTextIds().length
        if (s.remoteSelected.length === 0) s.enabled = false
        else if (total > 0 && s.remoteSelected.length === total) s.enabled = true
      })
      for (const b of bindings.all()) {
        if (!(b.sessionSelected ?? []).includes(id)) continue
        bindings.set(b.sessionId, { sessionSelected: (b.sessionSelected ?? []).filter(x => x !== id) })
      }
      return record
    },
    bindings: () => bindings.all().map(b => sanitiseBinding(b)),
    binding: (sessionId) => {
      const b = bindings.get(sessionId)
      return b ? sanitiseBinding({ ...b, sessionEnabledEffective: effSessionEnabled(b, state.get()) }) : null
    },
    ensureFirstBind: (sessionId) => {
      const binding = bindings.ensureFirstBind(sessionId, { globalEnabled: state.get().enabled, globalSelected: state.get().remoteSelected })
      // Rebinding a session takes its own drafts back from the global area.
      drafts.rebindToSession(sessionId)
      return binding
    },
    saveBinding: (sessionId, patch) => saveBindingImpl(sessionId, patch),
    deleteBinding: (sessionId) => {
      const binding = bindings.delete(sessionId)
      // Unbind moves every editable card of the session into the global draft
      // area as a complete copy (title + content), losing the binding only.
      if (binding) drafts.orphanFromSession(sessionId, (binding.quickReplies ?? []).map(q => qrNorm(q)))
      return binding
    },
    drafts: (opts) => drafts.list(opts),
    saveDraft: (input) => {
      const kind = input.kind === 'command' ? 'command' : 'quick-reply'
      // Functional commands are fixed labels: they never enter the draft area.
      if (kind === 'command' && input.sourceId) {
        const record = library.get(input.sourceId)
        if (record && record.command !== 'response') return null
      }
      // Blank cards are never stored: the save degrades to a delete.
      return drafts.save({ ...input, kind })
    },
    deleteDraft: (id) => drafts.softDelete(id),
    deleteDraftByKey: (key) => drafts.deleteByKey(key),
    draftsForSession: (sessionId) => drafts.listForSession(sessionId),
    bindDraft: (draftId, sessionId) => drafts.bind(draftId, sessionId),
    applyDraft: (draftId) => {
      const draft = drafts.get(draftId)
      if (!draft) return null
      if (draft.kind === 'command') {
        // A command draft becomes a real library command, then leaves the area.
        const record = library.save({ title: draft.title, text: draft.text, command: 'response', hasTextOutput: true })
        // Same default-selection rule as a fresh command: enabled -> selected.
        if (state.get().enabled === true) {
          state.mutate(st => { st.remoteSelected = [...new Set([...(st.remoteSelected ?? []), record.id])] })
        }
        adoptNewCommand(record)
        drafts.markApplied(draftId)
        return draft
      }
      const sessionId = draft.boundSessionId
      // An unbound quick-reply draft has no session to land in: keep it as a draft.
      if (!sessionId) return null
      const binding = bindings.ensureFirstBind(sessionId, { globalEnabled: state.get().enabled, globalSelected: state.get().remoteSelected })
      const quickReplies = [...(binding.quickReplies ?? []).map(qrNorm), { id: 'qr_' + Math.random().toString(36).slice(2, 8), title: draft.title, content: draft.text }]
      // Route through saveBinding so the switch <-> selection rules re-run: an
      // applied card joins the selection when the session is enabled.
      saveBindingImpl(sessionId, { quickReplies })
      drafts.markApplied(draftId)
      return draft
    },
    audit: (opts) => readAudit(store, opts),
    sessionMenu(sessionId) {
      const binding = bindings.get(sessionId)
      const st0 = state.get()
      const enabled = binding ? effSessionEnabled(binding, st0) : st0.enabled === true
      const openSet = binding ? bindings.openSet(binding) : state.get().remoteSelected
      const items = library.list().filter(r => r.hasTextOutput && !r.deleted && openSet.includes(r.id))
      return { enabled, items: items.map(r => ({ id: r.id, title: r.title })), quickReplies: (binding?.quickReplies ?? []).map(qrNorm) }
    },
  }
  ctx.provide?.('meshSafeCommand', service)
  registerRoutes(ctx, service, log)

  // ---- remote ops (registered on the mesh transport) ----
  const peerOf = (entry) => ({
    deviceId: entry?.peer?.deviceId ?? entry?.deviceId ?? 'local',
    name: entry?.peer?.name ?? entry?.peer?.displayName ?? null,
    trusted: true,
    accountDomain: entry?.peer?.accountDomain ?? null,
  })

  function handleSessionList(params, entry) {
    const peer = peerOf(entry)
    const st = state.get()
    const binding = bindings.get(params.sessionId)
    const verdict = runGates({ state: st, binding, command: null, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: Date.now(), sessionId: params.sessionId })
    if (!verdict.ok) { recordAudit(store, { outcome: 'denied', code: verdict.code, gate: verdict.gate, op: OP.SESSION_LIST, peerDeviceId: peer.deviceId, sessionId: params.sessionId }); return { ok: false, err: { code: verdict.code, message: verdict.gate } } }
    const openSet = binding ? bindings.openSet(binding) : st.remoteSelected
    const items = library.list().filter(r => r.hasTextOutput && !r.deleted && openSet.includes(r.id))
    const qrItems = (binding?.quickReplies ?? []).map(qrNorm).filter(q => openSet.includes(q.id))
    const issued = [
      ...items.map(r => ({ ...messageIds.issue({ subject: r.id, kind: KIND.RESPONSE, ttlMs: st.policy.messageIdTtlMs }), command: KIND.RESPONSE, title: r.title })),
      ...qrItems.map(q => ({ ...messageIds.issue({ subject: q.id, kind: KIND.RESPONSE, ttlMs: st.policy.messageIdTtlMs }), command: KIND.RESPONSE, title: q.title })),
    ]
    recordAudit(store, { outcome: 'ok', op: OP.SESSION_LIST, peerDeviceId: peer.deviceId, sessionId: params.sessionId })
    // Security invariant: the wire never carries command text. Quick replies are
    // named by title only; their content stays on this host and is resolved from
    // the one-time id at invoke time, so a caller can only guess the body.
    const quickReplyMeta = (binding?.quickReplies ?? []).map(qrNorm).map(q => ({ id: q.id, title: q.title }))
    return { ok: true, result: { issuedAt: new Date().toISOString(), items: issued, quickReplies: quickReplyMeta } }
  }

  async function handleSessionInvoke(params, entry) {
    const peer = peerOf(entry)
    const st = state.get()
    const binding = bindings.get(params.sessionId)
    let check
    if (params.command === KIND.RESPONSE) {
      check = messageIds.validate(params.messageid, KIND.RESPONSE)
    } else if (params.messageid) {
      // functional kind but a code was supplied: it must not be a response code
      check = messageIds.validate(params.messageid, params.command)
    } else {
      check = { ok: true } // functional kinds carry no messageid; gated by allowKinds + own gates
    }
    if (!check.ok) { recordAudit(store, { outcome: 'denied', code: ERR.WRONG_PARAMETERS, gate: 'code', op: OP.SESSION_INVOKE, peerDeviceId: peer.deviceId, messageId: params.messageid, sessionId: params.sessionId }); return { ok: false, err: { code: ERR.WRONG_PARAMETERS, message: check.reason } } }
    // Functional kinds carry no messageid/subject; command stays null and the
    // gates skip command-based checks (deny/open-set guard on command).
    const command = check.entry ? library.get(check.entry.subject) : null
    if (check.entry && (!command || command.deleted)) return { ok: false, err: { code: ERR.NOT_ALLOWED, message: 'command deleted' } }
    const verdict = runGates({ state: st, binding, command, kind: params.command, peer, messageId: check, now: Date.now(), sessionId: params.sessionId, accountid: params.accountid, offCommandHistory: st.offHistory?.[peer.deviceId] ?? [] })
    if (!verdict.ok) { recordAudit(store, { outcome: 'denied', code: verdict.code, gate: verdict.gate, op: OP.SESSION_INVOKE, peerDeviceId: peer.deviceId, commandId: command?.id ?? null, messageId: params.messageid, sessionId: params.sessionId }); return { ok: false, err: { code: verdict.code, message: verdict.gate } } }
    const throttle = consumeInvoke(st, peer.deviceId)
    if (!throttle.ok) { state.save(st); recordAudit(store, { outcome: 'denied', code: ERR.FREQUENT, gate: 'throttle', op: OP.SESSION_INVOKE, peerDeviceId: peer.deviceId }); return { ok: false, err: { code: ERR.FREQUENT, message: 'throttled' } } }
    let delivery = null
    try {
      if (params.command === KIND.RESPONSE) {
        const text = command?.text ?? qrTextOf(params.sessionId, check.entry?.subject)
        if (text == null) return { ok: false, err: { code: ERR.NOT_ALLOWED, message: 'subject not found' } }
        delivery = await executor.sendResponse({
          sessionId: params.sessionId,
          text,
          origin: { peerDeviceId: peer.deviceId, peerName: peer.name, commandId: command?.id ?? null },
        })
      } else if (params.command === KIND.OFF_COMMAND) {
        const cap = checkOffCommandCap(st, peer.deviceId, Date.now(), st.offHistory?.[peer.deviceId] ?? [])
        if (!cap.ok) { recordAudit(store, { outcome: 'denied', code: ERR.SAFE_STRATEGY, gate: 'offcap', op: OP.SESSION_INVOKE, peerDeviceId: peer.deviceId }); return { ok: false, err: { code: ERR.SAFE_STRATEGY, message: 'off-command cap' } } }
        executor.lockSession({ sessionId: params.sessionId, maxMs: st.offCommandMaxMs, byDevice: peer.deviceId })
        state.mutate(next => { next.offHistory = next.offHistory ?? {}; (next.offHistory[peer.deviceId] ??= []).push(Date.now()) })
      } else if (params.command === KIND.UNTRUST) {
        void executor.untrust({ accountid: params.accountid, deviceid: params.deviceid })
      }
      messageIds.consume(params.messageid)
      noteSuccess(state.get(), peer.deviceId)
      state.save(state.get())
      recordAudit(store, { outcome: 'ok', op: OP.SESSION_INVOKE, peerDeviceId: peer.deviceId, commandId: command?.id ?? null, messageId: params.messageid, sessionId: params.sessionId, requestId: delivery?.requestId ?? null })
      // No commandId and no text on the wire: the caller learns what was sent
      // only by reading the target Session afterwards.
      return { ok: true, result: { sent: params.command === KIND.RESPONSE, sessionId: params.sessionId } }
    } catch (error) {
      recordAudit(store, { outcome: 'error', code: error.code, op: OP.SESSION_INVOKE, peerDeviceId: peer.deviceId, commandId: command?.id ?? null })
      return { ok: false, err: toWireError(error) }
    }
  }

  function handleCommandList(params, entry) {
    const peer = peerOf(entry)
    const st = state.get()
    const verdict = runGates({ state: st, binding: null, command: null, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: Date.now() })
    if (!verdict.ok) { recordAudit(store, { outcome: 'denied', code: verdict.code, gate: verdict.gate, op: OP.COMMAND_LIST, peerDeviceId: peer.deviceId }); return { ok: false, err: { code: verdict.code, message: verdict.gate } } }
    const items = library.list().filter(r => r.hasTextOutput && !r.deleted && (st.remoteSelected ?? []).includes(r.id))
    const issued = items.map(r => ({ ...messageIds.issue({ subject: r.id, kind: KIND.RESPONSE, ttlMs: st.policy.messageIdTtlMs }), command: KIND.RESPONSE, title: r.title }))
    recordAudit(store, { outcome: 'ok', op: OP.COMMAND_LIST, peerDeviceId: peer.deviceId })
    return { ok: true, result: { issuedAt: new Date().toISOString(), items: issued } }
  }

  const ops = {
    [OP.HELLO]: () => ({ plugin: 'dsh-mesh-safe-command', version: readVersion(), caps: ['messageid', 'throttle', 'audit-local'] }),
    [OP.COMMAND_LIST]: handleCommandList,
    [OP.SESSION_LIST]: handleSessionList,
    [OP.SESSION_INVOKE]: handleSessionInvoke,
  }

  // The mesh row may be mounted after this one (row order is not guaranteed), so
  // a one-shot selectAdapter() at apply time legitimately returns the Null
  // adapter. Adopt the account-mesh seam through injection instead: whenever it
  // appears, its ops are mounted and it becomes the outbound transport.
  let opsMountedOn = null
  function mountTransportOps(adapter) {
    if (!adapter || opsMountedOn === adapter) return () => {}
    // A second adapter for the same mesh must not double-register its ops.
    if (opsMountedOn && opsMountedOn.name === adapter.name && adapter.name !== 'null') return () => {}
    opsMountedOn = adapter
    const disposers = []
    for (const [op, handler] of Object.entries(ops)) {
      const dispose = adapter.registerOps(op, handler)
      if (typeof dispose === 'function') disposers.push(dispose)
    }
    return () => {
      for (const dispose of disposers) dispose()
      if (opsMountedOn === adapter) opsMountedOn = null
    }
  }

  ctx.effect?.(() => mountTransportOps(transport), 'mesh-safe-command: mesh ops')
  ctx.inject?.(['accountMesh'], child => {
    child.effect?.(() => {
      transport = selectAdapter(child)
      return mountTransportOps(transport)
    }, 'mesh-safe-command: account-mesh transport')
  })

  // ---- agent-plane tools (functional commands + local query); never return raw confidential text ----
  // Tool definitions follow the Host contract (`parameters` is the JSON Schema,
  // `output` describes the rendered result); the earlier bare `properties`
  // shape was not a valid definition, so the registry never published them.
  const toolOutput = {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
  }
  ctx.inject?.(['tools'], child => {
    child.effect?.(() => {
      const tools = child.get?.('tools')
      tools?.register?.({
        name: 'mesh_safe_command_off',
        description: 'Temporarily lock a local session against remote invocation (off-command-for-a-while).',
        parameters: {
          type: 'object',
          properties: { sessionId: { type: 'string', description: 'Local session id to lock.' } },
          required: ['sessionId'],
          additionalProperties: false,
        },
        output: toolOutput,
        execute: async (args) => {
          const st = state.get()
          const verdict = runGates({ state: st, binding: bindings.get(args.sessionId), command: library.list().find(r => r.command === KIND.OFF_COMMAND), kind: KIND.OFF_COMMAND, peer: { deviceId: 'local', trusted: true }, messageId: { ok: true }, now: Date.now(), sessionId: args.sessionId })
          if (!verdict.ok) return { ok: false, code: verdict.code }
          executor.lockSession({ sessionId: args.sessionId, maxMs: st.offCommandMaxMs, byDevice: 'local' })
          recordAudit(store, { outcome: 'ok', op: 'local/off', sessionId: args.sessionId })
          return { ok: true, until: st.locks?.[args.sessionId]?.until ?? null }
        },
      })
      tools?.register?.({
        name: 'mesh_safe_command_untrust',
        description: 'Remotely break a device trust chain on this node (mesh-grant-no-credit).',
        parameters: {
          type: 'object',
          properties: { accountid: { type: 'string' }, deviceid: { type: 'string' } },
          required: ['accountid', 'deviceid'],
          additionalProperties: false,
        },
        output: toolOutput,
        execute: async (args) => {
          const st = state.get()
          const verdict = runGates({ state: st, binding: null, command: library.list().find(r => r.command === KIND.UNTRUST), kind: KIND.UNTRUST, peer: { deviceId: 'local', trusted: true }, messageId: { ok: true }, now: Date.now(), accountid: args.accountid })
          if (!verdict.ok) return { ok: false, code: verdict.code }
          await executor.untrust(args)
          recordAudit(store, { outcome: 'ok', op: 'local/untrust' })
          return { ok: true }
        },
      })
      // Caller side (06). Registered unconditionally because the account-mesh
      // seam may mount after this row; the live adapter is resolved per call.
      // Without an outbound transport the call reports peer-offline (08).
      tools?.register?.({
        name: REMOTE_TOOL,
        description: 'Send one of a trusted account-mesh peer\'s preset commands. Two explicit steps: action "list" leases the peer\'s current command titles with their one-time messageid; action "send" spends exactly one messageid you chose from that list. The decider picks the id — this tool never matches titles or sends text. The peer never returns command bodies: titles are hints only, so the actual text can only be confirmed by reading the target session afterwards. A send with a stale or reused id is refused by the peer, so list again instead.',
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['list', 'send'], description: '"list" first; "send" with the messageid of the entry you chose.' },
            peer: { type: 'string', description: 'Peer device id or name as shown by mesh_peers.' },
            sessionId: { type: 'string', description: 'Target session on the peer; required for "send", optional for "list".' },
            messageid: { type: 'string', description: 'The one-time id of the chosen command, copied verbatim from a previous "list".' },
          },
          required: ['action', 'peer'],
          additionalProperties: false,
        },
        output: toolOutput,
        execute: async (args) => {
          const live = transport?.name === 'account-mesh' ? transport : selectAdapter(ctx)
          const request = { transport: live, peer: args.peer, sessionId: args.sessionId, messageid: args.messageid }
          return args.action === 'send' ? sendRemoteCommand(request) : listRemoteCommands(request)
        },
      })
    }, 'mesh-safe-command: agent tools')
  })

  return { service, transport, outbox, store, state, library, bindings, drafts, messageIds, executor }
}
