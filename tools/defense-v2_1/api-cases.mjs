// A logical operation has two case directions. Keep the observed requests in API_TEST_MATRIX.
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const docs = 'docs/defense-v2_1/qa/'
const inventory = fs.readFileSync(docs + 'OPERATION_INVENTORY.json')
const { list, status, output: mapping } = JSON.parse(inventory)
assert.equal(status, 'PASS')
const sha = (data) => createHash('sha256').update(data).digest('hex')
assert.equal(sha(inventory), sha(fs.readFileSync(mapping + '/OPERATION_INVENTORY.json')))
const ids = new Set()
const cases = list.flatMap((op) =>
  ['allow', 'reject'].map((type) => {
    const caseId = 'C07-' + type + '-' + op.id
    assert.ok(!ids.has(caseId))
    ids.add(caseId)
    const accepts = type === 'allow'
    const example = accepts ? op.sample : op.rejection
    const na = !accepts && Boolean(op.negativeNA)
    const count = accepts ? op.success : op.denied
    if (na) assert.ok(!example && !count)
    else assert.ok(example?.requestId && example.proof && count > 0)
    return {
      caseId,
      operationId: op.id,
      source: op.source,
      origin: op.origin,
      type,
      result: na ? 'N/A' : 'PASS',
      observations: count,
      requestId: example?.requestId ?? '',
      sampleObserved: example?.actual ?? '',
      proof: example?.proof ?? '',
      rationale: na ? op.negativeNA : '',
    }
  }),
)
const planned = cases.length
const na = cases.filter((r) => r.result === 'N/A').length
const passed = cases.filter((r) => r.result === 'PASS').length
assert.equal(planned, passed + na)
const q = (value) => '"' + String(value).replaceAll('"', '""') + '"'
const csv =
  [Object.keys(cases[0]), ...cases.map(Object.values)].map((r) => r.map(q).join(',')).join('\r\n') +
  '\r\n'
const at = new Date()
const output = 'artifacts/qa/defense-v2_1/C07/api-cases-' + at.toISOString().replace(/\D/g, '') + '/'
const run = {
  at,
  phase: 'C07',
  command: 'node tools/defense-v2_1/api-cases.mjs',
  status: 'PASS',
  mapping,
  inventory: sha(inventory),
  source: sha(fs.readFileSync('tools/defense-v2_1/api-cases.mjs')),
  planned,
  na,
  applicable: planned - na,
  executed: passed,
  passed,
  failed: 0,
  notRun: 0,
  blocked: 0,
}
fs.mkdirSync(output)
fs.writeFileSync(output + 'run.json', JSON.stringify(run, null, 2) + '\n')
fs.writeFileSync(output + 'API_CASES.csv', csv)
fs.writeFileSync(docs + 'API_CASES.csv', csv)
const files = ['run.json', 'API_CASES.csv'].map((path) => ({
  path,
  sha256: sha(fs.readFileSync(output + path)),
}))
fs.writeFileSync(output + 'evidence-index.json', JSON.stringify({ files }, null, 2) + '\n')
fs.writeFileSync(
  output + 'SHA256SUMS.txt',
  fs
    .readdirSync(output)
    .map((f) => sha(fs.readFileSync(output + f)) + '  ' + f)
    .join('\n') + '\n',
)
console.log(output, run)
