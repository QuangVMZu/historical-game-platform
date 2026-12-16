import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing'
const projectId = 'demo-hanh-trinh'
assert.equal(fs.readFileSync('.qa-lab', 'utf8'), projectId)
const env = await initializeTestEnvironment({ projectId, firestore: { host: '127.0.0.1', port: 8088 } })
const id = 'denied-' + randomUUID()
const output = process.env.QA_DIR ?? '../../artifacts/qa/defense-v2/P03/cms-sdk-' + Date.now()
const evidence = {
  start: new Date(),
  projectId,
  source: createHash('sha256').update(fs.readFileSync('firestore.rules')).digest('hex'),
  cases: [],
}
fs.mkdirSync(output, { recursive: true })
console.log(output)
try {
  for (const role of ['unauthenticated', 'player', 'host', 'spectator', 'editor', 'reviewer', 'admin']) {
    const context =
      role === 'unauthenticated'
        ? env.unauthenticatedContext()
        : env.authenticatedContext(id + role, { role })
    const db = context.firestore()
    for (const resource of [
      'defenseDrafts',
      'defenseDrafts/' + id + '/history',
      'defenseReleases',
      'system',
      'receipts',
      'audit',
      'deskLimits',
    ]) {
      for (const operation of ['read', 'write']) {
        const start = performance.now()
        const doc = db.doc(
          resource + '/' + (operation === 'read' && resource === 'system' ? 'defenseContent' : id),
        )
        const result = await assertFails(operation === 'read' ? doc.get() : doc.set({ fixture: true }))
        assert.equal(result.code, 'permission-denied')
        evidence.cases.push({
          id: 'CMS-SDK-' + (evidence.cases.length + 1),
          role,
          operation,
          resource: resource.replace(id, '{id}'),
          actual: result.code,
          expected: 'permission-denied',
          requestId: 'SDK-' + randomUUID(),
          ms: performance.now() - start,
          at: new Date(),
        })
      }
    }
  }
  assert.equal(evidence.cases.length, 98)
  evidence.completed = true
} finally {
  await env.cleanup()
  evidence.end = new Date()
  fs.writeFileSync(output + '/result.json', JSON.stringify(evidence, null, 2))
  console.log(evidence.cases.length)
}
