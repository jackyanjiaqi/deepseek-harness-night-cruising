import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFile, readdir, stat, writeFile, mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { buildCatalog, chooseTemplate, normalizeLevels, normalizeModalities, providerToml, readCodexModels, writeCatalog } from '../src/catalog.js'
import { fakeCodex, setup } from './helpers.js'

const template = {
  slug: 'codex-default', display_name: 'Default', visibility: 'list', supported_in_api: true,
  support_verbosity: true, base_instructions: 'base', context_window: 128000,
}

test('catalog clones the Codex template and normalizes metadata', () => {
  const catalog = buildCatalog(template, [
    {
      id: 'm1', displayName: 'Model One', contextWindow: 32768, maxOutputTokens: 8192,
      inputModalities: ['text', 'audio'], reasoningLevels: ['low', { effort: 'high' }, 'bogus'],
    },
    { id: 'm2', contextWindow: null, inputModalities: ['image'] },
    { id: 'm3', contextWindow: 0 },
  ])
  assert.equal(catalog.models.length, 1)
  const entry = catalog.models[0]
  assert.equal(entry.slug, 'm1')
  assert.equal(entry.display_name, 'Model One')
  assert.equal(entry.support_verbosity, true)
  assert.equal(entry.base_instructions, 'base')
  assert.equal(entry.context_window, 32768)
  assert.equal(entry.max_context_window, 32768)
  assert.deepEqual(entry.input_modalities, ['text'])
  assert.deepEqual(entry.supported_reasoning_levels.map(level => level.effort), ['low', 'high'])
  assert.equal(entry.default_reasoning_level, 'low')
  assert.equal(entry.visibility, 'list')
  assert.equal(entry.priority, 1)
  assert.equal(Object.hasOwn(entry, 'max_output_tokens'), false)
  assert.equal(Object.hasOwn(entry, 'max_tokens'), false)
})

test('unknown reasoning levels and modalities use conservative placeholders', () => {
  assert.deepEqual(normalizeLevels([]), ['medium'])
  assert.deepEqual(normalizeLevels(['ultra', 'max', 'nope']), ['ultra', 'max'])
  assert.deepEqual(normalizeModalities([]), ['text'])
  assert.deepEqual(normalizeModalities(['image', 'audio']), ['image'])
  assert.equal(chooseTemplate([{ slug: 'hidden', visibility: 'hide' }, { slug: 'api', visibility: 'list', supported_in_api: true }]).slug, 'api')
})

test('providerToml pins Responses API without timeouts, retries or token limits', () => {
  const toml = providerToml({ baseURL: 'http://127.0.0.1:1234/v1', token: 'should-not-appear' })
  assert.match(toml, /^model_providers\.dsh_omlx=\{/)
  assert.match(toml, /wire_api="responses"/)
  assert.match(toml, /supports_websockets=false/)
  assert.match(toml, /env_key="DSH_OMLX_BRIDGE_TOKEN"/)
  assert.match(toml, /base_url="http:\/\/127\.0\.0\.1:1234\/v1"/)
  assert.equal(toml.includes('should-not-appear'), false)
  assert.equal(/timeout|max_tokens|max_output_tokens|request_max_retries|stream_max_retries/.test(toml), false)
})

test('first run creates dataDir and writes a 0600 content-addressed catalog', async t => {
  const { ctx, runner, dataDir, codex } = setup(t)
  await rm(dataDir, { recursive: true, force: true })
  await mkdir(dataDir, { recursive: true })
  const templateModel = chooseTemplate(await readCodexModels({ ctx, codex, dataDir }))
  await writeFile(path.join(dataDir, 'codex-models-0000000000000000.json'), '{}')
  const target = await writeCatalog({
    ctx, codex, dataDir, template: templateModel, selectedModel: 'm1',
    models: [{ id: 'm1', displayName: 'M1', contextWindow: 32768, inputModalities: ['text'], reasoningLevels: ['low'] }],
  })
  assert.ok(target)
  assert.match(path.basename(target), /^codex-models-[0-9a-f]{16}\.json$/)
  const info = await stat(target)
  assert.equal(info.mode & 0o777, 0o600)
  const catalog = JSON.parse(await readFile(target, 'utf8'))
  assert.equal(catalog.models[0].slug, 'm1')
  const names = await readdir(dataDir)
  // Older content-addressed catalogs are retained for a running app-server.
  assert.equal(names.includes('codex-models-0000000000000000.json'), true)
  assert.equal(names.filter(name => /^codex-models-.*\.json$/.test(name)).length, 2)
  assert.equal(runner.template, null)
})

test('writeCatalog returns null when the selected model lacks known context metadata', async t => {
  const { ctx, codex, dataDir } = setup(t)
  const templateModel = chooseTemplate(await readCodexModels({ ctx, codex, dataDir }))
  const target = await writeCatalog({
    ctx, codex, dataDir, template: templateModel, selectedModel: 'unknown',
    models: [{ id: 'unknown', contextWindow: null }],
  })
  assert.equal(target, null)
})

test('readCodexModels reports template failures from a non-zero exit', async t => {
  const codex = fakeCodex(t)
  const ctx = {
    subprocess: {
      spawn(spec) {
        const child = spawn(process.execPath, ['-e', 'process.exit(4)'], { cwd: spec.cwd })
        return {
          stdout: child.stdout, stderr: child.stderr,
          done: new Promise(resolve => child.once('close', (exitCode, signal) => resolve({ exitCode, signal }))),
        }
      },
    },
  }
  const dir = path.join(path.dirname(codex), 'data')
  await assert.rejects(readCodexModels({ ctx, codex, dataDir: dir }), { code: 'codex-template-failed' })
})

test('overlapping writes of the same catalog all publish a complete file', async t => {
  const { dataDir } = setup(t)
  const models = [{ id: 'm1', contextWindow: 32768 }]
  const paths = await Promise.all(Array.from({ length: 4 }, () => writeCatalog({
    dataDir, template, models, selectedModel: 'm1',
  })))
  assert.equal(new Set(paths).size, 1)
  assert.deepEqual(await readdir(dataDir), [path.basename(paths[0])])
  assert.deepEqual(JSON.parse(await readFile(paths[0], 'utf8')), buildCatalog(template, models))
})
