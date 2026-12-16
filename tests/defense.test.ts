import { describe, it, expect } from 'vitest'
import {
  initial as createBattle,
  order,
  defensePoints,
  begin,
  advance,
  nextWave,
  award,
  legacySchedules as schedules,
  kinds,
  legacyDurations as durations,
  finalScore,
  registry,
  strength,
  waveRecord,
  legacySchedule as schedule,
  type Victory,
  type Battle,
  type Unit,
} from '../packages/game-rules/src/defense'
import { maps, position, validateBoard } from '../packages/game-rules/src/defense-maps'
import { defenseRequest } from '../packages/contracts/src/defense'
import plans from './fixtures/defense-play.json'
function sample(c = 0): Battle {
  return { ...createBattle(c, '2.0'), phase: 'PREPARE' }
}
function squad(kind: Unit['kind'], site = 0, level = 1): Unit {
  return {
    kind,
    site,
    level,
    spent: registry[kind].cost,
    actions: 0,
    chain: 0,
    cooldown: 0,
    stamina: 100,
  }
}
const fx = (n = 10, d = 10): Victory[] =>
  maps.map((_, campaign) => ({
    run: 'journey',
    release: 'test',
    campaign,
    attempt: 's' + campaign,
    hp: 100,
    correct: [5, 5, 5],
    waves: durations.map((tick, wave) => ({
      ...waveRecord({ ...sample(campaign), wave, tick }, 's' + campaign),
      prevented: n,
      total: d,
      leaked: d - n,
    })),
  }))
describe('V2 defense arithmetic', () => {
  it('publishes exact and rounded KDI and refuses malformed results', () => {
    expect(finalScore(fx()).total).toBe(10000)
    const rounds = fx(9)
    rounds.forEach((r, i) => {
      r.correct = [5, 5, 0]
      r.hp = 90 - 10 * i
    })
    expect(finalScore(rounds).total).toBe(6500)
    expect(defensePoints(2, 3)).toBe(133)
    expect(defensePoints(1, 16)).toBe(13)
    expect(finalScore(fx(0).map((v) => ({ ...v, correct: [0, 0, 0], hp: 0 }))).total).toBe(0)
    for (const input of [
      [0, 0],
      [2, 1],
      [1.5, 2],
      [-1, 3],
      [0, 1001],
    ])
      expect(() => defensePoints(input[0], input[1])).toThrow()
    for (const change of [
      (r: Victory[]) => r.pop(),
      (r: Victory[]) => (r[2].release = 'other'),
      (r: Victory[]) => (r[0].correct[2] = 6),
      (r: Victory[]) => (r[1].hp = 101),
      (r: Victory[]) => (r[2].waves[1].id = 's1-1'),
      (r: Victory[]) => (r[0].waves[0].total = 4),
      (r: Victory[]) => (r[0].run = 'different'),
      (r: Victory[]) => (r[1].attempt = 's0'),
    ]) {
      const rows = fx()
      change(rows)
      expect(() => finalScore(rows)).toThrow()
    }
  })
  it('prevents double spending, sale farming, invalid orders and mutation', () => {
    let b = createBattle(0, '2.0')
    expect(() => createBattle(3, '2.0')).toThrow()
    expect(() => order(b, { type: 'BUY', site: 0, kind: 'MILITIA' })).toThrow()
    b.phase = 'QUESTION'
    for (let i = 0; i < 3; i++) b = award(b, i, i !== 1)
    expect([b.credits, b.points]).toEqual([190, 280])
    b.phase = 'PREPARE'
    const buy = { type: 'BUY', kind: 'MILITIA', site: 0 } as const
    b = order(b, buy)
    expect(() => order(b, buy)).toThrow()
    b = order(b, { type: 'UPGRADE', site: 0 })
    b = order(b, { type: 'BUY', kind: 'REGULAR', site: 1 })
    expect(b.credits).toBe(92)
    const sell = { type: 'SELL', site: 0 } as const
    b = order(b, sell)
    expect([b.credits, b.points]).toEqual([116, 280])
    expect(() => order(b, sell)).toThrow()
    expect(() => order(b, { ...buy, site: 10 })).toThrow()
    b = order(b, { type: 'UPGRADE', site: 1 })
    b = order(b, { type: 'UPGRADE', site: 1 })
    expect(() => order(b, { type: 'UPGRADE', site: 1 })).toThrow()
    expect(() => order(b, { ...buy, kind: 'ARMOR' })).toThrow()
    expect(defenseRequest.safeParse({ op: 'CREATE', campaign: 0, mode: 'solo', hp: 200 }).success).toBe(
      false,
    )
  })
  it('validates every path and time window', () => {
    for (const m of maps) validateBoard(m)
    for (const bad of [
      { paths: [] },
      { sites: [] },
      { base: { x: 0, y: 0 } },
      { paths: [[]] },
      { sites: Array(10).fill(maps[0].sites[0]) },
      { paths: [[maps[0].paths[0][0], maps[0].base]] },
      { sites: maps[0].sites.map((p, i) => (i ? p : maps[0].paths[0][0])) },
    ])
      expect(() => validateBoard({ ...maps[0], ...bad })).toThrow()
    expect(() => position(4, 0, 0.2)).toThrow()
    expect(() => position(1, 1, NaN)).toThrow()
    expect(() => schedule(0, 5)).toThrow()
    const masses = schedules.map((waves, c) =>
      waves.map((arr, i) => {
        expect(new Set(arr.map((t) => t.id)).size).toBe(arr.length)
        expect(Math.max(...arr.map((t) => t.duration + t.start))).toBe(durations[i])
        for (const t of arr) expect(position(c, t.path, 1)).toEqual(maps[c].base)
        return arr.reduce((n, t) => n + t.hp, 0)
      }),
    )
    masses.forEach((row, c) =>
      row.forEach((x, w) => {
        if (c) expect(x).toBeGreaterThan(masses[c - 1][w])
        if (w) expect(x).toBeGreaterThan(row[w - 1])
      }),
    )
  })
  it('resolves a depleted arrival before a leak, lost before support and staggered final resolution', () => {
    const b = begin(sample())
    b.tick = 159
    b.prevented = 9
    b.hp = 1
    b.tokens = [{ ...schedules[0][0][9], hp: 1, progress: 44 / 45 }]
    b.units = [squad('ENGINEERS'), squad('MILITIA', 7)]
    expect(advance(b, 1)).toMatchObject({ phase: 'SETTLE', prevented: 10, hp: 5, leaked: 0 })
    b.units.pop()
    expect(advance(b, 1)).toMatchObject({ phase: 'LOST', hp: 0, credits: 120 })
    b.hp = 17
    b.prevented = 8
    b.tokens.push({ ...b.tokens[0], id: 9 })
    expect(advance(b, 1)).toMatchObject({ phase: 'SETTLE', hp: 5, leaked: 2 })
    expect(advance(createBattle(1, '2.0'), 200).tick).toBe(0)
    expect(() => advance(b, -1)).toThrow()
    expect(() => nextWave(sample())).toThrow()
  })
  it('applies every class, level, support cap and stamina modifier in actual simulated intervals', () => {
    for (const k of kinds) {
      let b = sample()
      b.units = [squad(k, 2)]
      const level1 = strength(b.units[0])
      b = order({ ...b, credits: 500 }, { type: 'UPGRADE', site: 2 })
      b = order(b, { type: 'UPGRADE', site: 2 })
      expect(b.units[0].level).toBe(3)
      if (registry[k].power) {
        expect(strength(b.units[0])).toBeGreaterThan(level1)
        const used = advance(begin(b), 160)
        expect(used.units[0].actions).toBeGreaterThan(0)
        expect(used.units[0].stamina).toBe(85)
        expect(used.prevented).toBeGreaterThan(0)
        expect(strength({ ...b.units[0], stamina: 45 })).toBeLessThan(strength(b.units[0]))
      }
    }
    const team = [
      squad('MILITIA', 2),
      squad('MEDICAL', 0, 3),
      squad('MEDICAL', 3, 3),
      squad('LOGISTICS', 4, 3),
      squad('LOGISTICS', 5, 3),
      squad('ENGINEERS', 6, 3),
      squad('ENGINEERS', 7, 3),
    ]
    team[0].stamina = 60
    const done = advance(begin({ ...sample(), units: team }), 160)
    expect(done.units[0].stamina).toBe(70)
    expect(done.credits).toBe(170)
    expect(done.hp).toBe(100 - 8 * done.leaked + 10)
    expect(strength(team[0], Array(4).fill(team[0]))).toBeLessThan(
      strength(team[0], Array(3).fill(team[0])),
    )
  })
  it('replays three winning campaigns in small steps, never grants a fifth stipend', () => {
    for (let c = 0; c < 3; c++) {
      let b = createBattle(c, '2.0')
      for (let w = 0; w < 5; w++) {
        b.phase = 'QUESTION'
        for (let j = 0; j < 3; j++) b = award(b, j, plans[c].correct[w * 3 + j])
        b.phase = 'PREPARE'
        for (const cmd of plans[c].ops.filter((o) => o.w === w))
          b = order(b, cmd as Parameters<typeof order>[1])
        const board = begin(b)
        let slow = board
        for (let i = 0; i < durations[w]; i++) slow = advance(slow, 1)
        const expected = advance(board, 200)
        expect(expected).toEqual(slow)
        expect(expected.phase).toBe('SETTLE')
        if (w === 4) expect(expected.credits).toBe(b.credits)
        b = nextWave(expected)
      }
      expect(b.phase).toBe('WON')
      expect(b.hp).toBe(plans[c].hp)
    }
  })
})
