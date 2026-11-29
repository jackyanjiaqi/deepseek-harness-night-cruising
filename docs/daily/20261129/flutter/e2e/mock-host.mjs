#!/usr/bin/env node
/**
 * P1 Flutter E2E 对端：带 JLC codec + hosted vault 的 dsh account-mesh 测试宿主。
 *
 * 为什么需要它：`scripts/v2/p2p/p0-host-node.mjs` 用 `codec:null` + `vaultEnabled:false`，
 * 只能验证 P0 协议与 `sessions/events` 分页（无 JLC 块传输 / 无托管保险柜）。
 * 本脚本复用同一套 dsh Mesh 实现（父工程 account-mesh，只读 import），额外提供：
 *   1) 真实 JLC 编码器（父工程 `test/bindings/napi/jlc.node`）→ `sessions/export/prepare|block`
 *      返回真实 JLC 归档 + 经 `mesh-bin` 的 JLCB 帧；
 *   2) `hostedVault`（默认开启）→ `prepare.vault` 下发 `{depositId,gen,key,archiveSha,sessionCwd}`，
 *      `vault/open`/`vault/commit` 可热开柜；
 *   3) 假 workspace + 会话数据：4 个会话（含 1 个 live），每个 1200 事件（含 reasoning/tool 事件），
 *      单个 `sessions/events` 页 >48KiB（验证 mesh-rpc 文本分片）；
 *      一个真实工作区目录（2 个文件）供 `files/list|read`。
 *
 * 写入边界：只写 `docs/daily/20261129/flutter/e2e/runtime/**`（DSH_HOME/dataDir/state/log），
 * 不写父工程、不写 `.toolchain`。
 *
 * 用法：
 *   source .toolchain/env.sh
 *   node docs/daily/20261129/flutter/e2e/mock-host.mjs --port 47833 --auto-pair
 *   stdin 命令：state | pair <deviceId> | forget <deviceId> | quit
 */
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { createRequire } from 'node:module'

import {
  DEFAULT_PORT,
  PLUGIN_DIR,
  ROOT,
  findFreePort,
  importPlugin,
  lanIpv4,
  isLocalAddress,
  loadMeshClass,
  makeLog,
  parseArgs,
  sleep,
  waitFor,
  writeJsonFile,
} from '../../../../../scripts/v2/p2p/lib/common.mjs'

const args = parseArgs()
const requestedPort = Number(args.port ?? DEFAULT_PORT)
const intervalMs = Number(args.interval ?? 1000)
const autoPair = String(args['auto-pair'] ?? '1') !== '0'
const deviceId = String(args['device-id'] ?? 'p1-mock-host')
const peerName = String(args.name ?? 'P1 mock dsh host (macOS)')
const version = String(args.version ?? '0.3.0-20261129v2')
const runtimeDir = path.resolve(
  String(args.runtime ?? path.join(ROOT, 'docs/daily/20261129/flutter/e2e/runtime')),
)
const stateFile = path.join(runtimeDir, 'mock-host-state.json')
const log = makeLog('p1-mock')

fs.mkdirSync(runtimeDir, { recursive: true })
process.env.DSH_HOME = path.join(runtimeDir, 'dsh-home')
const dataDir = path.join(runtimeDir, 'data')
fs.mkdirSync(dataDir, { recursive: true })
const workspace = path.join(runtimeDir, 'workspace')
fs.mkdirSync(path.join(workspace, 'src'), { recursive: true })
fs.writeFileSync(
  path.join(workspace, 'README.md'),
  '# P1 mock workspace\n\nline one\nline two\nline three\n',
)
fs.writeFileSync(
  path.join(workspace, 'src', 'notes.txt'),
  'P1 mock workspace file\nline one\nline two\n',
)

const TEST_USER_ID = 'p1-test-user-1'

// ── 假会话数据：1200 事件/会话，文本量足以让 sessions/events 单页 >48KiB ──────
const SESSION_COUNT = 4
const EVENTS_PER_SESSION = 1200

function eventsOf(sessionIndex) {
  const events = []
  let seq = 1
  const longText = '夜间巡航远端工作区数据面联调文本。'.repeat(12) // ~300B UTF-8
  for (let index = 0; index < EVENTS_PER_SESSION; index += 3) {
    events.push({
      type: 'user/message',
      seq: seq++,
      time: 1795896000000 + index * 1000,
      data: { content: [{ type: 'text', text: `Q${index / 3 + 1}：${longText}` }] },
    })
    events.push({
      type: 'assistant/message',
      seq: seq++,
      time: 1795896000500 + index * 1000,
      data: {
        message: {
          content: [
            { type: 'reasoning', text: `思考 ${sessionIndex}-${index / 3}：先看 JLC 容器格式。` },
            { type: 'text', text: `A${index / 3 + 1}：${longText}` },
            { type: 'tool-call', name: 'grep', arguments: '{"pattern":"NCV2S"}' },
          ],
        },
      },
    })
    events.push({
      type: 'tool/result',
      seq: seq++,
      time: 1795896000900 + index * 1000,
      data: {
        message: {
          content: [{ type: 'text', text: `grep 命中 ${index / 3 + 1} 处（${'x'.repeat(80)}）` }],
        },
      },
    })
  }
  return events
}

const sessionRecords = Array.from({ length: SESSION_COUNT }, (_, index) => ({
  id: `mock-session-${index + 1}`,
  title: `P1 会话 ${index + 1}（mock）`,
  cwd: index === 0 ? workspace : `/Users/tennisprince/workspace/game-upscale-8k-engine/night-cruising-apps`,
  createdAt: 1795896000000 + index * 3600000,
  live: index === 1,
}))

function makeCtx() {
  const services = new Map()
  services.set('deepseekAccount', {
    async getPlatformSession() {
      return { origin: 'https://p1.mock.invalid', token: 'p1-mock-token-not-used', userId: TEST_USER_ID }
    },
    async getDeviceIdentity() {
      return { deviceId, osVersion: process.platform }
    },
  })
  services.set('sessionQuery', {
    async listSessions() {
      return sessionRecords.map(record => ({
        header: { id: record.id, createdAt: record.createdAt, cwd: record.cwd },
        live: record.live,
        persisted: true,
      }))
    },
    async readTitleSnapshots(ids) {
      return ids.map(sessionId => ({
        sessionId,
        status: 'fulfilled',
        value: { title: { title: sessionRecords.find(item => item.id === sessionId)?.title ?? sessionId } },
      }))
    },
    async readSession(sessionId) {
      const index = Math.max(0, sessionRecords.findIndex(item => item.id === sessionId))
      const record = sessionRecords[index]
      return {
        session: { id: record.id, cwd: record.cwd, createdAt: record.createdAt },
        inheritedEventCount: 0,
        events: eventsOf(index),
      }
    },
  })
  services.set('sessionPersistence', {
    async stat(sessionId) {
      const record = sessionRecords.find(item => item.id === sessionId)
      return record ? { header: { id: record.id, cwd: record.cwd } } : undefined
    },
  })
  services.set('workspaceRegistry', {
    list() {
      return [{ id: 'p1-mock-ws', title: 'P1 Mock Workspace', path: workspace }]
    },
  })
  return { get: name => services.get(name) }
}

// ── 真实 JLC codec：父工程 napi 模块（只读 require）──────────────────────────
const requireFromPlugin = createRequire(path.join(PLUGIN_DIR, 'package.json'))
let native = null
try {
  const napiPath = path.resolve(ROOT, '..', 'jsonl-native-compress', 'test', 'bindings', 'napi', 'jlc.node')
  native = requireFromPlugin(napiPath)
  log.info(`JLC napi 已加载：${napiPath}`)
} catch (error) {
  log.warn(`JLC napi 加载失败（将回退 JSONL 分页）：${error.message}`)
}
const codec = native
  ? {
      getNative() {
        return {
          encode: input => native.encode(input),
          encodeAsync: (input, priority) => native.encodeAsync(input, priority),
          decode: input => native.decode(input),
          decodePartial: (input, maxPrio) => native.decodePartial(input, maxPrio),
          manifest: input => native.manifest(input),
          inspect: input => native.inspect(input),
        }
      },
    }
  : null

const Mesh = await loadMeshClass()
const mesh = new Mesh({
  ctx: makeCtx(),
  config: {
    discoveryPort: requestedPort,
    dataDir,
    staticPeers: [],
    autoTrustSameAccount: true,
    peerName,
    vaultEnabled: true,
    vaultRoot: path.join(runtimeDir, 'vault'),
    requireAccountTag: false,
    iceServers: [],
    debug: false,
  },
  log,
  version,
  codec,
})

let stopping = false
let snapshot = null
const blocked = new Set()
const previous = new Map()

function emit(object) {
  process.stdout.write(`${JSON.stringify({ ts: Date.now(), ...object })}\n`)
}

// ── 模拟器 NAT 联调（与 p0-host-node 同款测试钩子，不改 dsh 生产代码）────────
// QEMU slirp 下 host→guest 的 offer/ICE 必须发到「观察到的 UDP 源端点」而不是
// announce 里的地址；auto 模式仅当 observed 是本机地址且端口与 announce 不同时启用。
const signalEndpoint = String(args['signal-endpoint'] ?? 'auto')
// 同一 peer 可能有多个观察端点（模拟器下 10.0.2.2 会 NAT 成 127.0.0.1，
// 同时 LAN 直连是 192.168.5.2）。只有非 loopback 的 LAN 端点能稳定回程，
// 因此 auto 模式优先 LAN；否则回退 loopback（真实本机联调时可用）。
const observed = new Map() // deviceId -> Array<{address, port, at, via}>

function rememberObserved(dev, entry) {
  const list = observed.get(dev) ?? []
  const existing = list.find(item => item.address === entry.address && item.port === entry.port)
  if (existing) {
    existing.at = entry.at
    existing.via = entry.via
  } else {
    if (list.length >= 4) list.shift()
    list.push(entry)
  }
  list.sort((a, b) => b.at - a.at)
  observed.set(dev, list)
}

function isLoopback(address) {
  return address === '127.0.0.1' || address === '::1' || address === 'localhost'
}

function signalTarget(peer) {
  if (signalEndpoint === 'announced') return null
  const entries = (observed.get(peer.deviceId) ?? []).filter(entry => entry.port !== peer.port)
  if (entries.length === 0) return null
  if (signalEndpoint === 'observed') return entries[0]
  const lan = entries.find(entry => isLocalAddress(entry.address) && !isLoopback(entry.address))
  if (lan) return lan
  const local = entries.find(entry => isLocalAddress(entry.address))
  return local ?? null
}

function installTestHooks() {
  const discovery = mesh.discovery
  if (!discovery) return
  const originalHandle = discovery.handleMessage.bind(discovery)
  discovery.handleMessage = (message, remote) => {
    try {
      const frame = JSON.parse(message.toString('utf8'))
      const dev = typeof frame?.dev === 'string' ? frame.dev : typeof frame?.from === 'string' ? frame.from : undefined
      if (dev && dev !== mesh.deviceId && frame?.from === undefined) {
        const list = observed.get(dev) ?? []
        const before = list.find(item => item.address === remote.address && item.port === remote.port)
        if (!before) {
          rememberObserved(dev, { address: remote.address, port: remote.port, at: Date.now(), via: frame.t ?? 'sig' })
          log.info(`observed endpoint ${dev} -> ${remote.address}:${remote.port} (via ${frame.t ?? 'sig'})`)
        } else {
          before.at = Date.now()
        }
      }
    } catch {
      // 非 JSON 报文交给原始处理
    }
    return originalHandle(message, remote)
  }
  const originalSendSignal = mesh.sendSignal.bind(mesh)
  mesh.sendSignal = (peer, kind, payload) => {
    const target = signalTarget(peer)
    if (!target) return originalSendSignal(peer, kind, payload)
    const saved = { address: peer.address, port: peer.port }
    peer.address = target.address
    peer.port = target.port
    try {
      log.debug(`sendSignal ${kind} -> observed ${target.address}:${target.port} (announced ${saved.address}:${saved.port})`)
      return originalSendSignal(peer, kind, payload)
    } finally {
      peer.address = saved.address
      peer.port = saved.port
    }
  }
}

function snapshotOf() {
  const peers = [...(mesh.peers?.values?.() ?? [])].map(peer => ({
    deviceId: peer.deviceId,
    shortId: peer.shortId,
    name: peer.name,
    address: peer.address,
    port: peer.port,
    source: peer.source,
    online: peer.online !== false,
    link: peer.link?.state ?? peer.link ?? 'idle',
    verified: peer.verified === true,
    trusted: mesh.trust?.isTrusted?.(peer.deviceId) === true,
    revoked: mesh.trust?.isRevoked?.(peer.deviceId) === true,
    rttMs: peer.link?.rttMs ?? null,
    pairCode: peer.pairCode ?? null,
    version: peer.version,
    transfer: peer.transfer ?? null,
  }))
  return {
    status: mesh.account?.status ?? 'unknown',
    protocol: 1,
    version,
    deviceId: mesh.deviceId,
    accountTag: mesh.accountTag,
    account: { status: mesh.account?.status, tag: mesh.accountTag ? `${mesh.accountTag.slice(0, 6)}…` : null },
    discovery: {
      port: mesh.discovery?.port ?? requestedPort,
      addresses: mesh.discovery?.localAddresses ?? [],
    },
    jlc: native ? 'napi' : 'unavailable',
    vault: mesh.hostedVault ? 'hosted' : 'off',
    peers,
    signalEndpoint,
    observedEndpoints: Object.fromEntries([...observed.entries()].map(([dev, list]) => [dev, list[0] ?? null])),
    transfers: (mesh.transfer?.recvs ? [...mesh.transfer.recvs.values()] : []).map(item => ({
      transferId: item.transferId,
      blocks: `${item.receivedBlocks}/${item.totalBlocks}`,
      phase: item.phase,
      receivedBytes: item.receivedBytes,
      totalBytes: item.totalBytes,
    })),
    sessions: sessionRecords.map(item => ({ id: item.id, cwd: item.cwd, live: item.live })),
  }
}

function peerEvents(next) {
  const events = []
  const nextById = new Map(next.peers.map(peer => [peer.deviceId, peer]))
  for (const peer of next.peers) {
    const before = previous.get(peer.deviceId)
    if (!before) events.push({ type: 'peer', event: 'discovered', deviceId: peer.deviceId, name: peer.name })
    if (before?.trusted !== peer.trusted) events.push({ type: 'peer', event: peer.trusted ? 'trusted' : 'untrusted', deviceId: peer.deviceId })
    if (before?.verified !== peer.verified) events.push({ type: 'peer', event: peer.verified ? 'verified' : 'unverified', deviceId: peer.deviceId })
    if (before?.link !== peer.link) events.push({ type: 'peer', event: 'link', deviceId: peer.deviceId, link: peer.link })
  }
  for (const deviceIdBefore of previous.keys()) {
    if (!nextById.has(deviceIdBefore)) events.push({ type: 'peer', event: 'lost', deviceId: deviceIdBefore })
  }
  previous.clear()
  for (const peer of next.peers) previous.set(peer.deviceId, peer)
  return events
}

function publishState(reason) {
  snapshot = snapshotOf()
  writeJsonFile(stateFile, snapshot)
  for (const event of peerEvents(snapshot)) emit(event)
  emit({ type: 'state', reason, state: snapshot })
  return snapshot
}

function tick() {
  if (stopping) return
  try {
    const next = snapshotOf()
    if (autoPair) {
      for (const peer of next.peers) {
        if (!peer.online || peer.trusted || peer.revoked || blocked.has(peer.deviceId)) continue
        try {
          mesh.pair(peer.deviceId)
          mesh.reconnect?.(peer.deviceId)
          emit({ type: 'command', command: 'auto-pair', deviceId: peer.deviceId, ok: true })
        } catch (error) {
          log.warn(`auto-pair failed for ${peer.deviceId}: ${error.message}`)
        }
      }
    }
    publishState('tick')
  } catch (error) {
    log.warn(`tick failed: ${error.stack ?? error.message}`)
  }
}

async function handleCommand(line) {
  const [command, ...rest] = line.trim().split(/\s+/)
  if (!command) return
  try {
    if (command === 'state') {
      publishState('command')
    } else if (command === 'pair') {
      mesh.pair(rest[0])
      blocked.delete(rest[0])
      mesh.reconnect?.(rest[0])
      emit({ type: 'command', command, deviceId: rest[0], ok: true })
      publishState('command')
    } else if (command === 'forget') {
      mesh.forget(rest[0])
      blocked.add(rest[0])
      emit({ type: 'command', command, deviceId: rest[0], ok: true })
      publishState('command')
    } else if (command === 'quit' || command === 'exit') {
      await shutdown(0)
    } else {
      emit({ type: 'command', command, ok: false, error: `unknown command: ${command}` })
    }
  } catch (error) {
    emit({ type: 'command', command, ok: false, error: error.message })
  }
}

async function shutdown(code = 0) {
  if (stopping) return
  stopping = true
  try {
    await mesh.stop()
  } catch (error) {
    log.warn(`mesh.stop failed: ${error.message}`)
  }
  emit({ type: 'stopped', uptimeMs: Date.now() - startedAt })
  process.exit(code)
}

const startedAt = Date.now()
process.on('SIGINT', () => void shutdown(0))
process.on('SIGTERM', () => void shutdown(0))
process.on('uncaughtException', error => {
  log.error(`uncaught: ${error.stack ?? error.message}`)
  void shutdown(1)
})
process.on('unhandledRejection', error => {
  log.error(`unhandled rejection: ${error?.stack ?? error}`)
})

const freePort = await findFreePort(requestedPort)
if (freePort !== requestedPort) log.warn(`port ${requestedPort} busy → ${freePort}`)
mesh.config.discoveryPort = freePort
await mesh.start()
await waitFor('discovery ready', () => mesh.discovery !== undefined, 8000)
installTestHooks()
const lanIp = lanIpv4()
log.info(`ready: deviceId=${mesh.deviceId} discovery=0.0.0.0:${mesh.discovery?.port ?? freePort} LAN=${lanIp}`)
log.info(`state file: ${stateFile}`)
log.info(`JLC=${native ? 'napi' : 'unavailable'} vault=${mesh.hostedVault ? 'hosted' : 'off'}`)
emit({
  type: 'ready',
  host: {
    deviceId: mesh.deviceId,
    name: peerName,
    version,
    port: mesh.discovery?.port ?? freePort,
    lanIp,
    jlc: native ? 'napi' : 'unavailable',
    vault: mesh.hostedVault ? 'hosted' : 'off',
    emulatorHint: `10.0.2.2:${mesh.discovery?.port ?? freePort}`,
    signalEndpoint,
    lanHint: `${lanIp}:${mesh.discovery?.port ?? freePort}`,
    stateFile,
  },
})
// ── 自测模式：不开模拟器也能验证宿主侧数据面/JLC 块/保险柜票据 ────────────────
async function runSelftest() {
  const crypto = await import('node:crypto')
  const checks = []
  const check = (name, ok, detail = '') => {
    checks.push({ name, ok, detail })
    process.stdout.write(`[selftest] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}\n`)
  }

  const workspaces = await mesh.data.runOp('workspaces/list', {})
  check('workspaces/list', Array.isArray(workspaces.workspaces) && workspaces.workspaces.length === 1, JSON.stringify(workspaces.workspaces?.map(item => item.title)))
  const sessions = await mesh.data.runOp('sessions/list', { limit: 50 })
  check('sessions/list', sessions.sessions?.length === SESSION_COUNT, `total=${sessions.total}`)
  const events = await mesh.data.runOp('sessions/events', { sessionId: 'mock-session-1', limit: 200 })
  const eventsBytes = Buffer.byteLength(JSON.stringify(events), 'utf8')
  check('sessions/events >48KiB（验证 mesh-rpc 文本分片）', eventsBytes > 48 * 1024, `${eventsBytes} B`)
  check('sessions/events 投影字段', events.items?.[0]?.role === 'user' && Boolean(events.items?.[0]?.text))

  const frames = []
  const entry = {
    peer: { deviceId: 'phone-selftest' },
    link: {
      sendBinary: frame => {
        frames.push(Buffer.from(frame))
        return true
      },
      rpc: () => true,
    },
  }
  const prepare = await mesh.transfer.prepare({ sessionId: 'mock-session-1', priority: 'dialog' }, entry)
  check('sessions/export/prepare', Boolean(prepare.transferId) && prepare.manifest?.blocks?.length > 0, `archiveBytes=${prepare.archiveBytes} vault=${Boolean(prepare.vault)}`)
  check('prepare.vault（hosted vault 下发 K0）', Boolean(prepare.vault?.depositId && prepare.vault?.key && prepare.vault?.archiveSha), `depositId=${prepare.vault?.depositId} sessionCwd=${prepare.vault?.sessionCwd}`)

  const byBlock = new Map()
  for (const block of prepare.manifest.blocks) {
    await mesh.transfer.block({ transferId: prepare.transferId, blockId: block.id }, entry)
  }
  for (const frame of frames) {
    if (frame.subarray(0, 4).toString('ascii') !== 'JLCB') continue
    const headerLength = frame.readUInt16BE(5)
    const header = JSON.parse(frame.subarray(7, 7 + headerLength).toString('utf8'))
    const payload = frame.subarray(7 + headerLength)
    const parts = byBlock.get(header.blockId) ?? []
    parts[header.part] = payload
    byBlock.set(header.blockId, parts)
  }
  const header = Buffer.from(prepare.headerBase64, 'base64')
  const archive = Buffer.alloc(prepare.archiveBytes)
  header.copy(archive, 0)
  let offsetOk = true
  for (const block of prepare.manifest.blocks) {
    const parts = byBlock.get(block.id) ?? []
    const payload = Buffer.concat(parts.filter(Boolean))
    if (payload.length !== 60 + block.compressed) offsetOk = false
    payload.copy(archive, block.offset)
  }
  check(`mesh-bin JLCB 帧重组（${frames.length} 帧 / ${prepare.manifest.blocks.length} 块）`, offsetOk)
  const archiveSha = crypto.createHash('sha256').update(archive).digest('hex')
  check('归档 sha256 == prepare.vault.archiveSha', archiveSha === prepare.vault?.archiveSha, archiveSha.slice(0, 16))
  let decodedEvents = 0
  try {
    const jsonl = native.decode(archive)
    decodedEvents = jsonl.toString('utf8').split('\n').filter(line => line && line.includes('"seq"')).length
  } catch (error) {
    check('JLC decode(archive)', false, error.message)
  }
  check('JLC decode 回 1200 事件', decodedEvents >= EVENTS_PER_SESSION, `events=${decodedEvents}`)

  // 热开柜票据：hostOpen(gen0) → key/nextKey/sig → commit(gen1) → hostOpen(gen1)
  const open0 = await mesh.hostedVault.hostOpen({
    peerId: 'phone-selftest',
    depositId: prepare.vault.depositId,
    gen: 0,
    challenge: 'selftest-challenge',
    archiveSha: prepare.vault.archiveSha,
    priority: 'dialog',
    kind: 'session',
    objectId: 'mock-session-1',
    variant: 'dialog',
  })
  check('vault/open gen0 发放 K0/K1', open0?.ok === true && Boolean(open0.key && open0.nextKey && open0.sig), `nextGen=${open0?.nextGen} fresh=${open0?.fresh}`)
  const commit = await mesh.hostedVault.hostCommit({ peerId: 'phone-selftest', depositId: prepare.vault.depositId, gen: 1 })
  check('vault/commit gen1', commit?.ok === true)
  const open1 = await mesh.hostedVault.hostOpen({
    peerId: 'phone-selftest',
    depositId: prepare.vault.depositId,
    gen: 1,
    challenge: 'selftest-challenge-2',
    archiveSha: prepare.vault.archiveSha,
    priority: 'dialog',
    kind: 'session',
    objectId: 'mock-session-1',
    variant: 'dialog',
  })
  check('vault/open gen1（热开柜第二轮）', open1?.ok === true && Boolean(open1.key && open1.nextKey))
  const stale = await mesh.hostedVault.hostOpen({
    peerId: 'phone-selftest',
    depositId: prepare.vault.depositId,
    gen: 0,
    challenge: 'stale',
    archiveSha: prepare.vault.archiveSha,
    priority: 'dialog',
    kind: 'session',
    objectId: 'mock-session-1',
    variant: 'dialog',
  })
  check('vault/open 旧 gen 重放被拒（gen-mismatch）', stale?.error === 'gen-mismatch', `error=${stale?.error}`)
  const wrongPeer = await mesh.hostedVault.hostOpen({
    peerId: 'other-phone',
    depositId: prepare.vault.depositId,
    gen: 1,
    challenge: 'x',
    archiveSha: prepare.vault.archiveSha,
    priority: 'dialog',
    kind: 'session',
    objectId: 'mock-session-1',
    variant: 'dialog',
  })
  check('vault/open 其它 peer 被拒（peer-mismatch）', wrongPeer?.error === 'peer-mismatch', `error=${wrongPeer?.error}`)
  const files = await mesh.data.runOp('files/list', { path: workspace })
  check('files/list', files.entries?.length >= 2, `entries=${files.entries?.length}`)
  const read = await mesh.data.runOp('files/read', { path: path.join(workspace, 'README.md') })
  check('files/read', read.lines?.length >= 3, `lines=${read.lineCount}`)

  const passed = checks.filter(item => item.ok).length
  process.stdout.write(`[selftest] ${passed}/${checks.length} PASS\n`)
  emit({ type: 'selftest', passed, total: checks.length, checks })
  await shutdown(passed === checks.length ? 0 : 1)
}

if (String(args.selftest ?? '0') === '1') {
  await runSelftest()
}

tick()
setInterval(tick, intervalMs)
if (process.stdin.isTTY || args.stdin === true || !process.stdin.isTTY) {
  const rl = readline.createInterface({ input: process.stdin })
  rl.on('line', line => void handleCommand(line))
  rl.on('close', () => {})
}
process.stdin.resume?.()
