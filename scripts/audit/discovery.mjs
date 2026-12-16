import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const load = (p) => readFileSync(p, 'utf8'),
  dir = 'artifacts/qa/sprint-00/'
const spec = load('MASTER_WEB_GAME_IMPLEMENTATION_PROMPT_EN.md'),
  sha = createHash('sha256').update(spec).digest('hex')
assert.equal(sha, JSON.parse(load(dir + 'initial.json')).specSha256)
const candidates = JSON.parse(load(dir + 'candidates.json'))
assert(candidates.length === 14 && candidates.every((x) => x.status === 200 && x.license))
assert.match(load(dir + 'environment.txt'), /22\.20\.0/)
assert.match(load(dir + 'environment.txt'), /21\.0\.8/)
const capture = JSON.parse(load(dir + 'reference.json'))
assert.equal(capture.status, 200)
for (const c of ['INFERRED', 'DOCUMENTED_IN_REFERENCE_REPORT', 'UNVERIFIED', 'OBSERVED', 'PROPOSED'])
  assert(load('docs/research/REFERENCE_GAME_AUDIT.md').includes(c))
const ids = Array.from(spec.matchAll(/^\| (N?FR-\d+)/gm), (m) => m[1])
assert.equal(ids.length, 24)
for (const id of ids) {
  assert(load('docs/product/SOFTWARE_REQUIREMENTS_SPECIFICATION.md').includes(id))
  assert(load('docs/scrum/PRODUCT_BACKLOG.md').includes('TC-' + id))
  assert(load('docs/qa/REQUIREMENTS_TRACEABILITY_MATRIX.csv').includes('TC-' + id + ','))
}
const ops = load('docs/qa/API_TEST_MATRIX.csv')
  .trim()
  .split('\n')
  .slice(1)
  .map((x) => x.split(',')[0])
assert.equal(ops.length, new Set(ops).size)
assert(ops.length >= 80)
const result = {
  when: new Date(),
  sha,
  checks: ['DISC-ENV', 'DISC-REF', 'DISC-SPEC', 'DISC-QA'],
  licensedCandidates: candidates.length,
  reference: capture.status,
  mapped: ids.length,
  plannedOperations: ops.length,
}
writeFileSync(dir + 'checks.json', JSON.stringify(result, null, 2))
console.log(result)
