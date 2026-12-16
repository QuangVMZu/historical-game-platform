import fs from 'node:fs'
import assert from 'node:assert/strict'
const root = process.argv[2]
const source = JSON.parse(fs.readFileSync(root + '/coverage/coverage-summary.json'))
const dimensions = ['statements', 'lines', 'functions', 'branches']
const totals = {},
  critical = {}
for (const [filename, data] of Object.entries(source)) {
  if (filename === 'total') continue
  const p = filename.replaceAll('\\', '/')
  const match = p.match(/(apps|packages)\/([^/]+)\/src\/(.+)$/)
  assert.ok(match, p)
  const name = match[2]
  const set = (totals[name] ??= {})
  const percentages = {}
  for (const metric of dimensions) {
    const counter = (set[metric] ??= { covered: 0, total: 0 })
    for (const key of ['covered', 'total']) counter[key] += data[metric][key]
    percentages[metric] = data[metric].pct
  }
  if (
    ['game-rules', 'functions'].includes(name) ||
    (name === 'contracts' &&
      ['defense-room.ts', 'defense.ts', 'defense-content-editor.ts', 'defense-content.ts'].includes(
        match[3],
      )) ||
    (name === 'web' && match[3] === 'ClassroomAccess.ts') ||
    (name === 'game-engine' && ['defense/camera.ts', 'defense/combat.ts'].includes(match[3]))
  )
    critical[name + '/' + match[3]] = percentages
}
for (const scope of ['web', 'functions', 'contracts', 'game-engine', 'game-rules'])
  assert.ok(totals[scope])
for (const metric of dimensions) {
  for (const key of ['covered', 'total']) {
    const sum = Object.values(totals).reduce((s, p) => s + p[metric][key], 0)
    assert.equal(sum, source.total[metric][key])
  }
  assert.ok(source.total[metric].pct >= (metric === 'branches' ? 85 : 90))
}
const failures = Object.entries(critical).filter(([, data]) => Object.values(data).some((v) => v < 95))
fs.writeFileSync(
  root + '/package-coverage.json',
  JSON.stringify({ totals, global: source.total, critical, failures }, null, 2),
)
console.log(
  Object.keys(totals).length,
  'packages',
  Object.keys(critical).length,
  'critical modules',
  failures,
)
assert.deepEqual(failures, [])
