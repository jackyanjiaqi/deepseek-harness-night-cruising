#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const command = args.includes('--version') ? 'version'
  : args.includes('debug') && args.includes('models') ? 'debug-models'
  : args.includes('app-server') ? 'app-server'
  : args.includes('exec') ? 'exec' : null
const home = process.env.CODEX_HOME || ''
const stateFile = home ? path.join(home, 'fake-state.ndjson') : ''
const mode = home && existsSync(path.join(home, 'fake-mode')) ? readFileSync(path.join(home, 'fake-mode'), 'utf8').trim() : ''
const record = value => { if (stateFile) appendFileSync(stateFile, JSON.stringify(value) + '\n') }
const template = {
  slug: 'codex-default', display_name: 'Default', description: 'default', visibility: 'list',
  supported_in_api: true, context_window: 128000, input_modalities: ['text'],
  supported_reasoning_levels: [{ effort: 'low', description: 'low' }, { effort: 'medium', description: 'medium' }],
  support_verbosity: true, priority: 0, base_instructions: 'base',
}

if (command === 'version') {
  record({ type: 'version', args })
  process.stdout.write(mode === 'bad-version' ? 'codex-cli 0.100.0\n' : mode === 'unknown-version' ? 'garbage\n' : 'codex-cli 0.180.0-alpha.5.1\n')
  process.exit(0)
}
if (command === 'debug-models') {
  record({ type: 'debug-models', args, cwd: process.cwd(), env: { CODEX_HOME: process.env.CODEX_HOME ?? null } })
  process.stdout.write(JSON.stringify({ models: [template] }))
  process.exit(0)
}
if (command === 'exec') {
  let prompt = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', chunk => { prompt += chunk })
  process.stdin.on('end', () => {
    record({
      type: 'exec', args, prompt, cwd: process.cwd(),
      env: { DSH_OMLX_BRIDGE_TOKEN: process.env.DSH_OMLX_BRIDGE_TOKEN ?? null, CODEX_HOME: process.env.CODEX_HOME ?? null },
    })
    process.stdout.write(JSON.stringify({ type: 'thread.started' }) + '\n')
    if (mode === 'hang') { setInterval(() => {}, 1000); return }
    if (mode === 'stderr') process.stderr.write('diagnostic '.repeat(5000) + '\n')
    if (mode === 'error') process.stdout.write(JSON.stringify({ type: 'error', message: 'boom' }) + '\n')
    if (mode !== 'no-message') process.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'echo:' + prompt } }) + '\n')
    process.stdout.write(JSON.stringify({ type: 'turn.completed' }) + '\n')
    process.exitCode = mode === 'exit3' ? 3 : 0
  })
} else if (command === 'app-server') {
  record({
    type: 'app-server-start', args, cwd: process.cwd(),
    env: { DSH_OMLX_BRIDGE_TOKEN: process.env.DSH_OMLX_BRIDGE_TOKEN ?? null },
  })
  let buffer = ''
  let pendingApproval = null
  const send = value => process.stdout.write(JSON.stringify(value) + '\n')
  const onLine = line => {
    if (!line.trim()) return
    const message = JSON.parse(line)
    record({ type: 'app-server-in', message })
    if (message.id !== undefined && message.method === undefined) {
      if (pendingApproval && message.id === pendingApproval) {
        record({ type: 'approval-response', result: message.result, error: message.error })
        pendingApproval = null
        send({ jsonrpc: '2.0', method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } })
      }
      return
    }
    if (message.method === 'initialize') {
      const reply = { jsonrpc: '2.0', id: message.id, result: { userAgent: 'fake-codex/0.180.0' } }
      if (mode === 'app-exit') process.stdout.write(JSON.stringify(reply) + '\n', () => process.exit(0))
      else send(reply)
      return
    }
    if (message.method === 'initialized') return
    if (message.method === 'thread/start') {
      send({ jsonrpc: '2.0', id: message.id, result: { thread: { id: 'thread-1', ...message.params } } })
      return
    }
    if (message.method === 'thread/resume') {
      send({ jsonrpc: '2.0', id: message.id, result: { thread: { id: message.params.threadId } } })
      return
    }
    if (message.method === 'turn/start') {
      send({ jsonrpc: '2.0', id: message.id, result: { turn: { id: 'turn-1', status: 'inProgress' } } })
      send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { threadId: message.params.threadId, turnId: 'turn-1', delta: 'hello' } })
      pendingApproval = 'srv-1'
      send({ jsonrpc: '2.0', id: 'srv-1', method: 'item/commandExecution/requestApproval', params: { threadId: message.params.threadId, turnId: 'turn-1', itemId: 'item-1' } })
      return
    }
    if (message.method === 'turn/steer') {
      send({ jsonrpc: '2.0', id: message.id, result: {} })
      return
    }
    if (message.method === 'turn/interrupt') {
      send({ jsonrpc: '2.0', id: message.id, result: {} })
      send({ jsonrpc: '2.0', method: 'turn/completed', params: { threadId: message.params.threadId, turn: { id: message.params.turnId, status: 'interrupted' } } })
      return
    }
    if (message.method && message.id !== undefined) {
      send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'unknown method' } })
    }
  }
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', chunk => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      try { onLine(line) } catch (error) { record({ type: 'app-server-error', message: String(error) }) }
    }
  })
  setInterval(() => {}, 1000)
} else {
  process.stderr.write('unknown fake codex args\n')
  process.exit(2)
}
