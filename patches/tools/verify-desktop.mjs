// Run with the packaged Electron as Node so fs reads inside the real ASAR.
// Never allow an installed package outside the app to satisfy this check.
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve, sep } from 'node:path'
import semver from 'semver'

export function verifyDesktopDependencies(archive) {
  const root = resolve(archive)
  const seen = new Set()
  const errors = []
  function visit(file) {
    if (seen.has(file)) return
    seen.add(file)
    const pkg = JSON.parse(readFileSync(file, 'utf8'))
    const lookup = createRequire(file).resolve
    for (const [name, range] of Object.entries(pkg.dependencies ?? {})) {
      if (Object.hasOwn(pkg.optionalDependencies ?? {}, name)) continue
      const dependency = lookup.paths(name)?.map(dir => join(dir, name, 'package.json'))
        .find(path => path.startsWith(root + sep) && existsSync(path))
      if (!dependency) {
        errors.push(pkg.name + ' requires ' + name + '@' + range)
        continue
      }
      const { version } = JSON.parse(readFileSync(dependency, 'utf8'))
      if (semver.validRange(range) && !semver.satisfies(version, range)) {
        errors.push(pkg.name + ' requires ' + name + '@' + range + ', found ' + version)
      }
      visit(dependency)
    }
  }
  visit(join(root, 'package.json'))
  if (errors.length) throw Error('Incomplete desktop ASAR:\n' + errors.join('\n'))
  return seen.size - 1
}

if (import.meta.main) {
  console.log('desktop ASAR: verified ' + verifyDesktopDependencies(process.argv[2]) + ' production dependencies')
}
