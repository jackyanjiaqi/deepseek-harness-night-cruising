// Share external dependencies. Workspace links, packed local sources and
// signed outputs belong to one checkout.
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants, copyFileSync, createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { dependencyHints, existingStore } from './built-dependencies.mjs'

export function desktopCacheRoot(build, env = process.env) {
  const root = env.DSH_DESKTOP_PACKAGE_CACHE_DIR ?? build
  if (!isAbsolute(root) || root.includes('\0')) throw Error('DSH_DESKTOP_PACKAGE_CACHE_DIR must be an absolute directory')
  return root
}

// An implicit pnpm store can switch to a new mount-local store when a sandbox
// denies the hard-link probe. Pin the normal user store unless configured.
function pnpmStore(upstream, env, hints) {
  const configured = env.PNPM_CONFIG_STORE_DIR ?? env.pnpm_config_store_dir ?? env.npm_config_store_dir ?? env.NPM_CONFIG_STORE_DIR
  if (configured) return resolve(configured)
  // pnpm 11 writes JSON in .modules.yaml. Use its actual store, never the
  // upstream virtual store (which contains links back to unpatched sources).
  const modules = join(upstream, 'node_modules/.modules.yaml')
  if (existsSync(modules)) {
    const text = readFileSync(modules, 'utf8')
    if (text.trimStart().startsWith('{')) {
      const { storeDir } = JSON.parse(text)
      if (typeof storeDir === 'string' && isAbsolute(storeDir) && existsSync(storeDir)) return storeDir
    }
  }
  const previous = existingStore(hints.workspaceStore)
  if (previous) return previous
  if (env.PNPM_HOME) return join(env.PNPM_HOME, 'store')
  if (env.XDG_DATA_HOME) return join(env.XDG_DATA_HOME, 'pnpm/store')
  if (process.platform === 'darwin') return join(homedir(), 'Library/pnpm/store')
  if (process.platform === 'win32') return env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'pnpm/store') : join(homedir(), '.pnpm/store')
  return join(homedir(), '.local/share/pnpm/store')
}

// Pass these to every pnpm invocation, including nested package scripts.
// pnpm hashes the dependency graph (including patches) for each global slot.
// electron-builder recognizes isolated installs by the .pnpm path segment.
export function workspaceEnvironment(project, upstream, env = process.env, hints = dependencyHints(project)) {
  return {
    PNPM_CONFIG_STORE_DIR: pnpmStore(upstream, env, hints),
    PNPM_CONFIG_VIRTUAL_STORE_TYPE: 'global',
    PNPM_CONFIG_VIRTUAL_STORE_DIR: join(project, 'node_modules/.cache/desktop/.pnpm'),
    PNPM_CONFIG_EXTEND_NODE_PATH: 'false',
  }
}

function previousDownloads(build) {
  return readdirSync(build, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^(harness-|stage2-)/.test(entry.name))
    .map(entry => join(build, entry.name, 'apps/desktop/.desktop-build/downloads'))
    .filter(path => existsSync(path))
}

async function verified(path, digest) {
  const hash = createHash(digest.length === 64 ? 'sha256' : 'sha512')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return hash.digest('hex') === digest
}

async function importArchive(source, dest, digest) {
  mkdirSync(dirname(dest), { recursive: true })
  const temp = dest + '.' + randomUUID()
  try {
    copyFileSync(source, temp, constants.COPYFILE_FICLONE)
    if (!await verified(temp, digest)) return false
    renameSync(temp, dest)
    return true
  } finally { rmSync(temp, { force: true }) }
}

// Old primary-runtime assets are named by their locked SHA-256 or SHA-512.
// Never copy local package tarballs, unpacked apps or arbitrary cache files.
export async function seedRuntimeDownloads(downloads, sources) {
  let count = 0
  for (const source of sources) {
    for (const entry of readdirSync(source, { withFileTypes: true })) {
      if (!entry.isFile() || !/^(?:[a-f0-9]{64}|[a-f0-9]{128})$/.test(entry.name)) continue
      const dest = join(downloads, entry.name)
      if (lstatSync(dest, { throwIfNoEntry: false })) continue
      if (await importArchive(join(source, entry.name), dest, entry.name)) count++
    }
  }
  if (count) console.log('desktop cache: imported ' + count + ' verified runtime archives into ' + downloads)
  return count
}

// Keep @electron/get's URL bucket so electron/install.js can use the same ZIP
// on a development launch. The release also checks other mirrors' buckets.
function* electronArchives(directory, name) {
  if (!existsSync(directory)) return
  for (const bucket of readdirSync(directory, { withFileTypes: true })) {
    if (!bucket.isDirectory() || !/^[a-f0-9]{64}$/.test(bucket.name)) continue
    const path = join(directory, bucket.name, name)
    if (lstatSync(path, { throwIfNoEntry: false })?.isFile()) yield { path, bucket: bucket.name }
  }
}

async function electronZip(electron, version, cache, sources) {
  const { platform, arch } = process
  const name = `electron-v${version}-${platform}-${arch}.zip`
  const digest = electron('./checksums.json')[name]
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('Missing Electron checksum for ' + name)
  for (const { path } of electronArchives(cache, name)) {
    if (await verified(path, digest)) return path
    console.warn('desktop cache: ignoring corrupt ' + path)
  }
  for (const source of sources) {
    for (const { path, bucket } of electronArchives(source, name)) {
      const dest = join(cache, bucket, name)
      if (await importArchive(path, dest, digest)) return dest
    }
  }
  console.log('desktop cache: downloading ' + name + ' into ' + cache)
  return electron('@electron/get').downloadArtifact({
    version, platform, arch, artifactName: 'electron', cacheRoot: cache, checksums: { [name]: digest },
  })
}

function checkElectron(dist, executable, version) {
  if (!existsSync(join(dist, 'version')) || !existsSync(join(dist, executable))) return false
  if (readFileSync(join(dist, 'version'), 'utf8').trim().replace(/^v/, '') !== version) return false
  const result = execFileSync(join(dist, executable), ['-p', '[process.versions.electron,process.platform,process.arch].join("/")'], {
    encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  return result.trim() === [version, process.platform, process.arch].join('/')
}

// Reading electron's entry point can start a download. Inspect package.json
// and the native executable before consulting any download directory.
async function sharedElectron(build, desktop, cacheRoot, env, hints) {
  const project = dirname(build)
  const workspace = createRequire(join(desktop, 'package.json'))
  const { version } = workspace('electron/package.json')
  const outer = join(project, 'node_modules/electron')
  const manifest = join(outer, 'package.json')
  const installed = existsSync(manifest) ? realpathSync(manifest) : workspace.resolve('electron/package.json')
  const electron = createRequire(installed)
  if (electron('./package.json').version !== version) {
    throw Error('Desktop requires electron@' + version + '. Align the NC devDependency and reinstall the root dependencies.')
  }
  const executable = { darwin: 'Electron.app/Contents/MacOS/Electron', linux: 'electron', win32: 'electron.exe' }[process.platform]
  const cache = join(cacheRoot, 'electron', version)
  const dist = join(dirname(installed), 'dist')
  const local = join(dirname(workspace.resolve('electron/package.json')), 'dist')
  for (const candidate of new Set([dist, local])) {
    if (checkElectron(candidate, executable, version)) {
      console.log('desktop cache: reusing Electron ' + version + ' from ' + candidate)
      return { DSH_DESKTOP_ELECTRON_DIST: candidate, electron_config_cache: cache }
    }
  }

  const userCache = process.platform === 'darwin' ? join(homedir(), 'Library/Caches/electron')
    : process.platform === 'win32' ? join(env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'electron/Cache')
    : join(env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'electron')
  const sources = [env.electron_config_cache, hints.electronCache, userCache, join(cacheRoot, 'downloads'), ...previousDownloads(build)]
  const archive = await electronZip(electron, version, cache, new Set(sources.filter(path => path && path !== cache)))
  console.log('desktop cache: installing verified ' + archive + ' into ' + dist)
  const temp = mkdtempSync(join(dirname(installed), '.electron-'))
  try {
    await electron('@electron-internal/extract-zip').extract(archive, { dir: temp })
    if (!checkElectron(temp, executable, version)) throw Error('Incomplete Electron distribution in ' + archive)
    if (!checkElectron(dist, executable, version)) {
      if (existsSync(dist)) rmSync(dist, { recursive: true, force: true })
      renameSync(temp, dist)
    }
    writeFileSync(join(dirname(installed), 'path.txt'), executable)
  } finally { rmSync(temp, { recursive: true, force: true }) }
  return { DSH_DESKTOP_ELECTRON_DIST: dist, electron_config_cache: cache }
}

export async function prepareDesktopCache(build, desktop, env = process.env, hints = dependencyHints(dirname(build))) {
  const root = desktopCacheRoot(build, env)
  const electron = await sharedElectron(build, desktop, root, env, hints)
  const downloads = join(root, 'downloads')
  if (!existsSync(downloads)) await seedRuntimeDownloads(downloads, [hints.downloads, ...previousDownloads(build)].filter(Boolean))
  return { DSH_DESKTOP_PACKAGE_CACHE_DIR: root, ...electron }
}
