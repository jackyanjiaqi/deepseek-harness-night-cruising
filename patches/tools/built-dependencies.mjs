// A single successful native release supplies path hints, never dependency pins.
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

function portable(project, path) {
  const local = relative(project, path)
  if (!isAbsolute(local) && !relative(resolve(project, '..'), path).startsWith('..' + sep)) {
    return (local.startsWith('..' + sep) ? '' : './') + local.split(sep).join('/')
  }
  if (path.startsWith(homedir() + sep)) return '~/' + relative(homedir(), path).split(sep).join('/')
  return path.split(sep).join('/')
}

export function dependencyHints(project) {
  try {
    const last = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8')).builtDependencies
    if (last?.platform !== process.platform || last.arch !== process.arch) return {}
    const found = {}
    for (const key of ['workspaceStore', 'runtimeStore', 'electronCache', 'downloads', 'primaryRuntime']) {
      const value = last[key]
      if (typeof value !== 'string' || !value || value.includes('\0')) continue
      const path = value.startsWith('~/') ? resolve(homedir(), value.slice(2)) : resolve(project, value)
      if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) found[key] = path
    }
    return found
  } catch {
    return {}
  }
}

// pnpm 11 accepts either the store parent or its version-specific directory.
export function existingStore(path) {
  if (!path) return undefined
  const index = join(path, path.endsWith(sep + 'v11') ? '' : 'v11', 'index.db')
  try { return statSync(index, { throwIfNoEntry: false })?.isFile() ? path : undefined }
  catch { return undefined }
}

export function recordBuiltDependencies(project, releaseVersion, electronVersion, paths) {
  const file = join(project, 'package.json')
  const current = readFileSync(file, 'utf8')
  const manifest = JSON.parse(current)
  const record = { release: releaseVersion, platform: process.platform, arch: process.arch, electronVersion }
  for (const [key, path] of Object.entries(paths)) {
    if (!path || !existsSync(path)) continue
    record[key] = portable(project, resolve(path))
    console.log('builtDependencies ' + key + ' ' + resolve(path))
  }
  manifest.builtDependencies = record
  const next = JSON.stringify(manifest, null, 2) + '\n'
  if (next === current) return
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, next, { flag: 'wx', mode: statSync(file).mode })
    if (readFileSync(file, 'utf8') !== current) throw Error('package.json changed while saving build references')
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}
