/**
 * The Night Cruising footer route: authenticated JSON read/write over the
 * real node:http request and response types, with the persisted file as the
 * observable side effect and the published timeout value as the runtime one.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureTimeouts, settingNumber, timeoutSetting } from '@deepseek-ai/dsh-timeout'
import {
  handleNightTimeoutsRequest,
  NIGHT_TIMEOUT_DEFAULTS,
  nightTimeoutSettingsPath,
  readNightTimeouts,
} from '../src/night-timeouts.ts'

let root: string | undefined
let server: Server | undefined
let port: number | undefined

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-night-timeouts-'))
  vi.stubEnv('DSH_HOME', root)
  server = createServer((req, res) => {
    void handleNightTimeoutsRequest(req, res, () => ({ peer: {} }))
  })
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  port = typeof address === 'object' && address !== null ? address.port : undefined
})

afterEach(async () => {
  configureTimeouts({})
  vi.unstubAllEnvs()
  if (server !== undefined) await new Promise<void>((resolve) => { server!.close(() => { resolve() }) })
  server = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

/** Send one request to the test listener. */
async function request(method: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  if (port === undefined) throw new Error('test listener did not bind')
  const response = await fetch(`http://127.0.0.1:${String(port)}/night-cruising/timeouts`, {
    method,
    ...body === undefined ? {} : {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  })
  const text = await response.text()
  let json: unknown = text
  try { json = JSON.parse(text) } catch { /* plain-text refusals keep their text */ }
  return { status: response.status, json }
}

/** Read one value from a JSON result without an unsafe cast at the assertion. */
function valueOf(json: unknown, key: string): unknown {
  if (typeof json !== 'object' || json === null || !('values' in json)) return undefined
  const values = (json as { values?: Record<string, unknown> }).values
  return values?.[key]
}

describe('night timeout settings route', () => {
  it('serves the catalog with defaults before any save', async () => {
    const { status, json } = await request('GET')
    expect(status).toBe(200)
    expect(valueOf(json, 'wait.job.default')).toBe(30_000)
    expect(valueOf(json, 'tool.bash')).toBe(120_000)
    expect(valueOf(json, 'guard.repeat.window')).toBe(24)
    expect(valueOf(json, 'job.status.afterMs')).toBe(300_000)
    expect(Array.isArray((json as { groups?: unknown }).groups)).toBe(true)
  })

  it('persists a value and publishes it to the timeout library', async () => {
    const { status, json } = await request('PUT', { values: { 'wait.job.default': 45_000, 'tool.bash': 120_000 } })
    expect(status).toBe(200)
    expect(valueOf(json, 'wait.job.default')).toBe(45_000)
    expect(timeoutSetting('wait.job.default', 30_000)).toBe(45_000)
    expect(timeoutSetting('tool.bash', 0)).toBe(120_000)
    const stored = JSON.parse(await readFile(nightTimeoutSettingsPath(), 'utf8')) as { values?: Record<string, number> }
    expect(stored.values?.['wait.job.default']).toBe(45_000)
    expect(await readNightTimeouts()).toMatchObject({ 'wait.job.default': 45_000 })
  })

  it('accepts an unchanged policy row while saving an editable one', async () => {
    const { status, json } = await request('PUT', { values: { 'tool.call': 120_000, 'llm.request': 0 } })
    expect(status).toBe(200)
    expect(valueOf(json, 'tool.call')).toBe(120_000)
    expect(await readNightTimeouts()).toMatchObject({ 'tool.call': 120_000 })
  })

  it('rejects an out-of-range value and leaves the file at its defaults', async () => {
    const before = await request('PUT', { values: { 'wait.job.default': 10 } })
    expect(before.status).toBe(400)
    expect(await readNightTimeouts()).toMatchObject({ 'wait.job.default': NIGHT_TIMEOUT_DEFAULTS['wait.job.default'] })
  })

  it('persists count settings and publishes them through settingNumber', async () => {
    const { status } = await request('PUT', { values: { 'guard.repeat.window': 16, 'guard.repeat.windowThreshold': 8 } })
    expect(status).toBe(200)
    expect(settingNumber('guard.repeat.window', 24)).toBe(16)
    expect(settingNumber('guard.repeat.windowThreshold', 8)).toBe(8)
    expect(await readNightTimeouts()).toMatchObject({ 'guard.repeat.window': 16 })
  })

  it('rejects a window threshold larger than the window', async () => {
    const { status } = await request('PUT', { values: { 'guard.repeat.window': 8, 'guard.repeat.windowThreshold': 9 } })
    expect(status).toBe(400)
  })

  it('applies the Bash default to a saved v1 profile without rewriting its signature policy', async () => {
    const path = nightTimeoutSettingsPath()
    const legacy = JSON.stringify({ version: 1, values: { 'guard.repeat.block': 0, 'guard.repeat.blockAfter': 40 } })
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, legacy)
    const { status, json } = await request('GET')
    expect(status).toBe(200)
    expect(valueOf(json, 'guard.repeat.unchangedBash')).toBe(3)
    expect(valueOf(json, 'guard.repeat.block')).toBe(0)
    expect(valueOf(json, 'guard.repeat.blockAfter')).toBe(40)
    expect(await readFile(path, 'utf8')).toBe(legacy)
    expect((await request('PUT', { values: { 'guard.repeat.block': 1 } })).status).toBe(200)
    expect(settingNumber('guard.repeat.unchangedBash', -1)).toBe(3)
    expect(await readNightTimeouts()).toMatchObject({ 'guard.repeat.block': 1, 'guard.repeat.unchangedBash': 3 })
  })

  it.each([0, 1, 10_000])('publishes and persists an unchanged Bash threshold of %i', async (threshold) => {
    const key = 'guard.repeat.unchangedBash'
    const { status, json } = await request('PUT', { values: { [key]: threshold } })
    expect(status).toBe(200)
    expect(valueOf(json, key)).toBe(threshold)
    expect(settingNumber(key, -1)).toBe(threshold)
    expect((await readNightTimeouts())[key]).toBe(threshold)
  })

  it.each([-1, 1.5, 10_001])('rejects invalid unchanged Bash counts (%s) without changing settings', async (threshold) => {
    const key = 'guard.repeat.unchangedBash'
    expect((await request('PUT', { values: { [key]: 1 } })).status).toBe(200)
    const { status, json } = await request('PUT', { values: { [key]: threshold } })
    expect(status).toBe(400)
    expect(json).toHaveProperty('error', expect.stringContaining('整数'))
    expect(settingNumber(key, -1)).toBe(1)
    expect((await readNightTimeouts())[key]).toBe(1)
  })

  it('rejects a write to a policy-owned row', async () => {
    const { status } = await request('PUT', { values: { 'llm.request': 1_000 } })
    expect(status).toBe(400)
  })

  it('reports unauthorized before reading or writing', async () => {
    server?.close()
    server = createServer((req, res) => {
      void handleNightTimeoutsRequest(req, res, () => ({ rejection: 401 }))
    })
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    port = typeof address === 'object' && address !== null ? address.port : undefined
    const { status } = await request('GET')
    expect(status).toBe(401)
  })
})
