/**
 * 从已安装的 DSH app.asar 抽出 spike 需要的运行库（cordis + dsh-scope + 传递依赖），
 * 保证 spike 用的是与运行中 dsh 完全同版本的实现，而不是另装一套。
 *
 * 用法（必须用 Electron 的 run-as-node，才能读 asar 虚拟文件系统）：
 *   ELECTRON_RUN_AS_NODE=1 "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" \
 *     docs/daily/20261129/v2/p3-patch/spike/prepare-libs.cjs [destDir]
 * 然后：
 *   (cd <destDir> && node spike1.mjs)
 */
const fs = require('fs')
const path = require('path')

const ASAR = process.env.DSH_ASAR_MODULES
  || '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules'
const DEST = process.argv[2] || '/tmp/pa-spike/lib/node_modules'

function copy(src, dest) {
  const st = fs.statSync(src)
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true })
    for (const name of fs.readdirSync(src)) copy(path.join(src, name), path.join(dest, name))
  } else if (st.isFile()) {
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, fs.readFileSync(src))
  }
}
const exists = p => { try { fs.statSync(p); return true } catch { return false } }

const done = new Set()
const queue = ['@deepseek-ai/cordis', '@deepseek-ai/dsh-scope']
while (queue.length) {
  const name = queue.shift()
  if (done.has(name)) continue
  done.add(name)
  const src = path.join(ASAR, name)
  if (!exists(src)) { console.log('MISSING', name); continue }
  copy(src, path.join(DEST, name))
  const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'))
  for (const dep of Object.keys(pkg.dependencies || {})) queue.push(dep)
  console.log('COPIED', name)
}
// 把 spike 脚本放到 destDir 旁，便于裸模块名解析
const here = path.dirname(__filename)
for (const f of fs.readdirSync(here)) {
  if (f.endsWith('.mjs')) copy(path.join(here, f), path.join(path.dirname(DEST), f))
}
console.log('DONE', DEST)
