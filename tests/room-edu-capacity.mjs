import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

process.env.ROOM_PROXY = 'preview'
process.env.QA_DIR ??= 'artifacts/qa/defense-v2_2/E08'
const { identity, probe, windows, group, stats, delay } = await import('./room-v2-client.mjs')
const { folder, details, record, call, finish, requests } = probe('class-edu-capacity-50', 'E08')
const bank = JSON.parse(fs.readFileSync('.local/mln131/bank.json', 'utf8'))
Object.assign(details, {
  students: 50,
  hosts: 1,
  projectors: 1,
  trial: '50-seat capacity and first-wave regression, authorized early close',
  hooks: [],
})
try {
  const [host, viewer] = await Promise.all(['host', 'spectator'].map(identity))
  const candidates = await group(Array(51).fill(null), 6, async (_, i) => ({
    actor: await identity(),
    nickname: 'Thử tải ' + String(i + 1).padStart(2, '0'),
  }))
  assert.equal(new Set([...candidates.map((p) => p.actor.uid), host.uid, viewer.uid]).size, 53)
  let state = await call(host, {
    type: 'CREATE',
    title: 'An Bình kiểm tra 50 chỗ',
    chapter: 0,
    capacity: 50,
    version: bank.version,
    allowSpectators: true,
  })
  const { id, code } = state.room
  details.roomId = id
  const view = { type: 'VIEW', id },
    join = { type: 'JOIN', watch: false, code }
  const hook = async (phase) => {
    if (!process.env.CLASS_HOOK) return
    try {
      const { onState } = await import(pathToFileURL(path.resolve(process.env.CLASS_HOOK)).href)
      await onState({ host, phase, room: state.room, dir: folder, student: candidates[0].actor })
      details.hooks.push({ phase, status: 'DONE' })
    } catch (e) {
      details.hooks.push({ phase, status: 'ERROR', error: e.name })
    }
    record()
  }
  const make = async (p, expected) => {
    p.v = await call(p.actor, { ...join, nickname: p.nickname }, expected, 'admission')
    return p
  }
  const players = await group(candidates.slice(0, 49), 4, (p) => make(p, 200))
  const last = await Promise.all(candidates.slice(49).map((p) => make(p, [200, 409])))
  assert.equal(last.filter((p) => p.v).length, 1)
  const winner = last.find((p) => p.v),
    overflow = last.find((p) => !p.v)
  players.push(winner)
  assert.equal(new Set(players.map((p) => p.v.pid)).size, 50)
  await call(overflow.actor, { ...join, nickname: overflow.nickname }, 409, 'at-capacity')
  assert.equal((await call(players[0].actor, join)).pid, players[0].v.pid)
  await call(viewer, { ...join, watch: true })
  await group(players, 5, (p) => call(p.actor, { type: 'READY', id, ready: true }))
  state = await call(host, view)
  assert.equal(state.teacher.length, 50)
  assert.equal(state.room.roster.filter((m) => m.ready).length, 50)
  assert.equal(state.room.roster.filter((m) => m.watch).length, 1)
  await hook('lobby')
  const operate = async (type) => (state = await call(host, { type, id, revision: state.room.revision }))
  const wait = async (t) => await delay(Math.max(0, state.room.starts + t - Date.now() + 150))
  await operate('START')
  const sync = async () =>
    await group(players, 6, async (p) => {
      const v = await call(p.actor, view)
      assert.equal(v.pid, p.v.pid)
      p.v = v
    })
  const enter = (p, c) => call(p.actor, { ...c, id, revision: p.v.play.revision, wave: 0 })
  for (const step of windows.filter((w) => w.wave === 0 && w.phase === 'QUESTION')) {
    await wait(step.start)
    await sync()
    const item = bank.items.find((i) => i.campaign === 0 && i.wave === 0 && i.tier === step.tier)
    await group(players, 6, async (p) => {
      const q = p.v.play.question
      assert.ok(q.prompt === item.prompt)
      p.v = await enter(p, {
        type: 'ANSWER',
        prompt: q.id,
        option: q.options[item.correctIndices[0]].id,
      })
      assert.equal(p.v.play.feedback.correct, true)
    })
    state = await call(host, { type: 'MONITOR', id })
    assert.equal(state.teacher.filter((row) => row.correct === step.tier + 1).length, 50)
    assert.equal(state.pulse.submitted, 50)
    assert.equal((await call(viewer, { type: 'PULSE', id })).submitted, 50)
    if (step.tier === 0) await hook('live')
  }
  await wait(80000)
  await sync()
  await group(players, 6, async (p) => {
    p.v = await enter(p, { type: 'BUY', site: 2, kind: 'REGULAR' })
    assert.equal(p.v.play.battle.units.length, 1)
  })
  await wait(118000)
  await sync()
  assert.ok(players.every((p) => p.v.play.battle.phase === 'ACTIVE' && p.v.play.battle.tick > 0))
  await operate('END')
  assert.equal(state.results.length, 50)
  assert.ok(
    state.results.every(
      (r) => r.rank === null && r.score === null && r.correct === 3 && r.unissued === 12,
    ),
  )
  assert.deepEqual((await call(viewer, view)).results, state.results)
  await hook('finished')
  await operate('ARCHIVE')
  details.verified = {
    capacity: 50,
    participants: 50,
    raceAt49: 1,
    reconnectedAtCapacity: true,
    observer: 1,
    submitted: 150,
    activeBattles: 50,
    closedAtMs: state.clock.elapsed,
    ineligible: 50,
  }
  assert.ok(stats(requests.map((x) => x.elapsed)).p95 <= 500, 'HTTP p95')
  finish()
} catch (e) {
  finish(e)
}
