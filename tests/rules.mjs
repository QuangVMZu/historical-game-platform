import fs from 'node:fs'
import assert from 'node:assert/strict'
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing'
const host = '127.0.0.1',
  projectId = 'demo-hanh-trinh'
const env = await initializeTestEnvironment({
  projectId,
  firestore: { host, port: 8088 },
  database: { host, port: 9000 },
  storage: { host, port: 9199 },
})
const out = []
try {
  for (const actor of ['none', 'player', 'host', 'editor', 'reviewer', 'admin', 'spectator']) {
    const c =
      actor === 'none'
        ? env.unauthenticatedContext()
        : env.authenticatedContext('demo-' + actor, { role: actor })
    const db = c.firestore(),
      rt = c.database('http://127.0.0.1:9000?ns=demo-hanh-trinh-default-rtdb'),
      media = c.storage('gs://demo-hanh-trinh.appspot.com').ref('denied.txt')
    async function deny(path, action, f) {
      const t = performance.now()
      const err = await assertFails(f())
      assert.match(String(err.code).toLowerCase(), /permission|unauthorized/)
      out.push({
        actor,
        path,
        action,
        expected: 'deny',
        actual: err.code,
        time: new Date(),
        requestId: 'SDK-' + crypto.randomUUID(),
        elapsed: performance.now() - t,
      })
    }
    for (const path of [
      'defenseHomes/demo-player',
      'defenseHomes/demo-player/history/x',
      'defenseRuns/x',
      'defenseRuns/x/events/00000001',
      'defenseReceipts/x',
      'defenseResults/x',
      'defenseReplays/x',
      'users/demo-player',
      'roles/demo-admin',
      'audit/x',
      'sessions/x',
      'sessions/x/events/00000000',
      'campaignProgress/demo-player',
      'sessionLimits/demo-player',
      'results/x',
      'questions/private',
      'rubrics/x',
      'attempts/x',
      'scores/x',
      'limits/x',
      'receipts/x',
      'rooms/VNR202',
      'rooms/x/progress/u',
      'rooms/x/changes/1',
      'roomCodes/VNR202',
      'joinLimits/demo-player',
      'versions/demo-1',
      'deskLimits/x',
      'media/x',
      'drafts/x',
      'drafts/x/history/1',
      'releases/x',
      'system/config',
      'system/live',
      'fixtures/test',
      'other/x',
    ]) {
      await deny(path, 'get', () => db.doc(path).get())
      await deny(path, 'set', () => db.doc(path).set({ x: true }))
    }
    for (const p of [
      'rooms/x/snapshot/access',
      'rooms/x/snapshot/state',
      'rooms/x/liveProgress',
      'rooms/VNR202/state',
      'rooms/VNR202/presence/demo-player',
    ]) {
      await deny(p, 'read', () => rt.ref(p).once('value'))
      await deny(p, 'write', () => rt.ref(p).set(1))
    }
    await deny('media', 'metadata', () => media.getMetadata())
    await deny('media', 'upload', () => media.put(new Uint8Array([42])))
    await deny('media', 'delete', () => media.delete())
  }
  console.log('PASS', out.length, 'default-deny assertions')
} finally {
  await env.cleanup()
  const dir = (process.env.QA_DIR || '.local/qa') + '/test-results/rules'
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(dir + '/denials.json', JSON.stringify(out, null, 2))
}
