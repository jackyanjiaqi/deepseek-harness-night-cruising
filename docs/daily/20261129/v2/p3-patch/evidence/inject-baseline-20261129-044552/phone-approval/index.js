/**
 * Host half of dsh-phone-approval.
 *
 * Observes every Host `approval/request` waterfall dispatch (root listener,
 * prepended so it runs before the api-remotes forwarder), records it in an
 * in-memory relay, and hands it to the paired phone over a plugin-owned HTTP
 * listener. The observer ALWAYS delegates with `next()`: when no phone is
 * paired the desktop flow is byte-for-byte unchanged, and the observer never
 * answers the waterfall itself.
 *
 * The paired phone's decision travels back through the browser client half
 * (`client.js`), which calls the real `PendingApproval.answer()` — the same
 * settle path a desktop click uses. See README.md for the flow.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLog } from './src/log.js'
import { PairingStore } from './src/pairing.js'
import { Relay } from './src/relay.js'
import { registerBridgeRoutes } from './src/bridge-routes.js'
import { startPhoneServer } from './src/phone-server.js'

export const name = 'phone-approval'
export const inject = []

const here = path.dirname(fileURLToPath(import.meta.url))
const version = readVersion()

function readVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8')).version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} [config]
 */
export function apply(ctx, config = {}) {
  if (config.enabled === false) {
    ctx.logger?.info?.('[phone-approval] disabled by config')
    return
  }
  const dataDir = config.dataDir || path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'phone-approval')
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const log = createLog({ dir: dataDir, logger: ctx.logger })
  const relay = new Relay({ log })
  const pairing = new PairingStore({ dir: dataDir, log, pairCode: config.pairCode })
  log.info(`starting dsh-phone-approval ${version} (data=${dataDir})`)

  // Phone channel: plugin-owned listener. Disabled when no LAN/Tailscale address
  // exists; it never binds a wildcard address and never reuses the host webServer.
  const phone = startPhoneServer({ relay, pairing, config, log, version })
  const phoneInfo = () => ({ listen: phone.address?.() ?? null, disabled: phone.disabled === true, reason: phone.reason })
  ctx.effect(() => {
    if (phone.disabled !== true) {
      phone.start().then(started => {
        if (started.disabled === true) log.warn(`phone channel unavailable: ${started.reason ?? 'unknown'}`)
      })
    }
    return () => { void phone.close() }
  }, 'phone-approval: phone channel')

  // Browser bridge on the host's own webServer (same-origin, existing trust).
  ctx.inject(['webServer'], child => {
    child.effect(() => registerBridgeRoutes(child, { relay, pairing, phoneInfo, version, log }), 'phone-approval: bridge routes')
  })

  // The observer: prepend so it runs before the api-remotes forwarder, record the
  // request, then delegate immediately. `next()`'s promise settles with whatever
  // the desktop/browser answered; `finally` withdraws the phone notification.
  // No outcome is ever produced here, and there is no timer or automatic answer.
  ctx.effect(() => ctx.on('approval/request', (req, next) => {
    let handle = null
    try { handle = relay.observe(req) } catch (error) {
      log.warn(`relay observe failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    let downstream
    try {
      downstream = next()
    } catch (error) {
      relay.settle(handle, 'downstream-throw')
      throw error
    }
    return Promise.resolve(downstream).finally(() => relay.settle(handle, 'downstream-settled'))
  }, { prepend: true }), 'phone-approval: approval observer')
}
