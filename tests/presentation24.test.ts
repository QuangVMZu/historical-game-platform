import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { fresh } from '../apps/functions/src/room-service'
import { Event24, compare24, standings, type EventDoc } from '../apps/functions/src/event24'
import { replay, rank, result, type Deck } from '../apps/functions/src/defense-room-state'
import { roomDefaults } from '../packages/contracts/src/room'
import { schoolSchedule, type ClassroomIntent } from '../packages/contracts/src/defense-room'
import {
  estimate,
  resolvePace,
  newer,
  presets,
  paceChoice,
  timeline,
  toTick,
  type PaceChoice,
} from '../packages/contracts/src/pacing24'
import { versions, durations } from '../packages/game-rules/src/defense'
import plans from './fixtures/defense-play.json'

const deck: Deck = JSON.parse(readFileSync('.local/mln131/bank.json', 'utf8'))
const off = { answers: false, ready: false, resolved: false, next: false }
const manual = { preset: 'Presentation', auto: off } as const
const start = 100000
function setup(n = 1, timing: PaceChoice = manual, linked = true) {
  const p = fresh('a'.repeat(20), 'ABC234', 'host', start - 6000, {
    ...roomDefaults,
    chapter: 0,
    game: 'class',
    capacity: 50,
  }) as EventDoc
  const r = p.room
  Object.assign(r, {
    version: deck.version,
    versions: { ...versions, scoring: 'class-v2.4', content: deck.version },
    pauseLog: [],
    pacing: resolvePace(timing),
    linked,
    standing: 0,
    matchIds: ['a', 'b', 'c'],
  })
  for (let i = 0; i < n; i++) {
    const id = 'p' + String(i).padStart(2, '0')
    p.members['u' + i] = id
    r.roster.push({ id, name: 'Lớp ' + i, watch: false, ready: true })
  }
  const e = new Event24(p, {}, deck)
  if (n) control(e, 'START', start - 3000)
  return e
}
function control(
  e: Event24,
  type: 'START' | 'END' | 'PAUSE' | 'RESUME' | 'HOLD' | 'NEXT' | 'CANCEL',
  at: number,
  rev?: number,
) {
  e.due(at)
  return e.apply('host', 'host', { type, id: e.r.id, revision: rev ?? e.r.revision }, at)
}
function intent(e: Event24, i: number, mode = 'yes') {
  const a = e.seats['u' + i].a,
    q = a.slots.at(-1)!.question
  const item = deck.items.find((v) => v.prompt === q.prompt)!
  const ids = item.correctIndices!.map((j) => q.options[j].id).reverse()
  if (mode === 'no') ids[0] = q.options.find((o) => !ids.includes(o.id))!.id
  return {
    type: 'ANSWER' as const,
    id: e.r.id,
    prompt: q.id,
    wave: a.battle.wave,
    revision: a.revision,
    option: mode === 'skip' ? null : ids.length === 1 ? ids[0] : ids,
  }
}
function act(e: Event24, i: number, cmd: ClassroomIntent, at: number) {
  e.due(at)
  return e.apply('u' + i, 'player', cmd as Parameters<Event24['apply']>[2], at)
}
const order = (e: Event24) => standings(e.p, e.seats).rows
it('T01 independent components, totals, legacy room with ties and no rank', () => {
  for (const [preset, base, waves, chapter] of [
    ['Standard', [5, 15, 15, 17, 30, 3, 4], [125, 128, 131, 134, 137], 655],
    ['Fast', [3, 10, 10, 12, 15, 2, 3], [80, 83, 85, 87, 90], 425],
    ['Presentation', [2, 9, 9, 12, 10, 2, 2], [56, 58, 60, 62, 64], 300],
  ] as const) {
    const p = resolvePace({ preset, auto: { ...off, next: true } })
    const w = timeline(p).windows
    expect(w.filter((x) => x.phase === 'QUESTION')).toHaveLength(15)
    waves.forEach((total, i) => {
      const values = w.slice(i * 8, i * 8 + 8).map((x) => (x.end - x.start) / 1000)
      expect(values.reduce((a, b) => a + b)).toBe(total)
      expect(values.filter((_, j) => j !== 6)).toEqual(base)
      expect(toTick(p, i, values[6] * 1000)).toBe(durations[i])
    })
    expect(estimate(p, false)).toEqual({ play: chapter * 1000, withStarts: (chapter + 3) * 1000 })
    expect(estimate(p, true)).toEqual({ play: chapter * 3000, withStarts: (chapter * 3 + 19) * 1000 })
  }
  const e = setup(3)
  delete e.r.pacing
  e.r.versions.scoring = 'class-v2'
  expect(schoolSchedule(e.r).duration).toBe(795000)
  const rows = Object.values(e.seats).map((s, i) => ({
    ...result({ ...s.a, status: 'ABANDONED' }, e.r),
    score: i === 2 ? null : 9000,
    status: i === 2 ? ('ABANDONED' as const) : ('WON' as const),
  }))
  rank(rows)
  expect(rows.map((x) => x.rank)).toEqual([1, 1, null])
})
it('T02 custom immutable, rounded once and strict', () => {
  for (const speed of [1, 1.5, 2] as const) {
    const base = { ...structuredClone(presets.Presentation), speed }
    base.actions[0] = 11
    const p = resolvePace({ preset: 'Custom', base })
    expect(p.actionsMs[0]).toBe(Math.round(11000 / speed))
    expect(p.base.questions).toEqual([9, 9, 12])
    expect(presets.Presentation.actions[0]).toBe(10)
    for (const bad of [
      { speed: 3 },
      { placement: 0 },
      { recap: -1 },
      { preview: 181 },
      { actions: [1] },
      { countdown: 1.1 },
      { questions: [1, 2, '3'] },
    ]) {
      expect(paceChoice.safeParse({ preset: 'Custom', base: { ...base, ...bad } }).success).toBe(false)
    }
    expect(paceChoice.safeParse({ preset: 'Fast', base }).success).toBe(false)
  }
})
it.each([-1, 0, 1])('T03 multi exact deadline %+i', (dt) => {
  const e = setup(),
    at = start + 88000
  e.due(at - 100)
  const cmd = intent(e, 0)
  expect(Array.isArray(cmd.option)).toBe(true)
  if (dt < 0) expect(act(e, 0, cmd, at + dt).delta?.points).toBe(200)
  expect(() => act(e, 0, cmd, at + dt)).toThrow()
  expect(e.seats.u0.score).toBe(dt < 0 ? 200 : 0)
})
it('T04 40/45 disconnected + 45/45, skip, incorrect, retry, ready lock, pause', () => {
  const e = setup(45, { preset: 'Presentation' })
  const t = start + 2100
  e.due(t)
  for (let i = 0; i < 44; i++) {
    act(e, i, intent(e, i, i === 0 ? 'skip' : 'yes'), t)
    if (i === 39) expect(e.r.phase24!.deadline).toBe(start + 11000)
  }
  const last = intent(e, 44, 'no')
  expect(() => act(e, 44, { ...last, option: 'invalid' }, t)).toThrow()
  expect(e.r.cuts).toEqual([])
  act(e, 44, last, t)
  expect(() => act(e, 44, last, t)).toThrow()
  expect(e.r.phase24!.deadline).toBe(t + 2000)
  control(e, 'PAUSE', t + 1999)
  control(e, 'RESUME', t + 5999)
  expect(e.r.phase24!.deadline).toBe(t + 6000)
  const place = t + 27000
  e.due(place)
  for (let i = 0; i < 45; i++) {
    const a = e.seats['u' + i].a
    act(
      e,
      i,
      { id: e.r.id, type: 'BATTLE_READY', attemptId: a.id, wave: 0, revision: a.revision },
      place,
    )
    if (i === 0)
      expect(() =>
        act(
          e,
          i,
          { id: e.r.id, type: 'BUY', kind: 'MILITIA', site: 0, wave: 0, revision: a.revision },
          place,
        ),
      ).toThrow()
  }
  expect(e.r.phase24!.index).toBe(5)
  expect(e.r.phase24!.deadline).toBe(place + 2000)
  control(e, 'END', place + 100)
  const a = e.seats.u0.a
  expect(replay(a, e.r, deck, result(a, e.r)).frames).toHaveLength(0)
})
it('T05 late automatic Next vs manual, paused break, hold, 600 seconds, no drift', () => {
  const e = setup(1, { preset: 'Presentation', auto: { ...off, next: true } })
  e.due(start + 300002)
  const rev = e.r.revision
  expect(() => control(e, 'NEXT', start + 305000, rev)).toThrow()
  expect(e.r.starts).toBe(start + 308000)
  e.due(start + 609000)
  control(e, 'PAUSE', start + 610000)
  control(e, 'RESUME', start + 612000)
  expect(e.r.handoff).toBe(start + 615000)
  control(e, 'HOLD', start + 613000)
  e.due(start + 640000)
  expect(e.r.between).toBe(true)
  control(e, 'NEXT', start + 650000)
  control(e, 'PAUSE', start + 651000)
  e.due(start + 1251001)
  expect(e.r.frozen).toBe(600000)
  expect(e.r.state).toBe('COUNTDOWN')
  expect(() => control(e, 'PAUSE', start + 1251002)).toThrow()
  e.due(start + 1600000)
  expect(e.r.finalizedAt).toBe(start + 1553000)
  expect(e.p.results![0].status).toBe('LOST')
})
it('T06 full canonical wave outcomes and sealed 3 chapter replay independent of pace', () => {
  const snapshots = []
  for (const preset of ['Standard', 'Fast', 'Presentation'] as const) {
    const e = setup(1, { preset, auto: { ...off, resolved: preset === 'Presentation', next: true } })
    const states = []
    for (let c = 0; c < 3; c++) {
      const base = e.r.starts
      for (let w = 0; w < 5; w++) {
        for (let tier = 0; tier < 3; tier++) {
          const at = base + schoolSchedule(e.r).windows[8 * w + 1 + tier].start + 50
          e.due(at)
          act(e, 0, intent(e, 0), at)
        }
        const ready = base + schoolSchedule(e.r).windows[w * 8 + 4].start + 120
        e.due(ready)
        for (const op of plans[c].ops.filter((v) => v.w === w)) {
          const { w: wave, ...cmd } = op
          act(
            e,
            0,
            { ...cmd, wave, id: e.r.id, revision: e.seats.u0.a.revision } as ClassroomIntent,
            ready,
          )
        }
        e.due(base + schoolSchedule(e.r).windows[w * 8 + 7].start)
        states.push(e.seats.u0.a.waves[w].after)
      }
      e.due(e.r.ends)
      const a = e.seats.u0.a
      expect(a.status).toBe('WON')
      expect(replay(a, e.r, deck, result(a, e.r)).frames).toHaveLength(5)
      if (preset === 'Presentation') {
        const cuts = e.r.cuts!.filter((v) => v.cause === 'resolved')
        const turns = a.waves.map((v) => v.after!.tick)
        console.log('T06 terminal ticks', c, turns, 'shortened', cuts.length)
        expect(cuts.length).toBe(turns.filter((v, i) => v < durations[i]).length)
      }
      if (c < 2) e.due(e.r.handoff!)
    }
    expect(e.p.results![0].score).toBe(e.seats.u0.score)
    expect(e.seats.u0.score).toBeLessThanOrEqual(10000)
    snapshots.push(states)
  }
  expect(snapshots[1]).toEqual(snapshots[0])
  expect(snapshots[2]).toEqual(snapshots[0])
})
it('T07 exact four-player oracle, no stale regression', () => {
  const e = setup(4),
    t = start + 2000
  e.due(t)
  for (const [i, delta] of [
    [0, 1],
    [3, 3],
    [1, 6],
    [2, 8],
  ])
    act(e, i, intent(e, i, i ? 'yes' : 'no'), t + delta * 1000)
  e.due(t + 9000)
  const prev = { ...e.r }
  expect(order(e).map((x) => x.id)).toEqual(['p03', 'p01', 'p02', 'p00'])
  for (const i of [0, 1, 3, 2])
    act(e, i, intent(e, i, i === 2 ? 'yes' : i === 0 ? 'skip' : 'no'), t + (i === 2 ? 14000 : 10000))
  expect(newer(e.r, prev)).toBe(false)
  control(e, 'END', t + 18000)
  expect(e.p.results!.map((x) => [x.id, x.rank, x.score, x.scoreReachedAt])).toEqual([
    ['p02', 1, 200, t + 14000],
    ['p03', 2, 80, t + 3000],
    ['p01', 3, 80, t + 6000],
    ['p00', 4, 0, start],
  ])
  expect(newer(e.r, prev)).toBe(false)
})
it('T08 K, D, HP, reached before identifier, 42 simultaneous zero awards', () => {
  const base = { id: 'a', knowledge: 10, defense: 10, hp: 50, provisional: 80, scoreReachedAt: 100 }
  for (const better of [
    { knowledge: 11, defense: 0 },
    { defense: 11, hp: 1 },
    { hp: 51, scoreReachedAt: 101 },
    { scoreReachedAt: 99 },
  ])
    expect(compare24({ ...base, ...better, id: 'z' }, base)).toBeLessThan(0)
  const e = setup(42)
  control(e, 'END', start)
  expect(e.p.results!.map((x) => x.rank)).toEqual(Array.from({ length: 42 }, (_, i) => i + 1))
  expect(e.p.podium!.map((x) => x.name)).toEqual(['Lớp 0', 'Lớp 1', 'Lớp 2'])
})
it.each([4200, 32500, 47100, 300030])('T09 stop at %i, retry, incomplete ranked', (ms) => {
  const e = setup(2)
  e.due(start + 2100)
  const cmd = intent(e, 0)
  act(e, 0, cmd, start + 2300)
  if (ms === 4200) control(e, 'PAUSE', start + 4000)
  control(e, 'END', start + ms)
  const sealed = JSON.stringify(e.p.results)
  expect(e.p.results![0].score).toBeGreaterThanOrEqual(80)
  expect(e.p.results![1].rank).toBe(2)
  if (ms < 50000) expect(e.p.results![0].score).toBe(80)
  expect(() => act(e, 0, cmd, start + ms)).toThrow()
  control(e, 'END', start + ms + 1)
  expect(JSON.stringify(e.p.results)).toBe(sealed)
})
it('T09 first countdown cancellation, single x3, abandon, one person podium', () => {
  const empty = setup(0)
  control(empty, 'CANCEL', start - 3001)
  expect(empty.p.results).toBeUndefined()
  const c = setup()
  control(c, 'END', start - 1)
  expect(c.p.podium).toBeUndefined()
  const e = setup(1, manual, false)
  e.due(start + 2050)
  act(e, 0, intent(e, 0), start + 2051)
  act(e, 0, { type: 'ABANDON', revision: e.seats.u0.a.revision, id: e.r.id, wave: 0 }, start + 2052)
  control(e, 'END', start + 3000)
  expect(e.p.podium).toEqual([{ name: 'Lớp 0', rank: 1, score: 240 }])
})
it('T06 canonical reduced-arrival fixture, no early settlement before everyone finishes', () => {
  const first = setup(2),
    t = start + 44000
  first.due(t)
  // A small test-only schedule. Both reductions run real combat to its terminal tick.
  const [x, y] = Object.values(first.seats)
  x.a.battle.total = 1
  y.a.battle.total = 2
  first.r.pacing!.auto.resolved = true
  first.resolution()
  const edge = first.r.phase24!.deadline
  expect(edge).toBeLessThan(start + 54000)
  expect(first.r.phase24!.cause).toBe('resolved')
  first.due(edge - 1)
  expect(first.r.phase24!.index).toBe(6)
  first.due(edge)
  expect(first.r.phase24!.index).toBe(7)
  const settled = order(first).map((row) => [row.id, row.provisional, row.scoreReachedAt])
  for (const s of Object.values(first.seats)) {
    const t = s.a.waves[0]
    expect(t.unresolved).toBe(0)
    expect(t.after!.combat!.events.every((e) => e.outcome !== 'PENDING')).toBe(true)
  }
  first.due(edge + 1000)
  expect(order(first).map((row) => [row.id, row.provisional, row.scoreReachedAt])).toEqual(settled)
})
it('T04 short window cannot be extended, duplicate tab and stale attempt cannot lock layout', () => {
  const e = setup(1, { preset: 'Presentation' })
  e.due(start + 9500)
  const c = intent(e, 0)
  act(e, 0, c, start + 9500)
  expect(e.r.phase24!.deadline).toBe(start + 11000)
  expect(() => act(e, 0, c, start + 9500)).toThrow()
  e.due(start + 32000)
  const a = e.seats.u0.a
  expect(() =>
    act(
      e,
      0,
      { type: 'BATTLE_READY', id: e.r.id, attemptId: 'different', revision: a.revision, wave: 0 },
      start + 32000,
    ),
  ).toThrow()
  expect(e.r.phase24!.deadline).toBe(start + 42000)
  act(
    e,
    0,
    { type: 'BATTLE_READY', id: e.r.id, attemptId: a.id, revision: a.revision, wave: 0 },
    start + 32000,
  )
  expect(e.r.phase24!.deadline).toBe(start + 34000)
  control(e, 'END', start + 33100)
  expect(replay(a, e.r, deck, result(a, e.r)).score).toBeNull()
})
it('T09 END concurrent with answer in both serial orders, no bonuses', () => {
  for (const acceptedFirst of [true, false]) {
    const e = setup(),
      at = start + 2200
    e.due(at)
    const cmd = intent(e, 0)
    if (acceptedFirst) act(e, 0, cmd, at)
    control(e, 'END', at)
    expect(() => act(e, 0, cmd, at)).toThrow()
    expect(e.p.results![0].score).toBe(acceptedFirst ? 80 : 0)
    expect(e.p.results![0].unissued).toBe(44)
    expect(e.p.results![0].unanswered).toBe(acceptedFirst ? 0 : 1)
  }
})
it('T05/T11 revoke access, pause a shortened clock and replay the sealed record', () => {
  const e = setup(1, { preset: 'Presentation' })
  const t = start + 2100
  e.due(t)
  act(e, 0, intent(e, 0), t)
  control(e, 'PAUSE', t + 100)
  control(e, 'RESUME', t + 1300)
  const a = e.seats.u0.a
  act(e, 0, { type: 'ABANDON', id: e.r.id, wave: 0, revision: a.revision }, t + 1350)
  control(e, 'END', t + 1400)
  expect(replay(a, e.r, deck, result(a, e.r)).digest).toBe(result(a, e.r).digest)
  expect(() =>
    e.apply('host', 'player', { id: e.r.id, type: 'ARCHIVE', revision: e.r.revision }, t + 1500),
  ).toThrow()
})
