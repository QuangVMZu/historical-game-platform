// Re-read a closed room as its owner. Useful for a capacity or browser-only
// run in which there was no in-process comparison to the source ledger.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { verifyLedger } from './room-edu-ledger.mjs'
process.env.ROOM_PROXY = 'preview'
const { probe, identity } = await import('./room-v2-client.mjs')
const dir = path.resolve(process.argv[2])
const trial = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'))
const id = trial.roomId ?? trial.id
assert.match(id, /^[A-Za-z0-9]{20}$/)
assert.equal(trial.status, 'PASS')
const { call, details, finish, folder, record } = probe('class-edu-reconcile', 'E08')
details.projectId = process.env.GCLOUD_PROJECT
details.original = path.basename(dir)
record()
try {
  const host = await identity('host')
  const { room, results, teacher } = await call(host, { type: 'VIEW', id }, 200, 'closed-room')
  assert.ok(['FINISHED', 'ARCHIVED'].includes(room.state))
  assert.equal(results.length, trial.students ?? trial.final.length)
  assert.equal(teacher.length, results.length)
  const { code, matchIds, resultRevision, version } = room
  const printed = JSON.parse(fs.readFileSync(path.join(dir, 'print.json'), 'utf8'))
  assert.ok(printed.header.includes('Bản ' + resultRevision + ' '))
  fs.writeFileSync(
    path.join(folder, 'final.json'),
    JSON.stringify({ id, code, version, matchIds, resultRevision, teacher, rows: results }, null, 2),
  )
  details.reconciliation = await verifyLedger(folder)
  finish()
} catch (e) {
  finish(e)
}
