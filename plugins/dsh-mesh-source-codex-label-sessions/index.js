/**
 * Host half of dsh-mesh-source-codex-label-sessions.
 *
 * Registers one read-only Codex session source on account-mesh and/or
 * phone-subaccount-mesh when those sibling plugins are mounted.
 */
import { createCodexSessionSource } from './src/codex-source.js'

export const name = 'mesh-source-codex-label-sessions'
export const inject = []

export function apply(ctx, config = {}) {
  const source = createCodexSessionSource({ codexHome: config.codexHome, log: ctx.logger })
  const registerAccountMesh = () => {
    const service = ctx.get('accountMesh')
    return typeof service?.registerSessionSource === 'function' ? service.registerSessionSource(source) : () => {}
  }
  const registerPhone = () => {
    const service = ctx.get('subaccountSessionSources')
    return typeof service?.register === 'function' ? service.register(source) : () => {}
  }
  ctx.inject(['accountMesh'], child => {
    child.effect(registerAccountMesh, 'codex-source: account-mesh')
  })
  ctx.inject(['subaccountSessionSources'], child => {
    child.effect(registerPhone, 'codex-source: phone-subaccount-mesh')
  })
  ctx.effect(() => () => source.dispose(), 'codex-source: cache')
}
