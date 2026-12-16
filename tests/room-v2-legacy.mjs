// T14. Run "before" against an isolated V2.0 worker and "after" against its
// upgrade. Fixture-clock offsets are never used in the real-time load runner.
import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { probe, identity, settings } from './room-v2-client.mjs'

const step = process.argv[2]
assert.ok(['before', 'after', 'final'].includes(step))
const projectId = 'demo-hanh-trinh'
assert.equal(fs.readFileSync('.qa-lab', 'utf8'), projectId)
assert.ok(projectId.startsWith('demo-'))
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8088'
const app = initializeApp({ projectId })
const db = getFirestore(app)
const { call, details, finish } = probe('room-legacy-' + step, 'C07')
const hash = (input) => createHash('sha256').update(JSON.stringify(input)).digest('hex')
const fixture = '.local/legacy-room-v2.json'
const replayDigest = ({ frames, digest, score }) => hash([frames, digest, score])
const opened = (id, starts) =>
  db.doc('defenseRooms/' + id).update({
    'room.starts': starts,
    'room.ends': starts + 675000,
  })
const record = async (id) =>
  hash(
    (
      await db
        .doc('defenseRooms/' + id)
        .collection('attempts')
        .get()
    ).docs[0].get('json'),
  )
let failure
try {
  details.fixture = 'T14, synthetic classroom offsets via Firestore emulator, old Functions records'
  const teacher = await identity('host')
  const player = await identity('editor')
  const manage = (type, { room }) => call(teacher, { type, id: room.id, revision: room.revision })
  const view = (id) => call(player, { type: 'VIEW', id })
  const replay = (id) => call(player, { type: 'REPLAY', id })
  if (step === 'before') {
    const saved = {}
    for (const key of ['lobby', 'paused', 'archived']) {
      const c = await call(teacher, { ...settings, title: 'V2.0 ' + key })
      assert.equal(c.room.versions.rules, '2.0')
      const { id, code } = c.room
      await call(player, { type: 'JOIN', code, watch: false })
      const ready = await call(player, { type: 'READY', id, ready: true })
      saved[key] = { id }
      if (key === 'lobby') continue
      const started = await manage('START', ready)
      assert.equal(started.room.ends - started.room.starts, 675000)
      const anchor = Date.now() - 106000
      await opened(id, anchor)
      const p = await view(id)
      await call(player, {
        type: 'BUY',
        id,
        revision: p.play.revision,
        wave: 0,
        kind: 'REGULAR',
        site: 3,
      })
      await delay(anchor + (key === 'paused' ? 115000 : 130000) - Date.now())
      const check = await view(id)
      if (key === 'paused') {
        assert.equal(check.play.battle.phase, 'ACTIVE')
        await manage('PAUSE', check)
        const frozen = await view(id)
        saved[key].play = hash(frozen.play)
        saved[key].elapsed = frozen.clock.elapsed
      } else {
        assert.equal(check.play.battle.phase, 'SETTLE')
        await manage('ARCHIVE', await manage('END', check))
        saved[key].digest = replayDigest(await replay(id))
        saved[key].results = hash((await view(id)).results)
      }
      saved[key].document = await record(id)
    }
    details.legacy = saved
    fs.writeFileSync(fixture, JSON.stringify(saved), { flag: 'wx' })
  } else if (step === 'final') {
    const saved = JSON.parse(fs.readFileSync(fixture))
    const checked = []
    for (const [state, fixture] of Object.entries(saved)) {
      const current = await view(fixture.id)
      const recording = await replay(fixture.id)
      assert.equal(current.room.versions.rules, '2.0')
      assert.equal(current.room.ends - current.room.starts - current.room.frozen, 675000)
      assert.equal(current.play.battle.combat, undefined)
      assert.equal(current.results[0].digest, recording.digest)
      assert.ok(recording.frames.every((frame) => !frame.combat))
      if (state === 'archived') {
        assert.equal(replayDigest(recording), fixture.digest)
        assert.equal(hash(current.results), fixture.results)
        assert.equal(await record(fixture.id), fixture.document)
      }
      checked.push({
        state,
        closed: current.room.state,
        pin: current.room.versions,
        clock: current.clock,
        recording: replayDigest(recording),
        digest: recording.digest,
      })
    }
    details.checked = checked
  } else {
    const { lobby, paused, archived } = JSON.parse(fs.readFileSync(fixture))
    const newer = await call(teacher, { ...settings, title: 'V2.1 clock' })
    assert.equal(newer.room.versions.rules, '2.1')
    await manage('CANCEL', newer)
    const started = await manage('START', await view(lobby.id))
    assert.equal(started.room.ends - started.room.starts, 675000)
    const copy = await replay(archived.id)
    assert.equal(replayDigest(copy), archived.digest)
    assert.equal(hash((await view(archived.id)).results), archived.results)
    assert.equal(await record(archived.id), archived.document)
    assert.equal(await record(paused.id), paused.document)
    const active = await view(paused.id)
    assert.equal(hash(active.play), paused.play)
    assert.equal(active.clock.elapsed, paused.elapsed)
    const running = await manage('RESUME', active)
    assert.equal(running.room.ends - running.room.starts - running.room.frozen, 675000)
    const restored = await view(paused.id)
    assert.ok(restored.play.battle.tick >= active.play.battle.tick)
    assert.equal(restored.play.battle.combat, undefined)
    const end = await manage('END', restored)
    assert.equal((await replay(paused.id)).digest, end.results[0].digest)
    await opened(lobby.id, Date.now() - 673000)
    const boundary = await view(lobby.id)
    assert.equal(boundary.room.state, 'IN_PROGRESS')
    assert.equal(boundary.clock.index, 39)
    await delay(boundary.room.ends - Date.now() + 50)
    const finished = await view(lobby.id)
    assert.equal(finished.clock.elapsed, 675000)
    assert.equal(finished.room.state, 'FINISHED')
    details.restored = {
      archived: archived.digest,
      active: hash(active.play),
      elapsed: active.clock.elapsed,
      oldEnd: finished.clock.elapsed,
      newer: newer.room.versions,
    }
  }
} catch (err) {
  failure = err
} finally {
  finish(failure)
  await db.terminate()
  await deleteApp(app)
}
