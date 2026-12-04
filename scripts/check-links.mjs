// Validate relative file references across the four subaccount design trees.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const projects = [
  'docs/sdd/daily',
  'plugins/phone-subaccount-mesh/docs/daily',
  '../deepseek-harness-nc-subaccount-backend/docs/daily',
  '../night-cruising-apps/docs/daily',
]
const baselines = [
  '07_子账号核心体系设计.md',
  '08_房主子账号生成票据玩家子账号消费票据完整验收流程.md',
  '09_子账号二次评审最终审核意见稿.md',
]
const files = baselines.map(name => path.join(root, 'docs/sdd', name))
for (const project of projects) {
  for (const date of ['20261202', '20261203', '20261204']) {
    const directory = path.join(root, project, date)
    for (const entry of fs.readdirSync(directory, { recursive: true, withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.md')) files.push(path.join(entry.parentPath, entry.name))
    }
  }
}

// Three first-edition documents already pointed one directory too high in
// 896aa1c. P1-6 requires these exact historical bytes. Report the original
// references separately and fail if even one of the active documents breaks.
const originalPaths = new Set([
  '01_开发计划与验收标准.md', '02_NC工程改动清单.md', '03_插件装载与版本.md',
].map(name => path.join(root, 'docs/sdd/daily/20261202', name)))
let links = 0
let broken = 0
let archived = 0
for (const file of files) {
  let fence
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  for (const [index, line] of lines.entries()) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)
    if (marker) {
      if (!fence) fence = marker[1]
      else if (marker[1].startsWith(fence)) fence = undefined
      continue
    }
    if (fence) continue
    for (const match of line.matchAll(/\]\((?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\)/g)) {
      const target = (match[1] ?? match[2]).split('#')[0]
      if (!target || /^(?:[\w+.-]+:|\/\/)/.test(target)) continue
      links++
      if (fs.existsSync(path.resolve(path.dirname(file), decodeURIComponent(target)))) continue
      if (originalPaths.has(file) && target === '../../../07_子账号核心体系设计.md') {
        archived++
        continue
      }
      console.error(`${path.relative(root, file)}:${index + 1} -> ${target}`)
      broken++
    }
  }
}
console.log(`${files.length} documents, ${links} relative file links, ${broken} broken, ${archived} known first-edition references`)
if (broken) process.exitCode = 1
