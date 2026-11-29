/**
 * Host half of dsh-phone-approval — an independent plugin: it does NOT import
 * or depend on the account-mesh data plane (the rc.6 account-mesh-family rename
 * was rolled back by user decision in rc.7).
 *
 * The default dataDir (`$DSH_HOME/phone-approval`) and every HTTP route
 * (/pa/v1/*, /phone-approval/api/*) are intentionally unchanged.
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
import { AcceptanceInjection, acceptanceGate } from './src/acceptance.js'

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
  // Test-only approval injection, OFF by default and double-gated: profile
  // config alone can never enable it because the launch env is required too.
  const injectionGate = acceptanceGate(config, process.env)
  const acceptance = new AcceptanceInjection({ relay, log, enabled: injectionGate.enabled })
  if (injectionGate.configRequested && !injectionGate.enabled) log.warn(`acceptance injection refused: ${injectionGate.reason}`)
  if (injectionGate.enabled) log.warn('ACCEPTANCE TEST MODE: synthetic approval injection is enabled (test-only; no dsh session approval audit is written)')
  ctx.effect(() => () => acceptance.dispose(), 'phone-approval: acceptance injection')
  log.info(`starting dsh-phone-approval ${version} (data=${dataDir}${injectionGate.enabled ? ', acceptance-injection=on' : ''})`)

  // Phone channel: plugin-owned listener. Disabled when no LAN/Tailscale address
  // exists; it never binds a wildcard address and never reuses the host webServer.
  const phone = startPhoneServer({ relay, pairing, config, log, version })
  // `listen` stays the primary dial address (bridge/client compatibility);
  // `listens` carries every bound LAN/Tailscale listener so the panel can show
  // both dial options when the phone changes networks.
  const phoneInfo = () => ({
    listen: phone.address?.() ?? null,
    listens: (typeof phone.addresses === 'function' ? phone.addresses() : []).map(entry => ({ ...entry })),
    disabled: phone.disabled === true,
    reason: phone.reason,
  })
  ctx.effect(() => {
    if (phone.disabled !== true) {
      phone.start().then(started => {
        if (started.disabled === true) log.warn(`phone channel unavailable: ${started.reason ?? 'unknown'}`)
        else {
          const listens = typeof phone.addresses === 'function' ? phone.addresses() : []
          if (listens.length > 0) log.info(`phone channel dial addresses: ${listens.map(entry => `http://${entry.host}:${String(entry.port)}`).join(', ')}`)
        }
      })
    }
    return () => { void phone.close() }
  }, 'phone-approval: phone channel')

  // Browser bridge on the host's own webServer (same-origin, existing trust).
  ctx.inject(['webServer'], child => {
    child.effect(() => registerBridgeRoutes(child, {
      relay, pairing, phoneInfo, version, log, acceptance,
      // Revoking a device closes its parked /pa/v1/wait immediately.
      onRevoked: deviceId => phone.cancelWaiters?.(deviceId),
    }), 'phone-approval: bridge routes')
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
