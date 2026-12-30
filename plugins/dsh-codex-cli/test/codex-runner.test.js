import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { buildProviderArgs, createRunner, isAgentMessageEvent, isErrorEvent, isSupportedCodexVersion, parseCodexVersion } from '../src/runner.js'
import { createFakeSubprocess, fakeRemote, setup } from './helpers.js'

async function drain(task) {
  const events = []
  for await (const event of task.events) events.push(event)
  const outcome = await task.outcome
  return { events, outcome }
}

test('version parsing accepts 0.180+ and rejects older or unknown strings', () => {
  const version = parseCodexVersion('codex-cli 0.180.0-alpha.5.1')
  assert.deepEqual([version.major, version.minor, version.patch], [0, 180, 0])
  assert.equal(isSupportedCodexVersion(version), true)
  assert.equal(isSupportedCodexVersion(parseCodexVersion('codex-cli 0.181.2')), true)
  assert.equal(isSupportedCodexVersion(parseCodexVersion('codex-cli 0.179.9')), false)
  assert.equal(isSupportedCodexVersion(parseCodexVersion('garbage')), false)
  assert.equal(isAgentMessageEvent({ type: 'item.completed', item: { type: 'agent_message', text: 'x' } }), true)
  assert.equal(isAgentMessageEvent({ type: 'item.agentMessage.delta', delta: 'x' }), false)
  assert.equal(isErrorEvent({ type: 'error', message: 'x' }), true)
  assert.equal(isErrorEvent({ type: 'turn.completed', turn: { status: 'completed' } }), false)
})

test('remote run injects provider/catalog/token via -c/env and streams events', async t => {
  const remote = fakeRemote({
    models: [{ id: 'm1', displayName: 'M1', contextWindow: 32768, maxOutputTokens: 8192, inputModalities: ['text'], reasoningLevels: ['low', 'high'] }],
  })
  const { runner, codexHome, dataDir, state } = setup(t, { remote })
  const task = await runner.run({ cwd: codexHome, model: 'm1', prompt: 'hello world', sandbox: 'read-only' })
  const { events, outcome } = await drain(task)
  assert.equal(outcome.ok, true)
  assert.equal(outcome.sawAgentMessage, true)
  assert.equal(outcome.code, null)
  assert.ok(events.some(event => event.type === 'item.completed' && event.item?.type === 'agent_message' && event.item.text === 'echo:hello world'))
  const records = state()
  const exec = records.find(record => record.type === 'exec')
  assert.ok(exec)
  assert.equal(exec.prompt, 'hello world')
  assert.equal(exec.cwd, realpathSync(codexHome))
  assert.equal(exec.env.DSH_OMLX_BRIDGE_TOKEN, 'bridge-secret-token')
  assert.equal(exec.env.CODEX_HOME, codexHome)
  const args = exec.args
  assert.ok(args.includes('exec'))
  assert.ok(args.includes('--json'))
  assert.ok(args.some(value => value.startsWith('model_providers.dsh_omlx=')))
  assert.ok(args.includes('model_provider="dsh_omlx"'))
  assert.ok(args.some(value => value.startsWith('model_catalog_json=')))
  assert.ok(args.includes('approval_policy="never"'))
  assert.ok(args.includes('--skip-git-repo-check'))
  assert.ok(args.includes('-m'))
  assert.ok(args.includes('m1'))
  assert.ok(args.includes('-s'))
  assert.ok(args.includes('read-only'))
  assert.equal(args.join(' ').includes('max_tokens'), false)
  assert.equal(args.join(' ').includes('max_output_tokens'), false)
  assert.equal(args.join(' ').includes('stream_idle_timeout_ms'), false)
  assert.equal(args.join(' ').includes('request_max_retries'), false)
  assert.equal(args.join(' ').includes('stream_max_retries'), false)
  const catalogArg = args.find(value => value.startsWith('model_catalog_json='))
  const catalogPath = JSON.parse(catalogArg.slice('model_catalog_json='.length))
  assert.ok(existsSync(catalogPath))
  assert.ok(catalogPath.startsWith(dataDir))
  const catalog = JSON.parse(await readFile(catalogPath, 'utf8'))
  assert.equal(catalog.models[0].slug, 'm1')
  assert.equal(catalog.models[0].context_window, 32768)
})

test('prompt travels on stdin without an argv size limit and is not truncated', async t => {
  const { runner, codexHome, state } = setup(t, { remote: null })
  const prompt = 'x'.repeat(200000)
  const task = await runner.run({ cwd: codexHome, model: 'local-model', prompt })
  const { outcome } = await drain(task)
  assert.equal(outcome.ok, true)
  const exec = state().find(record => record.type === 'exec')
  assert.equal(exec.prompt.length, prompt.length)
  assert.equal(exec.prompt, prompt)
  assert.equal(exec.args.some(value => value.includes('xxxx')), false)
  assert.equal(exec.env.DSH_OMLX_BRIDGE_TOKEN, null)
  assert.equal(exec.args.join(' ').includes('model_provider'), false)
})

test('local provider runs without remoteOmlx or remote selection', async t => {
  const { runner, codexHome, state } = setup(t, { remote: null })
  const task = await runner.run({ cwd: codexHome, model: 'local-model', prompt: 'hi', provider: 'local' })
  const { outcome } = await drain(task)
  assert.equal(outcome.ok, true)
  const exec = state().find(record => record.type === 'exec')
  assert.equal(exec.args.join(' ').includes('dsh_omlx'), false)
  assert.equal(exec.env.DSH_OMLX_BRIDGE_TOKEN, null)
  assert.ok(exec.args.includes('approval_policy="never"'))
  const noRemote = await runner.run({ cwd: codexHome, model: 'local-model', prompt: 'hi' })
  assert.equal(noRemote.provider, 'local')
  await drain(noRemote)
})

test('skipGitRepoCheck false omits --skip-git-repo-check', async t => {
  const { runner, codexHome, state } = setup(t, { remote: null })
  const task = await runner.run({ cwd: codexHome, model: 'local-model', prompt: 'hi', provider: 'local', skipGitRepoCheck: false })
  const { outcome } = await drain(task)
  assert.equal(outcome.ok, true)
  const exec = state().find(record => record.type === 'exec')
  assert.equal(exec.args.includes('--skip-git-repo-check'), false)
})

test('remote provider fails when no remoteOmlx service is available', async t => {
  const { runner, codexHome } = setup(t, { remote: null })
  await assert.rejects(runner.run({ cwd: codexHome, model: 'm1', prompt: 'hi', provider: 'remote' }), { code: 'remote-unavailable' })
})

test('exit codes, error events and missing final messages are reported truthfully', async t => {
  const { runner, codexHome, setMode } = setup(t, { remote: null })
  setMode('exit3')
  let result = await drain(await runner.run({ cwd: codexHome, model: 'm', prompt: 'a' }))
  assert.equal(result.outcome.ok, false)
  assert.equal(result.outcome.code, 'codex-exit-nonzero')
  assert.equal(result.outcome.exitCode, 3)
  assert.equal(result.outcome.sawAgentMessage, true)

  setMode('error')
  result = await drain(await runner.run({ cwd: codexHome, model: 'm', prompt: 'b' }))
  assert.equal(result.outcome.ok, false)
  assert.equal(result.outcome.code, 'codex-error-event')

  setMode('no-message')
  result = await drain(await runner.run({ cwd: codexHome, model: 'm', prompt: 'c' }))
  assert.equal(result.outcome.ok, false)
  assert.equal(result.outcome.code, 'no-agent-message')
  assert.equal(result.outcome.sawAgentMessage, false)
})

test('cancelling a running exec terminates the child and marks the outcome cancelled', async t => {
  const { runner, codexHome, setMode } = setup(t, { remote: null })
  setMode('hang')
  const task = await runner.run({ cwd: codexHome, model: 'm', prompt: 'wait' })
  const iterator = task.events[Symbol.asyncIterator]()
  const first = await iterator.next()
  assert.equal(first.value.type, 'thread.started')
  task.cancel()
  const rest = []
  while (true) {
    const next = await iterator.next()
    if (next.done) break
    rest.push(next.value)
  }
  const outcome = await task.outcome
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'codex-cancelled')
  assert.equal(outcome.signal, 'SIGTERM')
  for (let i = 0; i < 100 && runner.active; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(runner.active, null)
})

test('stderr is consumed concurrently and is not part of the event stream', async t => {
  const { runner, codexHome, setMode } = setup(t, { remote: null })
  const stderr = []
  runner.onStderr = chunk => stderr.push(chunk)
  setMode('stderr')
  const task = await runner.run({ cwd: codexHome, model: 'm', prompt: 'diag' })
  const { events, outcome } = await drain(task)
  assert.equal(outcome.ok, true)
  assert.ok(stderr.join('').includes('diagnostic'))
  assert.equal(events.some(event => JSON.stringify(event).includes('diagnostic')), false)
})

test('unsupported and unknown Codex versions fail loudly', async t => {
  const first = setup(t, { remote: null })
  first.setMode('bad-version')
  await assert.rejects(first.runner.checkVersion(first.codex), { code: 'codex-version-unsupported' })

  const second = setup(t, { remote: null })
  second.setMode('unknown-version')
  await assert.rejects(second.runner.checkVersion(second.codex), { code: 'codex-version-unknown' })
})

test('buildProviderArgs omits the catalog when selected metadata is unknown', async t => {
  const { ctx, runner, dataDir, codex } = setup(t, { remote: null })
  const remote = fakeRemote({ models: [{ id: 'm-unknown', contextWindow: null }] })
  const built = await buildProviderArgs({ ctx, codex, remote, dataDir, model: 'm-unknown', template: await runner.readTemplate(codex) })
  assert.equal(built.catalog, null)
  assert.equal(built.provider, 'dsh_omlx')
  assert.equal(built.token, 'bridge-secret-token')
  assert.ok(built.args.includes('model_provider="dsh_omlx"'))
  assert.equal(built.args.some(value => value.startsWith('model_catalog_json=')), false)
})

test('invalid sandbox and cwd are rejected before spawning', async t => {
  const { runner, codexHome } = setup(t, { remote: null })
  await assert.rejects(runner.run({ cwd: codexHome, prompt: 'x', sandbox: 'unsafe' }), { code: 'invalid-sandbox' })
  await assert.rejects(runner.run({ cwd: '', prompt: 'x' }), { code: 'invalid-cwd' })
  assert.ok(mkdtempSync)
  const dir = mkdtempSync(path.join(tmpdir(), 'runner-empty-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const sub = createFakeSubprocess(codexHome)
  assert.ok(sub)
})

test('a missing Codex executable is reported as codex-not-found', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'runner-missing-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ctx = {
    subprocess: {
      async resolveExecutable() {
        throw Object.assign(new Error('missing'), { code: 'SUBPROCESS_EXECUTABLE_NOT_FOUND' })
      },
      spawn() { throw new Error('should not spawn') },
    },
  }
  const runner = createRunner({ ctx, dataDir: dir, config: {}, getRemote: () => null, discover: () => [] })
  await assert.rejects(runner.resolveCodex(), { code: 'codex-not-found' })
})

test('localModels uses the configured CODEX_HOME for codex debug models', async t => {
  const { runner, codexHome, state } = setup(t, { remote: null })
  const models = await runner.localModels()
  assert.equal(models[0].id, 'codex-default')
  assert.equal(models[0].source, 'codex')
  const debug = state().find(record => record.type === 'debug-models')
  assert.equal(debug.env.CODEX_HOME, codexHome)
})

test('exec success requires a completed terminal event, valid JSONL and complete UTF-8', async t => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'runner-terminal-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const line = obj => Buffer.from(JSON.stringify(obj) + '\n')
  const text = '中文验收🌞'
  const msg = { type: 'item.completed', item: { type: 'agent_message', text } }
  const done = line({ type: 'turn.completed' })
  const split = obj => {
    const bytes = line(obj)
    const cut = bytes.indexOf('中') + 1
    return [bytes.subarray(0, cut), bytes.subarray(cut)]
  }
  const version = () => ({ stdout: [Buffer.from('codex-cli 0.180.0\n')], done: Promise.resolve({ exitCode: 0 }) })
  const run = async stdout => {
    const ctx = {
      subprocess: {
        spawn: ({ argv }) => argv.includes('--version')
          ? version()
          : { stdin: { end() {} }, stdout, done: Promise.resolve({ exitCode: 0 }) },
      },
    }
    const runner = createRunner({ ctx, dataDir: cwd, config: { codexBin: 'fake' }, getRemote: () => null })
    const task = await runner.run({ cwd, prompt: 'test' })
    const events = await Array.fromAsync(task.events)
    const outcome = await task.outcome
    return { events, outcome }
  }
  for (const [label, stdout, expectOK] of [
    ['complete JSONL', [line(msg), done], true],
    ['UTF-8 split across chunks', [...split(msg), done], true],
    ['turn.failed', [line(msg), line({ type: 'turn.failed' })], false],
    ['incomplete terminal status', [line(msg), line({ type: 'turn.completed', turn: { status: 'incomplete' } })], false],
    ['missing terminal event', [line(msg)], false],
    ['failed top-level status', [line(msg), line({ type: 'turn.completed', status: 'incomplete' })], false],
    ['stale terminal', [done, line(msg)], false],
    ['next turn truncated', [line(msg), done, line({ type: 'turn.started' })], false],
    ['next turn has no agent message', [line(msg), done, line({ type: 'turn.started' }), done], false],
    ['truncated JSONL', [line(msg), Buffer.from('{"type":"turn.faile')], false],
  ]) {
    const { events, outcome } = await run(stdout)
    assert.equal(outcome.ok, expectOK, label)
    assert.equal(events.find(event => event?.item)?.item.text, text, label + ' text')
  }
  const badBytes = line(msg)
  badBytes[badBytes.indexOf('中')] = 0xff
  await assert.rejects(run([badBytes, done]), { code: 'codex-output-invalid' })
  const empty = await run([line({ type: 'item.completed', item: { type: 'agent_message' } }), done])
  assert.equal(empty.outcome.ok, false)
})

test('stdout stream failure cannot turn a partial stream into success', async t => {
  const { runner, ctx, codex, codexHome } = setup(t)
  await runner.checkVersion(codex)
  const stdout = (async function* () {
    yield '{"type":"item.completed","item":{"type":"agent_message","text":"ok"}}\n'
    yield '{"type":"turn.completed"}\n'
    throw new Error('stdout read failed')
  })()
  ctx.subprocess.spawn = () => ({ stdin: { end() {} }, stdout, done: Promise.resolve({ exitCode: 0 }) })
  const task = await runner.run({ cwd: codexHome, prompt: 'read error' })
  await assert.rejects(Array.fromAsync(task.events), /stdout read failed/)
  assert.equal((await task.outcome).ok, false)
})

test('cancellation during startup prevents exec from being spawned', async t => {
  const { runner, codexHome, subprocess } = setup(t)
  const checking = Promise.withResolvers()
  const gate = Promise.withResolvers()
  runner.checkVersion = () => { checking.resolve(); return gate.promise }
  const pending = runner.run({ cwd: codexHome, prompt: 'cancel during preparation' })
  await checking.promise
  runner.cancel()
  gate.resolve()
  await assert.rejects(pending, { code: 'codex-cancelled' })
  assert.equal(subprocess.spawns.length, 0)
  assert.equal(runner.active, null)
})

test('parallel exec cancellation is scoped and disposal stops any remaining tasks', async t => {
  const { runner, ctx, codex, codexHome } = setup(t)
  await runner.checkVersion(codex)
  const stops = [0, 0, 0]
  let seq = 0
  ctx.subprocess.spawn = () => {
    const id = seq++, done = Promise.withResolvers()
    return {
      stdin: { end() {} }, stdout: [], done: done.promise,
      terminate() { stops[id]++; done.resolve({ signal: 'SIGTERM', exitCode: null }) },
    }
  }
  const tasks = await Promise.all(stops.map(() => runner.run({ cwd: codexHome, prompt: 'test' })))
  tasks[2].cancel()
  await tasks[2].outcome
  assert.deepEqual(stops, [0, 0, 1])
  assert.equal(runner.active, tasks[1])
  runner.dispose()
  assert.deepEqual(stops, [1, 1, 1])
  await Promise.all(tasks.map(task => task.outcome))
  assert.equal(runner.active, null)
})
