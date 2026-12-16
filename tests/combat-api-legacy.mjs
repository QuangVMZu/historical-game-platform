// Exercise the full legacy action union with authoritative time and deny the same intents cross-owner.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { identity, call, uuid, settings, saveRun } from './room-client.mjs'
import { project } from '../packages/contracts/src/index.ts'
assert.equal(fs.readFileSync('.qa-lab', 'utf8'), project)
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8088'
const app = initializeApp({ projectId: project })
const db = getFirestore(app)
const [owner, other, host] = await Promise.all([identity(), identity(), identity('host')])
other.role = 'outside'
const details = { checks: [] }
const count = async (collection) => (await db.collection(collection).count().get()).data().count
const session = async (chapter) =>
  call(owner, '/sessions', { mode: 'practice', chapter, difficulty: 'easy', pace: 'short' })
let save
const execute = async (type, fields = {}, verify = () => {}) => {
  const route = '/sessions/' + save.id,
    old = save.revision
  const body = { revision: old, command: { type, ...fields } },
    key = uuid()
  const before = await count(route.slice(1) + '/events')
  await call(other, route + '/events', body, 404, uuid(), 'outside-' + type)
  assert.equal((await db.doc(route.slice(1)).get()).get('revision'), old)
  const first = await call(owner, route + '/events', body, 200, key, type)
  assert.equal(first.revision, old + 1)
  verify(first.state)
  const again = await call(owner, route + '/events', body, 200, key, 'retry-' + type)
  assert.deepEqual(again, first)
  await call(owner, route + '/events', { revision: old, checkpoint: true }, 409, key, 'changed-' + type)
  const events = await count(route.slice(1) + '/events')
  assert.equal(events, before + 1)
  const stored = await call(owner, route)
  assert.deepEqual(stored, first)
  details.checks.push({
    type,
    old,
    revision: stored.revision,
    before,
    events,
    phase: stored.state.phase,
  })
  save = stored
}
try {
  save = await session(0)
  await execute('PLACE_SUPPORT', { slot: 0, kind: 'LOGISTICS' }, (s) =>
    assert.equal(s.stations[0].hp, 60),
  )
  await execute('UPGRADE_SUPPORT', { slot: 0 }, (s) => assert.equal(s.stations[0].level, 2))
  await execute('START_SEGMENT', {}, (s) => assert.equal(s.phase, 'RUNNING'))
  await wait(2750)
  await execute('PAUSE', {}, (s) => {
    assert.equal(s.phase, 'PAUSED')
    assert.ok(s.stations[0].hp < 60 && s.hp < s.config.hp)
  })
  await execute('RESUME', {}, (s) => assert.equal(s.phase, 'RUNNING'))
  await execute('REPAIR_SUPPORT', { slot: 0 }, (s) => assert.equal(s.stations[0].hp, 60))
  await execute('REMOVE_SUPPORT', { slot: 0 }, (s) => assert.equal(s.stations[0], null))
  await execute('REPAIR', {}, (s) => assert.ok(s.cooldown > 0 && s.hp > save.state.hp))
  await execute('ABANDON', {}, (s) => assert.equal(s.phase, 'ABANDONED'))
  const replay = await call(owner, '/sessions/' + save.id + '/replay')
  assert.equal(replay.rules, '1')
  assert.equal(replay.score.total, save.learning.score.total)
  assert.equal(
    (await db.doc('results/' + save.id).get()).get('learning.score.total'),
    replay.score.total,
  )
  details.replay = { events: replay.events.length, version: replay.rules, total: replay.score.total }
  save = await session(2)
  await execute('BOOST', {}, (s) => assert.ok(s.boosted))
  await execute('SHIELD', {}, (s) => assert.equal(s.shield, 20))
  await execute('ABANDON')
  const room = await call(host, '/rooms', settings)
  const path = '/rooms/' + room.room.id
  for (const type of [
    'READY',
    'LEAVE',
    'START',
    'PAUSE',
    'RESUME',
    'END',
    'ARCHIVE',
    'CANCEL',
    'LOCK',
    'UNLOCK',
    'NEXT',
    'CONFIGURE',
    'KICK',
    'ASSIGN',
  ]) {
    const command = {
      type,
      ...(type === 'READY' ? { ready: true } : type === 'LEAVE' ? {} : { revision: room.room.revision }),
    }
    if (type === 'CONFIGURE') command.settings = settings
    if (['KICK', 'ASSIGN'].includes(type)) command.pid = uuid()
    if (type === 'ASSIGN') command.team = 'A'
    await call(null, path + '/commands', command, 401, uuid(), 'auth-' + type)
    await call(other, path + '/commands', command, 404, uuid(), 'outside-' + type)
  }
  assert.deepEqual((await call(host, path)).room, room.room)
  await call(host, path + '/commands', { type: 'CANCEL', revision: room.room.revision })
  details.verdict = 'PASS'
  console.log('PASS legacy V1 11 actions, receipts, replay, 14 commands cross-owner')
} finally {
  saveRun('legacy-actions', details)
  await db.terminate()
  await deleteApp(app)
}
