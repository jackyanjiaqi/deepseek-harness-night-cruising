/**
 * Caller (initiating) side of the remote-command protocol (06).
 *
 * Two explicit steps, matching the design: the decider (the user, through the
 * agent) chooses WHICH command to send, and the sender only transports that
 * choice. The wire is therefore:
 *
 *   list  → lease one-time `messageid`s for the peer's current open set
 *   send  → spend exactly one chosen `messageid`
 *
 * The caller never sends text and never re-derives the choice: `list` exposes
 * the target-issued id next to the title, the agent picks the id that matches
 * what the user asked for, and `send` forwards only that id. The target host
 * resolves the id to its own stored command and admits that command's text, so
 * the id — not a title, not a body — is the whole authority of the call.
 */
import { OP, KIND } from './protocol.js'

/** Agent tool name registered by index.js when an account-mesh peer link exists. */
export const REMOTE_TOOL = 'mesh_safe_command_remote'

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

function requireString(value, name) {
  if (typeof value !== 'string' || !value.trim()) {
    return { ok: false, stage: 'request', code: 'wrong parameters', message: `${name} is required` }
  }
  return null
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
 * `command/list` for the global set. Each entry carries the target-issued
 * one-time id next to its title; denials arrive as `{ok:false, err}` and are
 * surfaced verbatim, never retried.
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

/** Query only: hand the agent the peer's command titles with their one-time ids. */
export async function listRemoteCommands({ transport, peer, sessionId } = {}) {
  const missingPeer = requireString(peer, 'peer')
  if (missingPeer) return missingPeer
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
      messageid: it.messageid,
      expiresAt: it.expiresAt ?? null,
    })),
  }
}

/**
 * Invoke exactly the command whose one-time id the decider chose. There is no
 * title or body parameter on purpose: this step must not re-interpret the
 * choice. A stale/used/unknown id is refused by the target (`wrong parameters`)
 * and the caller re-lists instead of replaying it.
 */
export async function sendRemoteCommand({ transport, peer, sessionId, messageid } = {}) {
  const missing = requireString(peer, 'peer') ?? requireString(sessionId, 'sessionId') ?? requireString(messageid, 'messageid')
  if (missing) return missing
  if (!transport?.call) return noTransport()
  const probe = await probePeer(transport, peer)
  if (!probe.ok) return probe
  let resp
  try {
    resp = await transport.call(peer, OP.SESSION_INVOKE, {
      sessionId,
      command: KIND.RESPONSE,
      messageid,
    })
  } catch (error) {
    return transportFailure('send', error)
  }
  if (resp?.ok !== true) {
    return {
      ok: false,
      stage: 'send',
      code: resp?.err?.code ?? 'not allowed',
      message: resp?.err?.message ?? 'denied by the peer',
    }
  }
  return {
    ok: true,
    stage: 'send',
    peer,
    sessionId,
    messageid,
    sent: resp.result?.sent === true,
    commandId: resp.result?.commandId ?? null,
  }
}
