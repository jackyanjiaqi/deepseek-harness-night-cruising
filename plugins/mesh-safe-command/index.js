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
  const transport = selectAdapter(ctx)

  const outbox = []
  const seams = config.seams ?? {}
  const executor = new QuickReplyExecutor({
    submit: seams.submit ?? ((sessionId, text) => { outbox.push({ sessionId, text, at: Date.now() }); log.info?.(`mesh-safe-command: submit(outbox) ${sessionId}`) }),
    setLock: (sessionId, lock) => state.mutate(s => { s.locks[sessionId] = lock }),
    revokeTrust: seams.revokeTrust ?? ((accountid, deviceid) => {
      const accountMesh = ctx.get?.('accountMesh')
      if (accountMesh?.revokeTrust) return accountMesh.revokeTrust(deviceid)
      log.warn?.(`mesh-safe-command: revokeTrust unavailable (no accountMesh seam) ${accountid}/${deviceid}`)
    }),
  })

  library.ensureSeeds()

  // ---- owner-plane service (client UI); never exposes raw text to agent tools ----
  const service = {
    version: readVersion(),
    state: () => state.get(),
    setEnabled(enabled) {
      const next = state.mutate(s => { s.enabled = enabled === true; s.enabledAt = enabled ? new Date().toISOString() : s.enabledAt })
      recordAudit(store, { outcome: 'ok', op: 'local/enable', gate: null })
      return next
    },
    setRemoteSelected(ids) { return state.mutate(s => { s.remoteSelected = [...new Set(ids)] }) },
    policy: () => state.get().policy,
    savePolicy(patch) { return state.mutate(s => { s.policy = { ...s.policy, ...patch } }) },
    library: (opts) => library.list(opts),
    saveCommand: (input) => library.save(input),
    deleteCommand: (id) => library.softDelete(id),
    bindings: () => bindings.all(),
    binding: (sessionId) => bindings.get(sessionId),
    ensureFirstBind: (sessionId) => bindings.ensureFirstBind(sessionId, { globalEnabled: state.get().enabled, globalSelected: state.get().remoteSelected }),
    saveBinding: (sessionId, patch) => bindings.set(sessionId, patch),
    deleteBinding: (sessionId) => {
      const binding = bindings.delete(sessionId)
      if (binding) drafts.orphanFromSession(sessionId, binding.quickReplies)
      return binding
    },
    drafts: (opts) => drafts.list(opts),
    draftsForSession: (sessionId) => drafts.listForSession(sessionId),
    saveDraft: (input) => drafts.save(input),
    deleteDraft: (id) => drafts.softDelete(id),
    bindDraft: (draftId, sessionId) => drafts.bind(draftId, sessionId),
    applyDraft: (draftId) => {
      const draft = drafts.get(draftId)
      if (!draft) return null
      const binding = bindings.ensureFirstBind(draft.boundSessionId, { globalEnabled: state.get().enabled, globalSelected: state.get().remoteSelected })
      bindings.set(draft.boundSessionId, { quickReplies: [...(binding.quickReplies ?? []), draft.text] })
      drafts.markApplied(draftId)
      return draft
    },
    audit: (opts) => readAudit(store, opts),
    sessionMenu(sessionId) {
      const binding = bindings.get(sessionId)
      const enabled = binding ? bindings.remoteEnabled(binding) : state.get().enabled === true
      const openSet = binding ? bindings.openSet(binding) : state.get().remoteSelected
      const items = library.list().filter(r => r.hasTextOutput && !r.deleted && openSet.includes(r.id))
      return { enabled, items: items.map(r => ({ id: r.id, title: r.title })), quickReplies: binding?.quickReplies ?? [] }
    },
  }
  ctx.provide?.('meshSafeCommand', service)
  registerRoutes(ctx, service, log)

  // ---- remote ops (registered on the mesh transport) ----
  const peerOf = (entry) => ({ deviceId: entry?.peer?.deviceId ?? entry?.deviceId ?? 'local', trusted: true, accountDomain: entry?.peer?.accountDomain ?? null })

  function handleSessionList(params, entry) {
    const peer = peerOf(entry)
    const st = state.get()
    const binding = bindings.get(params.sessionId)
    const verdict = runGates({ state: st, binding, command: null, kind: KIND.RESPONSE, peer, messageId: { ok: true }, now: Date.now(), sessionId: params.sessionId })
    if (!verdict.ok) { recordAudit(store, { outcome: 'denied', code: verdict.code, gate: verdict.gate, op: OP.SESSION_LIST, peerDeviceId: peer.deviceId, sessionId: params.sessionId }); return { ok: false, err: { code: verdict.code, message: verdict.gate } } }
    const openSet = binding ? bindings.openSet(binding) : st.remoteSelected
    const items = library.list().filter(r => r.hasTextOutput && !r.deleted && openSet.includes(r.id))
    const issued = items.map(r => ({ ...messageIds.issue({ subject: r.id, kind: KIND.RESPONSE, ttlMs: st.policy.messageIdTtlMs }), command: KIND.RESPONSE, title: r.title }))
    recordAudit(store, { outcome: 'ok', op: OP.SESSION_LIST, peerDeviceId: peer.deviceId, sessionId: params.sessionId })
    return { ok: true, result: { issuedAt: new Date().toISOString(), items: issued, quickReplies: binding?.quickReplies ?? [] } }
  }

  function handleSessionInvoke(params, entry) {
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
    try {
      if (params.command === KIND.RESPONSE) {
        void executor.sendResponse({ sessionId: params.sessionId, text: command.text })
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
      recordAudit(store, { outcome: 'ok', op: OP.SESSION_INVOKE, peerDeviceId: peer.deviceId, commandId: command?.id ?? null, messageId: params.messageid, sessionId: params.sessionId })
      return { ok: true, result: { sent: params.command === KIND.RESPONSE, commandId: command?.id ?? null, sessionId: params.sessionId } }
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
  for (const [op, handler] of Object.entries(ops)) {
    ctx.effect?.(() => transport.registerOps(op, handler), `mesh-safe-command: op ${op}`)
  }

  // ---- agent-plane tools (functional commands + local query); never return raw confidential text ----
  ctx.inject?.(['tools'], child => {
    child.effect?.(() => {
      const tools = child.get?.('tools')
      tools?.register?.({
        name: 'mesh_safe_command_off',
        description: 'Temporarily lock a local session against remote invocation (off-command-for-a-while).',
        properties: { sessionId: { type: 'string' } },
        required: ['sessionId'],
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
        properties: { accountid: { type: 'string' }, deviceid: { type: 'string' } },
        required: ['accountid', 'deviceid'],
        execute: async (args) => {
          const st = state.get()
          const verdict = runGates({ state: st, binding: null, command: library.list().find(r => r.command === KIND.UNTRUST), kind: KIND.UNTRUST, peer: { deviceId: 'local', trusted: true }, messageId: { ok: true }, now: Date.now(), accountid: args.accountid })
          if (!verdict.ok) return { ok: false, code: verdict.code }
          await executor.untrust(args)
          recordAudit(store, { outcome: 'ok', op: 'local/untrust' })
          return { ok: true }
        },
      })
    }, 'mesh-safe-command: agent tools')
  })

  return { service, transport, outbox, store, state, library, bindings, drafts, messageIds, executor }
}