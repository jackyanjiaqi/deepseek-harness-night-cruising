import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { discoverCodexCandidates } from '../src/candidates.js'
import { setup } from './helpers.js'

const posix = process.platform !== 'win32'

function executable(file) {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, '#!/bin/sh\nexit 0\n')
  chmodSync(file, 0o755)
  return file
}

test('discovers VS Code extension, Codex client, plugin dependency and standalone binaries', { skip: !posix }, t => {
  const root = mkdtempSync(path.join(tmpdir(), 'codex-discovery-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = path.join(root, 'home')
  const pluginRoot = path.join(root, 'plugin')
  const applications = path.join(root, 'Applications')
  const vscode = executable(path.join(home, '.vscode', 'extensions', 'openai.chatgpt-26.1218.51550-darwin-arm64', 'bin', 'macos-aarch64', 'codex'))
  const app = executable(path.join(applications, 'Codex.app', 'Contents', 'Resources', 'codex'))
  const dependency = executable(path.join(pluginRoot, 'node_modules', '@openai', 'codex-darwin-arm64', 'vendor', 'aarch64-apple-darwin', 'bin', 'codex'))
  const standalone = executable(path.join(home, '.local', 'bin', 'codex'))
  const wrongPlatform = executable(path.join(home, '.vscode', 'extensions', 'openai.chatgpt-26.1218.51550-win32-x64', 'bin', 'windows-x64', 'codex.exe'))
  mkdirSync(path.join(pluginRoot, 'node_modules', '@openai', 'codex-darwin-arm64'), { recursive: true })
  writeFileSync(path.join(pluginRoot, 'node_modules', '@openai', 'codex-darwin-arm64', 'package.json'), '{"name":"@openai/codex-darwin-arm64","version":"0.180.0-alpha.5.1"}')
  writeFileSync(path.join(pluginRoot, 'package.json'), '{"name":"dsh-codex-cli","version":"0.1.0"}')
  const found = discoverCodexCandidates({
    home, platform: 'darwin', arch: 'arm64', env: {},
    applications: [path.join(applications, 'Codex.app')], pluginRoot,
  })
  const canonical = file => { try { return realpathSync(file) } catch { return file } }
  const sources = Object.fromEntries(found.map(candidate => [canonical(candidate.path), candidate.source]))
  assert.equal(sources[canonical(vscode)], 'vscode')
  assert.equal(sources[canonical(app)], 'codex-app')
  assert.equal(sources[canonical(dependency)], 'node-modules')
  assert.equal(sources[canonical(standalone)], 'standalone')
  assert.equal(sources[canonical(wrongPlatform)], undefined, 'wrong-platform extension is skipped')
  assert.equal(new Set(found.map(candidate => candidate.path)).size, found.length, 'deduplicated')
})

test('manual CLI selection persists and takes precedence over automatic discovery', async t => {
  const { runner, codex } = setup(t)
  const candidates = await runner.candidates({ refresh: true })
  assert.ok(candidates.some(candidate => candidate.path === codex && candidate.source === 'path' && candidate.supported))
  assert.equal(runner.selection(), null)
  await runner.selectCodex(codex)
  assert.equal(runner.selection(), codex)
  assert.equal(await runner.resolveCodex(), codex)
  await runner.selectCodex(null)
  assert.equal(runner.selection(), null)
  assert.equal(await runner.resolveCodex(), codex)
})
