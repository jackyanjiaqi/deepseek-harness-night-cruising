import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { registerRoutes } from '../src/routes.js'
import { version as pluginVersion } from '../index.js'

const packageVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

test('plugin version is read from package.json', () => {
  assert.equal(pluginVersion, packageVersion)
})

function makeCtx(rejection) {
  const routes = []
  return {
    routes,
    get(name) {
      if (name === 'connection' && rejection !== undefined) return { requestRejection: () => rejection }
      return undefined
    },
    webServer: {
      register(route) {
        routes.push(route)
        return () => {
          const index = routes.indexOf(route)
          if (index !== -1) routes.splice(index, 1)
        }
      },
    },
    logger: { info() {}, warn() {} },
  }
}

function invoke(route, { method = 'GET', url, body } = {}) {
  return new Promise((resolve, reject) => {
    const listeners = new Map()
    const res = {
      statusCode: 0,
      headers: {},
      body: '',
      headersSent: false,
      writeHead(status, headers) {
        this.statusCode = status
        this.headers = headers
      },
      end(chunk) {
        this.body += chunk === undefined ? '' : String(chunk)
        this.headersSent = true
        resolve({ status: this.statusCode, headers: this.headers, body: this.body, json: () => JSON.parse(this.body) })
      },
    }
    const req = {
      method,
      url,
      headers: {},
      setEncoding() {},
      destroy() {},
      on(event, callback) {
        if (!listeners.has(event)) listeners.set(event, [])
        listeners.get(event).push(callback)
        return req
      },
    }
    const pending = route.handler(req, res)
    queueMicrotask(() => {
      if (body !== undefined) {
        for (const callback of listeners.get('data') ?? []) callback(JSON.stringify(body))
      }
      for (const callback of listeners.get('end') ?? []) callback()
    })
    Promise.resolve(pending).catch(reject)
  })
}

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-nc-ws-fs-')))
  fs.mkdirSync(path.join(root, 'docs'))
  fs.writeFileSync(path.join(root, 'README.md'), '# Root\n')
  fs.writeFileSync(path.join(root, 'docs', 'a.md'), '# A\n')
  fs.mkdirSync(path.join(root, 'docs', 'nested'))
  fs.mkdirSync(path.join(root, 'empty'))
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }) })
  return root
}

test('health reports the installed version', async (t) => {
  fixture(t)
  const ctx = makeCtx()
  registerRoutes(ctx, {}, ctx.logger, packageVersion)
  const response = await invoke(ctx.routes[0], { url: '/nc-ws-fs/api/health' })
  assert.equal(response.status, 200)
  assert.deepEqual(response.json(), { ok: true, version: packageVersion })
})

test('a rejected browser connection never reaches the filesystem', async (t) => {
  const root = fixture(t)
  const ctx = makeCtx({ status: 403 })
  registerRoutes(ctx, {}, ctx.logger, packageVersion)
  const response = await invoke(ctx.routes[0], { url: `/nc-ws-fs/api/list?root=${encodeURIComponent(root)}&path=${encodeURIComponent(root)}` })
  assert.equal(response.status, 403)
  assert.equal(response.json().code, 'nc-ws-fs/unauthorized')
})

test('list returns files and directories, directories first', async (t) => {
  const root = fixture(t)
  const ctx = makeCtx()
  registerRoutes(ctx, {}, ctx.logger, packageVersion)
  const response = await invoke(ctx.routes[0], { url: `/nc-ws-fs/api/list?root=${encodeURIComponent(root)}&path=${encodeURIComponent(root)}` })
  assert.equal(response.status, 200)
  const payload = response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.truncated, false)
  assert.deepEqual(payload.entries.map(entry => entry.name), ['docs', 'empty', 'README.md'])
  assert.deepEqual(payload.entries.map(entry => entry.type), ['directory', 'directory', 'file'])
  assert.equal(payload.entries[2].size, Buffer.byteLength('# Root\n'))
})

test('list refuses a relative path, a missing root, and a path outside the root', async (t) => {
  const root = fixture(t)
  const ctx = makeCtx()
  registerRoutes(ctx, {}, ctx.logger, packageVersion)
  const relative = await invoke(ctx.routes[0], { url: '/nc-ws-fs/api/list?root=%2Fsrv&path=docs' })
  assert.equal(relative.status, 400)
  assert.equal(relative.json().code, 'nc-ws-fs/relative-path')
  const missingRoot = await invoke(ctx.routes[0], { url: `/nc-ws-fs/api/list?root=${encodeURIComponent(path.join(root, 'nope'))}&path=${encodeURIComponent(root)}` })
  assert.equal(missingRoot.status, 404)
  assert.equal(missingRoot.json().code, 'nc-ws-fs/root-missing')
  const outside = await invoke(ctx.routes[0], { url: `/nc-ws-fs/api/list?root=${encodeURIComponent(root)}&path=${encodeURIComponent(os.tmpdir())}` })
  assert.equal(outside.status, 403)
  assert.equal(outside.json().code, 'nc-ws-fs/outside-root')
})

test('list follows a symlinked child but refuses one that escapes the root', async (t) => {
  const root = fixture(t)
  const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-nc-ws-fs-out-')))
  t.after(() => { fs.rmSync(elsewhere, { recursive: true, force: true }) })
  fs.symlinkSync(elsewhere, path.join(root, 'escape'), 'dir')
  const ctx = makeCtx()
  registerRoutes(ctx, {}, ctx.logger, packageVersion)
  const escaped = await invoke(ctx.routes[0], { url: `/nc-ws-fs/api/list?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path.join(root, 'escape'))}` })
  assert.equal(escaped.status, 403)
  assert.equal(escaped.json().code, 'nc-ws-fs/outside-root')
})

test('mkdir creates a subdirectory and rejects a name with a separator', async (t) => {
  const root = fixture(t)
  const ctx = makeCtx()
  registerRoutes(ctx, {}, ctx.logger, packageVersion)
  const created = await invoke(ctx.routes[0], {
    method: 'POST', url: '/nc-ws-fs/api/mkdir',
    body: { root, path: path.join(root, 'docs'), name: 'new dir' },
  })
  assert.equal(created.status, 200)
  assert.equal(created.json().path, path.join(root, 'docs', 'new dir'))
  assert.equal(fs.statSync(path.join(root, 'docs', 'new dir')).isDirectory(), true)
  const bad = await invoke(ctx.routes[0], {
    method: 'POST', url: '/nc-ws-fs/api/mkdir',
    body: { root, path: root, name: '../escape' },
  })
  assert.equal(bad.status, 400)
  assert.equal(bad.json().code, 'nc-ws-fs/bad-name')
  assert.equal(fs.existsSync(path.join(root, '..', 'escape')), false)
})

test('an empty directory is removed without a token', async (t) => {
  const root = fixture(t)
  const ctx = makeCtx()
  registerRoutes(ctx, {}, ctx.logger, packageVersion)
  const response = await invoke(ctx.routes[0], {
    method: 'POST', url: '/nc-ws-fs/api/remove',
    body: { root, path: path.join(root, 'empty') },
  })
  assert.equal(response.status, 200)
  assert.equal(response.json().ok, true)
  assert.equal(fs.existsSync(path.join(root, 'empty')), false)
})

test('a non-empty removal asks for confirmation and spends a one-time token', async (t) => {
  const root = fixture(t)
  const ctx = makeCtx()
  registerRoutes(ctx, {}, ctx.logger, packageVersion)
  const target = path.join(root, 'docs')
  const first = await invoke(ctx.routes[0], { method: 'POST', url: '/nc-ws-fs/api/remove', body: { root, path: target } })
  assert.equal(first.status, 200)
  const challenge = first.json()
  assert.equal(challenge.needsConfirm, true)
  assert.equal(challenge.entryCount, 2)
  assert.equal(typeof challenge.token, 'string')
  assert.equal(fs.existsSync(target), true)

  const replayed = await invoke(ctx.routes[0], {
    method: 'POST', url: '/nc-ws-fs/api/remove',
    body: { root, path: target, confirm: true, token: challenge.token },
  })
  assert.equal(replayed.status, 200)
  assert.equal(replayed.json().ok, true)
  assert.equal(fs.existsSync(target), false)

  // The same token cannot delete a second non-empty directory: it asks for a
  // fresh confirmation instead of spending the already-consumed token.
  fs.mkdirSync(path.join(root, 'other'))
  fs.writeFileSync(path.join(root, 'other', 'b.md'), '# B\n')
  const reused = await invoke(ctx.routes[0], {
    method: 'POST', url: '/nc-ws-fs/api/remove',
    body: { root, path: path.join(root, 'other'), confirm: true, token: challenge.token },
  })
  assert.equal(reused.status, 200)
  assert.equal(reused.json().needsConfirm, true)
  assert.equal(fs.existsSync(path.join(root, 'other')), true)
})

test('a confirmed removal without a token is refused', async (t) => {
  const root = fixture(t)
  const ctx = makeCtx()
  registerRoutes(ctx, {}, ctx.logger, packageVersion)
  const response = await invoke(ctx.routes[0], {
    method: 'POST', url: '/nc-ws-fs/api/remove',
    body: { root, path: path.join(root, 'docs'), confirm: true },
  })
  assert.equal(response.status, 400)
  assert.equal(response.json().code, 'nc-ws-fs/confirm-token')
  assert.equal(fs.existsSync(path.join(root, 'docs')), true)
})

test('remove refuses the filesystem root and a non-directory', async (t) => {
  const root = fixture(t)
  const ctx = makeCtx()
  registerRoutes(ctx, {}, ctx.logger, packageVersion)
  const file = await invoke(ctx.routes[0], {
    method: 'POST', url: '/nc-ws-fs/api/remove',
    body: { root, path: path.join(root, 'README.md') },
  })
  assert.equal(file.status, 400)
  assert.equal(file.json().code, 'nc-ws-fs/not-directory')
  const outside = await invoke(ctx.routes[0], {
    method: 'POST', url: '/nc-ws-fs/api/remove',
    body: { root, path: path.parse(root).root },
  })
  assert.equal(outside.status, 403)
  assert.equal(outside.json().code, 'nc-ws-fs/outside-root')
})

test('an unknown route reports a stable code', async (t) => {
  fixture(t)
  const ctx = makeCtx()
  registerRoutes(ctx, {}, ctx.logger, packageVersion)
  const response = await invoke(ctx.routes[0], { url: '/nc-ws-fs/api/nope' })
  assert.equal(response.status, 404)
  assert.equal(response.json().code, 'nc-ws-fs/unknown-route')
})

test('unregistering removes the route', async (t) => {
  fixture(t)
  const ctx = makeCtx()
  const dispose = registerRoutes(ctx, {}, ctx.logger, packageVersion)
  assert.equal(ctx.routes.length, 1)
  dispose()
  assert.equal(ctx.routes.length, 0)
})