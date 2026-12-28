import { spawn } from 'node:child_process'
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRunner } from '../src/runner.js'

export function fakeCodex(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'fake-codex-bin-'))
  const target = path.join(dir, 'fake-codex.mjs')
  copyFileSync(fileURLToPath(new URL('./fixtures/fake-codex.mjs', import.meta.url)), target)
  chmodSync(target, 0o755)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return target
}

export function createFakeSubprocess(executable) {
  const spawns = []
  return {
    spawns,
    async resolveExecutable(name) {
      if (name === 'codex') return executable
      throw Object.assign(new Error('not found'), { code: 'ENOENT' })
    },
    spawn(spec) {
      spawns.push(spec)
      const env = { ...process.env, ...(spec.env ?? {}) }
      const child = spawn(spec.argv[0], spec.argv.slice(1), { cwd: spec.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
      const done = new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('close', (exitCode, signal) => resolve({ exitCode, signal }))
      })
      return {
        stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, done,
        terminate() { if (!child.killed) child.kill('SIGTERM') },
      }
    },
  }
}

export function fakeRemote({ models = [], token = 'bridge-secret-token', baseURL = 'http://127.0.0.1:4321/v1', providerId = 'dsh_omlx' } = {}) {
  const calls = []
  return {
    calls,
    models: () => models,
    async bridge() { calls.push('bridge'); return { baseURL, token, providerId, models } },
  }
}

export function setup(t, { remote = null, config = {} } = {}) {
  const codex = fakeCodex(t)
  const subprocess = createFakeSubprocess(codex)
  const dataDir = mkdtempSync(path.join(tmpdir(), 'codex-data-'))
  const codexHome = mkdtempSync(path.join(tmpdir(), 'codex-home-'))
  t.after(() => {
    rmSync(dataDir, { recursive: true, force: true })
    rmSync(codexHome, { recursive: true, force: true })
  })
  const stateFile = path.join(codexHome, 'fake-state.ndjson')
  const modeFile = path.join(codexHome, 'fake-mode')
  const ctx = { subprocess, logger: { debug() {}, warn() {}, info() {} } }
  const runner = createRunner({ ctx, dataDir, config: { codexHome, ...config }, getRemote: () => remote, emit() {} })
  const state = () => readFileSync(stateFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  const setMode = mode => { if (mode === null) rmSync(modeFile, { force: true }); else writeFileSync(modeFile, mode) }
  return { ctx, subprocess, runner, dataDir, codexHome, codex, stateFile, state, setMode, remote }
}
