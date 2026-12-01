import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { catalog, catalogKey, kodoHash, releaseTag, scanArtifacts } from './site-release.mjs'
import { publish } from './site.mjs'

test('release history, partial platform uploads and atomic catalog publication', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'night-site-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const objects = new Map()
  let fail = ''
  const store = {
    async checkDomain() {},
    async current() {
      return objects.has(catalogKey) ? JSON.parse(objects.get(catalogKey).bytes) : null
    },
    async stat(key) {
      return objects.get(key)
    },
    async put(key, blob, insertOnly) {
      if (key === fail || (insertOnly && objects.has(key))) throw Error('upload conflict')
      const bytes = Buffer.from(await blob.arrayBuffer())
      const { etag } = await kodoHash([bytes])
      objects.set(key, { bytes, hash: etag })
      return etag
    },
    async remove(key) {
      objects.delete(key)
    },
  }
  let date = new Date('2026-11-21T10:00:00Z')
  let packageVersion = '1.0.0'
  const deploy = async () => {
    const files = await scanArtifacts(packageVersion, dir)
    return publish(
      store,
      files,
      ['index.html'],
      (prev) => catalog(prev, files, packageVersion, '测试备案号', date),
      dir,
    )
  }
  const artifact = async (name, body) => {
    const { sha256 } = await kodoHash([Buffer.from(body)])
    await writeFile(join(dir, name), body)
    await writeFile(join(dir, name + '.sha256'), sha256 + '  ' + name + '\n')
  }
  await writeFile(join(dir, 'index.html'), 'site')
  const mac = 'night-cruising-1.0.0-darwin-arm64.dmg'
  await artifact(mac, 'mac')
  await writeFile(join(dir, 'night-cruising-0.1.0-darwin-arm64.dmg'), 'excluded')
  objects.set(catalogKey, {
    bytes: Buffer.from(JSON.stringify({
      schema: 1, siteVersion: '0.1.0-20261120-v1', releases: [{ version: '0.1.0', files: [] }],
    })),
  })
  const first = await deploy()
  assert.deepEqual(first.releases.map((item) => item.version), [packageVersion])
  assert.equal(first.latestVersion, packageVersion)
  assert.equal(first.siteVersion, '1.0.0-20261121-v1')
  assert.deepEqual(
    first.releases[0].files.map((f) => f.platform),
    ['darwin'],
  )
  await rm(join(dir, mac))
  await artifact('night-cruising-1.0.0-win32-x64.exe', 'win')
  await artifact('night-cruising-1.0.1-rc.2-linux-x64.tar.gz', 'linux')
  await artifact('night-cruising-1.0.1-rc.10-linux-x64.tar.gz', 'newlinux')
  fail = 'index.html'
  await assert.rejects(deploy(), /conflict/)
  assert.deepEqual(await store.current(), first)
  fail = ''
  await deploy()
  packageVersion = '1.0.1-rc.2'
  await deploy()
  packageVersion = '1.0.1-rc.10'
  const second = await deploy()
  assert.equal(second.latestVersion, packageVersion)
  assert.equal(second.siteVersion, '1.0.1-rc.10-20261121-v4')
  assert.equal(second.releases[0].version, '1.0.1-rc.10')
  assert.deepEqual(
    second.releases.at(-1).files.map((f) => f.platform),
    ['darwin', 'win32'],
  )
  date = new Date('2026-11-21T16:01:00Z')
  assert.equal((await deploy()).siteVersion, '1.0.1-rc.10-20261122-v1')
  objects.set('data/site-publish.lock', { bytes: Buffer.from('held') })
  await assert.rejects(deploy(), /conflict/)
  assert(objects.has('data/site-publish.lock'))
  packageVersion = '1.0.0'
  await writeFile(join(dir, 'night-cruising-1.0.0-win32-x64.exe'), 'bad data')
  await assert.rejects(scanArtifacts(packageVersion, dir), /校验失败/)
})

test('migrate existing and historical downloads, preserving backups across repeat publication', () => {
  const previous = {
    schema: 1, siteVersion: '1.0.0-20261121-v1',
    releases: ['1.0.0', '0.9.0'].map((version) => ({
      version, date: '2026-11-21', files: [{
        name: `night-cruising-${version}-darwin-arm64.dmg`, platform: 'darwin', arch: 'arm64',
        url: `/downloads/${version}/hash/mac.dmg`, checksumUrl: `/downloads/${version}/hash/mac.dmg.sha256`,
      }],
    })),
  }
  const original = structuredClone(previous)
  const date = new Date('2026-11-22T01:00:00Z')
  const next = catalog(previous, [], '1.0.0', '备案号', date)
  for (const [index, release] of next.releases.entries()) {
    const file = release.files[0]
    assert.equal(file.url, `https://github.com/jackyanjiaqi/deepseek-harness-night-cruising/releases/download/v${release.version}/${file.name}`)
    assert.equal(file.backupUrl, previous.releases[index].files[0].url)
    assert.equal(file.checksumUrl, previous.releases[index].files[0].checksumUrl)
  }
  assert.deepEqual(previous, original)
  assert.deepEqual(catalog(next, [], '1.0.0', '备案号', date).releases, next.releases)
})

test('new artifacts use GitHub and retain content-addressed Qiniu backups', () => {
  const file = { name: 'night-cruising-1.0.0-win32-x64.exe', platform: 'win32', arch: 'x64', sha256: 'abc' }
  const data = catalog(null, [{ version: '1.0.0', file }], '1.0.0', '备案号')
  const item = data.releases[0].files[0]
  assert.equal(item.url, `https://github.com/jackyanjiaqi/deepseek-harness-night-cruising/releases/download/v1.0.0/${file.name}`)
  assert.equal(item.backupUrl, `/downloads/1.0.0/abc/${file.name}`)
  assert.equal(item.checksumUrl, item.backupUrl + '.sha256')
})

test('historical entries follow the actual GitHub assets instead of stale catalog values', () => {
  const name = 'night-cruising-1.0.0-win32-x64.exe'
  const previous = {
    schema: 1, siteVersion: '1.0.0-20261121-v1',
    releases: [{ version: '1.0.0', date: '2026-11-21', files: [{
      name, platform: 'win32', arch: 'x64', format: 'exe', size: 99, sha256: 'stale',
      url: `/downloads/1.0.0/stale/${name}`, checksumUrl: `/downloads/1.0.0/stale/${name}.sha256`,
    }] }],
  }
  const date = new Date('2026-11-22T01:00:00Z')
  const githubAssets = { '1.0.0': [{ name, size: 300043394, digest: 'sha256:fresh', state: 'uploaded' }] }
  const next = catalog(previous, [], '1.0.0', '备案号', date, githubAssets)
  const file = next.releases[0].files[0]
  assert.equal(file.size, 300043394)
  assert.equal(file.sha256, 'fresh')
  assert.equal(file.backupUrl, `/downloads/1.0.0/fresh/${name}`)
  assert.equal(file.checksumUrl, `/downloads/1.0.0/fresh/${name}.sha256`)
  assert.equal(file.url, `https://github.com/jackyanjiaqi/deepseek-harness-night-cruising/releases/download/v1.0.0/${name}`)
  // 没有远端数据时保持线上原值，不凭空改写
  assert.equal(catalog(previous, [], '1.0.0', '备案号', date).releases[0].files[0].sha256, 'stale')
})

test('source archives are excluded from scanning and existing release catalogs', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'night-site-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'night-cruising-1.0.0-src.tar.gz'), 'source without sidecar')
  assert.deepEqual(await scanArtifacts('1.0.0', dir), [])
  const source = { platform: 'src', name: 'night-cruising-1.0.0-src.tar.gz' }
  const installer = { platform: 'darwin', arch: 'arm64', name: 'mac.dmg', url: '/downloads/mac.dmg' }
  const previous = { schema: 1, siteVersion: '1.0.0-20261121-v1', releases: [
    { version: '1.0.0', files: [source, installer] },
    { version: '0.9.0', files: [source] },
  ] }
  const next = catalog(previous, [{ version: '1.0.0', file: source }], '1.0.0', '备案号', new Date('2026-11-22T01:00:00Z'))
  assert.equal(next.releases.length, 1)
  assert.deepEqual(next.releases[0].files.map((file) => file.platform), ['darwin'])
  assert.equal(previous.releases[0].files.length, 2)
})

test('Linux formats coexist in the catalog and republishing replaces only the matching format', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'night-site-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const artifact = async (name, body) => {
    const { sha256 } = await kodoHash([Buffer.from(body)])
    await writeFile(join(dir, name), body)
    await writeFile(join(dir, name + '.sha256'), sha256 + '  ' + name + '\n')
  }
  await artifact('night-cruising-1.0.0-linux-x64.tar.gz', 'tar')
  await artifact('night-cruising-1.0.0-linux-x64.deb', 'deb')
  await artifact('night-cruising-1.0.0-linux-x64.AppImage', 'appimage')
  const files = await scanArtifacts('1.0.0', dir)
  assert.deepEqual(files.map((file) => file.file.format).sort(), ['AppImage', 'deb', 'tar.gz'])
  const date = new Date('2026-11-24T01:00:00Z')
  const initial = catalog(null, files.filter(({ file }) => file.format === 'tar.gz'), '1.0.0', '备案号', date)
  const next = catalog(initial, files.filter(({ file }) => file.format !== 'tar.gz'), '1.0.0', '备案号', date)
  assert.deepEqual(next.releases[0].files.map((file) => file.format), ['tar.gz', 'deb', 'AppImage'])
  for (const file of next.releases[0].files) {
    assert.equal(file.url, `https://github.com/jackyanjiaqi/deepseek-harness-night-cruising/releases/download/v1.0.0/${file.name}`)
    assert.equal(file.checksumUrl, file.backupUrl + '.sha256')
  }
  assert.deepEqual(catalog(next, files, '1.0.0', '备案号', date).releases, next.releases)
  await artifact('night-cruising-1.0.0-linux-x64.deb', 'new deb')
  const updatedFiles = await scanArtifacts('1.0.0', dir)
  const updated = catalog(next, updatedFiles.filter(({ file }) => file.format === 'deb'), '1.0.0', '备案号', date)
  assert.deepEqual(updated.releases[0].files.map((file) => file.format), ['tar.gz', 'deb', 'AppImage'])
  assert.notEqual(updated.releases[0].files[1].sha256, next.releases[0].files[1].sha256)
  assert.deepEqual(updated.releases[0].files[0], next.releases[0].files[0])
  assert.deepEqual(updated.releases[0].files[2], next.releases[0].files[2])
  await writeFile(join(dir, 'night-cruising-1.0.0-linux-x64.deb'), 'tampered')
  await assert.rejects(scanArtifacts('1.0.0', dir), /校验失败/)
})

test('GitHub-only artifacts are added to the matching release when local dist lacks them', () => {
  const name = 'night-cruising-1.0.0-win32-x64.exe'
  const previous = {
    schema: 1, siteVersion: '1.0.0-20261121-v1',
    releases: [{ version: '1.0.0', date: '2026-11-21', files: [{
      name: 'night-cruising-1.0.0-darwin-arm64.dmg', platform: 'darwin', arch: 'arm64', format: 'dmg',
      size: 100, sha256: 'mac', url: `/downloads/1.0.0/mac/mac.dmg`, checksumUrl: `/downloads/1.0.0/mac/mac.dmg.sha256`,
    }] }],
  }
  const date = new Date('2026-11-22T01:00:00Z')
  const githubAssets = { '1.0.0': [
    { name, size: 300073564, digest: 'sha256:win', state: 'uploaded',
      browser_download_url: `https://github.com/jackyanjiaqi/deepseek-harness-night-cruising/releases/download/v1.0.0/${name}` },
    { name: 'night-cruising-1.0.0-src.tar.gz', size: 1, digest: 'sha256:src', state: 'uploaded' },
    { name: 'night-cruising-0.9.0-win32-x64.exe', size: 1, digest: 'sha256:other', state: 'uploaded' },
  ] }
  const next = catalog(previous, [], '1.0.0', '备案号', date, githubAssets)
  const files = next.releases[0].files
  assert.deepEqual(files.map((file) => file.platform), ['darwin', 'win32'])
  const win = files[1]
  assert.equal(win.size, 300073564)
  assert.equal(win.sha256, 'win')
  assert.equal(win.backupUrl, `/downloads/1.0.0/win/${name}`)
  assert.equal(win.checksumUrl, `/downloads/1.0.0/win/${name}.sha256`)
  assert.equal(win.url, githubAssets['1.0.0'][0].browser_download_url)
})

test('GitHub tag keeps the v prefix recorded by the remote assets', () => {
  const name = 'night-cruising-1.0.0-darwin-arm64.dmg'
  const previous = {
    schema: 1, siteVersion: '1.0.0-20261121-v1',
    releases: [{ version: '1.0.0', date: '2026-11-21', files: [{
      name, platform: 'darwin', arch: 'arm64', format: 'dmg', size: 100, sha256: 'mac',
      url: '/downloads/1.0.0/mac/' + name, checksumUrl: '/downloads/1.0.0/mac/' + name + '.sha256',
    }], android: [{ name: 'night-cruising-tauri-0.3.0-20261129v15.apk', variant: 'tauri' }] }],
  }
  const githubAssets = { '1.0.0': [
    { name, size: 100, digest: 'sha256:mac', state: 'uploaded',
      browser_download_url: `https://github.com/jackyanjiaqi/deepseek-harness-night-cruising/releases/download/v1.0.0-20261129/${name}` },
  ] }
  const next = catalog(previous, [], '1.0.0', '备案号', new Date('2026-11-22T01:00:00Z'), githubAssets)
  const release = next.releases[0]
  assert.equal(release.files[0].url, githubAssets['1.0.0'][0].browser_download_url)
  assert.equal(
    release.android[0].url,
    'https://github.com/jackyanjiaqi/deepseek-harness-night-cruising/releases/download/v1.0.0-20261129/night-cruising-tauri-0.3.0-20261129v15.apk',
  )
  assert.equal(releaseTag('1.0.0', githubAssets['1.0.0'][0].browser_download_url), 'v1.0.0-20261129')
  assert.equal(releaseTag('1.0.0', undefined), 'v1.0.0')
})
