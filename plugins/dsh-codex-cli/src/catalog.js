// Codex model catalog generation. Codex validates catalog entries strictly, so
// each remote model clones a template from the installed Codex build and only
// overrides the documented metadata fields. Unknown context metadata is never
// fabricated: such models are omitted and Codex falls back with its own warning.
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const CODEX_REASONING = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'])
export const CODEX_MODALITIES = new Set(['text', 'image'])

export function normalizeLevels(levels) {
  const list = Array.isArray(levels)
    ? levels.map(level => typeof level === 'string' ? level : level?.effort).filter(level => CODEX_REASONING.has(level))
    : []
  return [...new Set(list.length ? list : ['medium'])]
}

export function normalizeModalities(modalities) {
  const list = Array.isArray(modalities) ? modalities.filter(value => CODEX_MODALITIES.has(value)) : []
  return [...new Set(list.length ? list : ['text'])]
}

export function providerToml(bridge, providerId = 'dsh_omlx') {
  const fields = {
    name: 'Remote oMLX',
    base_url: bridge.baseURL,
    env_key: 'DSH_OMLX_BRIDGE_TOKEN',
    wire_api: 'responses',
    supports_websockets: false,
  }
  return 'model_providers.' + providerId + '={' +
    Object.entries(fields).map(([key, value]) => key + '=' + JSON.stringify(value)).join(',') + '}'
}

export function chooseTemplate(models) {
  return models.find(model => model.visibility === 'list' && model.supported_in_api) ??
    models.find(model => model.visibility === 'list') ?? models[0]
}

export function buildCatalog(template, models) {
  const entries = []
  for (const model of models) {
    if (!model || typeof model.id !== 'string' || !model.id) continue
    if (!Number.isInteger(model.contextWindow) || model.contextWindow <= 0) continue
    const levels = normalizeLevels(model.reasoningLevels)
    entries.push({
      ...template,
      slug: model.id,
      display_name: model.displayName ?? model.id,
      description: 'Remote oMLX model via DSH subaccount mesh',
      context_window: model.contextWindow,
      max_context_window: model.contextWindow,
      input_modalities: normalizeModalities(model.inputModalities),
      default_reasoning_level: levels.includes('medium') ? 'medium' : levels[0],
      supported_reasoning_levels: levels.map(effort => ({ effort, description: 'Reported by remote oMLX' })),
      visibility: 'list',
      priority: entries.length + 1,
    })
  }
  return { models: entries }
}

async function collect(stream) {
  if (!stream) return ''
  const chunks = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

export async function readCodexModels({ ctx, codex, dataDir, env }) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 })
  const handle = ctx.subprocess.spawn({
    argv: [codex, 'debug', 'models'],
    cwd: dataDir,
    stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
    graceMs: 5000,
    ...(env && Object.keys(env).length ? { env } : {}),
  })
  const [stdout] = await Promise.all([collect(handle.stdout), collect(handle.stderr)])
  let outcome
  try { outcome = await handle.done } catch (error) {
    throw Object.assign(new Error('codex debug models failed'), { code: 'codex-template-failed', cause: error })
  }
  if (outcome.exitCode !== 0) {
    throw Object.assign(new Error('codex debug models failed'), { code: 'codex-template-failed', exitCode: outcome.exitCode })
  }
  let parsed
  try { parsed = JSON.parse(stdout) } catch {
    throw Object.assign(new Error('codex model template invalid'), { code: 'codex-template-failed' })
  }
  if (!Array.isArray(parsed?.models) || !parsed.models.length) {
    throw Object.assign(new Error('codex model template missing'), { code: 'codex-template-failed' })
  }
  return parsed.models
}

export async function writeCatalog({ ctx, codex, dataDir, models, selectedModel, template, env }) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 })
  const chosen = template ?? chooseTemplate(await readCodexModels({ ctx, codex, dataDir, env }))
  if (!chosen) throw Object.assign(new Error('codex model template missing'), { code: 'codex-template-failed' })
  const catalog = buildCatalog(chosen, models)
  if (!catalog.models.some(entry => entry.slug === selectedModel)) return null
  const body = JSON.stringify(catalog)
  const hash = createHash('sha256').update(body).digest('hex').slice(0, 16)
  const target = path.join(dataDir, 'codex-models-' + hash + '.json')
  // Concurrent launches can publish identical content. They must not rename
  // or truncate a temporary file that another launch is still writing.
  const temp = target + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, body, { mode: 0o600, flush: true, flag: 'wx' })
    await rename(temp, target)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
  // Catalog files are content-addressed. Older files are kept so a running
  // app-server that still references its startup catalog path never loses it.
  return target
}
