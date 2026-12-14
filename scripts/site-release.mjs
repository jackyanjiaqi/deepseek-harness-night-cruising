import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, readdir, copyFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import semver from 'semver'
import { patchSet } from '../patches/tools/series.mjs'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const site = join(root, 'site')
export const catalogKey = 'data/releases.json'
const githubRepository = 'jackyanjiaqi/deepseek-harness-night-cruising'
const dist = join(root, 'dist')

export async function config() {
  let local = {}
  try {
    local = parseEnv(await readFile(join(root, '.env.local'), 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return { ...local, ...process.env }
}
export const day = (date) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)

// Kodo combines SHA-1 digests of 4 MiB blocks. Also compute the public SHA-256
// in the same stream so installer-sized files never have to fit in memory.
export async function kodoHash(stream) {
  const blockSize = 4 * 1024 * 1024
  const digest = createHash('sha256')
  const blocks = []
  let block = createHash('sha1')
  let used = 0
  let size = 0
  for await (const chunk of stream) {
    digest.update(chunk)
    size += chunk.length
    for (let offset = 0; offset < chunk.length; ) {
      const length = Math.min(chunk.length - offset, blockSize - used)
      block.update(chunk.subarray(offset, offset + length))
      offset += length
      used += length
      if (used === blockSize) {
        blocks.push(block.digest())
        block = createHash('sha1')
        used = 0
      }
    }
  }
  if (used || !blocks.length) blocks.push(block.digest())
  const multi = blocks.length > 1
  const hash = multi ? createHash('sha1').update(Buffer.concat(blocks)).digest() : blocks[0]
  const etag = Buffer.concat([Buffer.from([multi ? 0x96 : 0x16]), hash]).toString('base64url')
  return { size, sha256: digest.digest('hex'), etag }
}
const unlistedVersion = '0.1.0'
const publishedFormats = { linux: ['tar.gz', 'deb', 'AppImage'], darwin: ['dmg'], win32: ['exe'] }

export async function scanArtifacts(packageVersion, directory = dist) {
  if (!semver.valid(packageVersion)) throw Error('package.json version 必须是有效的语义版本号')
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  const artifacts = []
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.endsWith('.sha256') || !entry.name.startsWith('night-cruising-'))
      continue
    const match = /^night-cruising-(.+?)-(src|(?:darwin|linux|win32)-(?:arm64|x64))\.(dmg|exe|tar\.gz|deb|AppImage)$/.exec(
      entry.name,
    )
    if (!match || !semver.valid(match[1])) throw Error('无法识别发行文件 ' + entry.name)
    const [, version, target, format] = match
    if (version !== packageVersion || version === unlistedVersion || target === 'src') continue
    const [platform, arch = ''] = target.split('-')
    if (!publishedFormats[platform]?.includes(format))
      throw Error('平台和扩展名不匹配 ' + entry.name)
    const path = join(directory, entry.name)
    const { sha256, size, etag } = await kodoHash(createReadStream(path))
    const sidecar = (await readFile(path + '.sha256', 'utf8')).trim()
    if (!size || sidecar !== sha256 + '  ' + entry.name) throw Error('校验失败 ' + entry.name)
    artifacts.push({ version, path, etag, file: { name: entry.name, platform, arch, format, size, sha256 } })
  }
  return artifacts
}
// GitHub Release 的 tag 带 v 前缀（v0.2.2-rc.5-20261129），而下载 URL 必须用 tag 名而不是版本号：
// 不带 v 的路径会落到 404。没有 GitHub 产物数据时按 v + 版本号拼出 tag。
export function releaseTag(version, assetUrl) {
  const tag = assetUrl?.match(/\/releases\/download\/([^/]+)\//)?.[1]
  return tag ? decodeURIComponent(tag) : 'v' + version
}
export function downloadKey(version, file) {
  return 'downloads/' + version + '/' + file.sha256 + '/' + file.name
}
export function catalog(previous, artifacts, packageVersion, icp, date = new Date(), githubAssets = null) {
  if (!semver.valid(packageVersion) || !icp?.trim())
    throw Error('请检查 package.json version 和 .env.local 的 ICP')
  if (previous && (previous.schema !== 1 || !Array.isArray(previous.releases)))
    throw Error('线上清单格式未知')
  const today = day(date)
  const stamp = today.replaceAll('-', '')
  const serial = previous?.siteVersion.match(/-(\d{8})-v(\d+)$/)
  if (previous && !serial) throw Error('线上网站版本格式未知')
  if (serial && serial[1] > stamp) throw Error('本地日期早于已发布的网站版本')
  const releases = new Map(
    (previous?.releases ?? [])
      .filter((item) => item.version !== unlistedVersion)
      .map((item) => [item.version, structuredClone(item)]),
  )
  for (const { version, file } of artifacts) {
    if (file.platform === 'src') continue
    const release = releases.get(version) ?? { version, date: today, files: [] }
    const at = release.files.findIndex(
      (f) => f.platform === file.platform && f.arch === file.arch && f.format === file.format,
    )
    const backupUrl = '/' + downloadKey(version, file)
    const item = { ...file, backupUrl, checksumUrl: backupUrl + '.sha256' }
    if (at === -1) release.files.push(item)
    else release.files[at] = item
    releases.set(version, release)
  }
  // 同版本的 Linux / Windows / Android 产物可能不在本机 dist 里（由别的构建机上传到 GitHub Release），
  // 线上清单已有条目就原样保留，只重写下载 URL，避免部署把它们冲掉。
  // 传入 GitHub 实际产物时以远端为准：线上旧条目的 size / sha256 若与远端不符，按远端修正；
  // 远端有、清单里没有的产物（例如本机没构建的 Windows EXE）按远端补进对应版本。
  const artifactName = /^night-cruising-(.+?)-((?:darwin|linux|win32)-(?:arm64|x64))\.(dmg|exe|tar\.gz|deb|AppImage)$/
  for (const release of releases.values()) {
    const assets = githubAssets?.[release.version] ?? null
    for (const file of release.files ?? []) {
      if (file.platform === 'src') continue
      file.url ??= `https://github.com/${githubRepository}/releases/download/${encodeURIComponent(releaseTag(release.version))}/${encodeURIComponent(file.name)}`
      const asset = assets?.find((item) => item.name === file.name)
      if (!asset) continue
      if (asset.size) file.size = asset.size
      const digest = asset.digest?.replace(/^sha256:/, '')
      if (digest) {
        file.sha256 = digest
        const backupUrl = '/' + downloadKey(release.version, file)
        file.backupUrl = backupUrl
        file.checksumUrl = backupUrl + '.sha256'
      }
    }
    for (const asset of assets ?? []) {
      const match = artifactName.exec(asset.name)
      if (!match || match[1] !== release.version || asset.state !== 'uploaded') continue
      const [, , target, format] = match
      const [platform, arch = ''] = target.split('-')
      if (!publishedFormats[platform]?.includes(format)) continue
      if (release.files.some((f) => f.platform === platform && f.arch === arch && f.format === format)) continue
      const digest = asset.digest?.replace(/^sha256:/, '')
      if (!digest || !asset.size) continue
      const backupUrl = '/' + downloadKey(release.version, { sha256: digest, name: asset.name })
      release.files.push({
        name: asset.name, platform, arch, format, size: asset.size, sha256: digest,
        url: asset.browser_download_url, backupUrl, checksumUrl: backupUrl + '.sha256',
      })
    }
  }
  const order = ['darwin', 'win32', 'linux']
  for (const release of releases.values()) {
    release.files = release.files.filter((file) => file.platform !== 'src')
    if (!release.files.length) {
      releases.delete(release.version)
      continue
    }
    const tag = releaseTag(
      release.version,
      githubAssets?.[release.version]?.find((item) => item.state === 'uploaded')?.browser_download_url,
    )
    for (const file of release.files) {
      file.backupUrl ??= file.url ?? '/' + downloadKey(release.version, file)
      file.url = `https://github.com/${githubRepository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(file.name)}`
    }
    release.files.sort(
      (a, b) => order.indexOf(a.platform) - order.indexOf(b.platform) || a.arch.localeCompare(b.arch)
        || publishedFormats[a.platform].indexOf(a.format) - publishedFormats[b.platform].indexOf(b.format),
    )
    // 手机端 APK 与桌面产物同一 Release 发布：线上清单已有的条目原样保留，下载 URL 指向同一 tag。
    for (const apk of release.android ?? []) {
      apk.url = `https://github.com/${githubRepository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(apk.name)}`
    }
  }
  const sorted = [...releases.values()].sort((a, b) => semver.rcompare(a.version, b.version))
  return {
    schema: 1,
    latestVersion: releases.has(packageVersion) ? packageVersion : null,
    siteVersion: packageVersion + '-' + stamp + '-v' + (serial?.[1] === stamp ? Number(serial[2]) + 1 : 1),
    icp: icp.trim(),
    releases: sorted,
  }
}
// 首页底图派生：主图裁成 16:9 的 hero 底图，另从画面无人的区域取两块深色瓷砖做轮播背景。
export async function deriveHeroAssets(heroPath) {
  const { spawnSync } = await import('node:child_process')
  const python = process.env.SITE_PYTHON?.trim() || 'python3'
  const script = [
    'from PIL import Image, ImageEnhance, ImageFilter',
    'import sys, os',
    'src, out, theme = sys.argv[1], sys.argv[2], sys.argv[3]',
    'os.makedirs(theme, exist_ok=True)',
    'base = Image.open(src).convert("RGB")',
    'w, h = base.size',
    '# 等比裁切到 16:9，绝不纵向拉伸：先按目标比例取能放下的最大窗口，再等比缩放。',
    'ratio = 16 / 9',
    'if round(w / ratio) <= h: hero = base.crop((0, (h - round(w / ratio)) // 2, w, (h + round(w / ratio)) // 2))',
    'else:',
    '    cw = round(h * ratio); hero = base.crop(((w - cw) // 2, 0, (w + cw) // 2, h))',
    'hero = hero.resize((1600, 900), Image.LANCZOS)',
    'hero.save(out, quality=84, optimize=True, progressive=True)',
    'for name, box in {"tile-road-light": (150, 250, 750, 550), "tile-city-lights": (900, 0, 1500, 300)}.items():',
    '    a, b = max(0, min(box[0], w - 600)), max(0, min(box[1], h - 300))',
    '    tile = base.crop((a, b, a + 600, b + 300)).resize((600, 300), Image.LANCZOS)',
    '    tile = ImageEnhance.Brightness(tile).enhance(0.5)',
    '    tile = ImageEnhance.Color(tile).enhance(1.5)',
    '    tile = tile.filter(ImageFilter.GaussianBlur(1.4))',
    '    tile.save(os.path.join(theme, name + ".jpg"), quality=76, optimize=True)',
  ].join('\n')
  const result = spawnSync(python, ['-c', script, heroPath, join(site, 'assets/hero-night-cruising.jpg'), join(site, 'assets/theme')], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.error?.code === 'ENOENT' || result.status !== 0) {
    const reason = result.error?.message ?? String(result.stderr).trim()
    console.warn('首页底图派生跳过（需要带 Pillow 的 python3，可用 SITE_PYTHON 指定）：' + reason)
    return
  }
}
export async function prepareSite() {
  // Follow the active patch series, including its pinned shared-media-assets source.
  const hero = [...patchSet().patches.values()].flatMap(unit => unit.files ?? [])
    .findLast(entry => entry.path === 'apps/web/src/night-ride.jpg')?.file
  if (!hero) throw Error('当前补丁版本缺少官网底图 night-ride.jpg')
  await mkdir(join(site, 'assets'), { recursive: true })
  await copyFile(hero, join(site, 'assets/night-ride.jpg'))
  // 首页轮播底图与轮播瓷砖由同一张源图派生；源图存在时才重新生成，避免预览因派生图缺文件失败。
  await deriveHeroAssets(hero)
  return JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version
}
export async function writeCatalog(data) {
  await mkdir(join(site, 'data'), { recursive: true })
  const file = join(site, catalogKey)
  const tmp = file + '.' + randomUUID() + '.tmp'
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n')
  await rename(tmp, file)
}

// 清单以 GitHub Release 实际产物为准：发布前不再比对附件，历史条目按线上清单保留。
export async function githubReleaseAssets(version, request = fetch) {
  const response = await request(
    `https://api.github.com/repos/${githubRepository}/releases/tags/${encodeURIComponent(version)}`,
    { headers: { Accept: 'application/vnd.github+json' } },
  )
  if (!response.ok) return null
  return (await response.json()).assets ?? []
}
