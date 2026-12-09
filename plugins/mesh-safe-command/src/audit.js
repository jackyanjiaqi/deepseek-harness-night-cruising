/**
 * Invocation audit (案底). Append-only, never rewritten; only ids / hashes /
 * masks — never raw config or draft text (10 §8 D3/D5).
 */
import crypto from 'node:crypto'

export function maskAccount(accountTag) {
  if (!accountTag) return null
  return crypto.createHash('sha256').update(String(accountTag)).digest('hex').slice(0, 16)
}

export function maskMessageId(messageid) {
  if (!messageid) return null
  return String(messageid).slice(0, 8)
}

/**
 * Append one audit entry. `outcome` ∈ ok|denied|error; `gate` names the gate
 * that rejected (10 §3/§6). Redaction happens here so callers cannot leak.
 */
export function recordAudit(store, entry) {
  const row = {
    at: new Date().toISOString(),
    outcome: entry.outcome ?? 'ok',
    code: entry.code ?? null,
    gate: entry.gate ?? null,
    peerDeviceId: entry.peerDeviceId ?? null,
    peerName: entry.peerName ?? null,
    peerAccount: maskAccount(entry.peerAccount),
    op: entry.op ?? null,
    commandId: entry.commandId ?? null,
    messageId: maskMessageId(entry.messageId ?? entry.messageid),
    sessionId: entry.sessionId ?? null,
    // The durable `user/message` echoes this id as `source.rpcId`, so the row
    // joins a transcript message back to its sending peer. A random request id
    // is an identifier, not content; it is kept whole on purpose.
    requestId: entry.requestId ?? null,
    elapsedMs: entry.elapsedMs ?? null,
  }
  store.appendAudit(row)
  return row
}

export function readAudit(store, opts) {
  return store.readAudit(opts)
}
