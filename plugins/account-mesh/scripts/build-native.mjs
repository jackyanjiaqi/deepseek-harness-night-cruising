/**
 * Build the JLC napi-rs binding for the current host and install it as
 * `native/jlc-<platform>-<arch>.node`, then prove the artifact loads and
 * round-trips before it can be shipped.
 *
 * A Node-API addon is not portable: a `.node` built on macOS arm64 cannot load
 * on Windows x64 (`ERR_DLOPEN_FAILED: not a valid Win32 application`), so each
 * OS/architecture needs its own build. `src/codec.js` selects
 * `native/jlc-<platform>-<arch>.node` for the host and has no generic fallback,
 * which lets one repository carry one binary per platform.
 *
 * Usage:
 *   node scripts/build-native.mjs [--dir <napi crate dir>] [--no-smoke]
 *
 * Env:
 *   JLC_NAPI_DIR      override the napi binding crate directory
 *   CARGO_TARGET_DIR  cargo target directory (default: <crate>/target)
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const root = path.resolve(import.meta.dirname, '..')
const nativeDir = path.join(root, 'native')
const argv = process.argv.slice(2)

/** Compiled cdylib names produced by `cargo build --release`. */
const DYLIB = {
  win32: 'jlc_napi.dll',
  darwin: 'libjlc_napi.dylib',
  linux: 'libjlc_napi.so',
}

function option(name) {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : undefined
}

function fail(message) {
  console.error(`build-native: ${message}`)
  process.exit(1)
}

if (argv.includes('--help') || argv.includes('-h')) {
  console.log('usage: node scripts/build-native.mjs [--dir <napi crate dir>] [--no-smoke]')
  process.exit(0)
}

const platform = process.platform
const arch = process.arch
const libName = DYLIB[platform]
if (!libName) fail(`unsupported platform ${platform}/${arch}; build the cdylib manually`)

const crateDir = path.resolve(
  option('--dir') ??
    process.env.JLC_NAPI_DIR ??
    path.join(root, '..', '..', '..', 'jsonl-native-compress', 'test', 'bindings', 'napi'),
)
if (!fs.existsSync(path.join(crateDir, 'Cargo.toml'))) {
  fail(`no Cargo.toml under ${crateDir}; pass --dir <napi crate dir> or set JLC_NAPI_DIR`)
}

const targetDir = path.resolve(process.env.CARGO_TARGET_DIR ?? path.join(crateDir, 'target'))
const env = { ...process.env, CARGO_TARGET_DIR: targetDir }
// A macOS cdylib resolves the napi_* symbols from the hosting Node process, so
// the linker must allow undefined symbols; Windows and Linux do not need it.
if (platform === 'darwin') {
  env.RUSTFLAGS = `${env.RUSTFLAGS ?? ''} -C link-arg=-undefined -C link-arg=dynamic_lookup`.trim()
}

console.log(`build-native: cargo build --release in ${crateDir} (target ${targetDir})`)
const build = spawnSync('cargo', ['build', '--release'], { cwd: crateDir, env, stdio: 'inherit' })
if (build.error?.code === 'ENOENT') fail('cargo not found; install Rust (https://rustup.rs) and retry')
if (build.status !== 0) fail(`cargo build failed with exit code ${build.status}`)

const built = path.join(targetDir, 'release', libName)
if (!fs.existsSync(built)) fail(`cargo reported success but ${built} is missing`)

fs.mkdirSync(nativeDir, { recursive: true })
const dest = path.join(nativeDir, `jlc-${platform}-${arch}.node`)
fs.copyFileSync(built, dest)
console.log(`build-native: wrote ${dest} (${fs.statSync(dest).size} bytes)`)

if (!argv.includes('--no-smoke')) {
  const native = createRequire(import.meta.url)(dest)
  for (const name of ['encode', 'decode', 'decodePartial', 'manifest', 'encodeAsync', 'block']) {
    if (typeof native[name] !== 'function') fail(`${dest} does not export ${name}`)
  }
  const events = [
    { type: 'session', version: 4, id: 'smoke', createdAt: 1000, cwd: '/tmp', isSeeded: false, delegationDepth: 0 },
    { type: 'user/message', seq: 1, time: 1000, data: { content: [{ type: 'text', text: 'question' }] } },
    { type: 'assistant/message', seq: 2, time: 2000, data: { message: { content: [{ type: 'text', text: 'answer' }] } } },
    { type: 'tool/call', seq: 3, time: 3000, data: { name: 'read', arguments: '{"path":"notes.txt"}' } },
    { type: 'tool/result', seq: 4, time: 4000, data: { message: { content: [{ type: 'text', text: 'line one\nline two' }] } } },
  ]
  const raw = Buffer.from(`${events.map(event => JSON.stringify(event)).join('\n')}\n`, 'utf8')
  const archive = native.encode(raw, 'layered')
  const manifest = JSON.parse(native.manifest(archive))
  const decoded = native.decode(archive)
  const dialogOnly = native.decodePartial(archive, 0)
  if (Buffer.compare(raw, decoded) !== 0) fail('encode/decode round-trip is not byte-exact')
  if (dialogOnly.length === 0) fail('decodePartial(archive, 0) returned no dialog block')
  console.log(
    `build-native: smoke ok — ${manifest.blocks?.length ?? 0} block(s), ${raw.length} B raw, ` +
      `${archive.length} B archive, ${dialogOnly.length} B dialog-first`,
  )
}

console.log('build-native: restart the DSH host to load the new module (JLC never hot-loads).')
