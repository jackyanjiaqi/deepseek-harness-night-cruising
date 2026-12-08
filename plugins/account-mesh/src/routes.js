import { isSubDevice } from './account.js'
/**
 * Same-origin HTTP routes backing the settings panel.
 *
 * The routes expose mesh status, local trust management (trust, revoke,
 * reconnect) and the read-only remote workspace/session views the panel
 * renders. Nothing here writes to a peer.
 *
 * Every response that carries remote data reports its own transfer size
 * (`bytes`) so the browser can add it to the per-session fetched total. A
 * small in-memory cache keeps the session index and recent transcript pages,
 * so a non-forced refresh does not pull the same data from the peer again.
 */
const BASE = '/account-mesh'
const MAX_BODY = 64 * 1024
/** Session indexes kept per peer; the newest ones win. */
const INDEX_CACHE_MAX = 64
/** Transcript pages kept in the cache, across all sessions. */
const TRANSCRIPT_CACHE_MAX = 512
/**
 * How long a cached remote page stays usable. The peer's session keeps growing
 * while the reader is away, so a cached page must expire; `force=1` bypasses it
 * at once and the panel revalidates whenever a session is reopened.
 */
const CACHE_TTL_MS = 15000

export function registerRoutes(ctx, mesh, log, codec = null) {
  const webServer = ctx.get('webServer')
  if (!webServer) {
    log.warn('webServer is not mounted; the settings panel has no data source')
    return () => {}
  }
  const cache = new TransferCache()
  return webServer.register({
    kind: 'prefix',
    path: BASE,
    handler: async (req, res) => {
      try {
        const url = new URL(req.url ?? '/', 'http://mesh.local')
        const route = url.pathname.slice(BASE.length) || '/'
        // C-2 pairing-code enrollment runs before the owner-cookie check: the
        // phone does not hold a dsh session yet, so the single-use pairing code
        // (and its attempt/rate limits) is its credential. Every other route,
        // including the owner-authenticated direct enrollment, stays owner-only.
        if (route === '/api/enroll' && req.method === 'POST') {
          let body
          try {
            body = await readBody(req)
          } catch (error) {
            return json(res, error.status ?? 400, { error: error.message, code: 'bad-request' })
          }
          try {
            const result = mesh.enrollDevice({ body, address: req.socket?.remoteAddress })
            log.info(`account-mesh: pairing enrollment accepted for ${result.peer.deviceId}`)
            return json(res, 200, enrollmentResponse(mesh, result))
          } catch (error) {
            log.warn(`account-mesh: pairing enrollment refused: ${error.code ?? error.message}`)
            return json(res, error.status ?? 400, { error: error.message, code: error.code ?? 'enroll-failed' })
          }
        }
        const rejection = ctx.get('connection')?.requestRejection?.({ headers: req.headers })
        if (rejection) return json(res, rejection, { error: 'unauthorized' })
        // Owner-only handoff for "sign in the phone by QR": the advertised Web
        // root plus this process's launch token. The token inside the URL is
        // never logged; the response is no-store via json() below.
        if (route === '/api/phone-login' && req.method === 'GET') {
          const info = phoneLoginInfo(ctx)
          return json(res, info.status, info.body)
        }
        if (route === '/api/state' && req.method === 'GET') {
          return json(res, 200, {
            ...mesh.state(),
            tailscale: await mesh.tailscaleStatus(),
            channels: mesh.channels(),
            localTest: localTestStatus(mesh),
            transfer: codec ? codec.state() : null,
          })
        }
        if (route === '/api/site-links' && req.method === 'GET') {
          if (!codec) {
            return json(res, 503, {
              links: { download: null, featured: null },
              linksStatus: 'error',
              linksFetchedAt: null,
            })
          }
          if (isTruthy(url.searchParams.get('force'))) await codec.refreshLinks({ force: true })
          const transfer = codec.state()
          return json(res, 200, {
            links: transfer.links,
            linksStatus: transfer.linksStatus,
            linksFetchedAt: transfer.linksFetchedAt,
          })
        }
        if (route === '/api/codec' && req.method === 'POST') {
          if (!codec) return json(res, 503, { error: 'codec controller is unavailable', code: 'codec-unavailable' })
          const body = await readBody(req)
          if (typeof body.enabled !== 'boolean') return json(res, 400, { error: 'enabled must be a boolean' })
          const result = codec.setEnabled(body.enabled)
          if (result?.ok === false) {
            const status = result.code === 'edition-requires-night-cruising' ? 409 : 500
            return json(res, status, {
              error: result.error ?? result.code ?? 'codec update failed',
              code: result.code ?? 'codec-failed',
            })
          }
          return json(res, 200, { ok: true, transfer: result })
        }
        if (route === '/api/tree' && req.method === 'GET') {
          const [tree, sub] = await Promise.all([buildTree(mesh, log), subaccountList(ctx)])
          const main = await mainProfile(mesh)
          for (const node of tree.peers) Object.assign(node,main)
          const nodes = await Promise.all(sub.peers.map(async peer => {
            if (!peer.readable) return peer
            try {
              const catalog = await ctx.get('subaccountWorkspaces').read(peer.deviceId,'catalog',{})
              return {...peer,workspaces:groupSessions(catalog.workspaces,catalog.sessions)}
            } catch(error) { return {...peer,error:error.message} }
          }))
          const realSub = nodes.some(peer=>peer.online)
          return json(res,200,{...tree,accounts:[...(mesh.account?.status==='ready'?[main]:[]),...sub.accounts],
            peers:[...tree.peers.filter(p=>!realSub || p.deviceId!=='local-test'),...nodes]})
        }
        // Lightweight peer snapshot for surfaces outside the panel (the
        // session-row association menu and the composer chip): only peers that
        // can actually be read right now, plus the local test peer while it is
        // visible. No remote RPC runs here.
        if (route === '/api/peers' && req.method === 'GET') {
          const sub = await subaccountList(ctx)
          const main = associationPeers(mesh).filter(p=>p.deviceId!=='local-test' || !sub.peers.some(s=>s.online))
          return json(res,200,{peers:[...main,...sub.peers.filter(p=>p.readable)],generatedAt:Date.now()})
        }
        if (route === '/api/sessions/index' && req.method === 'GET') {
          const peer = String(url.searchParams.get('peer') ?? '')
          const sessionId = String(url.searchParams.get('sessionId') ?? '')
          if (!peer || !sessionId) return json(res, 400, { error: 'peer and sessionId are required' })
          const force = isTruthy(url.searchParams.get('force'))
          const key = `${peer}\u0000${sessionId}`
          if (!force && !isSubDevice(peer)) {
            const hit = cache.getIndex(key)
            if (hit) return json(res, 200, { ...hit.value, cached: true, bytes: 0 })
          }
          try {
            const index = await readRemote(mesh, peer, 'sessions/index', { sessionId })
            const bytes = Buffer.byteLength(JSON.stringify(index), 'utf8')
            if (!isSubDevice(peer)) cache.putIndex(key, index, bytes)
            return json(res, 200, { ...index, cached: false, bytes })
          } catch (error) {
            return json(res, 502, { error: error.message, code: error.code ?? 'remote-failed' })
          }
        }
        if (route === '/api/transcript' && req.method === 'GET') {
          const peer = String(url.searchParams.get('peer') ?? '')
          const sessionId = String(url.searchParams.get('sessionId') ?? '')
          if (!peer || !sessionId) return json(res, 400, { error: 'peer and sessionId are required' })
          const fromSeq = Number(url.searchParams.get('fromSeq') ?? 0) || 0
          const limit = Number(url.searchParams.get('limit') ?? 200) || 200
          const force = isTruthy(url.searchParams.get('force'))
          const key = `${peer}\u0000${sessionId}\u0000${fromSeq}\u0000${limit}`
          if (!force && !isSubDevice(peer)) {
            const hit = cache.getPage(key)
            if (hit) return json(res, 200, { ...hit.value, cached: true, bytes: 0 })
          }
          try {
            const page = await readRemote(mesh, peer, 'sessions/events', { sessionId, fromSeq, limit })
            const bytes = Buffer.byteLength(JSON.stringify(page), 'utf8')
            if (!isSubDevice(peer)) cache.putPage(key, page, bytes)
            return json(res, 200, { ...page, cached: false, bytes })
          } catch (error) {
            return json(res, 502, { error: error.message, code: error.code ?? 'remote-failed' })
          }
        }
        if (route === '/api/fetch' && req.method === 'POST') {
          const body = await readBody(req)
          const peer = String(body.peer ?? '')
          const sessionId = String(body.sessionId ?? '')
          if (!peer || !sessionId) return json(res, 400, { error: 'peer and sessionId are required' })
          try {
            const result = await mesh.fetchSession(peer, sessionId, {
              priority: body.priority === 'none' ? 'none' : 'dialog',
            })
            return json(res, 200, { ok: true, ...result })
          } catch (error) {
            return json(res, 502, { error: error.message, code: error.code ?? 'fetch-failed' })
          }
        }
        if (route === '/api/transfer/dialog' && req.method === 'GET') {
          const transferId = String(url.searchParams.get('transferId') ?? '')
          if (!transferId) return json(res, 400, { error: 'transferId is required' })
          return json(res, 200, mesh.transfer.dialog(transferId))
        }
        if (route === '/api/vault/host' && req.method === 'GET') {
          return json(res, 200, { ok: true, vault: await mesh.hostedVaultState() })
        }
        if (route === '/api/vault/host/root' && req.method === 'POST') {
          const body = await readBody(req)
          const peer = String(body.peer ?? '')
          const root = String(body.root ?? '')
          if (!peer || !root) return json(res, 400, { error: 'peer and root are required' })
          try {
            const saved = await mesh.setVaultRoot(peer, root)
            return json(res, 200, { ok: true, root: saved, vault: await mesh.hostedVaultState() })
          } catch (error) {
            return json(res, 400, { error: error.message, code: error.code ?? 'vault-bad-directory' })
          }
        }
        if (route === '/api/vault/host/open' && req.method === 'POST') {
          const body = await readBody(req)
          const peer = String(body.peer ?? '')
          if (!peer) return json(res, 400, { error: 'peer is required' })
          try {
            return json(res, 200, { ok: true, root: await mesh.openVaultDir(peer) })
          } catch (error) {
            return json(res, 400, { error: error.message, code: error.code ?? 'vault-no-root' })
          }
        }
        if (route === '/api/vault/host/deny' && req.method === 'POST') {
          const body = await readBody(req)
          const id = String(body.id ?? '')
          if (!id) return json(res, 400, { error: 'id is required' })
          await mesh.denyVaultPending(id)
          return json(res, 200, { ok: true, vault: await mesh.hostedVaultState() })
        }
        if (route === '/api/vault/host/delete' && req.method === 'POST') {
          const body = await readBody(req)
          const peer = String(body.peer ?? '')
          if (!peer) return json(res, 400, { error: 'peer is required' })
          const result = await mesh.deletePeerVault(peer)
          return json(res, 200, { ok: true, ...result, vault: await mesh.hostedVaultState() })
        }
        if (route === '/api/vault/host/release' && req.method === 'POST') {
          const body = await readBody(req)
          const id = String(body.id ?? '')
          const action = String(body.action ?? '')
          if (!id || !['approve', 'deny'].includes(action)) return json(res, 400, { error: 'id and action are required' })
          const ok = action === 'approve' ? await mesh.approveVaultRelease(id) : await mesh.denyVaultRelease(id)
          return json(res, 200, { ok, vault: await mesh.hostedVaultState() })
        }
        if (route === '/api/vault/host/policy' && req.method === 'POST') {
          const body = await readBody(req)
          try {
            const policy = await mesh.setVaultOwnerPolicy({
              release: body.release === undefined ? undefined : String(body.release),
              keyTtlMs: body.keyTtlMs === undefined ? undefined : Number(body.keyTtlMs),
              retentionDays: body.retentionDays === undefined ? undefined : Number(body.retentionDays),
            })
            return json(res, 200, { ok: true, policy, vault: await mesh.hostedVaultState() })
          } catch (error) {
            return json(res, 400, { error: error.message, code: error.code ?? 'vault-bad-policy' })
          }
        }
        if (route === '/api/vault/revoke' && req.method === 'POST') {
          const body = await readBody(req)
          const peer = String(body.peer ?? '')
          if (!peer) return json(res, 400, { error: 'peer is required' })
          return json(res, 200, { ok: true, ...(await mesh.revokeVaultPeer(peer)) })
        }
        if (route === '/api/vault/clear' && req.method === 'POST') {
          const vault = await mesh.clearVault()
          return json(res, 200, { ok: true, vault })
        }
        if (route === '/api/cache/clear' && req.method === 'POST') {
          cache.clear()
          return json(res, 200, { ok: true })
        }
        if (route === '/api/channels' && req.method === 'GET') {
          return json(res, 200, { channels: mesh.channels() })
        }
        if (route === '/api/probe' && req.method === 'POST') {
          const body = await readBody(req)
          const target = String(body.target ?? '')
          const channel = String(body.channel ?? 'lan')
          if (!target) return json(res, 400, { error: 'target is required' })
          try {
            return json(res, 200, await mesh.probe(target, channel))
          } catch (error) {
            return json(res, 502, { error: error.message, code: error.code ?? 'probe-failed' })
          }
        }
        if (route === '/api/refresh-network' && req.method === 'POST') {
          try {
            return json(res, 200, { ok: true, channels: await mesh.refreshNetwork() })
          } catch (error) {
            return json(res, 502, { error: error.message, code: error.code ?? 'refresh-failed' })
          }
        }
        if (route === '/api/local-test' && req.method === 'GET') {
          return json(res, 200, localTestStatus(mesh))
        }
        if (route === '/api/local-test' && req.method === 'POST') {
          const body = await readBody(req)
          if (typeof body.enabled !== 'boolean') return json(res, 400, { error: 'enabled must be a boolean' })
          mesh.config.localSessionTest = body.enabled
          log.info(`account-mesh: local test peer ${body.enabled ? 'enabled' : 'disabled'} from the panel`)
          return json(res, 200, localTestStatus(mesh))
        }
        // C-2 owner-authenticated enrollment surface: show the pairing code,
        // issue a ticket to an already-authenticated owner Remote client, and
        // revoke one ticket (which also revokes its trust entry).
        if (route === '/api/enroll' && req.method === 'GET') {
          return json(res, 200, mesh.enrollmentState())
        }
        if (route === '/api/enroll/pairing' && req.method === 'POST') {
          const body = await readBody(req)
          const pairing = mesh.createPairingCode({ rotate: body.rotate === true })
          return json(res, 200, { ok: true, pairing, enrollment: mesh.enrollmentState() })
        }
        if (route === '/api/enroll/pairing/cancel' && req.method === 'POST') {
          mesh.cancelPairingCode()
          return json(res, 200, { ok: true, enrollment: mesh.enrollmentState() })
        }
        if (route === '/api/enroll/direct' && req.method === 'POST') {
          const body = await readBody(req)
          try {
            const result = mesh.enrollDeviceAsOwner({ body })
            log.info(`account-mesh: owner enrollment issued a device ticket for ${result.peer.deviceId}`)
            return json(res, 200, enrollmentResponse(mesh, result))
          } catch (error) {
            log.warn(`account-mesh: owner enrollment refused: ${error.code ?? error.message}`)
            return json(res, error.status ?? 400, { error: error.message, code: error.code ?? 'enroll-failed' })
          }
        }
        if (route === '/api/enroll/ticket/revoke' && req.method === 'POST') {
          const body = await readBody(req)
          const ticketId = String(body.ticketId ?? '')
          if (!ticketId) return json(res, 400, { error: 'ticketId is required' })
          try {
            return json(res, 200, mesh.revokeDeviceTicket(ticketId))
          } catch (error) {
            return json(res, error.code === 'ticket-unknown' ? 404 : 400, { error: error.message, code: error.code ?? 'ticket-revoke-failed' })
          }
        }
        // Answer one pending first-contact trust request: trust it, or refuse it
        // (a durable revocation, so the account rule cannot re-trust it later).
        if (route === '/api/trust-request' && req.method === 'POST') {
          const body = await readBody(req)
          const deviceId = String(body.deviceId ?? '')
          if (!deviceId) return json(res, 400, { error: 'deviceId is required' })
          if (body.decision === 'trust') {
            const result = mesh.pair(deviceId)
            mesh.reconnect(deviceId)
            return json(res, 200, { ok: true, decision: 'trust', deviceId, trustedAt: result.entry.trustedAt, rebound: result.rebound })
          }
          if (body.decision === 'refuse') {
            const revoked = mesh.forget(deviceId)
            return json(res, 200, { ok: true, decision: 'refuse', deviceId, revoked, revokedAt: mesh.trust.get(deviceId)?.revokedAt ?? null })
          }
          return json(res, 400, { error: 'decision must be trust or refuse' })
        }
        if (route === '/api/pair' && req.method === 'POST') {
          const body = await readBody(req)
          const deviceId = String(body.deviceId ?? '')
          if (!deviceId) return json(res, 400, { error: 'deviceId is required' })
          const result = mesh.pair(deviceId)
          mesh.reconnect(deviceId)
          return json(res, 200, { ok: true, deviceId, trustedAt: result.entry.trustedAt, rebound: result.rebound })
        }
        if (route === '/api/forget' && req.method === 'POST') {
          const body = await readBody(req)
          const deviceId = String(body.deviceId ?? '')
          if (!deviceId) return json(res, 400, { error: 'deviceId is required' })
          const revoked = mesh.forget(deviceId)
          return json(res, 200, { ok: revoked, deviceId, revokedAt: mesh.trust.get(deviceId)?.revokedAt ?? null })
        }
        if (route === '/api/reconnect' && req.method === 'POST') {
          const body = await readBody(req)
          const deviceId = String(body.deviceId ?? '')
          if (!deviceId) return json(res, 400, { error: 'deviceId is required' })
          mesh.reconnect(deviceId)
          return json(res, 200, { ok: true })
        }
        return json(res, 404, { error: 'not found' })
      } catch (error) {
        log.warn(`panel route failed: ${error.message}`)
        if (res.headersSent) {
          try {
            res.end()
          } catch {
            // ignore
          }
          return
        }
        return json(res, error.status ?? 500, { error: error.message })
      }
    },
  })
}

/**
 * Remote workspaces with their sessions, grouped as a tree. Only verified
 * peers are queried; every remote failure stays attached to that peer instead
 * of failing the whole panel.
 */
async function subaccountList(ctx) {
  const source=ctx.get('subaccountWorkspaces')
  return source?source.list():{accounts:[],peers:[]}
}

const profiles = new WeakMap()
async function mainProfile(mesh) {
  const accountId='main-'+(mesh.account?.accountTag ?? 'local')
  const base={accountId,accountName:'DeepSeek',avatar:null}
  if(mesh.account?.status!=='ready')return base
  const cached=profiles.get(mesh)
  if(cached?.accountId===accountId && Date.now()<cached.until)return cached.value
  let value=base
  try {
    const profile=await mesh.ctx.get('deepseekAccount')?.getProfile({version:mesh.version,locale:'zh',timezoneOffsetSeconds:0})
    if(profile?.status==='ready' && profile.value.id===mesh.account.userId) {
      const {avatarUrl,name}=profile.value
      value={accountId,accountName:name || 'DeepSeek',avatar:/^https:\/\//i.test(avatarUrl ?? '')?avatarUrl:null}
    }
  } catch {}
  profiles.set(mesh,{accountId,value,until:Date.now()+60000})
  return value
}

async function buildTree(mesh, log) {
  const peers = mesh.peerViews()
  const nodes = []
  for (const peer of peers) {
    const node = {
      online: peer.online === true,
      deviceId: peer.deviceId,
      shortId: peer.shortId,
      name: peer.name,
      source: peer.source,
      address: peer.address,
      rttMs: peer.rttMs,
      version: peer.version ?? null,
      // M2/C-2 display fields, so the tree hover matches the settings card.
      deviceType: peer.deviceType ?? null,
      via: peer.via ?? null,
      tagless: peer.tagless === true,
      transfer: peer.transfer ?? null,
      workspaces: [],
      error: null,
      lastSeenAt: peer.lastSeenAt ?? null,
    }
    if (!(peer.online && peer.verified)) {
      nodes.push(node)
      continue
    }
    try {
      const [workspaces, sessions] = await Promise.all([
        mesh.call(peer.deviceId, 'workspaces/list', {}),
        mesh.call(peer.deviceId, 'sessions/list', { limit: 500 }),
      ])
      node.workspaces = groupSessions(workspaces?.workspaces ?? [], sessions?.sessions ?? [])
    } catch (error) {
      node.error = error.message
      log.warn(`tree for ${peer.shortId} failed: ${error.message}`)
    }
    nodes.push(node)
  }
  // Test-only local peer: serve this Host's own sessions through the same tree
  // shape, so the panel UI can be rendered against real session data without
  // a WebRTC peer. Hidden as soon as a real peer is verified, so test rows never
  // mix with live remote data.
  if (mesh.config.localSessionTest && !hasRealVerifiedPeer(mesh)) {
    try {
      const [workspaces, sessions] = await Promise.all([
        mesh.data.listWorkspaces(),
        mesh.data.listSessions({ limit: 500 }),
      ])
      nodes.push({
        online: true,
        verified: true,
        deviceId: 'local-test',
        deviceType: 'desktop',
        shortId: 'local-test',
        name: 'local-test',
        source: 'local',
        address: null,
        rttMs: 0,
        workspaces: groupSessions(workspaces?.workspaces ?? [], sessions?.sessions ?? []),
        error: null,
        lastSeenAt: Date.now(),
      })
    } catch (error) {
      log.warn(`local test tree failed: ${error.message}`)
    }
  }
  return { peers: nodes, generatedAt: Date.now() }
}

/**
 * One read-only remote operation, or the same operation served from this Host
 * for the test-only local peer. The local path goes through the DataPlane, so
 * it produces exactly the shape a remote peer would.
 */
async function readRemote(mesh, peer, op, params) {
  if (isSubDevice(peer)) return mesh.readSubWorkspace(peer,op,params)
  if (peer === 'local-test') {
    if (!(mesh.config.localSessionTest && !hasRealVerifiedPeer(mesh))) {
      throw Object.assign(new Error('local test peer is hidden while a real peer is connected'), { code: 'local-test-hidden' })
    }
    return mesh.data.runOp(op, params)
  }
  return mesh.call(peer, op, params)
}

/** `force=1` / `force=true` bypasses the transfer cache; anything else reads it. */
function isTruthy(value) {
  return value === '1' || value === 'true' || value === 'yes'
}

/**
 * Bounded LRU-ish cache for the data the panel pulls from peers. Values are
 * stored with the byte size they were transferred at, so a cache hit can be
 * reported honestly as "served locally, 0 bytes fetched from the peer".
 */
class TransferCache {
  constructor() {
    this.indexes = new Map()
    this.pages = new Map()
  }

  /** One cached entry, or null when it has expired. */
  #fresh(entry) {
    if (!entry) return null
    if (Date.now() - entry.at > CACHE_TTL_MS) return null
    return entry
  }

  getIndex(key) {
    return this.#fresh(this.indexes.get(key))
  }

  putIndex(key, value, bytes) {
    this.indexes.delete(key)
    this.indexes.set(key, { value, bytes, at: Date.now() })
    while (this.indexes.size > INDEX_CACHE_MAX) this.indexes.delete(this.indexes.keys().next().value)
  }

  getPage(key) {
    return this.#fresh(this.pages.get(key))
  }

  putPage(key, value, bytes) {
    this.pages.delete(key)
    this.pages.set(key, { value, bytes, at: Date.now() })
    while (this.pages.size > TRANSCRIPT_CACHE_MAX) this.pages.delete(this.pages.keys().next().value)
  }

  clear() {
    this.indexes.clear()
    this.pages.clear()
  }
}

/** Peers a local session may associate with: online, authenticated, trusted; plus the visible local test peer. */
function associationPeers(mesh) {
  const peers = mesh.peerViews()
    .filter(peer => peer.deviceId !== 'local-test' && peer.online === true && peer.verified === true && peer.trusted === true)
    .map(peer => ({
      deviceId: peer.deviceId,
      shortId: peer.shortId,
      name: peer.name,
      online: peer.online === true,
      verified: peer.verified === true,
      trusted: peer.trusted === true,
      source: peer.source,
      rttMs: peer.rttMs ?? null,
      deviceType: peer.deviceType ?? null,
      version: peer.version ?? null,
    }))
  if (mesh.config.localSessionTest && !hasRealVerifiedPeer(mesh)) {
    peers.push({
      deviceId: 'local-test',
      shortId: 'local-test',
      name: 'local-test',
      online: true,
      verified: true,
      trusted: true,
      source: 'local',
      rttMs: 0,
      deviceType: null,
      version: null,
    })
  }
  return peers
}

/** A real peer is online and authenticated; while one exists the local test peer stays hidden. */
function hasRealVerifiedPeer(mesh) {
  return mesh.peerViews().some(peer => peer.deviceId !== 'local-test' && peer.online === true && peer.verified === true)
}

/** Local test peer status for the settings toggle. */
function localTestStatus(mesh) {
  const hiddenByRealPeer = hasRealVerifiedPeer(mesh)
  return {
    enabled: mesh.config.localSessionTest === true,
    visible: mesh.config.localSessionTest === true && !hiddenByRealPeer,
    hiddenByRealPeer,
  }
}

/** Group sessions under their workspace (or their cwd when no workspace matches). */
/** Last path segment for display; the full path stays available for hover details. */
function lastSegment(pathText) {
  const text = String(pathText ?? '').replace(/[\\/]+$/, '')
  const parts = text.split(/[\\/]/)
  return parts[parts.length - 1] || text
}

function groupSessions(workspaces, sessions) {
  const groups = new Map()
  for (const workspace of workspaces) {
    const key = String(workspace.path ?? workspace.id ?? workspace.title ?? '').toLowerCase()
    groups.set(key, {
      id: workspace.id ?? key,
      title: workspace.title ?? workspace.path ?? key,
      // Display name: the last path segment; the full path stays in `path` for the hover tooltip.
      name: lastSegment(workspace.path ?? workspace.title ?? key),
      path: workspace.path ?? null,
      sessions: [],
    })
  }
  for (const session of sessions) {
    const key = String(session.cwd ?? '').toLowerCase()
    let group = groups.get(key)
    if (!group) {
      group = { id: `cwd:${key}`, title: session.cwd ?? '', name: lastSegment(session.cwd ?? ''), path: session.cwd ?? null, sessions: [] }
      groups.set(key, group)
    }
    group.sessions.push(session)
  }
  const result = [...groups.values()]
  for (const workspace of result) {
    workspace.sessions.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  }
  result.sort((a, b) => String(a.title).localeCompare(String(b.title)))
  return result
}

/** Loopback names a phone cannot dial; used to warn instead of showing a dead QR. */
function isLoopbackHostname(host) {
  const value = String(host ?? '').toLowerCase().replace(/^\[|\]$/g, '')
  return value === 'localhost' || value === '::1' || value === '0.0.0.0' || value === '::' || /^127\./.test(value)
}

/**
 * Owner-side phone-login handoff: the advertised Web root plus this process's
 * launch token. Only the owner-cookie fence may reach this body; the URL/token
 * is never written to a log line. Pure enough to unit-test with a fake ctx.
 * @param {{ get?: (name: string) => unknown }} ctx
 * @param {{ now?: () => number }} [options]
 * @returns {{ status: number, body: object }}
 */
export function phoneLoginInfo(ctx, { now = Date.now } = {}) {
  const webServer = ctx?.get?.('webServer')
  if (!webServer || typeof webServer.getOrigin !== 'function') {
    return { status: 503, body: { error: 'webServer 服务未就绪，无法生成手机登录链接', code: 'web-server-unavailable' } }
  }
  const connection = ctx?.get?.('connection')
  if (!connection || typeof connection.authenticatedUrl !== 'function') {
    return { status: 503, body: { error: 'connection 服务未就绪，无法生成带登录令牌的链接', code: 'connection-unavailable' } }
  }
  let origin
  try {
    origin = webServer.getOrigin()
  } catch (error) {
    return { status: 503, body: { error: `Web 监听尚未就绪：${error instanceof Error ? error.message : String(error)}`, code: 'web-server-not-listening' } }
  }
  let advertisedUrl = null
  try {
    const webApp = ctx?.get?.('webApp')
    if (webApp && typeof webApp.getAdvertisedUrl === 'function') advertisedUrl = webApp.getAdvertisedUrl() ?? null
  } catch {
    advertisedUrl = null
  }
  const base = advertisedUrl ?? origin
  let url
  try {
    url = connection.authenticatedUrl(base)
  } catch (error) {
    return { status: 503, body: { error: `无法生成登录链接：${error instanceof Error ? error.message : String(error)}`, code: 'authenticated-url-failed' } }
  }
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return { status: 500, body: { error: '生成的登录链接不是合法 URL', code: 'bad-url' } }
  }
  const host = parsed.hostname
  const loopbackOnly = isLoopbackHostname(host)
  const scheme = parsed.protocol.replace(/:$/, '')
  const port = parsed.port !== '' ? Number(parsed.port) : (scheme === 'https' ? 443 : 80)
  const note = loopbackOnly
    ? `当前 dsh Web 仅监听回环地址（${host}:${port}），手机无法直接访问：请在启动 dsh Web 时绑定本机 LAN/Tailscale 地址（--host <LAN-IP>），或在 web-app 配置 publicUrl 指向手机可达入口并把该 authority 加入 connection.trustedHosts；此链接仍可用于本机浏览器。`
    : `手机与电脑需在同一 LAN/Tailscale 且能访问 ${scheme}://${host}:${port}；该链接携带 owner 权限的 launch token，请勿外传或截图；dsh 重启后 token 变化，需要重新扫码。`
  return {
    status: 200,
    body: {
      ok: true,
      url,
      origin,
      advertisedUrl,
      scheme,
      host,
      port,
      loopbackOnly,
      generatedAt: new Date(now()).toISOString(),
      note,
    },
  }
}

/**
 * One enrollment answer: the signed ticket, the account facts the device needs
 * to announce itself (accountTag is broadcast by discovery anyway), and the
 * Host binding for the ticket. No token and no account id are included.
 */
function enrollmentResponse(mesh, result) {
  return {
    ok: true,
    ticket: result.ticket,
    peer: result.peer,
    accountTag: mesh.accountTag,
    host: { deviceId: mesh.deviceId, fingerprint: mesh.identity.fingerprint },
    trustedAt: result.trustedAt,
    expiresAt: result.expiresAt,
    rebound: result.rebound === true,
  }
}

function json(res, status, body) {
  const payload = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(payload)
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw Object.assign(new Error('request body is too large'), { status: 413 })
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('request body must be JSON'), { status: 400 })
  }
}
