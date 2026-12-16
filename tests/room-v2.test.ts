import { describe, it, expect, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { DefenseItem } from '../packages/contracts/src/defense-content'
import { summary } from '../apps/functions/src/defense-room-stats'
import plans22 from './fixtures/defense-play.json'
import type { Firestore } from 'firebase-admin/firestore'
import type { Role } from '../packages/contracts/src'
import {
  pauseLimit,
  duration,
  schoolSchedule,
  legacySchool,
  schoolClock,
  type ClassView,
  type ClassIndex,
  type Classroom,
  type ClassroomIntent,
} from '../packages/contracts/src/defense-room'
import { defenseDemo, gradeDefense } from '../apps/functions/src/defense-content'
import { classRows, defenseRoom } from '../apps/functions/src/defense-room'
import {
  catchClock,
  createAttempt,
  digest,
  move,
  play,
  rank,
  replay,
  result,
  stop,
} from '../apps/functions/src/defense-room-state'
import { fresh } from '../apps/functions/src/room-service'
import { versions, legacyVersions, waveTicks, type Kind } from '../packages/game-rules/src/defense'
vi.mock('../apps/functions/src/projection', async (original) => ({
  ...(await original<typeof import('../apps/functions/src/projection')>()),
  mirror: vi.fn(async () => {}),
  reconcile: vi.fn(async () => {}),
}))
const clockStart = 30000
function room(legacy = false): Classroom {
  const { room } = fresh('a'.repeat(20), 'AAAAAA', 'host', 0)
  return {
    ...room,
    versions: { ...(legacy ? legacyVersions : versions), content: defenseDemo.version },
    pauseLog: [],
    state: 'COUNTDOWN',
    starts: clockStart,
    ends: clockStart + (legacy ? legacySchool.duration : duration),
    roster: [{ name: 'Nhóm thử', id: 'alice', ready: true, watch: false }],
  }
}
const builds: [Kind, number][][] = [
  [
    ['ARMOR', 3],
    ['REGULAR', 6],
    ['MILITIA', 2],
  ],
  [
    ['ARMOR', 5],
    ['GUERRILLA', 7],
  ],
  [
    ['REGULAR', 0],
    ['AIR_GUARD', 4],
  ],
  [
    ['AIR_GUARD', 1],
    ['BREAKER', 9],
  ],
  [['ARMOR', 8]],
]
describe('J08–09 · đồng hồ lớp học', () => {
  it.each([true, false])(
    'uses half-open boundaries, bounded common pause and automatic recovery, legacy %s',
    (old) => {
      const r = room(old)
      const { windows, duration } = schoolSchedule(r)
      expect(duration).toBe(old ? 675000 : 795000)
      expect(windows.length).toBe(40)
      expect(windows.filter((s) => s.phase === 'PREVIEW').map((s) => s.start)).toEqual(
        old ? [0, 133000, 267000, 402000, 538000] : [0, 153000, 309000, 468000, 630000],
      )
      expect(windows.filter((s) => s.phase === 'ACTIVE').map((s) => s.end - s.start)).toEqual(
        old ? [16000, 17000, 18000, 19000, 20000] : [36000, 39000, 42000, 45000, 48000],
      )
      expect(schoolClock(r, clockStart + 675000).index).toBe(old ? 40 : 34)
      expect(schoolClock(r, clockStart - 1).index).toBe(-1)
      for (const [i, w] of windows.entries()) {
        for (const t of [w.start, w.start + 1, w.end - 1]) {
          expect(schoolClock(r, clockStart + t)).toEqual({
            elapsed: t,
            index: i,
            closes: clockStart + w.end,
          })
        }
        expect(schoolClock(r, clockStart + w.end).index).toBe(i + 1)
        expect(schoolClock(r, clockStart + w.end + 1).index).toBe(i + 1)
      }
      catchClock(r, clockStart)
      expect(r.state).toBe('IN_PROGRESS')
      r.state = 'PAUSED'
      r.pauseAt = clockStart + 29999
      catchClock(r, r.pauseAt + pauseLimit - 1)
      expect(schoolClock(r, r.pauseAt + pauseLimit - 1).elapsed).toBe(29999)
      catchClock(r, r.pauseAt + pauseLimit)
      expect(r.frozen).toBe(pauseLimit)
      expect(r.ends).toBe(clockStart + duration + pauseLimit)
      expect(r.state).toBe('IN_PROGRESS')
      expect(schoolClock(r, clockStart + 30000 + pauseLimit).index).toBe(2)
      catchClock(r, r.ends)
      expect(r.state).toBe('FINISHED')
      expect(r.closedAt).toBe(r.ends)
      r.state = 'LOBBY'
      catchClock(r, r.ends)
      expect(r.state).toBe('CANCELLED')
    },
  )
  it('expires once and prevents replaying a missed slot or a defeated attempt', () => {
    const r = room(),
      a = createAttempt(r, 'alice')
    move(a, r, defenseDemo, -1)
    expect(a.index).toBe(-1)
    move(a, r, defenseDemo, 29999)
    const stale = {
      type: 'ANSWER' as const,
      id: r.id,
      wave: 0,
      revision: a.revision,
      prompt: a.slots[0].question.id,
      option: null,
    }
    move(a, r, defenseDemo, 30000)
    expect(() => play(a, r, defenseDemo, stale, clockStart + 30000)).toThrow()
    expect(a.slots[0].outcome).toBe('expired')
    move(a, r, defenseDemo, duration)
    const end = digest(a)
    move(a, r, defenseDemo, duration)
    expect(a.status).toBe('LOST')
    expect(digest(a)).toEqual(end)
    const row = result(a, r)
    expect(row.expired + row.unissued).toBe(15)
    expect(row.unissued).toBeGreaterThan(0)
    expect(row.score).toBeNull()
    expect(replay(a, r, defenseDemo, row).digest).toBe(row.digest)
    expect(() => replay(a, r, defenseDemo, { ...row, digest: 'tampered' })).toThrow()
  })
  it('preserves the partial active frame on end and never publishes an unfinished rank', () => {
    const r = room(),
      a = createAttempt(r, 'alice')
    move(a, r, defenseDemo, 114999)
    expect(a.battle.tick).toBe(19)
    stop(a, 114999)
    expect(result(a, r)).toMatchObject({
      rank: null,
      score: null,
      status: 'ABANDONED',
      expired: 3,
      unissued: 12,
    })
    expect(replay(a, r, defenseDemo, result(a, r)).frames[0].tick).toBe(0)
    expect(replay(a, r, defenseDemo, result(a, r)).limits).toEqual([19])
  })
  it('waits after an early clear and never extends an old room into another question', () => {
    const r = room(),
      a = createAttempt(r, 'alice')
    move(a, r, defenseDemo, 113000)
    // Test fixture: the reducer completed all work and returned an early result.
    a.battle = { ...a.battle, phase: 'SETTLE', prevented: a.battle.total, tick: 347 }
    move(a, r, defenseDemo, 147700)
    const settled = digest(a)
    move(a, r, defenseDemo, 148999)
    expect(digest(a)).toBe(settled)
    expect(a.index).toBe(6)
    expect(a.slots).toHaveLength(3)
    move(a, r, defenseDemo, 149000)
    expect(a.index).toBe(7)
    expect(a.waves).toHaveLength(1)
    move(a, r, defenseDemo, 157999)
    expect(a.slots).toHaveLength(3)
    move(a, r, defenseDemo, 158000)
    expect(a.slots).toHaveLength(4)
    expect(a.waves[0].after?.tick).toBe(347)
  })
  it.each([true, false])(
    'replays all 5 winning waves, preserves private feedback during a pause and breaks only genuine ties, legacy %s',
    (old) => {
      const r = room(old),
        a = createAttempt(r, 'alice')
      const { windows, duration } = schoolSchedule(r)
      r.pauseLog = [{ offset: 20003, ms: 555 }]
      for (const w of windows) {
        move(a, r, defenseDemo, w.start)
        const base = { id: r.id, wave: w.wave }
        if (w.phase === 'QUESTION') {
          const q = a.slots.at(-1)!.question
          const o = q.options.find((o) => gradeDefense(defenseDemo, q, o.id).correct)!
          const cmd = {
            ...base,
            type: 'ANSWER' as const,
            revision: a.revision,
            prompt: q.id,
            option: o.id,
          }
          expect(play(a, r, defenseDemo, cmd, clockStart + w.start, w.start)?.correct).toBe(true)
          expect(() => play(a, r, defenseDemo, cmd, clockStart + w.start, w.start)).toThrow()
        }
        if (w.phase === 'PREPARE')
          for (const [kind, site] of builds[w.wave]) {
            play(
              a,
              r,
              defenseDemo,
              { ...base, type: 'BUY', kind, site, revision: a.revision },
              clockStart + w.start,
              w.start,
            )
          }
        if (w.phase === 'ACTIVE')
          for (let t = w.start + 100; t < w.end; t += 2300) move(a, r, defenseDemo, t)
      }
      move(a, r, defenseDemo, duration)
      expect(a.status).toBe('WON')
      const row = result(a, r)
      expect(row.score).toBe(3 * (row.knowledge + row.defense) + 10 * row.hp)
      expect(row.knowledge).toBe(2000)
      expect(a.slots[0].deadline).toBe(clockStart + 30000 + 555)
      const copy = replay(a, r, defenseDemo, row)
      expect(copy.frames).toHaveLength(5)
      expect(copy.frames.reduce((s, b) => s + waveTicks(b), 0)).toEqual(old ? 900 : 2100)
      expect(Buffer.byteLength(JSON.stringify(a))).toBeLessThan(180000)
      expect(a.waves.every((w) => w.after!.tick <= waveTicks(w.frame) && !w.unresolved)).toBe(true)
      if (!old) {
        expect(a.waves.some((w) => w.after!.combat!.received > 0)).toBe(true)
        expect(result(a, { ...r, versions: { ...r.versions, balance: 'corrupt' } }).digest).not.toBe(
          row.digest,
        )
      }
      const ids = rank([
        { ...row, id: 'B' },
        { ...row, id: 'C', knowledge: 1000 },
        { ...row, id: 'A' },
        { ...row, id: 'D', status: 'LOST', score: null },
      ])
      expect(ids.map((x) => [x.id, x.rank])).toEqual([
        ['A', 1],
        ['B', 1],
        ['C', 3],
        ['D', null],
      ])
      expect(classRows(r, ids)).toHaveLength(7)
    },
  )
})

// Firestore-shaped memory fixture for deterministic boundary tests. The HTTP suite uses the real emulators.
function store() {
  const records = new Map<string, Record<string, unknown>>()
  let n = 0
  const leaf = (s: string) => s.split('/').at(-1)!
  class Doc {
    constructor(public path: string) {}
    get id() {
      return leaf(this.path)
    }
    collection(name: string) {
      return new Collection(this.path + '/' + name)
    }
    async get() {
      const data = structuredClone(records.get(this.path))
      return {
        ref: this,
        id: this.id,
        exists: !!data,
        updateTime: data ? 1 : undefined,
        data: () => data,
        get: (key: string) => data?.[key],
      }
    }
  }
  class Collection {
    constructor(public path: string) {}
    doc(name = String(++n).padStart(20, 'a')) {
      return new Doc(this.path + '/' + name)
    }
    orderBy() {
      return this
    }
    limit() {
      return this
    }
    startAfter() {
      return this
    }
    where() {
      return this
    }
    select() {
      return this
    }
    async get() {
      const paths = [...records.keys()].filter((k) => k.slice(0, k.lastIndexOf('/')) === this.path)
      return { docs: await Promise.all(paths.map((key) => new Doc(key).get())) }
    }
  }
  const collection = (p: string) => new Collection(p),
    doc = (p: string) => new Doc(p)
  const getAll = (...refs: Doc[]) => Promise.all(refs.map((d) => d.get()))
  function batch() {
    const entries = new Map<string, Record<string, unknown>>()
    const set = (d: Doc, v: Record<string, unknown>) => entries.set(d.path, structuredClone(v))
    return {
      set,
      update: set,
      create: set,
      getAll,
      get: (d: Doc) => d.get(),
      commit: () => entries.forEach((v, p) => records.set(p, v)),
    }
  }
  const db = {
    doc,
    collection,
    getAll,
    batch,
    runTransaction: async (work: (t: ReturnType<typeof batch>) => Promise<unknown>) => {
      const t = batch(),
        v = await work(t)
      t.commit()
      return v
    },
  } as unknown as Firestore
  let at = clockStart
  const role = (uid: string): Role =>
    uid === 'chief' ? 'host' : uid === 'watch' ? 'spectator' : 'player'
  const call = (uid: string, cmd: ClassroomIntent, key: string = randomUUID(), as = role(uid)) =>
    defenseRoom(db, uid, as, cmd, key, () => at) as Promise<ClassView>
  return {
    db,
    records,
    call,
    time: (t: number) => {
      at = t
    },
  }
}
const cfg = {
  type: 'CREATE' as const,
  title: 'Lớp mẫu',
  capacity: 2,
  chapter: 0,
  allowSpectators: true,
  version: defenseDemo.version,
}
describe('J08–09 · phòng học và giao dịch', () => {
  it('pins rooms, isolates historical readers, blocks excess roles and paginates membership', async () => {
    const { call, db, time } = store()
    const versions = await defenseRoom(db, 'admin', 'admin', { type: 'RELEASES' }, undefined, Date.now)
    expect(versions).toContainEqual(expect.objectContaining({ version: defenseDemo.version }))
    const history = async (uid: string, cursor?: string, actor: Role = 'player') =>
      defenseRoom(
        db,
        uid,
        actor,
        { type: 'HISTORY', cursor },
        undefined,
        Date.now,
      ) as Promise<ClassIndex>
    expect((await history('a')).rooms).toEqual([])
    await expect(call('a', cfg)).rejects.toMatchObject({ status: 403 })
    await expect(call('chief', cfg, 'short')).rejects.toMatchObject({ status: 400 })
    await expect(call('chief', { ...cfg, capacity: 51 })).rejects.toMatchObject({ status: 400 })
    const key = randomUUID(),
      v = await call('chief', cfg, key)
    expect((await call('chief', cfg, key)).room).toEqual(v.room)
    await expect(call('chief', { ...cfg, title: 'Đổi' }, key)).rejects.toMatchObject({ status: 409 })
    const { code, id } = v.room
    await expect(call('chief', { type: 'VIEW', id }, undefined, 'player')).rejects.toMatchObject({
      status: 403,
    })
    const join = { type: 'JOIN' as const, code, watch: false }
    await expect(call('watch', join)).rejects.toMatchObject({ status: 403 })
    await call('a', join)
    await call('a', { type: 'LEAVE', id })
    expect((await history('a')).rooms).toHaveLength(0)
    for (let chapter = 0; chapter < 20; chapter++)
      await call('chief', { ...cfg, version: undefined, chapter: chapter % 3 })
    expect((await history('chief', id)).rooms).toHaveLength(0)
    expect((await history('chief', undefined, 'host')).cursor).toBeTruthy()
    expect((await history('chief', id, 'host')).rooms).toHaveLength(20)
    time(clockStart + 7200000)
    expect((await call('chief', { type: 'VIEW', id })).room.state).toBe('CANCELLED')
  })
  it.each([true, false])('closes exactly once with ordered outcomes, early close %s', async (early) => {
    const { call, time, records } = store()
    const {
      room: { id, code },
    } = await call('chief', cfg)
    const view = { type: 'VIEW' as const, id },
      join = { type: 'JOIN' as const, code, watch: false }
    await call('watch', { ...join, watch: true })
    for (const uid of ['a', 'b']) {
      await call(uid, join)
      await call(uid, { type: 'READY', id, ready: true })
    }
    const manage = async (type: 'START' | 'PAUSE' | 'RESUME' | 'END' | 'ARCHIVE') =>
      call('chief', { id, type, revision: (await call('chief', view)).room.revision })
    const start = await manage('START'),
      t = start.room.starts
    expect(start.progress?.length).toBe(2)
    time(t + 5000)
    const q = (await call('a', view)).play!
    const answer = {
      type: 'ANSWER' as const,
      id,
      wave: 0,
      prompt: q.question!.id,
      option: null,
      revision: q.revision,
    }
    await manage('PAUSE')
    await expect(call('a', answer)).rejects.toMatchObject({ status: 409 })
    time(t + 5500)
    const active = await manage('RESUME')
    expect(active.room.frozen).toBe(500)
    const k = randomUUID(),
      receipt = await call('a', answer, k)
    expect(receipt.play!.feedback?.correct).toBe(false)
    expect((await call('a', answer, k)).receipt).toEqual(receipt.receipt)
    expect((await call('a', join)).play).toEqual(receipt.play)
    const b = await call('b', view)
    await call('b', { type: 'ABANDON', id, wave: 0, revision: b.play!.revision })
    time(t + 30500)
    const q2 = (await call('a', view)).play!
    const wrong = q2.question!.options.find(
      (o) => !gradeDefense(defenseDemo, q2.question!, o.id).correct,
    )!
    const miss = await call('a', {
      ...answer,
      revision: q2.revision,
      prompt: q2.question!.id,
      option: wrong.id,
    })
    expect(miss.play!.feedback?.points).toBe(0)
    time(t + 80500)
    const a = (await call('a', view)).play!
    await expect(
      call('a', { type: 'SELL', id, wave: 0, site: 0, revision: a.revision }),
    ).rejects.toMatchObject({ status: 409 })
    await call('a', { type: 'BUY', id, wave: 0, site: 0, kind: 'MILITIA', revision: a.revision })
    if (early) {
      await manage('PAUSE')
      await manage('END')
    } else time(t + duration + 500)
    const final = await call('a', view)
    expect(final.results).toHaveLength(2)
    expect(final.play!.review!.length).toBeGreaterThanOrEqual(3)
    expect((await call('watch', view)).play).toBeUndefined()
    const hash = digest([...records])
    expect(await call('a', { type: 'REPLAY', id })).toMatchObject({
      digest: final.results!.find((r) => r.id === final.pid)!.digest,
    })
    for (const format of ['csv', 'xlsx'] as const)
      expect(await call('chief', { type: 'EXPORT', id, format })).toMatchObject({
        name: code + '.' + format,
      })
    expect(hash).toEqual(digest([...records]))
    expect((await manage('ARCHIVE')).results).toEqual(final.results)
  })
})

const bankFixture = JSON.parse(readFileSync('.local/mln131/bank.json', 'utf8')) as {
  version: string
  items: DefenseItem[]
}
function linkedClass() {
  const fixture = store()
  fixture.records.set('defenseReleases/' + bankFixture.version, { ...bankFixture, archived: false })
  const cfg22 = { ...cfg, version: bankFixture.version, linked: true, code: 'ABCD23' }
  return { ...fixture, cfg22 }
}

describe('E05–E06 · phòng thi theo chương', () => {
  it('normalizes Vietnamese aliases, validates the code and controls disclosure', async () => {
    const { call, cfg22, records } = linkedClass()
    for (const code of ['VNR202', '111111', 'abcd33%', 'ABC0DD'])
      await expect(call('chief', { ...cfg22, code })).rejects.toMatchObject({ status: 400 })
    await expect(call('chief', { ...cfg22, chapter: 1 })).rejects.toMatchObject({ status: 400 })
    const {
      room: { id, code },
    } = await call('chief', { ...cfg22, locked: true })
    await expect(call('chief', cfg22)).rejects.toMatchObject({ status: 409 })
    expect(records.get('defenseRooms/' + id + '/sealed/grid')?.items).toHaveLength(45)
    expect(await call('a', { type: 'LOOKUP', code })).toEqual({
      title: cfg22.title,
      capacity: 2,
      linked: true,
      chapter: 0,
      occupied: 0,
      version: cfg22.version,
      protected: false,
      locked: true,
      allowSpectators: true,
      state: 'LOBBY',
    })
    const join = { type: 'JOIN' as const, code, watch: false, nickname: '   An   Bình  ' }
    await expect(call('a', join)).rejects.toMatchObject({ status: 409 })
    await call('chief', { type: 'UNLOCK', id, revision: 1 })
    for (const nickname of [
      undefined,
      '',
      ' ',
      '\u200b',
      '\u0001A',
      'a',
      'a'.repeat(25),
      '\u2800\u2800',
    ])
      await expect(call('a', { ...join, nickname })).rejects.toMatchObject({ status: 400 })
    const enrollment = randomUUID()
    const a = await call('a', join, enrollment)
    expect((await call('a', join, enrollment)).pid).toBe(a.pid)
    expect(a.room.roster[0].name).toBe('An Bình')
    expect((await call('a', { ...join, nickname: 'Khác' })).pid).toBe(a.pid)
    await expect(call('b', { ...join, nickname: 'AN BÌNH' })).rejects.toMatchObject({ status: 409 })
    await call('b', { ...join, nickname: 'An Binh' })
    const roster = await call('chief', { type: 'MONITOR', id })
    expect(await call('a', { type: 'LOOKUP', code })).toMatchObject({ occupied: 2 })
    expect(await call('a', { type: 'PULSE', id })).toMatchObject({ submitted: 0, total: 0 })
    expect(roster.teacher).toHaveLength(2)
    expect(roster.teacher![0]).toMatchObject({ unissued: 45, submitted: 0, resolved: 0 })
    await expect(call('a', { type: 'MONITOR', id })).rejects.toMatchObject({ status: 403 })
    await expect(call('chief', { type: 'MONITOR', id }, undefined, 'player')).rejects.toMatchObject({
      status: 403,
    })
    await expect(call('a', { type: 'NEXT', id, revision: roster.room.revision })).rejects.toMatchObject({
      status: 403,
    })
    const cancel = await call('chief', { type: 'CANCEL', id, revision: roster.room.revision })
    expect(cancel.results).toBeUndefined()
    expect(cancel.room.resultRevision).toBeUndefined()
  })
  it('restores a missed deadline when a locked room is reached by a reconnect first', async () => {
    const { call, time, cfg22 } = linkedClass()
    const {
      room: { id, code },
    } = await call('chief', { ...cfg22, linked: false })
    const join = { type: 'JOIN' as const, code, watch: false, nickname: 'Thiên An' }
    const first = await call('a', join)
    const ready = await call('a', { type: 'READY', id, ready: true })
    const go = await call('chief', { type: 'START', id, revision: ready.room.revision })
    time(go.room.starts + 30000)
    const teacher = await call('chief', { type: 'MONITOR', id })
    expect(teacher.teacher).toMatchObject([{ pending: 1, expired: 1, unissued: 13 }])
    time(go.room.ends)
    const recovered = await call('a', join)
    expect(recovered.pid).toBe(first.pid)
    expect(recovered.results).toMatchObject([{ status: 'LOST', score: null, rank: null }])
    expect((await call('a', { type: 'VIEW', id })).results).toEqual(recovered.results)
  })
  it.each(['all', 'between', 'active'])(
    'settles once at %s with a stable enrollment and scoped ledger',
    async (mode) => {
      const { call, cfg22, time, records } = linkedClass()
      const {
        room: { id, code, matchIds },
      } = await call('chief', cfg22)
      expect(new Set(matchIds).size).toBe(3)
      const join = { type: 'JOIN' as const, code, watch: false }
      const view = { type: 'VIEW' as const, id }
      const watch = { type: 'MONITOR' as const, id }
      const start = await call('a', { ...join, nickname: 'Ánh' })
      await call('b', { ...join, nickname: 'Bình' })
      await call('watch', { ...join, watch: true })
      for (const actor of ['a', 'b']) await call(actor, { type: 'READY', id, ready: true })
      let leader = await call('chief', watch)
      for (let c = 0; c < 3; c++) {
        const next = {
          type: c === 0 ? ('START' as const) : ('NEXT' as const),
          id,
          revision: leader.room.revision,
        }
        const k = randomUUID()
        const go = await call('chief', next, k)
        expect((await call('chief', next, k)).receipt).toEqual(go.receipt)
        expect(go.room.starts).toBeTruthy()
        expect(go.room.settings.chapter).toBe(c)
        expect(go.room.matchIds).toEqual(matchIds)
        const t = go.room.starts
        time(t + 5000)
        const welcome = await call('b', join)
        expect(welcome.mine).toMatchObject({ pending: 1, totalSlots: 45, status: 'PLAYING' })
        expect(welcome.play?.attemptId).toBe(matchIds![c] + '-' + welcome.pid)
        if (c === 0) {
          await call('b', { type: 'ABANDON', id, wave: 0, revision: welcome.play!.revision })
          expect((await call('b', view)).mine).toMatchObject({ pending: 0, unanswered: 1, unissued: 44 })
        }
        const monitor = await call('chief', watch)
        expect(monitor.teacher?.find((row) => row.id === start.pid)).toMatchObject({
          pending: 1,
          unissued: 44 - 15 * c,
        })
        expect(
          (
            await call('chief', {
              ...watch,
              known: Object.fromEntries(monitor.teacher!.map((r) => [r.id, r.revision])),
            })
          ).teacher,
        ).toHaveLength(0)
        expect(await call('watch', { type: 'PULSE', id })).toMatchObject({ total: 2, submitted: 0 })
        if (mode === 'active') {
          leader = await call('chief', { type: 'END', id, revision: monitor.room.revision })
          break
        }
        for (const w of schoolSchedule(go.room).windows) {
          if (w.phase !== 'QUESTION' && w.phase !== 'PREPARE') continue
          time(t + w.start)
          let a = await call('a', view)
          expect(a.pid).toEqual(start.pid)
          expect(a.mine?.chapters.length).toBe(c + 1)
          if (w.phase === 'QUESTION') {
            const q = a.play!.question!
            const item = bankFixture.items.find(
              (i) => i.campaign === c && i.wave === w.wave && i.tier === w.tier,
            )!
            expect(item.prompt === q.prompt).toBe(true)
            const ids = item.correctIndices!.map((i) => q.options[i].id).reverse()
            const cmd = {
              type: 'ANSWER' as const,
              id,
              wave: w.wave,
              prompt: q.id,
              revision: a.play!.revision,
              option: ids.length === 1 ? ids[0] : ids,
            }
            if (ids.length > 1)
              await expect(call('a', { ...cmd, option: ids[0] })).rejects.toMatchObject({ status: 400 })
            const key = randomUUID()
            const ans = await call('a', cmd, key)
            expect(ans.mine).toMatchObject({ correct: 15 * c + 3 * w.wave + w.tier + 1, pending: 0 })
            expect(ans.play?.feedback?.points).toBe([80, 120, 200][w.tier])
            expect((await call('a', cmd, key)).receipt).toEqual(ans.receipt)
            expect((await call('chief', watch)).pulse?.submitted).toBe(1)
            expect(await call('watch', { type: 'PULSE', id })).toMatchObject({ submitted: 1 })
            continue
          }
          for (const op of plans22[c].ops.filter((x) => x.w === w.wave)) {
            const { w: wave, ...input } = op
            a = await call('a', { ...input, wave, id, revision: a.play!.revision } as ClassroomIntent)
          }
        }
        time(t + duration)
        leader = await call('chief', watch)
        expect(leader.teacher!.find((row) => row.id === start.pid)?.status).toBe('WON')
        expect(leader.room.between).toBe(c !== 2)
        const after = await call('a', view)
        if (c < 2) {
          expect(after.play?.review).toBeUndefined()
          expect(after.results).toBeUndefined()
          await expect(call('a', { type: 'REPLAY', id })).rejects.toMatchObject({ status: 409 })
          await expect(
            call('chief', { type: 'ARCHIVE', id, revision: after.room.revision }),
          ).rejects.toMatchObject({ status: 409 })
          if (mode === 'between') {
            leader = await call('chief', { type: 'END', id, revision: after.room.revision })
            break
          }
        }
      }
      const final = await call('a', view)
      expect(final.room.resultRevision).toBe(leader.room.revision)
      expect(final.results).toHaveLength(2)
      expect(final.play?.review).toHaveLength(mode === 'all' ? 45 : mode === 'between' ? 15 : 1)
      const won = final.results!.find((r) => r.id === start.pid)!
      if (mode === 'all') {
        expect(won).toMatchObject({
          status: 'WON',
          rank: 1,
          correct: 45,
          knowledge: 6000,
          unissued: 0,
          hp: 125,
        })
        expect(won.score).toBe(won.knowledge + won.defense + 417)
        expect(final.mine?.provisional).toBe(won.score)
        expect(final.results!.find((r) => r.id !== start.pid)).toMatchObject({
          status: 'LOST',
          rank: null,
        })
        expect(await call('a', { type: 'REPLAY', id })).toMatchObject({
          frames: expect.any(Array),
          digest: won.digest,
          score: won.score,
        })
      } else
        expect(won).toMatchObject({
          score: null,
          rank: null,
          status: 'ABANDONED',
          unissued: mode === 'active' ? 44 : 30,
        })
      if (mode !== 'all')
        expect(await call('a', { type: 'REPLAY', id })).toMatchObject({
          digest: won.digest,
          score: null,
        })
      await expect(
        call('chief', { type: 'END', id, revision: leader.room.revision }),
      ).rejects.toMatchObject({ status: 409 })
      const hash = digest([...records])
      expect((await call('watch', view)).results).toEqual(final.results)
      expect((await call('watch', view)).teacher).toBeUndefined()
      expect(digest([...records])).toBe(hash)
      expect(classRows(final.room, final.results!)[3][14]).toBe(45)
    },
  )
  it('keeps provisional knowledge independent of closing base integrity', () => {
    const r = room(),
      a = createAttempt(r, 'alice')
    a.battle.points = 280
    expect(summary(a, r, 1)).toMatchObject({ knowledge: 280, defense: 0, provisional: 840 })
    a.slots.length = 19
    expect(() => summary(a, r, 1)).toThrow()
  })
})
