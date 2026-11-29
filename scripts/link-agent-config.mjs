import {
  closeSync, cpSync, existsSync, fchmodSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync,
  realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

function submodulePath(name) {
  const local = join(root, name)
  const alternatives = manifest['submodule-paths']?.[name] ?? []
  if (!Array.isArray(alternatives) || alternatives.some(path => typeof path !== 'string' || !path.trim()))
    throw Error('submodule-paths.' + name + ' 必须是路径数组')
  const candidates = [local, ...alternatives.map(path => resolve(root, path))]
  for (const path of candidates) {
    if (!existsSync(join(path, '.git')) || !lstatSync(path).isDirectory()) continue
    const top = spawnSync('git', ['-C', path, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' })
    if (top.error) throw top.error
    if (top.status !== 0 || realpathSync(top.stdout.trimEnd()) !== realpathSync(path))
      throw Error('无效的 Git 工作区：' + path)
    return path
  }
  throw Error('请初始化 ' + name + ' 子模块或在 submodule-paths 中配置本地 Git 工作区。已检查：' + candidates.join(', '))
}

const project = resolve(root)
const gitignore = join(project, '.gitignore')
const lock = gitignore + '.sync-agents.lock'
const begin = '# BEGIN sync-agents'
const end = '# END sync-agents'
const sourcePrefix = '# source '
const partsPrefix = '# parts '
const reserved = new Set(['.gitignore', '.linkignore', '.gitignore.sync-agents.lock'])
// 分段区域：每个 part 文件各自用一个带序号的注释区块包裹，多个项目按序号互不覆盖。
// 旧版不带序号的整块（<!-- BEGIN sync-agents parts -->）仍可识别，作为本项目 part.0 的旧内容处理。
const partsBegin = '<!-- BEGIN sync-agents parts -->'
const partsEnd = '<!-- END sync-agents parts -->'
const partsRegion = /<!-- BEGIN sync-agents part\.(\d+) -->[\s\S]*?<!-- END sync-agents part\.(\d+) -->/g
const partsMeta = /^# parts ("(?:[^"\\]|\\.)*")((?: \d+)*)$/

function portable(path) {
  return path.split(sep).join('/')
}

function ignorePattern(path) {
  // A trailing slash matches real directories only; Git tracks a symlink as a file.
  return '/' + path.replace(/[\\*?\[\] ]/g, char => '\\' + char)
}

function validatePath(path) {
  if (isAbsolute(path) || /[\r\n]/.test(path) || path.split('/').some(p => !p || p === '..' || p === '.' || p.toLowerCase() === '.git') ||
      portable(relative(project, resolve(project, path))) !== path || reserved.has(path))
    throw Error('无效的托管链接路径：' + path)
}

// .gitignore 托管块：逐条记录托管软链接（规则行）及其本项目占用的分段序号（# parts 行）。
function readBlock(text) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const content = line => line.replace(/\r?\n$/, '')
  const starts = lines.flatMap((line, i) => content(line) === begin ? [i] : [])
  const ends = lines.flatMap((line, i) => content(line) === end ? [i] : [])
  const links = new Map()
  const ownedParts = new Map()
  if (!starts.length && !ends.length) return { before: text, after: '', links, ownedParts }
  if (starts.length !== 1 || ends.length !== 1 || starts[0] >= ends[0]) throw Error('.gitignore 的 sync-agents 标记不完整')
  let source
  for (const raw of lines.slice(starts[0] + 1, ends[0])) {
    const line = content(raw)
    if (line.startsWith(sourcePrefix)) {
      source = JSON.parse(line.slice(sourcePrefix.length))
      if (typeof source !== 'string' || !source) throw Error('无效的 sync-agents 来源')
      continue
    }
    if (line.startsWith(partsPrefix)) {
      const match = partsMeta.exec(line)
      if (!match) throw Error('无效的 sync-agents 分段登记：' + line)
      const path = JSON.parse(match[1])
      validatePath(path)
      if (ownedParts.has(path)) throw Error('重复的 sync-agents 分段登记：' + path)
      ownedParts.set(path, match[2] ? match[2].slice(1).split(' ').map(Number) : [])
      continue
    }
    const path = line.slice(1).replace(/\\(.)/g, '$1')
    validatePath(path)
    if (!source || line !== ignorePattern(path) || links.has(path)) throw Error('无效的 sync-agents 忽略规则：' + line)
    links.set(path, source)
  }
  return { before: lines.slice(0, starts[0]).join(''), after: lines.slice(ends[0] + 1).join(''), links, ownedParts }
}

// 只登记仍然存在的托管软链接；软链接被移除时其忽略规则与分段登记一并消失。
function formatBlock({ before, after, links, ownedParts }, eol) {
  const lines = [begin]
  let previous
  for (const [path, source] of [...links].sort(([a], [b]) => a < b ? -1 : 1)) {
    if (source !== previous) lines.push(sourcePrefix + JSON.stringify(source))
    const numbers = ownedParts.get(path)
    if (numbers?.length) lines.push(partsPrefix + JSON.stringify(path) + ' ' + numbers.join(' '))
    lines.push(ignorePattern(path))
    previous = source
  }
  if (lines.length === 1) return before + after
  lines.push(end, '')
  return before + (before && !before.endsWith('\n') ? eol : '') + lines.join(eol) + after
}

function sameLink(path, source) {
  let parent = project
  for (const part of path.split('/').slice(0, -1)) {
    parent = join(parent, part)
    if (!lstatSync(parent, { throwIfNoEntry: false })?.isDirectory()) return false
  }
  const target = join(project, path)
  return lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() &&
    resolve(parent, readlinkSync(target)) === resolve(project, source, path)
}

function readExclusions() {
  const file = join(project, '.linkignore')
  const excluded = new Set()
  const mergeDirs = new Set()
  let rules = ''
  try { rules = readFileSync(file, 'utf8') }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  for (const line of rules.split(/\r?\n/)) {
    const rule = line.trim()
    if (!rule || rule.startsWith('#')) continue
    const target = resolve(project, './' + rule)
    const path = relative(project, target)
    if (!path || path === '..' || path.startsWith('..' + sep) || isAbsolute(path))
      throw Error('无效的 .linkignore 项目相对路径：' + rule)
    excluded.add(target)
    for (let dir = dirname(target); dir !== project; dir = dirname(dir)) mergeDirs.add(dir)
  }
  return { excluded, mergeDirs }
}

function sync(block) {
  const source = submodulePath('shared-agent-config')
  const sourceRoot = portable(relative(project, source))
  const { excluded, mergeDirs } = readExclusions()
  const created = []
  function visit(from, to) {
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      const target = join(to, entry.name)
      const path = portable(relative(project, target))
      if (entry.name.toLowerCase() === '.git' || reserved.has(path) || excluded.has(target) ||
          (entry.isSymbolicLink() && mergeDirs.has(target))) continue
      validatePath(path)
      const input = join(from, entry.name)
      try {
        if (entry.isDirectory() && mergeDirs.has(target)) {
          mkdirSync(target)
        } else {
          symlinkSync(relative(to, input), target)
          block.links.set(path, sourceRoot)
          created.push(path)
          continue
        }
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        // 已有托管软链就直接沿用（后续按内容合并注释区块），同名文件或其它链接一律不动。
        if (sameLink(path, sourceRoot)) {
          block.links.set(path, sourceRoot)
          continue
        }
        const directory = entry.isDirectory() && lstatSync(target).isDirectory()
        if (!directory) {
          console.warn('跳过（目标已存在且不是托管软链接）：' + path)
          continue
        }
      }
      visit(input, target)
    }
  }
  visit(source, project)
  // 自愈：登记项必须对应真实有效的托管软链接，避免 .gitignore 声称不存在的软链接。
  for (const [path, source] of block.links) {
    if (!sameLink(path, source)) block.links.delete(path)
  }
  applyParts(block)
  for (const path of created) console.log('  + ' + path)
  console.log('新建 ' + created.length + ' 个软链接，共登记 ' + block.links.size + ' 个。')
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function numberedParts(target) {
  const name = target.split(sep).at(-1)
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot) : ''
  const stem = extension ? name.slice(0, -extension.length) : name
  const pattern = new RegExp('^' + escapeRegExp(stem) + '\\.part\\.(\\d+)' + escapeRegExp(extension) + '$')
  const parts = readdirSync(dirname(target), { withFileTypes: true }).flatMap(entry => {
    const match = pattern.exec(entry.name)
    if (!match) return []
    const start = BigInt(match[1])
    return [{ path: join(dirname(target), entry.name), entry, start, name: entry.name }]
  }).sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : a.name.localeCompare(b.name))
  // 序号不要求从 0 连续：part.0 等序号可能由其它项目占用，本项目只按自己的序号各自包裹。
  for (let index = 1; index < parts.length; index++) {
    if (parts[index].start === parts[index - 1].start) throw Error('agent 配置分段序号重复：' + parts[index].name)
  }
  return parts
}

function overlayDirectory(from, to) {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name.toLowerCase() === '.git') continue
    const input = join(from, entry.name)
    const output = join(to, entry.name)
    const existing = lstatSync(output, { throwIfNoEntry: false })
    if (entry.isDirectory()) {
      if (existing && !existing.isDirectory()) rmSync(output, { recursive: true, force: true })
      overlayDirectory(input, output)
    } else if (entry.isFile()) {
      mkdirSync(dirname(output), { recursive: true })
      if (existing?.isDirectory()) rmSync(output, { recursive: true, force: true })
      cpSync(input, output, { force: true })
    }
  }
}

function applyParts(block) {
  const { links, ownedParts } = block
  for (const path of links.keys()) {
    if (!sameLink(path, links.get(path))) continue
    const target = join(project, path)
    if (!lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) continue
    const resolved = resolve(dirname(target), readlinkSync(target))
    const sourceStat = lstatSync(resolved)
    const parts = numberedParts(target)
    if (sourceStat.isDirectory()) {
      for (const part of parts) {
        if (!part.entry.isDirectory()) throw Error('agent 配置目录分段必须是目录：' + part.name)
        overlayDirectory(part.path, resolved)
      }
      continue
    }
    if (!sourceStat.isFile()) continue
    if (parts.some(part => !part.entry.isFile())) throw Error('agent 配置文件分段必须是普通文件：' + path)
    const numbers = parts.map(part => Number(part.start))
    const existing = readFileSync(resolved, 'utf8')
    let text = existing
    // 本项目已删除的分段文件：sync 时移除对应序号的区块，只维护内容，不删除软链接。
    const stale = (ownedParts.get(path) ?? []).filter(number => !numbers.includes(number))
    if (stale.length) text = removePartRegions(text, stale, path)
    if (numbers.length) text = mergePartRegions(text, parts, path)
    if (text !== existing) writeFileSync(resolved, text)
    if (numbers.length) ownedParts.set(path, numbers)
    else ownedParts.delete(path)
  }
}

function readPartContent(part) {
  const content = readFileSync(part.path, 'utf8')
  return content && !content.endsWith('\n') ? content + '\n' : content
}

function regionBlock(number, content, eol) {
  return '<!-- BEGIN sync-agents part.' + number + ' -->' + eol + content + '<!-- END sync-agents part.' + number + ' -->'
}

function splitRegions(text, path) {
  const regions = new Map()
  const body = text.replace(partsRegion, (block, open, close) => {
    if (open !== close) throw Error('agent 配置分段标记序号不一致：' + path)
    if (regions.has(Number(open))) throw Error('agent 配置分段标记重复：part.' + open + '（' + path + '）')
    regions.set(Number(open), block)
    return ''
  })
  return { body, regions }
}

// 只清理末尾多余空行：分段区域始终追加在文件末尾，擦除后残留的空行集中在尾部。
function trimTrailingBlank(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const trimmed = text.replace(/(?:\r?\n)+$/, '')
  return trimmed ? trimmed + eol : ''
}

function legacyExpansion() {
  return new RegExp('(?:\\r?\\n)?' + escapeRegExp(partsBegin) + '[\\s\\S]*?' + escapeRegExp(partsEnd), 'g')
}

function hasLegacyBlock(text) {
  return text.includes(partsBegin) || text.includes(partsEnd)
}

function stripLegacyBlock(text) {
  const body = text.replace(legacyExpansion(), '')
  return body === text ? text : trimTrailingBlank(body)
}

// 文件里是否还有任何 sync-agents 注释区块（含旧版整块）：没有残留才说明文件已完全还原。
function hasSyncAgentsComment(text) {
  return hasLegacyBlock(text) || new RegExp(partsRegion.source).test(text)
}

// 继承链的起点判定：本项目的序号不晚于文档里已有的最小序号时，说明文档中没有更早的区块，
// 本项目就是这条链的根。完全由文件内容与自己的分段序号决定，不预设任何起始数字。
function isRootOf(ownNumbers, presentNumbers) {
  if (!ownNumbers.length) return false
  if (!presentNumbers.length) return true
  return Math.min(...ownNumbers) <= Math.min(...presentNumbers)
}

// 按序号区块合并：本项目对应序号原地覆盖，缺失的序号追加到末尾，其它项目序号的区块原样保留。
function mergePartRegions(existing, parts, path) {
  const eol = existing.includes('\r\n') ? '\r\n' : '\n'
  const { body, regions } = splitRegions(existing, path)
  const ownNumbers = parts.map(part => Number(part.start))
  // 旧版整块属于继承链最底层的内容：只有根项目可以取代它，否则原样保留，避免抹除其它项目的内容。
  const base = isRootOf(ownNumbers, [...regions.keys()]) ? stripLegacyBlock(body) : body
  for (const part of parts) regions.set(Number(part.start), regionBlock(Number(part.start), readPartContent(part), eol))
  const blocks = [...regions.keys()].sort((a, b) => a - b).map(number => regions.get(number))
  const head = trimTrailingBlank(base)
  const separator = head ? eol : ''
  return head + separator + blocks.join(eol) + eol
}

// 按序号区块移除：只擦除给定序号的区块，其它序号的区块原样保留。
function removePartRegions(existing, numbers, path) {
  const { body, regions } = splitRegions(existing, path)
  let changed = false
  for (const number of numbers) changed = regions.delete(number) || changed
  if (!changed) return existing
  const eol = existing.includes('\r\n') ? '\r\n' : '\n'
  const blocks = [...regions.keys()].sort((a, b) => a - b).map(number => regions.get(number))
  const head = trimTrailingBlank(body)
  const separator = head && blocks.length ? eol : ''
  return head + separator + (blocks.length ? blocks.join(eol) + eol : '')
}

function sharedTarget(path, source) {
  const sourceRoot = resolve(project, source)
  const repository = execFileSync('git', ['-C', sourceRoot, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const target = resolve(project, source, path)
  const relativeTarget = relative(repository, target)
  if (!relativeTarget || relativeTarget === '..' || relativeTarget.startsWith('..' + sep) || isAbsolute(relativeTarget))
    throw Error('agent 配置目标超出共享配置仓库：' + path)
  return { repository, relativeTarget }
}

// 共享仓库 HEAD 中该文件的内容：用于判断还原到 HEAD 会不会把已提交的分段区块又带回来。
// 文件未入库时 git 会往 stderr 报 fatal，这里静默处理并返回 null。
function headText(path, source) {
  const { repository, relativeTarget } = sharedTarget(path, source)
  try {
    return execFileSync('git', ['-C', repository, 'show', 'HEAD:' + relativeTarget], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch { return null }
}

function restoreTarget(path, source, directory = false) {
  const { repository, relativeTarget } = sharedTarget(path, source)
  execFileSync('git', ['-C', repository, 'restore', '--source=HEAD', '--staged', '--worktree', '--', relativeTarget])
  if (directory) execFileSync('git', ['-C', repository, 'clean', '-fd', '--', relativeTarget])
}

function clean(block) {
  let removed = 0
  for (const [path, source] of block.links) {
    if (!sameLink(path, source)) {
      block.links.delete(path)
      block.ownedParts.delete(path)
      continue
    }
    const target = join(project, path)
    const resolved = resolve(dirname(target), readlinkSync(target))
    const resolvedStat = lstatSync(resolved)
    if (resolvedStat.isDirectory()) {
      restoreTarget(path, source, true)
      unlinkSync(target)
      block.links.delete(path)
      block.ownedParts.delete(path)
      removed++
      continue
    }
    // 本项目占用的序号 = 现存分段文件序号；分段文件已删除时回退到 .gitignore 中登记过的序号。
    const ownParts = numberedParts(target).map(part => Number(part.start))
    const recorded = block.ownedParts.get(path) ?? []
    const ownNumbers = [...new Set([...ownParts, ...recorded])].sort((a, b) => a - b)
    const existing = readFileSync(resolved, 'utf8')
    const present = [...splitRegions(existing, path).regions.keys()].sort((a, b) => a - b)
    // 按序号擦除：本项目的序号 + 本项目最大序号之外的更大序号（过期内容）。
    // 界内更早的序号属于继承链上的上文，必须保留；根项目的序号本身就是文档里最小的，
    // 因此它必然覆盖全部序号，自然能被彻底归还。
    const boundary = ownNumbers.length ? Math.max(...ownNumbers) : null
    const expired = boundary === null ? [] : present.filter(number => number > boundary)
    const numbers = [...new Set([...ownNumbers, ...expired])].sort((a, b) => a - b)
    let text = existing
    if (numbers.length) {
      text = removePartRegions(existing, numbers, path)
      if (text !== existing) console.log('移除分段 ' + present.filter(n => numbers.includes(n)).join(',') + '：' + path)
    }
    // 旧版整块位于继承链最底层：根项目或本项目没有任何分段（旧版单项目遗留）时才清除。
    if (ownNumbers.length === 0 || isRootOf(ownNumbers, present)) text = stripLegacyBlock(text)
    const touched = text !== existing
    if (touched) writeFileSync(resolved, text)
    // clean 的最后阶段：文件里还有注释块就保留软链接与忽略规则（内容仍被托管），
    // 一个注释块都不剩才说明文件已完全还原，此时移除软链接并撤销忽略规则。
    if (hasSyncAgentsComment(text)) {
      block.ownedParts.delete(path)
      console.log('保留软链接（仍有分段区块 ' + [...splitRegions(text, path).regions.keys()].sort((a, b) => a - b).join(',') + '）：' + path)
      continue
    }
    // HEAD 也干净时一并 git restore，彻底去除本项目的所有修改；HEAD 自带分段区块时保留当前内容，避免带回已提交区块。
    const committed = headText(path, source)
    if (!committed || !hasSyncAgentsComment(committed)) restoreTarget(path, source, false)
    unlinkSync(target)
    block.links.delete(path)
    block.ownedParts.delete(path)
    removed++
  }
  console.log('已清理 ' + removed + ' 个软链接。')
}

function acquireLock() {
  try {
    return openSync(lock, 'wx')
  } catch (error) {
    if (error.code === 'EEXIST')
      throw Error('另一个 sync-agents 进程正在运行（锁文件：' + lock + '）；如确认没有进程在跑，请删除该锁文件后重试。')
    throw error
  }
}

function main(action = 'sync') {
  if (!['sync', 'clean'].includes(action)) throw Error('未知命令：' + action)
  let fd = acquireLock()
  let replaced = false
  try {
    const stat = lstatSync(gitignore, { throwIfNoEntry: false })
    if (stat && !stat.isFile()) throw Error('.gitignore 必须是普通文件')
    if (stat) fchmodSync(fd, stat.mode)
    const original = stat ? readFileSync(gitignore, 'utf8') : ''
    const block = readBlock(original)
    try {
      if (action === 'sync') sync(block)
      else clean(block)
    } finally {
      const updated = formatBlock(block, original.includes('\r\n') ? '\r\n' : '\n')
      if (updated !== original) {
        writeFileSync(fd, updated)
        closeSync(fd)
        fd = undefined
        renameSync(lock, gitignore)
        replaced = true
      }
    }
  } finally {
    if (!replaced) {
      if (fd !== undefined) closeSync(fd)
      unlinkSync(lock)
    }
  }
}
main(process.argv[2])
