import { test, expect } from 'vitest'
import { writeFileSync, mkdirSync } from 'node:fs'
import fc from 'fast-check'
import {
  act,
  advance,
  initial,
  training,
  replay,
  effectiveDamage,
  balanceSchema,
  terminal,
  type Command,
  type State,
} from '../packages/game-rules/src/simulation'
import { forest, mapSchema } from '../packages/game-rules/src/map'
import { simulate } from './gameplay/scenario'
const start = { type: 'START_SEGMENT' } as const
const move = (s: State, n = 25) => advance(act(s, start), n)
test('invalid paths, obstacles and settings rejected', () => {
  for (const map of [
    { ...forest, path: [] },
    { ...forest, blocked: [forest.path[0]] },
    { ...forest, blocked: [[342, 210]] },
    { ...forest, path: [[700, 70], ...forest.path.slice(1)] },
  ]) {
    expect(mapSchema.safeParse(map).success).toBe(false)
  }
  expect(balanceSchema.safeParse({ ...training, deadline: 480 }).success).toBe(false)
})
test('shield and mitigation use integer caps', () => {
  expect(effectiveDamage(0, 20)).toBe(0)
  expect(effectiveDamage(1, 9000)).toBe(1)
  expect(effectiveDamage(100, 6001)).toBe(40)
  expect(effectiveDamage(10, -1)).toBe(10)
  const s = move(act(initial(12), { type: 'SHIELD' }))
  expect(s.shield).toBeLessThan(20)
  expect(s.hp).toBe(100)
  expect(() => act(s, { type: 'SHIELD' })).toThrow(/chờ/)
  const restored = act({ ...s, hp: 96, cooldown: 0 }, { type: 'REPAIR' })
  expect(restored.hp).toBe(100)
  expect(() => act(initial(2), { type: 'REPAIR' })).toThrow(/đầy/)
  expect(() => act({ ...initial(2), shield: 40 }, { type: 'SHIELD' })).toThrow(/đầy/)
})
test('one rescue per pulse, no negative supplies or post-terminal mutations', () => {
  const s = move({ ...initial(2), hp: 1, lives: 1, supplies: 2 })
  expect(s).toMatchObject({ lives: 0, grace: 20, hp: 50, supplies: 0 })
  expect(advance(s, 19).hp).toBe(50)
  expect(advance({ ...s, grace: 30 }, 25).hp).toBe(50)
  const lost = advance({ ...s, hp: 1 }, 25)
  expect(lost.phase).toBe('LOST')
  expect(() => act(lost, { type: 'REPAIR' })).toThrow(/kết thúc/)
  expect(advance(lost, 1)).toBe(lost)
})
test('paused and invalid phases are inert, schema enforces bounds', () => {
  const s = initial(1)
  for (const command of [
    { type: 'PLACE_SUPPORT', slot: 6, kind: 'LOGISTICS' },
    { type: 'PAUSE' },
    { type: 'RESUME' },
    { type: 'UPGRADE_SUPPORT', slot: 0 },
    { type: 'REPAIR', hp: 100 },
  ]) {
    expect(() => act(s, command as Command)).toThrow()
  }
  const running = act(s, start),
    paused = act(running, { type: 'PAUSE' })
  expect(() => act(running, start)).toThrow()
  expect(() => act(paused, start)).toThrow()
  expect(advance(paused, 50)).toBe(paused)
  expect(act(paused, { type: 'RESUME' })).toEqual(running)
  expect(terminal(act(s, { type: 'ABANDON' }))).toBe(true)
  expect(() => advance(s, NaN)).toThrow()
  expect(() => advance(s, 6001)).toThrow()
  expect(() => advance(s, -1)).toThrow()
})
test('economy validates before spend, sell once, disabled support and repairs', () => {
  const place = { type: 'PLACE_SUPPORT', slot: 0, kind: 'PROTECTION' } as const
  const upgrade = { type: 'UPGRADE_SUPPORT', slot: 0 } as const
  const repair = { type: 'REPAIR_SUPPORT', slot: 0 } as const
  const s = act(initial(3), place)
  expect(() => act(s, place)).toThrow()
  expect(() => act(s, repair)).toThrow()
  const max = act(act(s, upgrade), upgrade)
  expect(() => act(max, upgrade)).toThrow()
  expect(() => act(max, { ...place, slot: 1 })).toThrow()
  expect(max.supplies).toBe(10)
  expect(move(max).hp).toBeGreaterThan(move(initial(3)).hp)
  const sale = act(max, { type: 'REMOVE_SUPPORT', slot: 0 })
  expect(sale.supplies).toBe(65)
  expect(() => act(sale, { type: 'REMOVE_SUPPORT', slot: 0 })).toThrow()
  s.stations[0]!.hp = 0
  expect(move(s).hp).toBe(move(initial(3)).hp)
  expect(act(s, repair).stations[0]!.hp).toBe(60)
  const delivery = move(act({ ...initial(1), supplies: 999, hp: 20 }, { ...place, kind: 'LOGISTICS' }))
  expect(delivery.delivered).toBe(1)
  expect(delivery.ledger.at(-1)?.reason).toBe('LOGISTICS')
})
test('deadline permits exact finish but exhaustion wins simultaneous failure', () => {
  const late = { ...initial(1), round: 5, tick: 799, step: 99, delivered: 23 }
  expect(move(late, 1).phase).toBe('WON')
  expect(move({ ...late, step: 98 }, 1).phase).toBe('LOST')
  expect(move({ ...late, hp: 1, lives: 0 }, 1).phase).toBe('LOST')
  expect(move({ ...late, delivered: 0 }, 1).phase).toBe('LOST')
})
test('random legal frame splits preserve the entire state', () => {
  fc.assert(
    fc.property(fc.integer(), fc.integer({ min: 0, max: 100 }), (seed, t) => {
      const s = act(initial(seed), start)
      expect(advance(advance(s, t), 100 - t)).toEqual(advance(s, 100))
    }),
    { seed: 202, numRuns: 200 },
  )
})
test('sweep and replay all 300 scenarios', () => {
  const rows: (Pick<State, 'phase' | 'supplies' | 'hp' | 'delivered'> & {
    seed: number
    policy: string
    seconds: number
    livesUsed: number
  })[] = []
  for (const policy of ['novice', 'reasonable', 'skilled'] as const)
    for (let seed = 1; seed <= 100; seed++) {
      const { s, events } = simulate(seed, policy)
      expect(replay(seed, events)).toEqual(s)
      expect(terminal(s)).toBe(true)
      expect(
        s.ledger.every((e) => e.after >= 0 && e.after <= 999 && e.after === e.before + e.delta),
      ).toBe(true)
      rows.push({
        seed,
        policy,
        phase: s.phase,
        seconds: s.tick / 10,
        livesUsed: 3 - s.lives,
        delivered: s.delivered,
        supplies: s.supplies,
        hp: s.hp,
      })
    }
  const counts = ['novice', 'reasonable', 'skilled'].map(
    (policy) => rows.filter((s) => s.policy === policy && s.phase === 'WON').length,
  )
  const folder = (process.env.QA_DIR || '.local/qa') + '/performance'
  mkdirSync(folder, { recursive: true })
  writeFileSync(folder + '/sweep.json', JSON.stringify({ counts, rows }, null, 2))
  console.log('wins per 100 seeds', counts)
  expect(counts[0]).toBeLessThan(80)
  expect(counts[1]).toBeGreaterThanOrEqual(80)
  expect(counts[2]).toBeGreaterThanOrEqual(80)
})
