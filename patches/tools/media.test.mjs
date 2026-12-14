import { strict as assert } from 'node:assert'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { patchFile } from './dir-patch.mjs'

test('shared media and standalone fallback must match the pinned digest', t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'nc-theme-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const theme = join(dir, 'theme')
  const target = 'images/a.jpg'
  const fallback = join(dir, 'files', target)
  mkdirSync(join(dir, 'files/images'), { recursive: true })
  writeFileSync(fallback, 'original')
  const pins = { [target]: createHash('sha256').update(readFileSync(fallback)).digest('hex') }
  assert.equal(patchFile(dir, target, pins, theme), fallback)
  mkdirSync(theme)
  const shared = join(theme, 'a.jpg')
  writeFileSync(shared, 'original')
  assert.equal(patchFile(dir, target, pins, theme), shared)
  writeFileSync(shared, 'changed')
  assert.throws(() => patchFile(dir, target, pins, theme), /SHA-256/)
  assert.equal(patchFile(dir, target, {}, theme), fallback)
  assert.throws(() => patchFile(dir, '../a.jpg', pins, theme), /无效/)
})
