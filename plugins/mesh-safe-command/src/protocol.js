/**
 * Wire protocol for dsh-mesh-safe-command (06).
 *
 * Ops ride the mesh's authenticated link (account-mesh `Mesh.call`/`serve`,
 * phone-subaccount-mesh registerCommand). Frames follow the mesh rpc
 * convention: {id, op, params} / {id, ok:true, result} / {id, ok:false, err}.
 */

export const OP = Object.freeze({
  HELLO: 'safe-command/hello',
  COMMAND_LIST: 'safe-command/command/list',
  SESSION_LIST: 'safe-command/session/list',
  SESSION_INVOKE: 'safe-command/session/invoke',
  // safe-command/audit/recent was DELETED (rev20): no remote read of the
  // invocation audit; troubleshooting stays local.
})

export const ERR = Object.freeze({
  WRONG_PARAMETERS: 'wrong parameters',
  UNKNOWN_METHOD: 'unknown method',
  NOT_ALLOWED: 'not allowed',
  FREQUENT: 'frequently invoke remote method',
  SAFE_STRATEGY: 'against invoking safe-strategy',
  INTERNAL: 'internal',
})

/** Mesh-layer codes passed through unchanged. */
export const MESH_PASSTHROUGH = Object.freeze(['not-verified', 'not-paired', 'peer-offline', 'peer-unknown'])

export const KIND = Object.freeze({
  RESPONSE: 'response',
  OFF_COMMAND: 'off-command-for-a-while',
  UNTRUST: 'mesh-grant-no-credit',
})

/** Functional kinds carry no text output and are not in the open set (rev19). */
export const FUNCTIONAL_KINDS = Object.freeze([KIND.OFF_COMMAND, KIND.UNTRUST])

export function isFunctional(kind) { return FUNCTIONAL_KINDS.includes(kind) }

export function wireError(code, message) { return { code, message: message ?? '' } }

export function toWireError(error) {
  if (error && typeof error.code === 'string') return wireError(error.code, error.message ?? String(error))
  return wireError(ERR.INTERNAL, error instanceof Error ? error.message : String(error))
}

export function codedError(code, message) {
  const error = new Error(message ?? code)
  error.code = code
  return error
}