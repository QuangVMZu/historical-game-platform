import { expect, test } from 'vitest'
import { begin, stars, type Preset } from '../packages/game-rules/src/campaign'
import {
  act,
  advance,
  day,
  duration,
  terminal,
  replay,
  type Event,
} from '../packages/game-rules/src/simulation'
import { mkdirSync, writeFileSync } from 'node:fs'
const preset: Preset = { chapter: 2, difficulty: 'standard', mode: 'campaign', pace: 'full' }
test('55th day is inclusive, freeze and simultaneous exhaustion take precedence', () => {
  expect([0, 79, 80, 4319, 4320, 4399, 4400, 4480].map(day)).toEqual([1, 1, 2, 54, 55, 55, 55, 55])
  const end = {
    ...begin(preset, 2),
    phase: 'RUNNING' as const,
    tick: 4399,
    step: 739,
    round: 5,
    delivered: 5,
  }
  expect(advance(end, 1).phase).toBe('WON')
  expect(advance({ ...end, step: 738 }, 2).phase).toBe('LOST')
  expect(advance({ ...end, hp: 1, lives: 0 }, 1).phase).toBe('LOST')
  expect(advance(act(end, { type: 'PAUSE' }), 100).tick).toBe(4399)
  expect(() => act(end, { type: 'BOOST' })).toThrow()
  const accelerated = act(begin(preset, 2), { type: 'BOOST' })
  expect(duration(accelerated)).toBe(620)
  expect(() => act(accelerated, { type: 'BOOST' })).toThrow()
  expect(duration(begin({ ...preset, pace: 'short' }, 2))).toBe(104)
  expect(duration(act(begin({ ...preset, pace: 'short' }, 2), { type: 'BOOST' }))).toBe(80)
})
test('shelters prioritize shielding and local protection', () => {
  const s = { ...begin({ ...preset, chapter: 1 }, 10), hp: 40 }
  const start = { type: 'START_SEGMENT' } as const
  const first = advance(act(s, start), 125)
  expect(first.delivered).toBe(0)
  expect(advance(act({ ...s, shield: 20 }, start), 125).delivered).toBe(1)
  expect(
    advance(act(act(s, { type: 'PLACE_SUPPORT', kind: 'PROTECTION', slot: 0 }), start), 125).delivered,
  ).toBe(1)
  expect(begin({ ...preset, mode: 'practice' }, 1, true).shield).toBe(0)
  expect(begin(preset, 1, true).shield).toBe(10)
})
test('three maps and difficulties resolve and replay with fixed inputs', () => {
  const results = []
  for (const chapter of [0, 1, 2]) {
    const totals = []
    for (const difficulty of ['easy', 'standard', 'hard'] as const) {
      const runs = []
      for (let seed = 1; seed <= 100; seed++) {
        const p = { ...preset, chapter, difficulty }
        let s = begin(p, seed)
        const events: Event[] = []
        const send = (input: Event) => {
          s = 'ticks' in input ? advance(s, input.ticks) : act(s, input)
          events.push(input)
        }
        for (let i = 0; i < 6 && !terminal(s); i++) {
          const slot = [
            [0, 1, 3, 4, 5, 5],
            [0, 1, 2, 3, 4, 5],
            [0, 1, 1, 3, 4, 5],
          ][chapter][i]
          if (!i && chapter === 2) send({ type: 'BOOST' })
          if (!s.stations[slot] && s.supplies >= 60)
            send({
              type: 'PLACE_SUPPORT',
              slot,
              kind: chapter === 1 && i % 2 === 1 ? 'PROTECTION' : 'RECOVERY',
            })
          if (s.stations[slot]?.level === 1 && s.supplies >= 25) send({ type: 'UPGRADE_SUPPORT', slot })
          if (s.hp + 25 <= s.config.hp && s.supplies >= 15) send({ type: 'REPAIR' })
          send({ type: 'START_SEGMENT' })
          send({ ticks: duration(s) })
        }
        expect(terminal(s)).toBe(true)
        expect(replay(seed, events, s.config, s.map)).toEqual(s)
        expect(s.ledger.every((e) => e.after >= 0 && e.after <= 999)).toBe(true)
        runs.push({
          seed,
          stars: stars(s),
          hp: s.hp,
          lives: s.lives,
          ticks: s.tick,
          delivered: s.delivered,
        })
      }
      const wins = runs.filter((r) => r.stars > 0).length
      totals.push(wins)
      results.push({ chapter, difficulty, wins, runs })
    }
    console.log(chapter, totals)
  }
  const dir = (process.env.QA_DIR || '.local/qa') + '/performance'
  mkdirSync(dir, { recursive: true })
  writeFileSync(dir + '/campaign.json', JSON.stringify(results, null, 2))
  expect(results).toHaveLength(9)
}, 20000)
