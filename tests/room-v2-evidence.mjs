import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import path from 'node:path'
const phase = 'artifacts/qa/defense-v2_1/C07'
const relative = (p) => path.relative('.', p).split(path.sep).join('/')
const input = process.argv.slice(2)
assert.equal(input.length, 3, 'Pass the exact contract, denials and SDK run directory names')
const ids = JSON.parse(fs.readFileSync('docs/defense-v2/qa/OPERATION_INVENTORY.json', 'utf8'))
  .list.map((row) => row.id)
  .filter((id) => id.startsWith('DEF-room-'))
assert.equal(new Set(ids).size, 24)
assert.equal(ids.length, 24)
const records = [],
  hashes = {},
  seen = new Set()
const all = ids.map((id) => ({
  id,
  method: 'POST',
  path: '/api/v1/rooms/defense',
  success: 0,
  denied: 0,
  cases: [],
}))
const read = (p) => {
  const data = fs.readFileSync(p)
  hashes[relative(p)] = createHash('sha256').update(data).digest('hex')
  return data.toString()
}
for (const name of input) {
  assert.match(name, /^room-(?:contract|denials|sdk)-[\w.-]+$/)
  const root = phase + '/' + name,
    meta = JSON.parse(read(root + '/run.json')),
    proof = root + '/requests.ndjson'
  assert.equal(meta.status, 'PASS')
  assert.equal(meta.run, name)
  const lines = read(proof)
    .trim()
    .split(/\r?\n/)
    .map((s) => JSON.parse(s))
  assert.equal(lines.length, meta.requests)
  if (meta.suite === 'class-contract') {
    const external = JSON.parse(read(root + '/readers.json'))
    assert.equal(external.status, 'PASS')
    assert.ok(external.formula_protected)
    read(root + '/class.csv')
    read(root + '/class.xlsx')
  }
  if (meta.suite === 'class-sdk')
    assert.equal(JSON.parse(read(root + '/checks.json')).length, meta.sdkCount)
  for (const [i, r] of lines.entries()) {
    assert.ok(r.requestId && !seen.has(r.requestId))
    seen.add(r.requestId)
    assert.equal(r.path, '/rooms/defense')
    assert.equal(r.method, 'POST')
    assert.ok([r.expected].flat().includes(r.status))
    assert.ok(r.elapsed > 0)
    assert.equal(r.verdict, 'PASS')
    assert.ok(r.setup && r.dataAssertion && r.input.length)
    const row = all.find((x) => x.id === r.operationId)
    if (!row) {
      assert.equal(r.operation, 'API-CLASS-UNLOCK_V1')
      assert.equal(r.status, 400)
      continue
    }
    if (r.status === 200) row.success++
    else row.denied++
    const item = {
      id: r.operationId,
      run: name,
      case: r.caseId,
      role: r.actor,
      requestId: r.requestId,
      proof,
      line: i + 1,
      status: r.status,
      setup: r.setup,
      input: r.input,
      dataAssertion: r.dataAssertion,
      verdict: r.verdict,
      expected: r.expected,
      durationMs: r.elapsed,
    }
    row.cases.push(item)
    records.push(item)
  }
}
for (const r of all) {
  assert.ok(r.success > 0 && r.denied > 0, r.id)
  assert.ok(
    r.cases.some((s) => s.status === 401),
    r.id,
  )
  assert.ok(
    r.cases.some((s) => s.case === 'untrusted-field' && s.status === 400),
    r.id,
  )
  r.status = 'PASS'
}
const run = 'room-summary-' + new Date().toISOString().replace(/[:.]/g, '-')
const dir = phase + '/' + run
const data = {
  run,
  sources: input,
  checkedRequests: seen.size,
  unsupported: seen.size - records.length,
  operations: all.length,
  httpPairs: 1,
  validatedResponses: records.length,
  hashes,
  status: 'PASS',
}
fs.mkdirSync(dir)
fs.writeFileSync(dir + '/run.json', JSON.stringify(data, null, 2))
fs.writeFileSync(dir + '/reconciliation.json', JSON.stringify(all, null, 2))
const header = [
  'operation',
  'method',
  'path',
  'success',
  'expectedDenials',
  'status',
  'successProof',
  'line',
  'requestId',
]
const rows = all.map(({ id, method, path, success, denied, status, cases }) => {
  const passed = cases.find((x) => x.status === 200)
  return [id, method, path, success, denied, status, passed.proof, passed.line, passed.requestId]
})
fs.writeFileSync(
  dir + '/room-matrix.csv',
  [header, ...rows].map((r) => r.join(',')).join('\r\n') + '\r\n',
)
console.log(dir, seen.size, 'requests,', all.length, 'operations')
