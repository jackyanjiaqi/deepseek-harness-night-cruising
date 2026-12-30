// Discovery of Codex CLI binaries. The plugin checks, in order, an explicit
// config.codexBin, the user's saved selection, PATH, and these automatic
// sources: the VS Code ChatGPT/Codex extension, the Codex desktop client, the
// plugin's own @openai/codex dependency, and common standalone install paths.
import { createRequire } from 'node:module'
import { readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const EXTENSION_OWNER = /^openai\.(?:chatgpt|codex)-/
const SKIP_DIRS = new Set(['node_modules', '.git', 'Frameworks', 'SharedFrameworks', 'GPUCache'])

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function binaryName(platform) { return platform === 'win32' ? 'codex.exe' : 'codex' }

function executable(file, platform) {
  try {
    const info = statSync(file)
    if (!info.isFile()) return false
    return platform === 'win32' || (info.mode & 0o111) !== 0
  } catch { return false }
}

function mtime(file) {
  try { return statSync(file).mtimeMs } catch { return 0 }
}

function directoryEntry(parent, entry) {
  if (entry.isDirectory()) return true
  if (!entry.isSymbolicLink()) return false
  try { return statSync(path.join(parent, entry.name)).isDirectory() } catch { return false }
}

function archMatches(name, arch) {
  const lower = name.toLowerCase()
  if ((lower.includes('arm64') || lower.includes('aarch64')) && arch !== 'arm64') return false
  if ((lower.includes('x64') || lower.includes('x86_64')) && arch !== 'x64') return false
  return true
}

function platformKind(name) {
  const lower = name.toLowerCase()
  if (lower.includes('windows') || lower.includes('win32')) return 'win32'
  if (lower.includes('macos') || lower.includes('darwin')) return 'darwin'
  if (lower.includes('linux')) return 'linux'
  return null
}

function extensionCandidates({ home, platform, arch, out }) {
  const binary = binaryName(platform)
  const roots = [
    path.join(home, '.vscode', 'extensions'),
    path.join(home, '.vscode-insiders', 'extensions'),
    path.join(home, '.cursor', 'extensions'),
    path.join(home, '.windsurf', 'extensions'),
  ]
  for (const root of roots) {
    let entries
    try { entries = readdirSync(root, { withFileTypes: true }) } catch { continue }
    const dirs = entries.filter(entry => entry.isDirectory() && EXTENSION_OWNER.test(entry.name))
      .map(entry => path.join(root, entry.name))
    dirs.sort((left, right) => mtime(right) - mtime(left))
    for (const dir of dirs) {
      const label = 'VS Code 扩展 ' + path.basename(dir)
      let subdirs = []
      try { subdirs = readdirSync(path.join(dir, 'bin'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name) } catch {}
      subdirs = subdirs.filter(name => {
        const kind = platformKind(name)
        return (kind === null || kind === platform) && archMatches(name, arch)
      })
      for (const sub of subdirs) {
        const file = path.join(dir, 'bin', sub, binary)
        if (executable(file, platform)) out.push({ path: file, source: 'vscode', label })
      }
      const direct = path.join(dir, 'bin', binary)
      if (executable(direct, platform)) out.push({ path: direct, source: 'vscode', label })
    }
  }
}

function defaultApplicationRoots(home, platform, env) {
  if (platform === 'darwin') return [
    '/Applications/Codex.app', path.join(home, 'Applications', 'Codex.app'),
    '/Applications/ChatGPT.app', path.join(home, 'Applications', 'ChatGPT.app'),
  ]
  if (platform === 'win32') return [
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Codex'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'ChatGPT'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'Codex'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'OpenAI', 'Codex'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Codex'),
    env.APPDATA && path.join(env.APPDATA, 'Codex'),
  ].filter(Boolean)
  return ['/opt/Codex', '/opt/codex', path.join(home, '.local', 'share', 'Codex')]
}

function findBinary(root, binary, platform, maxDepth) {
  const found = []
  let visited = 0
  const walk = (dir, depth) => {
    if (depth > maxDepth || found.length >= 4 || visited > 5000) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      visited++
      const file = path.join(dir, entry.name)
      if (entry.isFile() && entry.name === binary && executable(file, platform)) { found.push(file); continue }
      if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) walk(file, depth + 1)
    }
  }
  walk(root, 0)
  return found
}

function appCandidates({ home, platform, arch, env, applications, out }) {
  const binary = binaryName(platform)
  const roots = applications ?? defaultApplicationRoots(home, platform, env)
  for (const root of roots) {
    for (const file of findBinary(root, binary, platform, 6)) {
      out.push({ path: file, source: 'codex-app', label: 'Codex 客户端 ' + path.basename(root) })
    }
  }
}

function vendorBinaries(dir, platform) {
  const binary = binaryName(platform)
  const found = []
  let vendor = []
  try { vendor = readdirSync(path.join(dir, 'vendor'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => path.join(dir, 'vendor', entry.name)) } catch {}
  for (const triple of vendor) {
    const file = path.join(triple, 'bin', binary)
    if (executable(file, platform)) found.push(file)
  }
  const direct = path.join(dir, 'bin', binary)
  if (executable(direct, platform)) found.push(direct)
  return found
}

function nodeModuleCandidates({ root, platform, arch, out }) {
  if (!root) return
  const require = createRequire(path.join(root, 'package.json'))
  const platformPackage = '@openai/codex-' + (platform === 'darwin' ? 'darwin' : platform === 'win32' ? 'win32' : 'linux') + '-' + arch
  const dirs = new Set()
  for (const name of ['@openai/codex', platformPackage]) {
    try { dirs.add(path.dirname(require.resolve(name + '/package.json'))) } catch {}
  }
  for (const dir of [...dirs]) {
    const scope = path.dirname(dir)
    try {
      for (const entry of readdirSync(scope, { withFileTypes: true })) {
        if (directoryEntry(scope, entry) && /^codex(?:-|$)/.test(entry.name)) dirs.add(path.join(scope, entry.name))
      }
    } catch {}
  }
  for (const dir of dirs) {
    for (const file of vendorBinaries(dir, platform)) {
      out.push({ path: file, source: 'node-modules', label: '插件依赖 @openai/codex' })
    }
  }
}

function scanNodeModules(scope, platform) {
  const found = []
  let entries = []
  try { entries = readdirSync(scope, { withFileTypes: true }).filter(entry => directoryEntry(scope, entry) && /^codex(?:-|$)/.test(entry.name)).map(entry => path.join(scope, entry.name)) } catch { return found }
  for (const dir of entries) found.push(...vendorBinaries(dir, platform))
  return found
}

function standaloneCandidates({ home, platform, env, out }) {
  const binary = binaryName(platform)
  const files = []
  const add = file => { if (file && executable(file, platform)) files.push(file) }
  if (platform === 'win32') {
    add(path.join(home, '.codex', 'bin', binary))
    add(path.join(home, '.local', 'bin', binary))
    if (env.LOCALAPPDATA) add(path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', binary))
    add(path.join(home, 'scoop', 'shims', binary))
    add(path.join(home, '.cargo', 'bin', binary))
    add(path.join(home, '.bun', 'bin', binary))
    add(path.join(home, '.volta', 'bin', binary))
    if (env.APPDATA) files.push(...scanNodeModules(path.join(env.APPDATA, 'npm', 'node_modules', '@openai'), platform))
  } else {
    for (const dir of [
      path.join(home, '.local', 'bin'), path.join(home, '.codex', 'bin'), path.join(home, 'bin'),
      path.join(home, '.npm-global', 'bin'), path.join(home, '.bun', 'bin'), path.join(home, '.cargo', 'bin'),
      path.join(home, '.volta', 'bin'), '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin',
    ]) add(path.join(dir, binary))
  }
  for (const file of files) out.push({ path: file, source: 'standalone', label: '独立安装的 Codex CLI' })
}

export function discoverCodexCandidates(options = {}) {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const home = options.home ?? os.homedir()
  const env = options.env ?? process.env
  const root = options.pluginRoot ?? pluginRoot
  const out = []
  extensionCandidates({ home, platform, arch, out })
  appCandidates({ home, platform, arch, env, applications: options.applications, out })
  nodeModuleCandidates({ root, platform, arch, out })
  standaloneCandidates({ home, platform, env, out })
  const seen = new Set()
  return out.filter(candidate => {
    const resolved = path.resolve(candidate.path)
    const key = platform === 'win32' ? resolved.toLowerCase() : resolved
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
