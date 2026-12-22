import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { prepareDesktopCache, seedRuntimeDownloads, workspaceEnvironment } from './desktop-cache.mjs'
import { verifyDesktopDependencies } from './verify-desktop.mjs'
import { dependencyHints, recordBuiltDependencies } from './built-dependencies.mjs'

const version = '44.11.5'
const executable = { darwin: 'Electron.app/Contents/MacOS/Electron', linux: 'electron', win32: 'electron.exe' }[process.platform]
const archive = `electron-v${version}-${process.platform}-${process.arch}.zip`
const digest = (content, algorithm = 'sha256') => createHash(algorithm).update(content).digest('hex')

function temporaryProject(t) {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'nc-desktop-cache-')))
  t.after(() => rmSync(project, { recursive: true, force: true }))
  return project
}

function write(file, content) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

function electronFixture(t, installedVersion = version) {
  const project = temporaryProject(t)
  const build = join(project, '.build')
  const modules = join(project, 'node_modules/.pnpm/fixture/node_modules')
  const electron = join(modules, 'electron')
  const dist = join(electron, 'dist')
  write(join(electron, 'package.json'), JSON.stringify({ version: installedVersion }))
  symlinkSync(electron, join(project, 'node_modules/electron'), 'junction')
  write(join(modules, '@electron/get/index.js'), "throw Error('Unexpected Electron download')")
  const checkout = id => {
    const desktop = join(build, 'harness-' + id, 'apps/desktop')
    write(join(desktop, 'node_modules/electron/package.json'), JSON.stringify({ version }))
    return desktop
  }
  // A text file stands in for the native executable on every platform.
  const probe = t.mock.method(childProcess, 'execFileSync', (file, args, options) => {
    assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1')
    return readFileSync(file, 'utf8')
  })
  syncBuiltinESMExports()
  t.after(() => {
    probe.mock.restore()
    syncBuiltinESMExports()
  })
  const install = directory => {
    write(join(directory, 'version'), version)
    write(join(directory, executable), [version, process.platform, process.arch].join('/'))
  }
  return { build, modules, electron, dist, checkout, install }
}

test('builtDependencies replaces the last result and stale hints do not block discovery', t => {
  const project = temporaryProject(t)
  const file = join(project, 'package.json')
  const read = () => JSON.parse(readFileSync(file, 'utf8'))
  const workspaceStore = join(project, 'shared-store')
  const upstream = join(project, 'upstream')
  const other = join(project, 'configured-store')
  write(file, JSON.stringify({ name: 'test', builtDependencies: { release: 'old', oldPath: '/gone' } }))
  write(join(workspaceStore, 'v11/index.db'), 'fixture')
  recordBuiltDependencies(project, 'first', version, { workspaceStore, downloads: join(project, 'missing') })
  assert.deepEqual(read(), {
    name: 'test', builtDependencies: {
      release: 'first', platform: process.platform, arch: process.arch, electronVersion: version,
      workspaceStore: './shared-store',
    },
  })
  assert.equal(workspaceEnvironment(project, upstream, {}).PNPM_CONFIG_STORE_DIR, workspaceStore)
  assert.equal(workspaceEnvironment(project, upstream, { PNPM_CONFIG_STORE_DIR: other }).PNPM_CONFIG_STORE_DIR, other)
  const otherHost = { ...read().builtDependencies, arch: 'different' }
  write(file, JSON.stringify({ ...read(), builtDependencies: otherHost }))
  assert.deepEqual(dependencyHints(project), {})
  recordBuiltDependencies(project, 'second', version, { workspaceStore })
  rmSync(workspaceStore, { recursive: true })
  assert.notEqual(workspaceEnvironment(project, upstream, {}).PNPM_CONFIG_STORE_DIR, workspaceStore)
  assert.equal(read().builtDependencies.release, 'second')
})

test('the packaged app must resolve nested production dependencies without host modules', t => {
  const project = temporaryProject(t)
  const archive = join(project, 'app.asar')
  const updater = join(archive, 'node_modules/updater')
  const manifest = (dir, data) => write(join(dir, 'package.json'), JSON.stringify(data))
  manifest(archive, { dependencies: { updater: '1.0.0' } })
  manifest(updater, { name: 'updater', version: '1.0.0', dependencies: { lib: '~7.7.3' } })
  manifest(join(project, 'node_modules/lib'), { version: '7.7.4' })
  assert.throws(() => verifyDesktopDependencies(archive), /updater requires lib/)
  manifest(join(archive, 'node_modules/lib'), { version: '7.8.6' })
  assert.throws(() => verifyDesktopDependencies(archive), /found 7.8.6/)
  manifest(join(updater, 'node_modules/lib'), { version: '7.7.4' })
  assert.equal(verifyDesktopDependencies(archive), 2)
})

test('workspace dependencies use the upstream store and an NC-owned shared virtual store', t => {
  const project = temporaryProject(t)
  const upstream = join(project, 'upstream')
  const storeDir = join(project, 'store/v11')
  mkdirSync(storeDir, { recursive: true })
  write(join(upstream, 'node_modules/.modules.yaml'), JSON.stringify({ storeDir, virtualStoreDir: '.pnpm' }))
  const env = workspaceEnvironment(project, upstream, {})
  assert.equal(env.PNPM_CONFIG_STORE_DIR, storeDir)
  assert.equal(env.PNPM_CONFIG_VIRTUAL_STORE_TYPE, 'global')
  assert.equal(env.PNPM_CONFIG_VIRTUAL_STORE_DIR, join(project, 'node_modules/.cache/desktop/.pnpm'))
  assert.equal(env.PNPM_CONFIG_EXTEND_NODE_PATH, 'false')
  const override = join(project, 'custom-store')
  assert.equal(workspaceEnvironment(project, upstream, { PNPM_CONFIG_STORE_DIR: override }).PNPM_CONFIG_STORE_DIR, override)
})

test('fresh checkouts reuse the installed root Electron without a ZIP or an old checkout', async t => {
  const { build, checkout, dist, install } = electronFixture(t)
  install(dist)
  const first = await prepareDesktopCache(build, checkout('first'), {})
  assert.equal(first.DSH_DESKTOP_ELECTRON_DIST, dist)
  assert.equal(first.DSH_DESKTOP_PACKAGE_CACHE_DIR, build)
  rmSync(build, { recursive: true })
  assert.deepEqual(await prepareDesktopCache(build, checkout('second'), {}), first)
})

test('a corrupt ZIP is skipped and a verified mirror ZIP survives removal of its checkout', async t => {
  const { build, checkout, modules, electron, dist, install } = electronFixture(t)
  const cache = join(build, 'external-cache')
  const env = { DSH_DESKTOP_PACKAGE_CACHE_DIR: cache }
  const bucket = digest('mirror')
  const zip = 'verified fixture'
  const old = join(checkout('old'), '.desktop-build/downloads')
  write(join(cache, 'electron', version, digest('origin'), archive), 'corrupt')
  write(join(old, bucket, archive), zip)
  write(join(electron, 'checksums.json'), JSON.stringify({ [archive]: digest(zip) }))
  install(join(electron, 'fixture'))
  write(join(modules, '@electron-internal/extract-zip/index.js'), `
    const fs = require('node:fs')
    exports.extract = async (file, { dir }) => {
      require('node:assert/strict').equal(fs.readFileSync(file, 'utf8'), 'verified fixture')
      fs.cpSync(${JSON.stringify(join(electron, 'fixture'))}, dir, { recursive: true })
    }
  `)
  const first = await prepareDesktopCache(build, checkout('first'), env)
  assert.equal(first.DSH_DESKTOP_ELECTRON_DIST, dist)
  assert.equal(first.DSH_DESKTOP_PACKAGE_CACHE_DIR, cache)
  assert.equal(readFileSync(join(first.electron_config_cache, bucket, archive), 'utf8'), zip)
  rmSync(join(build, 'harness-old'), { recursive: true })
  rmSync(dist, { recursive: true })
  assert.deepEqual(await prepareDesktopCache(build, checkout('second'), env), first)
  assert.ok(existsSync(join(dist, executable)))
  // A reference can seed the new default cache after a custom cache was used.
  const project = dirname(build)
  write(join(project, 'package.json'), '{}')
  recordBuiltDependencies(project, 'first', version, { electronCache: first.electron_config_cache })
  rmSync(dist, { recursive: true })
  const third = await prepareDesktopCache(build, checkout('third'), {})
  assert.equal(third.electron_config_cache, join(build, 'electron', version))
  assert.equal(readFileSync(join(third.electron_config_cache, bucket, archive), 'utf8'), zip)
  assert.ok(existsSync(join(dist, executable)))
})

test('a root Electron version conflict fails before any download', async t => {
  const { build, checkout } = electronFixture(t, '43.0.0')
  await assert.rejects(prepareDesktopCache(build, checkout('new'), {}), /electron@44\.11\.5/)
})

test('runtime migration accepts only verified SHA-256 and SHA-512 archives and is idempotent', async t => {
  const project = temporaryProject(t)
  const old = join(project, 'old')
  const downloads = join(project, 'downloads')
  const names = [digest('node'), digest('npm', 'sha512')]
  write(join(old, names[0]), 'node')
  write(join(old, names[1]), 'npm')
  write(join(old, digest('python')), 'truncated')
  write(join(old, 'local.tgz'), 'unversioned')
  assert.equal(await seedRuntimeDownloads(downloads, [old]), 2)
  assert.deepEqual(readdirSync(downloads).sort(), names.sort())
  assert.equal(await seedRuntimeDownloads(downloads, [old]), 0)
})
