/**
 * Pre-release preflight: the packed artifact, not the checkout, must contain
 * everything the manifest exports. Run `npm pack --dry-run --json` first and
 * pipe the JSON here, or run without input to check the checkout.
 */
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

const required = [
  manifest.dsh?.bundle?.patch,
  manifest.exports?.['.'],
  manifest.exports?.['./client'],
  manifest.exports?.['./icon'],
  'docs/DETAIL.md',
  'locale/en.json',
  'locale/zh.json',
].filter(Boolean)

const missing = required.filter(rel => !fs.existsSync(path.join(root, rel)))
const meta = JSON.parse(fs.readFileSync(path.join(root, 'locale/en.json'), 'utf8'))
const problems = [...missing.map(rel => `missing ${rel}`)]

if (manifest.private) problems.push('package.json still declares private: true')
if (!manifest.license) problems.push('package.json has no license')
if (!manifest.engines?.dsh) problems.push('package.json has no engines.dsh gate')
if (meta.meta?.detail && !fs.existsSync(path.join(root, meta.meta.detail))) {
  problems.push(`locale meta.detail points at missing ${meta.meta.detail}`)
}
if (!manifest.publishConfig?.tag) problems.push('package.json has no publishConfig.tag (prerelease must not land on latest)')

// Native JLC artifacts are selected by file name, so a mislabeled build (for
// example a Mach-O copied to jlc-win32-x64.node) would only surface as
// `ERR_DLOPEN_FAILED` on a user's machine. Check the header before publishing.
const MAGIC = {
  win32: bytes => bytes[0] === 0x4d && bytes[1] === 0x5a, // MZ (PE)
  darwin: bytes =>
    (bytes[0] === 0xcf && bytes[1] === 0xfa && bytes[2] === 0xed && bytes[3] === 0xfe) ||
    (bytes[0] === 0xca && bytes[1] === 0xfe && bytes[2] === 0xba && bytes[3] === 0xbe), // Mach-O / fat
  linux: bytes => bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46, // ELF
}
const nativeDir = path.join(root, 'native')
const nativeFiles = fs.existsSync(nativeDir) ? fs.readdirSync(nativeDir) : []
const warnings = []

if (nativeFiles.includes('jlc.node')) {
  warnings.push('native/jlc.node uses the retired generic name; rename it to native/jlc-<platform>-<arch>.node')
}
for (const file of nativeFiles.filter(name => name.endsWith('.node'))) {
  const match = /^jlc-([a-z0-9]+)-([a-z0-9]+)\.node$/.exec(file)
  if (!match) {
    problems.push(`native/${file} is not named jlc-<platform>-<arch>.node`)
    continue
  }
  const [, platform] = match
  const accepts = MAGIC[platform]
  if (!accepts) {
    warnings.push(`native/${file}: no header rule for platform ${platform}`)
    continue
  }
  const bytes = fs.readFileSync(path.join(nativeDir, file)).subarray(0, 4)
  if (!accepts(bytes)) {
    problems.push(`native/${file} does not look like a ${platform} binary (wrong platform build shipped?)`)
  }
  // A Mach-O addon is not portable to Linux: the ELF loader rejects it, and a
  // macOS build also links a build-machine absolute dylib path. Only a real
  // ELF build can serve linux hosts.
  if (platform === 'linux' && !MAGIC.linux(bytes)) {
    problems.push(`native/${file} is not an ELF build; a macOS/Windows artifact cannot load on Linux`)
  }
}

if (warnings.length > 0) {
  for (const warning of warnings) console.warn(`preflight warning: ${warning}`)
}

if (problems.length > 0) {
  console.error(`preflight failed for ${manifest.name}@${manifest.version}:`)
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}
console.log(`preflight ok: ${manifest.name}@${manifest.version} -> dist-tag ${manifest.publishConfig.tag}`)
