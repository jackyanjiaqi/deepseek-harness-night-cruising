/**
 * Same-origin filesystem bridge for the Night Cruising sidebar directory tree.
 *
 * DSH exposes directory *picking* and Workspace-confined file reads to the
 * browser, but no verb that lists a directory including its files, creates a
 * subdirectory outside a picker dialog, or removes a directory. The sidebar
 * directory tree needs all three. This module adds them as loopback-only
 * plugin routes instead of widening an official Remote namespace.
 *
 * Threat model, stated plainly: the allowed root travels with the request, so
 * the containment check stops a *path* from escaping its root (including a
 * symlinked child) but does not by itself prove the caller is entitled to the
 * root. The controls that do are the loopback default bind, the browser
 * admission check every request passes, and the one-time confirmation token
 * every non-empty removal must present. See README.md.
 */
import {scriptRunner} from './script-runner.js'
import {localOwner,inspectEntry} from './script-plan.js'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

const BASE = '/nc-ws-fs'
const MAX_BODY = 64 * 1024
const MAX_LIST_ENTRIES = 5000
const TOKEN_TTL_MS = 120_000

/** Errors carry a stable code the Client half can branch on. */
class RouteError extends Error {
  /**
   * @param {string} message - human-readable reason.
   * @param {string} code - stable machine code.
   * @param {number} [status] - HTTP status, 400 by default.
   */
  constructor(message, code, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

function json(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > MAX_BODY) {
        reject(new RouteError('请求体过大', 'nc-ws-fs/body-too-large', 413))
        req.destroy()
      }
    })
    req.on('end', () => {
      if (body.trim() === '') return resolve({})
      try {
        resolve(JSON.parse(body))
      } catch {
        reject(new RouteError('请求体不是合法 JSON', 'nc-ws-fs/bad-json'))
      }
    })
    req.on('error', reject)
  })
}

/** Normalize a caller path to an absolute POSIX-spelled path. */
function absolute(input, field) {
  const value = typeof input === 'string' ? input.trim() : ''
  if (value === '') throw new RouteError(`${field} 不能为空`, 'nc-ws-fs/missing-argument')
  if (!path.isAbsolute(value)) throw new RouteError(`${field} 必须是绝对路径`, 'nc-ws-fs/relative-path')
  return path.resolve(value)
}

/**
 * Resolve a path and prove it stays inside its declared root.
 * @param {string} root - caller-declared root directory.
 * @param {string} target - path to check.
 * @param {string} field - request field name used in errors.
 * @returns {Promise<{ root: string, target: string }>} resolved real paths.
 */
async function contained(root, target, field) {
  const realRoot = await fs.realpath(root).catch(() => {
    throw new RouteError(`${field} 不存在或不是目录`, 'nc-ws-fs/root-missing', 404)
  })
  const rootStat = await fs.stat(realRoot).catch(() => {
    throw new RouteError(`${field} 不存在或不是目录`, 'nc-ws-fs/root-missing', 404)
  })
  if (!rootStat.isDirectory()) throw new RouteError(`${field} 不是目录`, 'nc-ws-fs/root-not-directory')
  const realTarget = await fs.realpath(target).catch(() => {
    throw new RouteError(`${field} 不存在`, 'nc-ws-fs/target-missing', 404)
  })
  const relative = path.relative(realRoot, realTarget)
  // `..` on its own is the parent directory, so it must be rejected alongside
  // the `../...` prefix; an absolute result means the paths share no root.
  const inside = relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
  if (relative === '' || inside) return { root: realRoot, target: realTarget }
  throw new RouteError(`${field} 越出了声明的根目录`, 'nc-ws-fs/outside-root', 403)
}

/** Count direct children, capped so a huge directory cannot stall the check. */
async function countEntries(directory) {
  const entries = await fs.readdir(directory)
  return Math.min(entries.length, MAX_LIST_ENTRIES + 1)
}

/** One-time confirmation tokens for non-empty removals. */
function createTokenStore() {
  const tokens = new Map()
  const sweep = () => {
    const now = Date.now()
    for (const [token, expiry] of tokens) if (expiry <= now) tokens.delete(token)
  }
  return {
    /**
     * Mint a single-use token.
     * @returns {{ token: string, expiresIn: number }} token and its lifetime in ms.
     */
    issue() {
      sweep()
      const token = crypto.randomBytes(24).toString('base64url')
      tokens.set(token, Date.now() + TOKEN_TTL_MS)
      return { token, expiresIn: TOKEN_TTL_MS }
    },
    /**
     * Consume a token; a second use of the same token fails.
     * @param {unknown} token - candidate token.
     * @returns {boolean} whether the token was valid and is now spent.
     */
    consume(token) {
      sweep()
      if (typeof token !== 'string' || !tokens.has(token)) return false
      tokens.delete(token)
      return true
    },
  }
}

/**
 * Install the bridge routes.
 * @param {any} ctx - Host context with `webServer`.
 * @param {object} [config] - optional row config.
 * @param {any} [log] - plugin logger.
 * @param {string|null} [version] - plugin version read from package.json.
 * @returns {() => void} unregister.
 */
export function registerRoutes(ctx, config = {}, log = { info() {}, warn() {} }, version = null) {
  const tokens = createTokenStore()
  const scripts=scriptRunner(ctx)
  const unregister=ctx.webServer.register({
    kind: 'prefix',
    path: BASE,
    handler: async (req, res, peer) => {
      try {
        const rejection = ctx.get('connection')?.requestRejection?.({ headers: req.headers })
        if (rejection) return json(res, 403, { ok: false, error: 'unauthorized', code: 'nc-ws-fs/unauthorized' })
        const url = new URL(req.url ?? '/', 'http://nc-workspace-fs.local')
        const route = url.pathname.slice(BASE.length) || '/'

        if (route.startsWith('/api/scripts/')) {
          if(!localOwner(req,peer))return json(res,403,{ok:false,code:'owner-required'})
          const result=await scripts.command(route.slice('/api/scripts/'.length),await readBody(req))
          return json(res,200,{ok:true,...result})
        }
        if (route === '/api/health' && req.method === 'GET') {
          return json(res, 200, { ok: true, version })
        }

        if (route === '/api/list' && req.method === 'GET') {
          const root = absolute(url.searchParams.get('root'), 'root')
          const target = absolute(url.searchParams.get('path'), 'path')
          const { target: real } = await contained(root, target, 'path')
          const stat = await fs.stat(real)
          if (!stat.isDirectory()) throw new RouteError('path 不是目录', 'nc-ws-fs/not-directory')
          const listed = await fs.readdir(real, { withFileTypes: true })
          const entries = []
          for (const entry of listed) {
            if (entries.length >= MAX_LIST_ENTRIES) break
            const entryPath = path.join(real, entry.name)
            let type = 'other'
            let size
            try {
              const entryStat = await fs.stat(entryPath)
              type = entryStat.isDirectory() ? 'directory' : entryStat.isFile() ? 'file' : 'other'
              if (type === 'file') size = entryStat.size
            } catch {
              // A child that vanished or is unreadable still names the row.
              type = 'other'
            }
            entries.push({ name: entry.name, path: entryPath, type, ...(size === undefined ? {} : { size }) })
          }
          entries.sort((left, right) => (left.type === right.type
            ? left.name.localeCompare(right.name)
            : left.type === 'directory' ? -1 : 1))
          const scriptAccess=peer?.principal?.kind==='owner' &&
            ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)
          if(scriptAccess)for(const item of entries){
            if(item.name==='package.json' && item.type==='file'){
              item.tasks=await inspectEntry({root,path:item.path}).then(i=>i.summary.tasks).catch(()=>[])
            }
          }
          return json(res, 200, { ok: true, ...(scriptAccess?{scriptAccess:scripts.grant(root,real)}:{}), path: real, truncated: entries.length >= MAX_LIST_ENTRIES, entries })
        }

        if (route === '/api/mkdir' && req.method === 'POST') {
          const body = await readBody(req)
          const root = absolute(body.root, 'root')
          const parent = absolute(body.path, 'path')
          const name = typeof body.name === 'string' ? body.name.trim() : ''
          if (name === '') throw new RouteError('name 不能为空', 'nc-ws-fs/missing-argument')
          if (name.includes('/') || name.includes('\\') || name === '.' || name === '..') {
            throw new RouteError('name 不能包含路径分隔符', 'nc-ws-fs/bad-name')
          }
          const { target: realParent } = await contained(root, parent, 'path')
          const parentStat = await fs.stat(realParent)
          if (!parentStat.isDirectory()) throw new RouteError('path 不是目录', 'nc-ws-fs/not-directory')
          const created = path.join(realParent, name)
          await fs.mkdir(created)
          return json(res, 200, { ok: true, path: created })
        }

        if (route === '/api/remove' && req.method === 'POST') {
          const body = await readBody(req)
          const root = absolute(body.root, 'root')
          const target = absolute(body.path, 'path')
          const { target: real } = await contained(root, target, 'path')
          if (real === path.parse(real).root) throw new RouteError('不能删除文件系统根目录', 'nc-ws-fs/refused-root', 403)
          const stat = await fs.stat(real)
          if (!stat.isDirectory()) throw new RouteError('path 不是目录', 'nc-ws-fs/not-directory')
          const entryCount = await countEntries(real)
          if (entryCount > 0 && body.confirm !== true) {
            const issued = tokens.issue()
            return json(res, 200, { ok: true, needsConfirm: true, entryCount, ...issued })
          }
          if (entryCount > 0 && body.confirm === true) {
            // A spent or expired token re-issues a challenge so a slow confirm
            // retries instead of failing; a request that never carried a token
            // is a protocol error and stays one.
            if (typeof body.token !== 'string' || body.token === '') {
              throw new RouteError('缺少确认令牌', 'nc-ws-fs/confirm-token')
            }
            if (!tokens.consume(body.token)) {
              const refreshed = tokens.issue()
              return json(res, 200, { ok: true, needsConfirm: true, entryCount, ...refreshed })
            }
          }
          await fs.rm(real, { recursive: true, force: true })
          log.info(`nc-workspace-fs: removed ${real}`)
          return json(res, 200, { ok: true, removed: real })
        }

        return json(res, 404, { ok: false, error: '未知路由', code: 'nc-ws-fs/unknown-route' })
      } catch (error) {
        const status = error.status || 500
        const code = error.status ? error.code : 'nc-ws-fs/internal'
        if (status >= 500) log.warn('nc-workspace-fs: route failed:', error)
        return json(res, status, { ok: false, error: error instanceof Error ? error.message : String(error), code })
      }
    },
  })
  return ()=>{scripts.dispose();unregister()}
}