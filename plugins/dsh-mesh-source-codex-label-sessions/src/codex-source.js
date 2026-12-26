/**
 * Read-only Codex local session source for the mesh workspace view.
 *
 * Scans CODEX_HOME/sessions for active rollout files, projects Codex
 * response items into virtual DSH v4 events, and exposes the source methods
 * consumed by account-mesh / phone-subaccount-mesh.
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

const SESSION_PREFIX = 'codex:'

function sessionError(message, code = 'not-found') {
  return Object.assign(new Error(message), { code })
}

function textOfContent(content, { toolCalls = true } = {}) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!block) continue
    if (block.type === 'input_text' || block.type === 'output_text' || block.type === 'text') {
      if (typeof block.text === 'string') parts.push(block.text)
    } else if (block.type === 'reasoning') {
      continue
    } else if (block.type === 'tool-call' && toolCalls) {
      parts.push(`[tool ${block.name}] ${block.arguments ?? ''}`)
    } else if (block.type === 'input_image') {
      parts.push('[图片: image]')
    } else if (block.type === 'input_file') {
      parts.push('[文件: ' + (block.name ?? 'file') + ']')
    }
  }
  return parts.join('\n').trim()
}

function bytesOfItem(item) {
  const text = typeof item.text === 'string' ? item.text : ''
  const reasoning = typeof item.reasoning === 'string' ? item.reasoning : ''
  return Buffer.byteLength(text, 'utf8') + Buffer.byteLength(reasoning, 'utf8')
}

function projectEvent(event, { compact = false } = {}) {
  const data = event.data ?? {}
  if (event.type === 'user/message') {
    const text = textOfContent(data.content)
    return text ? { seq: event.seq, time: event.time, role: 'user', text } : undefined
  }
  if (event.type === 'assistant/message') {
    const content = data.message?.content
    const text = textOfContent(content, { toolCalls: false })
    const calls = Array.isArray(content)
      ? content.filter(block => block?.type === 'tool-call').map(block => ({ name: block.name, arguments: block.arguments }))
      : []
    if (!text && calls.length === 0) return undefined
    return compact
      ? { seq: event.seq, time: event.time, role: 'assistant', text, toolCalls: calls.map(call => call.name) }
      : { seq: event.seq, time: event.time, role: 'assistant', text, reasoning: '', toolCalls: calls.map(call => call.name), toolCallDetails: calls }
  }
  if (event.type === 'tool/call') {
    return {
      seq: event.seq,
      time: event.time,
      role: 'tool-call',
      name: data.name,
      text: compact ? '' : typeof data.arguments === 'string' ? data.arguments : '',
    }
  }
  if (event.type === 'tool/result') {
    const text = textOfContent(data.message?.content)
    return {
      seq: event.seq,
      time: event.time,
      role: 'tool-result',
      isError: Boolean(data.error) || data.message?.isError === true,
      text,
      errorName: data.error?.name ?? undefined,
      errorCode: data.error?.code ?? undefined,
    }
  }
  return undefined
}

function parseSessionId(sessionId) {
  const text = String(sessionId ?? '')
  return text.startsWith(SESSION_PREFIX) ? text.slice(SESSION_PREFIX.length) : text
}

async function readFirstLine(file) {
  const stream = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 64 * 1024 })
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity })
  try {
    for await (const line of rl) return line
    return ''
  } finally {
    rl.close()
    stream.destroy()
  }
}

async function readFirstUserTitle(file) {
  const stream = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 64 * 1024 })
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity })
  try {
    for await (const line of rl) {
      if (!line) continue
      let record
      try { record = JSON.parse(line) } catch { continue }
      if (record.type !== 'response_item') continue
      const payload = record.payload
      if (!payload || payload.type !== 'message' || payload.role !== 'user') continue
      const text = textOfContent(payload.content)
      if (text) return text
    }
    return null
  } finally {
    rl.close()
    stream.destroy()
  }
}

function eventFromRecord(record, seq) {
  if (record.type !== 'response_item') return null
  const payload = record.payload
  if (!payload || typeof payload !== 'object') return null
  const time = Date.parse(record.timestamp)
  const stamp = Number.isFinite(time) ? time : 0
  if (payload.type === 'message') {
    const role = payload.role
    const text = textOfContent(payload.content)
    if (!text) return null
    if (role === 'user') {
      return { type: 'user/message', seq, time: stamp, data: { content: [{ type: 'text', text }] } }
    }
    if (role === 'assistant') {
      return { type: 'assistant/message', seq, time: stamp, data: { message: { role: 'assistant', content: [{ type: 'text', text }] } } }
    }
    return null
  }
  if (payload.type === 'custom_tool_call' || payload.type === 'function_call') {
    const callId = payload.call_id ?? payload.id ?? `call-${seq}`
    const args = payload.type === 'custom_tool_call' ? payload.input ?? '' : payload.arguments ?? ''
    return { type: 'tool/call', seq, time: stamp, data: { callId, name: payload.name ?? payload.type, arguments: typeof args === 'string' ? args : JSON.stringify(args) } }
  }
  if (payload.type === 'custom_tool_call_output' || payload.type === 'function_call_output') {
    const callId = payload.call_id ?? payload.id ?? `call-${seq}`
    let text = ''
    if (typeof payload.output === 'string') text = payload.output
    else if (Array.isArray(payload.output)) text = textOfContent(payload.output)
    else if (payload.output != null) text = JSON.stringify(payload.output)
    return {
      type: 'tool/result',
      seq,
      time: stamp,
      data: {
        callId,
        message: { role: 'tool', toolCallId: callId, content: [{ type: 'text', text }] },
      },
    }
  }
  return null
}

async function projectRollout(file) {
  const events = []
  const stream = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 256 * 1024 })
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity })
  let seq = 0
  try {
    for await (const line of rl) {
      if (!line) continue
      let record
      try { record = JSON.parse(line) } catch { continue }
      const event = eventFromRecord(record, seq)
      if (!event) continue
      events.push(event)
      seq += 1
    }
  } finally {
    rl.close()
    stream.destroy()
  }
  return events
}

function headerLine(entry, events) {
  const header = {
    type: 'session',
    version: 4,
    id: entry.summary.id,
    createdAt: entry.summary.createdAt ?? 0,
    cwd: entry.summary.cwd ?? undefined,
    isSeeded: false,
    delegationDepth: entry.summary.origin === 'subagent' ? 1 : 0,
  }
  if (entry.summary.parentSessionId) header.parentSession = entry.summary.parentSessionId
  if (entry.summary.origin) header.origin = entry.summary.origin
  return JSON.stringify(header) + '\n' + events.map(event => JSON.stringify(event)).join('\n') + (events.length ? '\n' : '')
}

export function createCodexSessionSource({ codexHome, log } = {}) {
  const home = path.resolve(codexHome || process.env.CODEX_HOME || path.join(os.homedir(), '.codex'))
  const sessionsRoot = path.join(home, 'sessions')
  const metaCache = new Map()
  const titleCache = new Map()
  let catalogCache = { mtimeMs: null, titles: new Map() }
  let indexCache = { mtimeMs: null, titles: new Map() }
  let byThread = new Map()

  async function walkRollouts(dir, out = []) {
    let entries
    try { entries = await fsp.readdir(dir, { withFileTypes: true }) } catch { return out }
    for (const entry of entries) {
      const target = path.join(dir, entry.name)
      if (entry.isDirectory()) await walkRollouts(target, out)
      else if (entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name)) out.push(target)
    }
    return out
  }

  async function readCatalogTitles() {
    const dbPath = path.join(home, 'sqlite', 'codex.db')
    let stat
    try { stat = await fsp.stat(dbPath) } catch { return catalogCache.titles }
    if (catalogCache.mtimeMs === stat.mtimeMs) return catalogCache.titles
    const titles = new Map()
    try {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(dbPath, { readOnly: true })
      try {
        const rows = db.prepare("SELECT thread_id, display_title FROM local_thread_catalog WHERE host_id = 'local'").all()
        for (const row of rows) {
          if (row?.thread_id && row?.display_title) titles.set(String(row.thread_id), String(row.display_title))
        }
      } finally {
        db.close()
      }
    } catch (error) {
      log?.warn?.(`codex source: catalog unavailable: ${error.message}`)
    }
    catalogCache = { mtimeMs: stat.mtimeMs, titles }
    return titles
  }

  async function readIndexTitles() {
    const indexPath = path.join(home, 'session_index.jsonl')
    let stat
    try { stat = await fsp.stat(indexPath) } catch { return indexCache.titles }
    if (indexCache.mtimeMs === stat.mtimeMs) return indexCache.titles
    const titles = new Map()
    try {
      const text = await fsp.readFile(indexPath, 'utf8')
      for (const line of text.split('\n')) {
        if (!line) continue
        try {
          const value = JSON.parse(line)
          if (value?.id && value?.thread_name) titles.set(String(value.id), String(value.thread_name))
        } catch {}
      }
    } catch {}
    indexCache = { mtimeMs: stat.mtimeMs, titles }
    return titles
  }

  async function titleFor(file, stat, threadId, meta) {
    const catalog = await readCatalogTitles()
    const index = await readIndexTitles()
    const known = catalog.get(threadId) ?? index.get(threadId)
    if (known) return known
    const cached = titleCache.get(file)
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.title
    let title = null
    try { title = await readFirstUserTitle(file) } catch {}
    titleCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, title })
    return title
  }

  async function refreshIndex() {
    const files = await walkRollouts(sessionsRoot)
    const nextByThread = new Map()
    for (const file of files) {
      let stat
      try { stat = await fsp.stat(file) } catch { continue }
      let cached = metaCache.get(file)
      if (!cached || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
        let meta = null
        try {
          const first = await readFirstLine(file)
          const record = JSON.parse(first)
          if (record?.type === 'session_meta' && record.payload) meta = record.payload
        } catch {}
        cached = { mtimeMs: stat.mtimeMs, size: stat.size, meta }
        metaCache.set(file, cached)
      }
      const meta = cached.meta
      if (!meta?.id) continue
      const threadId = String(meta.id)
      const createdAt = Date.parse(meta.timestamp)
      const isSubagent = meta.thread_source === 'subagent' && Boolean(meta.parent_thread_id)
      const summary = {
        id: SESSION_PREFIX + threadId,
        threadId,
        title: await titleFor(file, stat, threadId, meta),
        cwd: meta.cwd ?? null,
        createdAt: Number.isFinite(createdAt) ? createdAt : Math.floor(stat.mtimeMs),
        updatedAt: Math.floor(stat.mtimeMs),
        live: false,
        persisted: true,
        parentSessionId: isSubagent ? SESSION_PREFIX + String(meta.parent_thread_id) : null,
        origin: isSubagent ? 'subagent' : null,
        source: 'codex',
        forkedFromId: meta.forked_from_id ? SESSION_PREFIX + String(meta.forked_from_id) : null,
        historyMode: meta.history_mode ?? null,
        cliVersion: meta.cli_version ?? null,
      }
      nextByThread.set(threadId, { file, stat, meta, summary })
    }
    byThread = nextByThread
    return [...byThread.values()].map(entry => entry.summary).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  }

  async function findEntry(sessionId) {
    const threadId = parseSessionId(sessionId)
    if (!threadId) throw sessionError('sessionId is required', 'bad-request')
    if (!byThread.has(threadId)) await refreshIndex()
    const entry = byThread.get(threadId)
    if (!entry) throw sessionError(`Codex session not found: ${sessionId}`)
    return entry
  }

  function sessionMeta(entry) {
    return {
      id: entry.summary.id,
      cwd: entry.summary.cwd ?? null,
      createdAt: entry.summary.createdAt ?? null,
    }
  }

  async function readEvents(sessionId) {
    const entry = await findEntry(sessionId)
    const events = await projectRollout(entry.file)
    return { entry, events }
  }

  const source = {
    id: 'codex',
    label: 'codex',
    color: '#10a37f',
    owns: sessionId => String(sessionId ?? '').startsWith(SESSION_PREFIX),
    async list({ signal } = {}) {
      if (signal?.aborted) throw signal.reason ?? new DOMException('aborted', 'AbortError')
      const sessions = await refreshIndex()
      return { sessions }
    },
    async events(sessionId, { fromSeq = 0, limit = 100 } = {}) {
      const { entry, events } = await readEvents(sessionId)
      const items = events.map(event => projectEvent(event)).filter(Boolean)
      const remaining = items.filter(item => item.seq >= fromSeq)
      const pageSize = Math.max(1, Math.min(500, Number(limit) || 100))
      const page = remaining.slice(0, pageSize)
      const nextSeq = page.length > 0 ? page[page.length - 1].seq + 1 : fromSeq
      return {
        session: sessionMeta(entry),
        fromSeq,
        nextSeq,
        hasMore: page.length < remaining.length,
        itemCount: items.length,
        totalBytes: items.reduce((sum, item) => sum + bytesOfItem(item), 0),
        pageBytes: page.reduce((sum, item) => sum + bytesOfItem(item), 0),
        items: page,
      }
    },
    async index(sessionId) {
      const { entry, events } = await readEvents(sessionId)
      const items = []
      let totalBytes = 0
      for (const event of events) {
        const projected = projectEvent(event, { compact: true })
        if (!projected) continue
        const bytes = bytesOfItem(projected)
        totalBytes += bytes
        items.push({
          seq: projected.seq,
          time: projected.time,
          role: projected.role,
          bytes,
          ...(projected.name ? { name: projected.name } : {}),
        })
      }
      return { session: sessionMeta(entry), totalItems: items.length, totalBytes, items }
    },
    async exportBytes(sessionId) {
      const { entry, events } = await readEvents(sessionId)
      return Buffer.from(headerLine(entry, events), 'utf8')
    },
    async fingerprint(sessionId) {
      const entry = await findEntry(sessionId)
      return { bytes: entry.stat.size, mtimeMs: Math.floor(entry.stat.mtimeMs) }
    },
    async cwd(sessionId) {
      const entry = await findEntry(sessionId)
      return entry.summary.cwd ?? null
    },
    dispose() {
      metaCache.clear()
      titleCache.clear()
      byThread = new Map()
    },
  }
  return source
}
