// Only remove disposable checkouts created by cruise.mjs. The cache, patch
// editors, backups and other tools' files can live under the same .build.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { build, settings } from './series.mjs'

function active(work) {
  for (const name of readdirSync(join(work, '.git'))) {
    const match = /^night-use-(\d+)$/.exec(name)
    if (!match) continue
    try {
      process.kill(Number(match[1]), 0)
      return true
    } catch (error) {
      if (error.code !== 'ESRCH') return true
    }
  }
  return false
}

function disposable(work, bases) {
  const metadata = join(work, '.git')
  const marker = join(metadata, 'night-tree')
  if (realpathSync(work) !== work || !lstatSync(metadata, { throwIfNoEntry: false })?.isDirectory() ||
    !lstatSync(marker, { throwIfNoEntry: false })?.isFile() || active(work)) return false
  const head = readFileSync(join(metadata, 'HEAD'), 'utf8').trim()
  const tree = readFileSync(marker, 'utf8').trim()
  if (!bases.includes(head) || !/^[a-f0-9]{40}$/.test(tree)) return false
  const git = (...args) => execFileSync('git', ['-C', work, ...args], { encoding: 'utf8' }).trim()
  return resolve(git('rev-parse', '--show-toplevel')) === work &&
    git('write-tree') === tree && !git('diff', '--name-only') &&
    !git('ls-files', '--others', '--exclude-standard') && !active(work)
}

export function cleanBuild(directory, bases, env = process.env) {
  if (!existsSync(directory)) return
  if (!lstatSync(directory).isDirectory()) throw Error('Build directory must be local')
  const keep = [env.DSH_DESKTOP_PACKAGE_CACHE_DIR, env.DSH_DESKTOP_PNPM_STORE_DIR, env.PNPM_CONFIG_STORE_DIR,
    env.electron_config_cache, env.DSH_DESKTOP_PRIMARY_RUNTIME_DIR].filter(Boolean).map(value => resolve(value))
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^harness-[a-f0-9]{16}$/.test(entry.name)) continue
    const work = join(directory, entry.name)
    try {
      if (keep.some(path => path === work || path.startsWith(work + sep)) || !disposable(work, bases)) {
        console.warn('build cleanup: kept active, modified or unrecognized checkout ' + work)
        continue
      }
      rmSync(work, { recursive: true, maxRetries: 3 })
      console.log('build cleanup: removed ' + work)
    } catch (error) {
      console.warn('build cleanup: could not clean ' + work + ': ' + error.message)
    }
  }
}

if (import.meta.main) cleanBuild(build, Object.values(settings.versions))
