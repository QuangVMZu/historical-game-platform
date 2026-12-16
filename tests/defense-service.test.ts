import { it, expect, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { defense, ranked, verifyPlayback } from '../apps/functions/src/defense'
import { defenseDemo } from '../apps/functions/src/defense-content'
import { project } from '../packages/contracts/src'
import type { HomeData, Run, Action, Ranking, ReplayData } from '../packages/contracts/src/defense'
import { durations } from '../packages/game-rules/src/defense'
import plans from './fixtures/defense-play.json'
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8088'
const app = initializeApp({ projectId: project }, 'defense-play')
const db = getFirestore(app, 'defense-gameplay')
afterAll(async () => {
  await db.terminate()
  await deleteApp(app)
})
function actor() {
  const uid = randomUUID()
  let time = 200000000
  const post = (input: unknown, who: string = uid, key: string = randomUUID()) =>
    defense(db, who, input, key, () => time)
  async function act(r: Run, action: Action, key?: string) {
    return (await post({ op: 'DO', run: r.id, revision: r.revision, action }, uid, key)) as Run
  }
  const read = async (r: Run) => (await post({ op: 'READ', run: r.id })) as Run
  const create = async (mode = 'solo', campaign = 0) =>
    (await post({ op: 'CREATE', mode, campaign })) as Run
  async function prepare(r: Run, win: boolean) {
    if (r.battle.phase === 'INTRO' || r.battle.phase === 'SETTLE') r = await act(r, { type: 'NEXT' })
    r = await act(r, { type: 'NEXT' })
    for (let i = 0; i < 3; i++) {
      const q = r.question!
      const item = defenseDemo.items.find((s) => s.prompt === q.prompt)!
      const option =
        win && plans[r.battle.campaign].correct[r.answers.length]
          ? q.options.find((o) => o.text === item.options[item.correct])!.id
          : null
      r = await act(r, { type: 'ANSWER', question: q.id, option })
      expect(r.feedback?.correct).toBe(!!option)
      r = await act(r, { type: 'NEXT' })
    }
    if (win)
      for (const cmd of plans[r.battle.campaign].ops.filter((v) => v.w === r.battle.wave)) {
        const { type, site, kind } = cmd
        r = await act(r, (type === 'UPGRADE' ? { type, site } : { type, site, kind }) as Action)
      }
    return r
  }
  return { uid, post, act, read, create, prepare, jump: (ms: number) => (time += ms) }
}
it('guards mutations, attempts, lost answers and receipts on the local transactional adapter', async () => {
  const { uid, act, read, post, create, jump } = actor()
  await expect(post({ op: 'HOME' }, uid, 'bad')).rejects.toMatchObject({ status: 400 })
  await expect(post({ op: 'CREATE', hp: 1 })).rejects.toMatchObject({ status: 400 })
  await expect(create('solo', 1)).rejects.toMatchObject({ status: 400 })
  expect(await post({ op: 'HOME' })).toEqual({ history: [], solo: null, tutorial: null, practice: null })
  const key = randomUUID(),
    body = { op: 'CREATE', mode: 'solo', campaign: 0 }
  const original = (await post(body, uid, key)) as Run
  expect(((await post(body, uid, key)) as Run).id).toBe(original.id)
  await expect(post({ ...body, mode: 'practice' }, uid, key)).rejects.toMatchObject({ status: 409 })
  await expect(create()).rejects.toMatchObject({ status: 409 })
  await expect(post({ op: 'READ', run: original.id }, 'other')).rejects.toMatchObject({ status: 404 })
  await expect(post({ op: 'RANK', run: original.id })).rejects.toMatchObject({ status: 409 })
  await expect(post({ op: 'RANK', run: original.id }, 'other')).rejects.toMatchObject({ status: 404 })
  await expect(post({ op: 'REPLAY', attempt: original.attempt })).rejects.toMatchObject({ status: 404 })
  for (const type of ['SELL', 'RETRY', 'START', 'UPGRADE', 'RESUME'] as const)
    await expect(
      act(original, type === 'SELL' || type === 'UPGRADE' ? { type, site: 3 } : { type }),
    ).rejects.toMatchObject({ status: 409 })
  const paused = await act(original, { type: 'PAUSE' })
  await expect(act(paused, { type: 'NEXT' })).rejects.toMatchObject({ status: 409 })
  await expect(act(original, { type: 'NEXT' })).rejects.toMatchObject({ status: 409 })
  const playing = await act(paused, { type: 'RESUME' })
  const v = await act(await act(playing, { type: 'NEXT' }), { type: 'NEXT' })
  const q = v.question!,
    ans = { type: 'ANSWER' as const, question: q.id, option: null }
  const receipt = randomUUID()
  const graded = await act(v, ans, receipt)
  expect((await act(v, ans, receipt)).feedback).toEqual(graded.feedback)
  await expect(act(graded, ans)).rejects.toMatchObject({ status: 409 })
  const end = await act(graded, { type: 'ABANDON' })
  expect(end.closed).toBe(true)
  expect((await read(end)).closed).toBe(true)
  await expect(act(end, { type: 'NEXT' })).rejects.toMatchObject({ status: 409 })
  expect((await create()).id).not.toBe(end.id)
  await db.doc('defenseHomes/' + uid).set({ rate: { start: jump(0), count: 180 } }, { merge: true })
  await expect(create('practice')).rejects.toMatchObject({ status: 429 })
}, 30000)
it('stops a catch-up at a decision, verifies a replay, retries only the current campaign, and locks the full three-campaign result', async () => {
  const { uid, act, read, post, prepare, create, jump } = actor()
  let r = await create()
  const id = r.id
  await db.doc('users/' + uid).set({ name: 'Lớp thử' })
  for (let c = 0; c < 3; c++) {
    for (const win of [false, true]) {
      for (let w = 0; w < (win ? 5 : 2); w++) {
        r = await prepare(r, win)
        if (!w && !win) {
          r = await act(r, { type: 'BUY', site: 0, kind: 'MILITIA' })
          r = await act(r, { type: 'SELL', site: 0 })
          await expect(act(r, { type: 'SELL', site: 0 })).rejects.toMatchObject({ status: 409 })
        }
        r = await act(r, { type: 'START' })
        jump(2999)
        expect((await read(r)).battle.phase).toBe('COUNTDOWN')
        jump(1)
        expect((await read(r)).battle.tick).toBe(0)
        jump(1300)
        r = await act(r, { type: 'PAUSE' })
        jump(30000)
        expect((await read(r)).battle.tick).toBe(13)
        r = await act(r, { type: 'RESUME' })
        if (w === 0) {
          jump(durations[w] * 100 - 1301)
          expect((await read(r)).battle.tick).toBe(durations[w] - 1)
          jump(1)
        } else jump(180000)
        r = await read(r)
        expect(r.battle.phase).toBe(!win && w === 1 ? 'LOST' : w === 4 ? 'WON' : 'SETTLE')
        expect((await read(r)).revision).toBe(r.revision)
      }
      const done = (await post({ op: 'REPLAY', attempt: r.attempt })) as ReplayData
      expect(done.waves).toEqual(r.waves)
      expect(() => verifyPlayback({ ...done, digest: 'wrong' })).toThrow()
      const old = r.attempt
      if (!win || c < 2) {
        r = await act(r, { type: win ? 'NEXT' : 'RETRY' })
        expect(r.battle.campaign).toBe(c + Number(win))
        expect(r.attempt).not.toBe(old)
        expect(r.id).toBe(id)
        expect(r.wins.length).toBe(c + Number(win))
        expect(r.battle.credits).toBe(120)
        expect(r.answers).toHaveLength(0)
      }
    }
  }
  expect(r.score!.total).toBe(7264)
  const scores = (await post({ op: 'RANK', run: r.id })) as Ranking[]
  expect(scores.find((s) => s.id === r.id)?.name).toBe('Lớp thử')
  const home = (await post({ op: 'HOME' })) as HomeData
  expect(home.solo?.wins).toHaveLength(3)
  expect(home.history).toHaveLength(6)
  const a = scores[0]
  expect(
    ranked([a, { ...a, id: 'zz' }, { ...a, id: 'z', score: { ...a.score, total: 1 } }]).map(
      (v) => v.rank,
    ),
  ).toEqual([1, 1, 3])
  const practice = await create('practice', 1)
  expect(practice.wins).toHaveLength(0)
  expect(((await post({ op: 'HOME' })) as HomeData).solo!.score?.total).toBe(7264)
  const bad = db.doc('defenseReplays/' + r.attempt)
  await bad.update({ rules: 'future' })
  await expect(post({ op: 'REPLAY', attempt: r.attempt })).rejects.toMatchObject({ status: 409 })
  await db.doc('defenseRuns/' + r.id).update({ 'run.pins.rules': 'future' })
  await expect(read(r)).rejects.toMatchObject({ status: 409 })
}, 120000)
it('settles once at an exact deadline, never revives a discarded run and pages ties by attempt', async () => {
  const { act, read, create, post, jump, prepare, uid } = actor()
  const start = async () => act(await prepare(await create('tutorial'), false), { type: 'START' })
  const old = await start()
  jump(12000)
  const discarded = await act(old, { type: 'ABANDON' })
  expect(discarded.closed).toBe(true)
  const current = await start()
  jump(3000 + durations[0] * 100)
  const late = await act(current, { type: 'ABANDON' })
  expect(late.battle.phase).toBe('WON')
  expect(((await post({ op: 'REPLAY', attempt: current.attempt })) as ReplayData).waves).toHaveLength(1)
  expect((await read(old)).battle.tick).toBe(discarded.battle.tick)
  const first = (await post({ op: 'HOME' })) as HomeData
  expect(first.tutorial?.id).toBe(current.id)
  expect(first.history.map((x) => x.phase)).toEqual(['WON', 'ABANDONED'])
  const batch = db.batch()
  for (let i = 0; i < 30; i++) {
    const doc = db.collection('defenseHomes/' + uid + '/history').doc()
    batch.set(doc, { ...first.history[1], attempt: doc.id })
  }
  await batch.commit()
  const a = (await post({ op: 'HOME' })) as HomeData
  const b = (await post({ op: 'HOME', after: a.after })) as HomeData
  expect(a.history.length).toBe(20)
  expect(b.after).toBeUndefined()
  expect(new Set([...a.history, ...b.history].map((r) => r.attempt)).size).toBe(32)
  await expect(post({ op: 'HOME', after: a.after }, 'other')).rejects.toMatchObject({ status: 404 })
})
it('uses a separate tutorial pool and cannot gain ranked progress from it', async () => {
  const { act, read, create, post, jump, prepare } = actor()
  const r = await act(await prepare(await create('tutorial'), false), { type: 'START' })
  jump(8000 + durations[0] * 100)
  expect((await read(r)).battle.phase).toBe('WON')
  expect(((await post({ op: 'HOME' })) as HomeData).solo).toBeNull()
})
