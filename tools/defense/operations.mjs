import fs from 'node:fs'
import assert from 'node:assert/strict'
import { routes } from '../../packages/contracts/src/index.ts'
const root = 'artifacts/qa/defense-v2/',
  docs = 'docs/defense-v2/qa/'
const [out, original, reg, solo, browser, cms] = process.argv.slice(2)
assert.ok(
  out && original && reg && solo && browser && cms,
  'Pass new output directory, proof/json dir, integration dir, solo dir, journey dir, CMS UI dir',
)
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const proof = (id) => read(root + id)
const inv = read(docs + 'OPERATION_INVENTORY.json'),
  schema = read('docs/api/openapi.yaml')
assert.deepEqual(inv.routes, routes)
const pairs = Object.entries(schema.paths).flatMap(([p, s]) =>
  Object.entries(s)
    .filter(([, v]) => v.operationId)
    .map(([m, v]) => [m.toUpperCase(), p, v.operationId].join(' ')),
)
assert.deepEqual(pairs.sort(), routes.map((r) => [r.method, r.path, r.id].join(' ')).sort())
const table = new Map(inv.list.map((row) => [row.id, { ...row, success: [], negative: [] }]))
assert.equal(table.size, inv.list.length)
const checks = [],
  permissions = [],
  failures = []
function bind(id, path, ref, ok) {
  const target = table.get(id)
  assert.ok(target, id)
  assert.ok(fs.existsSync(path), path)
  target[ok ? 'success' : 'negative'].push(path + '#' + ref)
}
const observed = (
  alias,
  file,
  ref,
  row,
  action = alias,
  role = row.actor ?? row.role ?? row.who ?? 'session',
) => {
  const expected = row.expected ?? 200,
    status = row.status
  const pass = [expected].flat().includes(status)
  if (!pass) failures.push([file, ref, expected, status])
  const value = {
    operation: alias,
    case: row.caseId ?? row.id ?? row.case ?? row.op ?? row.action,
    actor: role,
    expected,
    status,
    requestId: row.requestId ?? row.correlationId ?? row.correlation,
    elapsed: row.elapsedMs ?? row.ms ?? row.elapsed ?? row.durationMs,
    path: file + '#' + ref,
  }
  checks.push(value)
  if (alias === 'unknown') assert.ok(status >= 400)
  else if (alias) bind(alias, file, ref, pass && status >= 200 && status < 300)
  permissions.push([action, role, JSON.stringify(expected), status, pass ? 'PASS' : 'FAIL', value.path])
}
const legacy = proof(original + '/operation-proof.json')
assert.deepEqual(legacy.missing, [])
for (const [id, files] of Object.entries(legacy.proof))
  for (const file of files) {
    const [part, pos] = file.split('#')
    const path = root + 'P07/' + part
    const source = read(path)
    const ref = /^\d+$/.test(pos) && source.requests ? 'requests.' + pos : pos
    const row = ref.split('.').reduce((obj, k) => obj[k], source)
    assert.ok(row, id + ' ' + path + '#' + ref)
    if (row.status !== undefined) assert.equal(row.status, 200)
    bind(id, path, ref, true)
  }
for (const filename of ['api/results/observations', 'rooms', 'modes-api', 'desk-limits', 'management']) {
  const file = root + reg + '/' + filename + '.json'
  const data = read(file)
  for (const [i, r] of (data.requests || data).entries()) {
    const ref = data.requests ? 'requests.' + i : String(i)
    const op = r.operationId || r.operation
    if (op && r.status !== undefined) observed(op, file, ref, r)
  }
  if (filename === 'management')
    for (const [i, r] of data.details.observations.entries()) {
      observed('API-ADMIN-desk', file, 'details.observations.' + i, r, r.op)
    }
}
for (const [i, row] of proof(solo + '/http.json').entries())
  observed('DEF-solo-' + row.op, root + solo + '/http.json', i, row)
for (const [i, row] of proof(browser + '/browser.json').api.entries())
  observed('DEF-solo-' + row.op, root + browser + '/browser.json', 'api.' + i, row)
const roomSource = 'P06/class-summary-2026-12-15T02-55-37-321Z/reconciliation.json'
for (const r of proof(roomSource))
  for (const row of r.cases) {
    const actual = JSON.parse(fs.readFileSync(row.proof, 'utf8').trim().split(/\r?\n/)[row.line - 1])
    assert.equal(actual.requestId, row.requestId)
    assert.equal(actual.status, row.status)
    observed(r.id, row.proof, 'line-' + row.line, row)
  }
const edits = 'P03/cms-check-1797301493079/result.json'
for (const [i, row] of proof(edits).rows.entries())
  if (row.kind === 'http') {
    let name = row.operation.replace('CMS-V2-', '')
    if (!name.startsWith('check-')) name = name.split('-')[0]
    observed('DEF-grid-' + name, root + edits, 'rows.' + i, row)
  }
for (const [i, row] of proof(cms + '/result.json').api.entries()) {
  if (row.path !== '/desk' || row.action === 'check') continue
  observed('DEF-grid-' + row.action, root + cms + '/result.json', 'api.' + i, row)
}
for (const [sub, array] of [
  [reg + '/test-results/rules/denials.json', ''],
  ['P03/cms-sdk-1797302314842/result.json', 'cases'],
]) {
  const data = proof(sub)
  for (const [i, r] of (array ? data[array] : data).entries()) {
    const pass =
      r.expected === 'deny' ? /permission|unauthorized/i.test(r.actual) : r.expected === r.actual
    assert.ok(pass)
    permissions.push([
      (r.resource ?? r.path) + ' ' + (r.operation ?? r.action),
      r.actor ?? r.role,
      r.expected,
      r.actual,
      'PASS',
      root + sub + '#' + (array ? array + '.' : '') + i,
    ])
  }
}
const sdk='P06/class-sdk-2026-12-15T02-55-26-828Z-4ab8e/checks.json'
for(const [i,row]of proof(sdk).entries()){
  const expected=({'own-presence':'PASS','sealed-grid':'15 coordinates','repaired-projection':'PASS','expired-fixture':'CANCELLED'})[row.label]??'PERMISSION_DENIED'
  assert.equal(row.outcome,expected)
  permissions.push([row.label,'SDK fixture',expected,row.outcome,'PASS',root+sdk+'#'+i])
}
const csv = (rows) =>
  rows
    .map((row) => row.map((s) => '"' + String(s ?? '').replaceAll('"', '""') + '"').join(','))
    .join('\n') + '\n'
const statuses = Array.from(table.values())
const absent = statuses.filter((r) => !r.success.length).map((r) => r.id)
const report = {
  time: new Date(),
  pairs: pairs.length,
  logical: table.size,
  observations: checks.length,
  distinctCorrelations: new Set(checks.map((s) => s.requestId).filter(Boolean)).size,
  permissionCases: permissions.length,
  absent,
  failures,
  checks,
  statuses,
}
fs.mkdirSync(out, { recursive: true })
fs.writeFileSync(out + '/operations.json', JSON.stringify(report, null, 2))
fs.writeFileSync(
  docs + 'API_TEST_MATRIX.csv',
  csv([
    ['operationId', 'source', 'surface', 'status', 'evidence', 'successPointers', 'expectedRejections'],
    ...statuses.map((s) => [
      s.id,
      s.source,
      s.surface,
      s.success.length ? 'PASS' : 'NOT_RUN',
      s.success[0],
      s.success.length,
      s.negative.length,
    ]),
  ]),
)
fs.writeFileSync(
  docs + 'PERMISSION_MATRIX.csv',
  csv([['action', 'actor', 'expected', 'actual', 'result', 'evidence'], ...permissions]),
)
console.log(
  pairs.length,
  table.size,
  checks.length,
  report.distinctCorrelations,
  permissions.length,
  'missing',
  absent,
  'mismatch',
  failures.length,
  failures.slice(0, 2),
)
assert.deepEqual(absent, [])
assert.equal(failures.length, 0)
