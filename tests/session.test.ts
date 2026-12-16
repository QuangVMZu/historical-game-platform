import { it, expect, afterAll } from 'vitest'
import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { sessions } from '../apps/functions/src/session'
import { project } from '../packages/contracts/src'
import type { Save } from '../packages/game-rules/src/campaign'
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8088'
const db = getFirestore(initializeApp({ projectId: project }, 'session-tests'))
afterAll(async () => {
  await db.terminate()
})
it('integrates real Firestore with an injected clock, exactly one receipt, no cross-user read or update', async () => {
  const uid = 'test-' + crypto.randomUUID(),
    root = '/sessions',
    preset = { chapter: 0, pace: 'short', mode: 'campaign', difficulty: 'easy' }
  let now = Date.now()
  const call = (
    path: string,
    payload?: object,
    key: string | undefined = crypto.randomUUID(),
    user = uid,
  ) => sessions(db, user, payload ? 'POST' : 'GET', path, payload, key, () => now)
  expect(await call('/me/campaign')).toMatchObject({ active: null })
  await expect(call(root, preset, 'x')).rejects.toMatchObject({ status: 400 })
  await expect(call(root, { ...preset, chapter: 2 })).rejects.toMatchObject({ status: 403 })
  await expect(call(root, { ...preset, lives: 99 })).rejects.toMatchObject({ status: 400 })
  const key = crypto.randomUUID()
  const first = (await call(root, preset, key)) as Save
  expect(await call(root, preset, key)).toEqual(first)
  await expect(call(root, { ...preset, mode: 'practice' }, key)).rejects.toMatchObject({ status: 409 })
  const path = root + '/' + first.id,
    events = path + '/events'
  expect(await call(path)).toEqual(first)
  await expect(call(path, undefined, undefined, 'other')).rejects.toMatchObject({ status: 404 })
  await expect(call(events, { revision: 1, checkpoint: true })).rejects.toMatchObject({ status: 409 })
  await expect(call(events, { revision: 0, command: { type: 'RESUME' } })).rejects.toMatchObject({
    status: 409,
  })
  const start = (revision: number) => call(events, { revision, command: { type: 'START_SEGMENT' } })
  await start(0)
  now += 530
  const mid = (await call(events, { revision: 1, checkpoint: true })) as Save
  expect(mid.state.tick).toBe(5)
  await call(events, { revision: 2, command: { type: 'PAUSE' } })
  now += 120000
  expect(await call(events, { revision: 3, command: { type: 'RESUME' } })).toMatchObject({
    state: { tick: 5 },
  })
  now += 10000
  expect(await call(events, { revision: 4, checkpoint: true })).toMatchObject({
    state: { round: 1, tick: 100 },
  })
  await call(events, { revision: 5, command: { type: 'ABANDON' } })
  expect((await db.doc('results/' + first.id).get()).get('state.phase')).toBe('ABANDONED')
  await expect(call(events, { revision: 6, checkpoint: true })).rejects.toMatchObject({ status: 409 })
  const practice = { ...preset, mode: 'practice', chapter: 2 }
  const a = (await call(root, practice)) as Save,
    b = (await call(root, practice)) as Save
  await expect(
    call(root + '/' + a.id + '/events', { revision: 0, checkpoint: true }),
  ).rejects.toMatchObject({ status: 409 })
  await call(root + '/' + b.id + '/events', { revision: 0, command: { type: 'ABANDON' } })
  expect(await call('/me/campaign')).toMatchObject({
    active: first.id,
    practice: b.id,
    stars: [0, 0, 0],
  })
  await db.doc('sessionLimits/' + uid).set({ start: now, count: 120 })
  await expect(call(root, preset)).rejects.toMatchObject({ status: 429 })
}, 30000)

import { bank } from '../apps/functions/src/questions'
import { encode, restore } from '../apps/functions/src/session'
it('fixes eligibility across a whole chapter, checks grading/selection boundaries and archives the next entry', async () => {
  const uid = crypto.randomUUID()
  let now = Date.now()
  const preset = { chapter: 0, difficulty: 'easy', mode: 'campaign', pace: 'short' }
  const post = (body: object, path = '/sessions') =>
    sessions(db, uid, 'POST', path, body, crypto.randomUUID(), () => now) as Promise<Save>
  await expect(post({ ...preset, study: 0 })).rejects.toMatchObject({ status: 400 })
  let save = await post(preset)
  const bad = structuredClone(save)
  bad.state.map.id = 'city'
  expect(() => encode(bad, uid, now)).toThrow()
  const stored = encode(save, uid, now)
  expect(
    restore(save.id, { ...stored, learning: undefined } as unknown as typeof stored, uid).learning!
      .history,
  ).toHaveLength(0)
  async function send(input: object) {
    save = await post({ ...input, revision: save.revision }, '/sessions/' + save.id + '/events')
  }
  const command = (type: string, opts = {}) => send({ command: { type, ...opts } })
  const none = crypto.randomUUID()
  await expect(send({ submit: { attemptId: none, response: null } })).rejects.toMatchObject({
    status: 409,
  })
  await expect(send({ select: { attemptId: none, card: 'BASE' } })).rejects.toMatchObject({
    status: 409,
  })
  for (const slot of [0, 1, 3, 4, 5, 5]) {
    const q = save.learning!.current
    if (q) {
      const { answers } = bank.find((b) => b.revisionId === q.revisionId)!.rubric
      const response = ['short', 'fill'].includes(q.type)
        ? answers[0]
        : answers.map((a) => q.options.find((o) => o.label === a)!.id)
      const attemptId = q.attemptId,
        submit = { attemptId, response }
      await expect(send({ select: { attemptId, card: 'BASE' } })).rejects.toMatchObject({ status: 409 })
      const money = save.state.supplies
      await send({ submit })
      expect(save.state.supplies).toBe(money + 10)
      await expect(send({ submit })).rejects.toMatchObject({ status: 409 })
      await expect(send({ select: { attemptId: none, card: 'BASE' } })).rejects.toMatchObject({
        status: 409,
      })
      await expect(send({ select: { attemptId, card: 'BASE' } })).rejects.toMatchObject({ status: 409 })
      await send({ select: { attemptId, card: save.learning!.history.at(-1)!.cards[0] } })
    }
    if (!save.state.stations[slot] && save.state.supplies >= 60)
      await command('PLACE_SUPPORT', { slot, kind: 'RECOVERY' })
    if (save.state.stations[slot]?.level === 1 && save.state.supplies >= 25)
      await command('UPGRADE_SUPPORT', { slot })
    if (save.state.hp + 25 <= save.state.config.hp && save.state.supplies >= 15) await command('REPAIR')
    await command('START_SEGMENT')
    now += 10000
    if ([0, 2, 4].includes(save.state.round))
      await expect(command('REPAIR')).rejects.toMatchObject({ status: 409 })
    await send({ checkpoint: true })
  }
  expect(save.state.phase).toBe('WON')
  expect((await post({ ...preset, chapter: 1 })).learning!.previous).toHaveLength(1)
  save = await post({ ...preset, mode: 'practice', study: 3 })
  await expect(send({ checkpoint: true })).rejects.toMatchObject({ status: 409 })
  await expect(send({ next: none })).rejects.toMatchObject({ status: 409 })
  for (let i = 0; i < 30; i++) {
    const attemptId = save.learning!.current!.attemptId
    await send({ submit: { attemptId, response: null } })
    expect(save.learning!.history.at(-1)!.cards).toHaveLength(0)
    if (!i) await expect(send({ next: none })).rejects.toMatchObject({ status: 409 })
    await send({ next: attemptId })
  }
  expect(save.learning!.current).toBeNull()
}, 30000)
