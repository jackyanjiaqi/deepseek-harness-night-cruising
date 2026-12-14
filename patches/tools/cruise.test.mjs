import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { nativeTarget } from './release.mjs'
import { root, seriesLocation, settings, submodulePath } from './series.mjs'

const run = (program, args, cwd = root) => execFileSync(program, args, { cwd, encoding: 'utf8' }).trim()
const prepare = () => run(process.execPath, ['patches/tools/cruise.mjs', 'prepare'])
const { base } = seriesLocation()
const upstream = submodulePath(settings.library, base)
const sourceStatus = () => run('git', ['status', '--porcelain'], upstream)
const initialStatus = sourceStatus()
const initialHead = run('git', ['rev-parse', 'HEAD'], upstream)
const work = prepare()

test('patches reproduce in a separate checkout of the pinned base without moving upstream', () => {
  assert.equal(prepare(), work)
  const parent = run('git', ['rev-parse', '--show-superproject-working-tree'], upstream)
  if (parent) {
    assert.equal(parent, dirname(upstream))
    const entry = run('git', ['ls-files', '-s', '--', basename(upstream)], parent)
    assert.match(entry, /^160000 [0-9a-f]{40} 0\t/)
    const recorded = entry.split(' ')[1]
    if (upstream === join(root, settings.library)) {
      assert.equal(recorded, base)
    } else {
      // A sibling checkout in bundles tracks upstream releases independently.
      // A fresh checkout of the recorded gitlink must still contain the base.
      assert.equal(run('git', ['merge-base', base, recorded], upstream), base)
    }
  }
  assert.equal(run('git', ['rev-parse', base + '^{commit}'], upstream), base)
  assert.equal(run('git', ['rev-parse', 'HEAD'], upstream), initialHead)
  assert.notEqual(work, upstream)
  assert.equal(run('git', ['rev-parse', 'HEAD'], work), base)
  assert.equal(sourceStatus(), initialStatus)
  assert.equal(run('git', ['write-tree'], work), readFileSync(join(work, '.git/night-tree'), 'utf8'))
})

test('the Linux release has a native executable, target and primary runtime', async () => {
  const paths = await import(pathToFileURL(join(work, 'apps/desktop/scripts/desktop-build-paths.mjs')))
  const target = paths.resolveDesktopBuildTarget({}, 'linux', 'x64')
  assert.deepEqual(paths.desktopTargetPlatform(target), { platform: 'linux', arch: 'x64' })
  assert.deepEqual(nativeTarget('linux', 'x64').formats, ['tar.gz', 'deb', 'AppImage'])
  const config = readFileSync(join(work, 'apps/desktop/scripts/electron-builder-config.mjs'), 'utf8')
  assert.equal(config.match(/^    linux: /gm)?.length, 1)
  assert.match(config, /linux: \{[^}]*executableName: 'night-cruising'[^}]*target: \['tar\.gz', 'deb', 'AppImage'\][^}]*maintainer:/s)
  assert.ok(JSON.parse(readFileSync(join(work, 'scripts/primary-runtime/lock.json'))).targets[target].pythonSha256)
  assert.match(readFileSync(join(work, 'apps/desktop/cli/dsh-linux'), 'utf8'), /resources\/\.\.\/night-cruising/)
})

test('the renderer ships an original, playable PCM loop and a bridge panorama', async () => {
  const assetDir = join(work, 'apps/web/src')
  const { serveWebDocument } = await import(pathToFileURL(join(work, 'apps/desktop/src/web-document.ts')))
  const audio = await serveWebDocument(new Request('https://local/night-cruising.wav'), assetDir)
  assert.equal(audio.headers.get('content-type'), 'audio/wav')
  const wav = Buffer.from(await audio.arrayBuffer())
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.readUInt16LE(20), 1)
  assert.equal(wav.readUInt32LE(40) / wav.readUInt32LE(28), 20)
  assert.ok(statSync(join(assetDir, 'night-ride.jpg')).size > 10000)
})

test('a disabled operation deadline and the idle watchdog respect manual cancellation', () => {
  const loader = process.allowedNodeEnvironmentFlags.has('--experimental-transform-types')
    ? ['--experimental-transform-types']
    : ['--import', import.meta.resolve('tsx')]
  run(process.execPath, ['--disable-warning=ExperimentalWarning', ...loader, '--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import { setTimeout as wait } from 'node:timers/promises'
    import { configureTimeouts, deadline, idleWatchdog, resolveTimeout } from './packages/util/timeout/src/index.ts'
    assert.equal(resolveTimeout('BASH_TIMEOUT', 1).ms, 1)
    configureTimeouts({ 'tool.bash': 0 })
    const controller = new AbortController()
    const call = deadline(controller.signal, 1, 'BASH_TIMEOUT')
    const idle = idleWatchdog(controller.signal, 1, 'idle')
    const next = await idle.next((async function* () { await wait(15); yield 42 })())
    assert.equal(next.value, 42)
    assert.equal(call.signal.aborted, false)
    controller.abort('manual')
    assert.equal(call.signal.reason, 'manual')
    assert.equal(idle.signal.reason, 'manual')
    idle[Symbol.dispose]()
    call[Symbol.dispose]()
  `], work)
})
