// Match executable source paths against V8 output, including files never imported in a test.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
const [id] = process.argv.slice(2)
assert.match(id, /^unit\d+$/)
const base = 'artifacts/qa/defense-v2_1/C07/'
const input = base + id + '/'
const read = (name) => JSON.parse(fs.readFileSync(input + name, 'utf8').replace(/^\uFEFF/, ''))
const hash = (name) => createHash('sha256').update(fs.readFileSync(name)).digest('hex')
const test = read('test.json')
const packages = read('package-coverage.json')
const { total, ...covered } = read('coverage/coverage-summary.json')
const unit = read('run.json')
assert.equal(unit.exitCode, 0)
assert.equal(test.numTotalTests, test.numPassedTests)
assert.ok(test.numPassedTests > 0)
assert.deepEqual(packages.failures, [])
const projected = Object.fromEntries(
  Object.entries(covered).map(([name, v]) => [
    name.replaceAll('\\', '/').replace(/^.*\/(apps|packages)\//, '$1/'),
    v,
  ]),
)
const files = ['apps', 'packages']
  .flatMap((root) =>
    fs.readdirSync(root).flatMap((name) => {
      const path = root + '/' + name + '/src/'
      if (!fs.existsSync(path)) return []
      return fs
        .readdirSync(path, { recursive: true })
        .map((f) => path + f.replaceAll('\\', '/'))
        .filter((f) => /\.[cm]?[jt]sx?$/i.test(f) && !/\.d\.[cm]?ts$/.test(f))
    }),
  )
  .sort()
assert.deepEqual(Object.keys(projected).sort(), files)
assert.equal(files.length, Object.keys(covered).length)
const thresholds = { statements: 90, branches: 85, functions: 90, lines: 90 }
const checked = files.map((file) => {
  const label = file.replace(/^(apps|packages)\//, '').replace('/src/', '/')
  const data = projected[file]
  const critical = packages.critical[label]
  const values = Object.fromEntries(
    Object.keys(thresholds).map((key) => [key, data[key].total ? data[key].pct : null]),
  )
  if (label.startsWith('functions/') || label.startsWith('game-rules/')) assert.ok(critical, label)
  if (critical)
    for (const [metric, value] of Object.entries(critical)) {
      assert.equal(value, data[metric].pct)
      assert.ok(value >= 95)
    }
  return { file, critical: Boolean(critical), values }
})
assert.equal(checked.filter((r) => r.critical).length, Object.keys(packages.critical).length)
for (const [metric, floor] of Object.entries(thresholds)) {
  assert.ok(total[metric].pct >= floor)
  const sum = (k) => files.reduce((v, f) => v + projected[f][metric][k], 0)
  assert.equal(sum('total'), total[metric].total)
  assert.equal(sum('covered'), total[metric].covered)
}
const at = new Date()
const destination = base + 'api-v8-' + at.toISOString().replace(/\D/g, '') + '/'
fs.mkdirSync(destination)
const write = (name, obj) => fs.writeFileSync(destination + name, JSON.stringify(obj, null, 2) + '\n')
const proof = {
  phase: 'C07',
  status: 'PASS',
  at,
  command: 'node tools/defense-v2_1/api-v8-scope.mjs ' + id,
  source: hash('tools/defense-v2_1/api-v8-scope.mjs'),
  input,
  files: files.length,
  critical: Object.keys(packages.critical).length,
  tests: test.numTotalTests,
  testFiles: test.testResults.length,
  suites: test.numTotalTestSuites,
  thresholds,
  summary: total,
}
write('run.json', proof)
write('paths.json', checked)
const names = ['run.json', 'test.json', 'package-coverage.json', 'coverage/coverage-summary.json']
write('evidence-index.json', {
  inputs: names.map((f) => ({ path: input + f, sha256: hash(input + f) })),
})
fs.writeFileSync(
  destination + 'SHA256SUMS.txt',
  fs
    .readdirSync(destination)
    .map((f) => hash(destination + f) + '  ' + f)
    .join('\n') + '\n',
)
console.log(destination, proof.status, proof.files, proof.critical, proof.tests, proof.testFiles)
