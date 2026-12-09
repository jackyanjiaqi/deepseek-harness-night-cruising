/**
 * Local action executors (05 §2/§6). The ONLY remote-triggered mutations:
 *  - response: fill-and-send (remote invoke auto-sends; local selection does NOT)
 *  - off-command-for-a-while: write a temporary RemoteLock on a session
 *  - mesh-grant-no-credit: persistently revoke a device's trust chain
 * None of them touch the mesh read-only whitelist; they are this plugin's own
 * registered ops / tools.
 */
import { codedError, ERR } from './protocol.js'

export class QuickReplyExecutor {
  /**
   * @param deps {{submit: (sessionId, text, origin)=>Promise<unknown>,
   *               setLock: (sessionId, lock)=>void,
   *               revokeTrust: (accountid, deviceid)=>Promise<void>}}
   */
  constructor(deps) { this.deps = deps }

  /**
   * Admit one remote command as a user message.
   * @param request - target Session, the resolved local body, and the caller
   *   identity used for the provenance marker plus audit linkage.
   * @returns whatever the submit seam reports (the request id when it has one).
   */
  async sendResponse({ sessionId, text, origin }) {
    if (!sessionId) throw codedError(ERR.WRONG_PARAMETERS, 'sessionId required')
    if (typeof text !== 'string' || !text) throw codedError(ERR.WRONG_PARAMETERS, 'text required')
    return this.deps.submit(sessionId, text, origin)
  }

  lockSession({ sessionId, maxMs, byDevice, now = Date.now() }) {
    if (!sessionId) throw codedError(ERR.WRONG_PARAMETERS, 'sessionId required')
    const lock = { sessionId, until: now + maxMs, byDevice, at: now }
    this.deps.setLock(sessionId, lock)
    return lock
  }

  async untrust({ accountid, deviceid }) {
    if (!accountid || !deviceid) throw codedError(ERR.WRONG_PARAMETERS, 'accountid and deviceid required')
    await this.deps.revokeTrust(accountid, deviceid)
  }
}
