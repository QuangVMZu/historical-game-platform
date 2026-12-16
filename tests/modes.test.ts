import { afterAll, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { project } from '../packages/contracts/src'
import { roomDefaults, type GameMode } from '../packages/contracts/src/room'
import { sessions } from '../apps/functions/src/session'
import { rooms, fresh, join, control } from '../apps/functions/src/room-service'
import { replayData } from '../apps/functions/src/replay'
import {
  aggregate,
  balanced,
  credit,
  rushScore,
  conferenceRounds,
} from '../packages/game-rules/src/modes'
import { playback } from '../packages/game-rules/src/playback'
import { parseBatch, demo } from '../apps/functions/src/content'
import { begin, type Save } from '../packages/game-rules/src/campaign'
import { advance, act } from '../packages/game-rules/src/simulation'
import { bank } from '../apps/functions/src/questions'
Object.assign(process.env, {
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8088',
  FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9000',
})
const app = initializeApp({ projectId: project }, 'variants')
const db = getFirestore(app, 'variants-qa')
afterAll(async () => {
  await db.terminate()
  await deleteApp(app)
})
const preset = { chapter: 0, pace: 'short', mode: 'practice', difficulty: 'easy' } as const
it('locks team rosters, ranks by mean with missing members at zero and caps each cooperative contribution', () => {
  const p = fresh('a', 'ABC123', 'owner', 1)
  for (const uid of ['a', 'b', 'c']) join(p, uid, false, '', uid)
  const r = p.room
  const configure = (game: GameMode) =>
    control(
      p,
      'owner',
      'host',
      { type: 'CONFIGURE', revision: 1, settings: { ...roomDefaults, game } },
      2,
    )
  configure('team')
  expect(balanced(r.roster)).toBe(true)
  const [a, b] = r.roster
  const entry = (id: string, total: number) => ({
    id,
    phase: 'WON',
    round: 99,
    score: { ...rushScore([], 0), total },
  })
  const one = entry(a.id, 9000),
    two = entry(b.id, 5100)
  expect(aggregate(r, [one, one, two]).map((g) => g.value)).toEqual([5100, 4500])
  expect(credit({ ...two, phase: 'ABANDONED' })).toBe(0)
  const assign = { type: 'ASSIGN' as const, pid: b.id, team: 'A' as const, revision: 1 }
  control(p, 'owner', 'host', assign, 2)
  expect(() => control(p, 'owner', 'host', { ...assign, pid: 'missing' }, 2)).toThrow()
  r.roster.forEach((m) => (m.ready = true))
  expect(() => control(p, 'owner', 'host', { type: 'START', revision: 1 }, 2)).toThrow()
  expect(aggregate(r, [])[1].value).toBe(0)
  configure('coop')
  expect(r.roster[0].team).toBeUndefined()
  expect(aggregate(r, [one, two])).toMatchObject([{ value: 12, cap: 15 }])
  expect(aggregate(r, [one, two, entry(r.roster[2].id, 0)])[0].label).toBe('Đã đạt mục tiêu chung')
  expect(
    rushScore([{ outcome: 'correct' }, { outcome: 'correct' }, { outcome: 'correct' }], 17),
  ).toMatchObject({ total: 10000, achievements: ['Ba câu trọn vẹn'] })
  expect(conferenceRounds()).toEqual([1, 3, 5])
  configure('tournament')
  expect(aggregate(r, [one, two])[0].value).toBe(9000)
  expect(aggregate(r, [])).toHaveLength(3)
})
it('keeps survival escalation separate, bounded and winnable under all three caps', () => {
  for (const waves of [4, 5, 6] as const) {
    for (const skilled of [false, true]) {
      let s = begin({ ...preset, difficulty: skilled ? 'easy' : 'hard' }, 14)
      s.waves = waves
      for (const slot of [1, 0, 3, 4, 5, 5]) {
        if (s.phase !== 'READY') break
        if (skilled && !s.stations[slot] && s.supplies >= 60)
          s = act(s, { type: 'PLACE_SUPPORT', kind: 'RECOVERY', slot })
        if (skilled && s.stations[slot]?.level === 1 && s.supplies >= 25)
          s = act(s, { type: 'UPGRADE_SUPPORT', slot })
        if (skilled && s.hp < 95 && s.supplies >= 15) s = act(s, { type: 'REPAIR' })
        s = advance(act(s, { type: 'START_SEGMENT' }), 100)
      }
      expect(s.phase).toBe(skilled ? 'WON' : 'LOST')
      if (skilled) expect(s.round).toBe(waves)
    }
  }
})
it('rejects invalid templates and plays a custom game with versioned rewards through a deterministic replay', async () => {
  const t = { ...demo.campaigns[0], stock: 138, target: 82, bank: 1, pack: 'supply' }
  for (const patch of [
    { stock: 151 },
    { target: 0 },
    { bank: 3 },
    { pack: 'other' },
    { vehicle: 'unknown' },
  ])
    expect(
      parseBatch('campaigns', JSON.stringify([{ ...t, ...patch }]), 'JSON', demo).issues.length,
    ).toBeGreaterThan(0)
  const rel = db.collection('releases').doc()
  const uid = randomUUID()
  const action = (path: string, data: object) =>
    sessions(db, uid, 'POST', path, data, randomUUID(), () => now) as Promise<Save>
  let now = 1
  await rel.create({ bundle: { ...demo, campaigns: [t, ...demo.campaigns.slice(1)] } })
  const head = db.doc('system/live')
  await head.set({ version: rel.id })
  try {
    const c = await action('/sessions', { ...preset, mode: 'campaign' })
    const abandoned = await action('/sessions/' + c.id + '/events', {
      command: { type: 'ABANDON' },
      revision: c.revision,
    })
    expect(playback(await replayData(db, c.id, uid, now)).last).toEqual(abandoned.state)
    await expect(action('/sessions', { ...preset, template: 'bad' })).rejects.toMatchObject({
      status: 400,
    })
    let s = await action('/sessions', { ...preset, template: t.id })
    const send = async (data: object) => {
      s = await action('/sessions/' + s.id + '/events', { ...data, revision: s.revision })
    }
    expect(s.state.config.goal).toBe(15)
    expect(s.state.supplies).toBe(138)
    await send({ command: { type: 'PLACE_SUPPORT', kind: 'LOGISTICS', slot: 0 } })
    await send({ command: { type: 'START_SEGMENT' } })
    now += 10000
    await send({ checkpoint: true })
    const q = s.learning!.current!
    const item = bank.find((b) => b.id === q.id)!
    expect(item.chapterId).toBe(1)
    const keys = item.rubric.answers
    const response = ['short', 'fill'].includes(q.type)
      ? keys[0]
      : keys.map((k) => q.options.find((o) => o.label === k)!.id)
    await send({ submit: { attemptId: q.attemptId, response } })
    expect(s.learning!.history[0].cards).toContain('COORDINATE')
    await send({ select: { attemptId: q.attemptId, card: 'SHIELD' } })
    await send({ command: { type: 'ABANDON' } })
    const tape = await replayData(db, s.id, uid, now)
    expect(() => playback({ ...tape, rules: 'unsupported' })).toThrow()
    const view = playback(tape)
    expect(view.seek(view.duration).state).toEqual(s.state)
    expect(view.seek(48).state.tick).toBe(40)
    expect(view.seek(0).state.supplies).toBe(138)
    await expect(replayData(db, s.id, 'stranger', now)).rejects.toMatchObject({ status: 404 })
    const ref = db.doc('sessions/' + s.id)
    const log = ref.collection('events'),
      first = log.doc('00000001'),
      row = (await first.get()).data()!
    const invalid = log.doc('99999999')
    await db.batch().delete(first).create(invalid, row).commit()
    await expect(replayData(db, s.id, uid, now)).rejects.toMatchObject({ status: 409 })
    await db.batch().delete(invalid).create(first, row).commit()
    await ref.update({ 'state.supplies': 0 })
    await expect(replayData(db, s.id, uid, now)).rejects.toMatchObject({ status: 409 })
    await ref.collection('events').doc('00000000').update({ rules: 'future' })
    await expect(replayData(db, s.id, uid, now)).rejects.toMatchObject({ status: 409 })
    await db.doc('sessionLimits/' + uid).set({ count: 120, start: now })
    await expect(replayData(db, s.id, uid, now)).rejects.toMatchObject({ status: 429 })
  } finally {
    await head.set({ version: 'demo-1' })
  }
}, 15000)
it('validates deadline, pauses, room release and repeated transitions across all variants', async () => {
  for (const game of ['rush', 'tournament', 'survival', 'team', 'coop'] as const) {
    let now = Date.now()
    const host = randomUUID(),
      player = randomUUID()
    const call = (uid: string, path: string, body?: object) =>
      rooms(db, uid, uid === host ? 'host' : 'player', path, body, randomUUID(), () => now)
    let r = (await call(host, '/rooms', { ...roomDefaults, game })).room
    const path = () => '/rooms/' + r.id
    const cmd = async (type: string) => {
      r = (await call(host, path() + '/commands', { type, revision: r.revision })).room
    }
    for (const u of game === 'team' ? [player, randomUUID()] : [player]) {
      await call(u, '/rooms/join', { code: r.code, watch: false })
      r = (await call(u, path() + '/commands', { type: 'READY', ready: true })).room
    }
    await cmd('START')
    now = r.starts
    const id = (await call(player, path())).sessionId!
    const session = '/sessions/' + id
    const load = () =>
      sessions(db, player, 'GET', session, undefined, undefined, () => now) as Promise<Save>
    let s = await load()
    await expect(replayData(db, id, player, now)).rejects.toMatchObject({ status: 409 })
    if (game === 'rush') {
      const send = async () => {
        s = (await sessions(
          db,
          player,
          'POST',
          session + '/events',
          {
            revision: s.revision,
            submit: { attemptId: s.learning!.current!.attemptId, response: null },
          },
          randomUUID(),
          () => now,
        )) as Save
      }
      r = (await call(host, path())).room
      await cmd('PAUSE')
      now += 5000
      await expect(send()).rejects.toMatchObject({ status: 409 })
      await cmd('RESUME')
      now += 15000
      await send()
      await send()
      await send()
      expect(s.learning!.score).toMatchObject({ total: 0, missed: 3, ticks: 150, completed: true })
      await expect(replayData(db, id, player, now)).rejects.toMatchObject({ status: 409 })
    } else if (game === 'survival') expect(s.state.waves).toBe(6)
    r = (await call(host, path())).room
    await cmd('END')
    const recorded = await replayData(db, id, player, now)
    expect(playback(recorded).last).toEqual((await load()).state)
    if (game === 'tournament') {
      await expect(cmd('ARCHIVE')).rejects.toMatchObject({ status: 409 })
      await cmd('NEXT')
      await expect(cmd('NEXT')).rejects.toMatchObject({ status: 409 })
      const second = (await call(host, '/rooms/' + r.next)).room
      expect(second.history![0].roomId).toBe(r.id)
      expect(second.locked).toBe(true)
      await expect(
        call(host, '/rooms/' + r.next + '/commands', { type: 'UNLOCK', revision: 1 }),
      ).rejects.toMatchObject({ status: 409 })
    }
  }
}, 35000)
