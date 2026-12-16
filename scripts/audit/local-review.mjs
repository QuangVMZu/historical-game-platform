import fs from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const dir = process.env.QA_DIR || '.local/audit'
const walk = (d) =>
  fs
    .readdirSync(d, { withFileTypes: true })
    .flatMap((f) =>
      ['node_modules', 'lib', 'dist', '.local'].includes(f.name)
        ? []
        : f.isDirectory()
          ? walk(d + '/' + f.name)
          : [d + '/' + f.name],
    )
const owned = ['apps', 'packages', 'scripts', 'tests', 'content']
  .flatMap(walk)
  .filter((p) => /\.(tsx?|mjs|html|json|css|js)$/.test(p))
owned.push(...fs.readdirSync('.').filter((p) => /\.(rules|json|ts|mjs|yaml)$/.test(p)))
const build = walk('apps/web/dist').filter((p) => /\.(js|json|map|html|txt)$/.test(p))
const findings = []
const emit = (path, rule) => findings.push({ path, rule })
const passwords = JSON.parse(fs.readFileSync('.local/accounts.json')).map((p) => p.password)
for (const p of [...owned, ...build]) {
  const s = fs.readFileSync(p, 'utf8')
  if (
    /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|AIza[\w-]{35}|gh[pousr]_[a-zA-Z0-9]{35,}|AKIA[A-Z0-9]{16}|eyJ[a-zA-Z0-9_-]{26,}\.[\w-]{20,}\.[\w-]{16,}/.test(
      s,
    ) ||
    passwords.some((v) => s.includes(v))
  )
    emit(p, 'key-like value')
  if (
    build.includes(p) &&
    (p.endsWith('.map') ||
      /["']rubric["']\s*:|content\/history\/private|demo-admin@local|accounts\.json/.test(s))
  )
    emit(p, 'private content')
  if (
    /^(apps|packages)\/.+\/src\//.test(p) &&
    /\b(TODO|FIXME|testOnly|skipAuth|bypassAuth)\b|dangerouslySetInnerHTML|eval\(/.test(s)
  )
    emit(p, 'incomplete or unsafe source')
  if (/^tests\//.test(p) && /\b(?:it|test|describe)\.(?:skip|only|todo)\(/.test(s))
    emit(p, 'omitted test')
}
const direct = []
for (const p of owned.filter((p) => p.endsWith('package.json'))) {
  const spec = JSON.parse(fs.readFileSync(p))
  for (const [name, version] of Object.entries({ ...spec.dependencies, ...spec.devDependencies })) {
    const path = createRequire(resolve(p))
      .resolve.paths(name)
      .map((root) => root + '/' + name + '/package.json')
      .find((f) => fs.existsSync(f))
    const pkg = JSON.parse(fs.readFileSync(path))
    direct.push({ p, name, version, resolved: pkg.version, license: pkg.license })
    if (pkg.version !== version || !pkg.license)
      emit(p, name + ' dependency mismatch or unknown license')
  }
}
const manifest = owned
  .concat(build)
  .sort()
  .map((p) => [p, createHash('sha256').update(fs.readFileSync(p)).digest('hex')])
const results = { at: new Date(), owned: owned.length, built: build.length, findings, direct, manifest }
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(dir + '/local-review.json', JSON.stringify(results, null, 2))
console.log(owned.length, build.length, direct.length, findings)
assert.deepEqual(findings, [])
