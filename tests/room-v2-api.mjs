import { identity, settings, probe, uuid, delay, correct, windows, duration } from './room-v2-client.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const { call, record, finish, details, folder } = probe('class-contract')
try {
  const [host, member, spectator, kicked, late, alt] = await Promise.all(
    ['host', 'guest', 'spectator', 'guest', 'guest', 'admin'].map(identity),
  )
  const cfg = { ...settings, capacity: 1, phrase: 'Học tập' }
  const join = { type: 'JOIN', code: 'ZZZZZZ', watch: false, phrase: cfg.phrase }
  const key = uuid()
  const invalid = [
    { ...cfg, capacity: 51 },
    { ...cfg, chapter: 3 },
    { ...cfg, token: 0 },
    { type: 'START' },
    { ...join, code: 'a' },
    { ...cfg, title: 'X'.repeat(5000) },
    { ...cfg, type: 'UNLOCK_V1' },
    { ...cfg, version: 'NO_VERSION' },
  ]
  await call(null, cfg, 401, 'missing-identity')
  await call({ role: 'guest', jwt: 'expired' }, cfg, 401, 'invalid-identity')
  for (const body of invalid) await call(host, body, 400, 'invalid')
  await call(host, cfg, 400, 'missing-key', null)
  await call(member, cfg, 403, 'wrong-role')
  await call(member, { type: 'RELEASES' }, 403, 'non-host')
  const versions = await call(host, { type: 'RELEASES' })
  assert.ok(versions.some((v) => v.version === settings.version))
  let room = await call(host, cfg, 200, 'protected', key)
  assert.equal(room.room.versions.rules, '2.1')
  for (const k of ['combat', 'timing', 'art', 'balance']) assert.ok(room.room.versions[k])
  details.versions = room.room.versions
  assert.equal((await call(host, cfg, 200, 'duplicate', key)).room.id, room.room.id)
  await call(host, { ...cfg, capacity: 2 }, 409, 'changed-key', key)
  const manage = async (type, extra = {}) =>
    (room = await call(host, { type, id: room.room.id, revision: room.room.revision, ...extra }))
  const refresh = async () => (room = await call(host, { type: 'VIEW', id: room.room.id }))
  let id = room.room.id
  join.code = room.room.code
  await call(member, { ...join, phrase: 'wrong' }, 403, 'wrong-phrase')
  await call(alt, { type: 'VIEW', id }, 404, 'other-owner')
  await call(spectator, join, 403, 'role')
  await manage('LOCK')
  await call(member, join, 409, 'locked')
  await call(host, { type: 'UNLOCK', id, revision: 0 }, 409, 'stale')
  await manage('UNLOCK')
  const remove = await call(kicked, join)
  await refresh()
  await manage('KICK', { pid: remove.pid })
  await call(kicked, join, 403, 'blocked')
  await call(kicked, { type: 'VIEW', id }, 404, 'removed')
  const competition = await Promise.all(
    [member, late].map((a) => call(a, join, [200, 409], 'last-seat')),
  )
  assert.equal(competition.filter(Boolean).length, 1)
  const p = competition[0] ? member : late
  await call(competition[0] ? late : member, join, 409, 'full')
  await call(p, { type: 'LEAVE', id })
  await call(p, { type: 'VIEW', id }, 404, 'left')
  await call(p, join, 200, 'rejoin')
  await refresh()
  await call(host, { type: 'START', id, revision: room.room.revision }, 409, 'not-ready')
  await manage('CANCEL')
  await call(host, { type: 'START', id, revision: room.room.revision }, 409, 'cancelled')
  await call(host, { type: 'EXPORT', id, format: 'csv' }, 409, 'empty-report')
  await manage('ARCHIVE')
  room = await call(host, { ...settings, title: '-Lớp thử nghiệm', capacity: 2 })
  id = room.room.id
  const enter = { type: 'JOIN', code: room.room.code, watch: false }
  const view = { type: 'VIEW', id }
  await call(member, enter)
  await call(late, enter)
  await call(spectator, { ...enter, watch: true })
  await call(spectator, { type: 'READY', id, ready: true }, 403, 'spectator')
  for (const a of [member, late]) await call(a, { type: 'READY', id, ready: true })
  await refresh()
  await call(member, { type: 'START', id, revision: room.room.revision }, 403, 'non-owner')
  await manage('START')
  assert.equal(room.room.ends - room.room.starts, duration)
  await call(kicked, enter, 409, 'already-started')
  await call(spectator, { type: 'REPLAY', id }, 403, 'spectator')
  await call(member, { type: 'REPLAY', id }, 409, 'premature')
  await call(member, { type: 'EXPORT', id, format: 'xlsx' }, 403, 'non-owner')
  await call(host, { type: 'EXPORT', id, format: 'xlsx' }, 409, 'premature')
  const wait = (t) => delay(Math.max(0, room.room.starts + room.room.frozen + t - Date.now() + 160))
  const [, easy, medium, hard, prepare, , active, settle] = windows
  await wait(easy.start)
  await refresh()
  let v = await call(member, view)
  const answer = (v, option) => ({
    type: 'ANSWER',
    id,
    wave: 0,
    revision: v.play.revision,
    prompt: v.play.question.id,
    option,
  })
  const q = v.play.question,
    a = answer(v, correct(q)),
    same = uuid()
  await call(member, { ...a, option: 'a'.repeat(24) }, 400, 'foreign-option')
  await call(member, { ...a, correct: true }, 400, 'client-grade')
  await call(spectator, a, 403, 'spectator')
  await call(late, a, 409, 'other-attempt')
  await manage('PAUSE')
  await call(member, a, 409, 'frozen')
  const paused = (await call(spectator, view)).clock.elapsed
  await delay(450)
  assert.equal((await call(member, view)).clock.elapsed, paused)
  await manage('RESUME')
  const twice = await Promise.all([
    call(member, a, [200, 409], 'two-tabs', same),
    call(member, a, [200, 409], 'two-tabs', same),
  ])
  assert.ok(twice.some(Boolean))
  v = await call(member, a, 200, 'lost-response', same)
  assert.equal(v.play.battle.points, 80)
  assert.equal(v.play.battle.credits, 140)
  await call(member, a, 409, 'already-answered')
  await call(member, { ...a, option: null }, 409, 'altered', same)
  assert.deepEqual((await call(member, enter)).play, v.play)
  assert.equal((await call(spectator, view)).play, undefined)
  const leaving = await call(late, view)
  const quit = { type: 'ABANDON', id, wave: 0, revision: leaving.play.revision }
  await call(late, quit)
  await call(late, quit, 409, 'terminal')
  record()
  await wait(medium.start)
  v = await call(member, view)
  const wrong = v.play.question.options.find((o) => o.id !== correct(v.play.question)).id
  v = await call(member, answer(v, wrong))
  assert.equal(v.play.feedback.points, 0)
  await wait(hard.start)
  v = await call(member, view)
  v = await call(member, answer(v, correct(v.play.question)))
  assert.equal(v.play.battle.points, 280)
  assert.equal(v.play.battle.credits, 190)
  await wait(prepare.start)
  v = await call(member, view)
  const cmd = (type, site, kind) => ({
    type,
    site,
    ...(kind ? { kind } : {}),
    id,
    revision: v.play.revision,
    wave: 0,
  })
  v = await call(member, cmd('BUY', 0, 'MILITIA'))
  v = await call(member, cmd('UPGRADE', 0))
  v = await call(member, cmd('BUY', 1, 'REGULAR'))
  assert.equal(v.play.battle.credits, 92)
  const sale = cmd('SELL', 0)
  const race = await Promise.all([
    call(member, sale, [200, 409], 'sell-race'),
    call(member, sale, [200, 409], 'sell-race'),
  ])
  assert.equal(race.filter(Boolean).length, 1)
  v = await call(member, view)
  assert.equal(v.play.battle.credits, 116)
  assert.equal(v.play.battle.points, 280)
  assert.equal(v.play.battle.units.length, 1)
  await call(member, cmd('SELL', 0), 409, 'duplicate-sale')
  await call(member, cmd('BUY', 1, 'MILITIA'), 409, 'occupied')
  await call(member, cmd('UPGRADE', 0), 409, 'vacant')
  v = await call(member, cmd('BUY', 3, 'ARMOR'))
  await call(member, cmd('BUY', 4, 'REGULAR'), 409, 'insufficient')
  await wait(active.start + 1000)
  const first = (await call(member, view)).play.battle
  assert.ok(first.tick > 0 && first.combat)
  assert.ok(first.units.every((u) => u.unitHp > 0 && u.unitHp <= u.unitMaxHp && u.instanceId))
  await wait(active.start + 16000)
  const past = (await call(member, view)).play.battle
  assert.equal(past.phase, 'ACTIVE')
  assert.ok(past.tick >= 160)
  await manage('PAUSE')
  const still = (await call(member, view)).play.battle
  await delay(500)
  assert.deepEqual((await call(member, view)).play.battle, still)
  await manage('RESUME')
  await wait(settle.start)
  const settled = await call(member, view)
  assert.equal(settled.play.battle.phase, 'SETTLE')
  assert.ok(settled.play.battle.combat.received > 0)
  assert.equal(
    settled.play.battle.combat.events.some((e) => e.outcome === 'PENDING'),
    false,
  )
  await refresh()
  await manage('END')
  assert.equal(room.results.length, 2)
  assert.ok(room.results.every((r) => r.score === null && r.rank === null))
  const closed = await call(member, view)
  assert.equal(closed.play.review.length, 3)
  assert.ok(closed.play.review.every((r) => r.explanation.length > 0))
  const replay = await call(member, { type: 'REPLAY', id })
  assert.equal(replay.digest, room.results.find((x) => x.id === closed.pid).digest)
  assert.equal(replay.frames.length, 1)
  assert.equal(replay.limits[0], settled.play.battle.tick)
  for (const format of ['csv', 'xlsx']) {
    const data = await call(host, { type: 'EXPORT', id, format })
    fs.writeFileSync(folder + '/class.' + format, Buffer.from(data.file, 'base64'))
  }
  assert.ok((await call(member, { type: 'HISTORY' })).rooms.some((x) => x.id === id))
  await manage('ARCHIVE')
  await call(host, { type: 'START', id, revision: room.room.revision }, 409, 'archived')
  assert.deepEqual((await call(member, view)).results, room.results)
  details.verified = {
    settled: 1,
    slots: 3,
    finalHP: settled.play.battle.hp,
    health: settled.play.settlements[0].combat,
    active: { earliest: first.tick, pastLegacy: past.tick, frozen: still.tick, end: replay.limits[0] },
    replay: replay.digest,
    rows: room.results.length,
  }
  finish()
} catch (error) {
  finish(error)
}
