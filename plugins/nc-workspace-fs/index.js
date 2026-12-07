/**
 * Host half of the DSH Night Cruising workspace filesystem bridge.
 *
 * The sidebar directory tree needs to list a directory including its files,
 * create a subdirectory, and remove a subdirectory. DSH exposes none of those
 * to the browser: `directoryPicker.list` returns child directories only,
 * `workspaceFiles.list` demands a Session-derived scope confined to a
 * Workspace root, and `ctx.fs` is a Host-internal service. This plugin adds
 * the three verbs as loopback-only same-origin routes so the official packages
 * stay unmodified.
 *
 * The row has no Config export: every option is optional and read with a
 * default at activation, so a partial profile override never breaks the row.
 * See cordis.patch.yml.
 */
import fs from 'node:fs'
import { registerRoutes } from './src/routes.js'

export const name = 'nc-workspace-fs'
export const inject = []

/**
 * Plugin version, read from this package's own manifest so a health probe never
 * drifts from what was actually installed. No new dependency.
 */
const PACKAGE_VERSION = (() => {
  try {
    const manifest = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
    return typeof manifest.version === 'string' ? manifest.version : null
  } catch {
    return null
  }
})()

export const version = PACKAGE_VERSION

/**
 * Activate the filesystem bridge.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 * @param {object} [config] - optional row config.
 */
export function apply(ctx, config = {}) {
  ctx.inject(['webServer'], (child) => {
    child.effect(() => registerRoutes(child, config, child.logger, PACKAGE_VERSION), 'nc-workspace-fs: bridge routes')
  })
}