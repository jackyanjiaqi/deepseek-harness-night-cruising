/**
 * Caller (initiating) side of the remote-command protocol (06).
 *
 * Until now the plugin was only the **served** host: it registered the four
 * `safe-command/*` ops and answered them, while the initiating peer lived
 * outside this Host (the phone app). This module closes the missing half: a
 * trusted account-mesh peer can now be driven from an agent tool, using the
 * exact wire sequence §6 defines —
 *
 *   hello (probe caps) → list (lease a one-time messageid) → invoke (with it)
 *
 * The module is transport-agnostic: it needs only `call(peer, op, params)`,
 * which account-mesh resolves with the peer handler's return value and rejects
 * with a coded error on link/verification failures. Every policy gate stays on
 * the target host; the caller never bypasses or re-implements them.
 */
import { OP, KIND } from './protocol.js'

/** Agent tool name registered by index.js when an account-mesh peer link exists. */
export const REMOTE_TOOL = 'mesh_safe_command_remote'

const MAX_CANDIDATES = 8

function noTransport() {
  return {
    ok: false,
    stage: 'transport',
    code: 'peer-offline',
    message: 'this host has no outbound mesh transport (account-mesh is not mounted)',
  }
}

function transportFailure(stage, error) {
  return {
    ok: false,
    stage,
    code: error?.code ?? 'peer-offline',
    message: error?.message ?? String(error ?? 'transport failed'),
  }
}

/** The peer plugin must advertise messageid support, or strict mode refuses (06). */
async function probePeer(transport, peer) {
  let hello
  try {
    hello = await transport.call(peer, OP.HELLO, {})
  } catch (error) {
    const failure = transportFailure('hello', error)
    // An unknown op on the peer means it has no dsh-mesh-safe-command mounted.
    if (failure.code === 'bad-request') {
      return { ok: false, stage: 'hello', code: 'unknown method', message: `peer does not serve ${OP.HELLO}` }
    }
    return failure
  }
  if (!hello || hello.plugin !== 'dsh-mesh-safe-command') {
    return { ok: false, stage: 'hello', code: 'unknown method', message: 'peer does not serve dsh-mesh-safe-command' }
  }
  const caps = Array.isArray(hello.caps) ? hello.caps : []
  if (!caps.includes('messageid')) {
    return { ok: false, stage: 'hello', code: 'not-allowed', message: 'peer plugin lacks the messageid capability' }
  }
  return { ok: true, version: hello.version ?? null }
}

/**
 * Lease the peer's current open set: `session/list` for a bound session,
 * `command/list` for the global set. Denials arrive as `{ok:false, err}` from
 * the target gates; they are surfaced verbatim, never retried.
 */
async function fetchRemoteItems({ transport, peer, sessionId }) {
  const probe = await probePeer(transport, peer)
  if (!probe.ok) return probe
  let resp
  try {
    resp = sessionId
      ? await transport.call(peer, OP.SESSION_LIST, { sessionId })
      : await transport.call(peer, OP.COMMAND_LIST, {})
  } catch (error) {
    return transportFailure('list', error)
  }
  if (resp?.ok !== true) {
    return {
      ok: false,
      stage: 'list',
      code: resp?.err?.code ?? 'not allowed',
      message: resp?.err?.message ?? 'denied by the peer',
    }
  }
  return { ok: true, items: Array.isArray(resp.result?.items) ? resp.result.items : [] }
}

/**
 * Pick one issued item by exact title (falling back to a unique substring) or
 * by 1-based list position. Duplicates are refused rather than guessed.
 */
export function pickRemoteItem(items, { title, index } = {}) {
  const list = (Array.isArray(items) ? items : []).filter(it => it && typeof it.messageid === 'string')
  if (index != null) {
    const n = Number(index)
    if (!Number.isInteger(n) || n < 1 || n > list.length) {
      return { ok: false, code: 'no-match', message: `index ${index} is outside 1..${list.length}`, candidates: list.map(it => it.title ?? '') }
    }
    return { ok: true, item: list[n - 1] }
  }
  const wanted = String(title ?? '').trim()
  if (!wanted) return { ok: false, code: 'wrong parameters', message: 'title or index is required to choose a remote command' }
  const exact = list.filter(it => String(it.title ?? '').trim() === wanted)
  const hits = exact.length ? exact : list.filter(it => String(it.title ?? '').includes(wanted))
  if (hits.length === 1) return { ok: true, item: hits[0] }
  if (hits.length === 0) {
    return {
      ok: false,
      code: 'no-match',
      message: `no remote command titled "${wanted}"`,
      candidates: list.slice(0, MAX_CANDIDATES).map(it => it.title ?? ''),
    }
  }
  return {
    ok: false,
    code: 'ambiguous',
    message: `"${wanted}" matches ${hits.length} remote commands`,
    candidates: hits.slice(0, MAX_CANDIDATES).map(it => it.title ?? ''),
  }
}

/** Query-only mode: lease and list what the peer currently allows. */
export async function listRemoteCommands({ transport, peer, sessionId, log = console } = {}) {
  if (typeof peer !== 'string' || !peer.trim()) {
    return { ok: false, stage: 'request', code: 'wrong parameters', message: 'peer is required' }
  }
  if (!transport?.call) return noTransport()
  const fetched = await fetchRemoteItems({ transport, peer, sessionId })
  if (!fetched.ok) return fetched
  return {
    ok: true,
    stage: 'list',
    peer,
    sessionId: sessionId ?? null,
    items: fetched.items.map(it => ({
      title: it.title ?? '',
      command: it.command ?? null,
      expiresAt: it.expiresAt ?? null,
    })),
  }
}

/**
 * Invoke mode: lease a code and spend it on exactly one `response` command.
 * The messageid is single-use on the peer, so a failed invoke is retried by
 * leasing again (a fresh list), never by replaying the same code.
 */
export async function invokeRemoteCommand({ transport, peer, sessionId, title, index, log = console } = {}) {
  if (typeof peer !== 'string' || !peer.trim()) {
    return { ok: false, stage: 'request', code: 'wrong parameters', message: 'peer is required' }
  }
  if (typeof sessionId !== 'string' || !sessionId.trim()) {
    return { ok: false, stage: 'request', code: 'wrong parameters', message: 'sessionId is required to invoke a remote command' }
  }
  if (index == null && (typeof title !== 'string' || !title.trim())) {
    return { ok: false, stage: 'request', code: 'wrong parameters', message: 'title or index is required to choose a remote command' }
  }
  if (!transport?.call) return noTransport()
  const fetched = await fetchRemoteItems({ transport, peer, sessionId })
  if (!fetched.ok) return fetched
  const picked = pickRemoteItem(fetched.items, { title, index })
  if (!picked.ok) return { ...picked, stage: 'list' }
  const item = picked.item
  let resp
  try {
    resp = await transport.call(peer, OP.SESSION_INVOKE, {
      sessionId,
      command: KIND.RESPONSE,
      messageid: item.messageid,
    })
  } catch (error) {
    return transportFailure('invoke', error)
  }
  if (resp?.ok !== true) {
    return {
      ok: false,
      stage: 'invoke',
      code: resp?.err?.code ?? 'not allowed',
      message: resp?.err?.message ?? 'denied by the peer',
    }
  }
  return {
    ok: true,
    stage: 'invoke',
    peer,
    sessionId,
    title: item.title ?? title ?? null,
    sent: resp.result?.sent === true,
    commandId: resp.result?.commandId ?? null,
  }
}
