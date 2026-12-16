import { test, expect } from 'vitest'
import { writeFileSync, mkdirSync } from 'node:fs'
import { begin, stars } from '../packages/game-rules/src/campaign'
import {
  act,
  advance,
  duration,
  inRange,
  terminal,
  replay,
  type Event,
} from '../packages/game-rules/src/simulation'
test('proves hard is achievable with relocation and repairs', () => {
  const rows: {
    chapter: number
    seed: number
    phase: string
    stars: number
    hp: number
    lives: number
    ticks: number
  }[] = []
  for (const chapter of [0, 1, 2]) {
    let wins = 0
    for (let seed = 1; seed <= 100; seed++) {
      let s = begin({ chapter, difficulty: 'hard', pace: 'full', mode: 'campaign' }, seed)
      const events: Event[] = []
      function doNext(e: Event) {
        events.push(e)
        s = 'ticks' in e ? advance(s, e.ticks) : act(s, e)
      }
      for (let i = 0; i < 6 && !terminal(s); i++) {
        if (!i && chapter === 2) doNext({ type: 'BOOST' })
        s.stations.forEach((u, slot) => {
          if (u && !inRange(s, slot, u.kind)) doNext({ type: 'REMOVE_SUPPORT', slot })
        })
        const slot = [
          [1, 1, 1, 1, 5, 5],
          [1, 1, 2, 2, 5, 5],
          [1, 1, 1, 1, 5, 5],
        ][chapter][i]
        if (!s.stations[slot] && s.supplies >= (chapter === 1 ? 45 : 60))
          doNext({ type: 'PLACE_SUPPORT', kind: chapter === 1 ? 'PROTECTION' : 'RECOVERY', slot })
        const unit = s.stations[slot]
        if (unit && unit.hp <= 16 && s.supplies >= 12) doNext({ type: 'REPAIR_SUPPORT', slot })
        if (s.stations[slot]?.level === 1 && s.supplies >= 25) doNext({ type: 'UPGRADE_SUPPORT', slot })
        if (s.stations[slot]?.level === 2 && s.supplies >= 40) doNext({ type: 'UPGRADE_SUPPORT', slot })
        if (s.hp <= 65 && s.supplies >= 15) doNext({ type: 'REPAIR' })
        if (chapter !== 1 && s.supplies >= 45 && i !== 1) {
          const j = s.stations.findIndex((u, k) => !u && inRange(s, k, 'PROTECTION'))
          if (j !== -1) doNext({ type: 'PLACE_SUPPORT', kind: 'PROTECTION', slot: j })
        }
        doNext({ type: 'START_SEGMENT' })
        for (let pulse = 0; pulse < 4 && !terminal(s); pulse++) {
          if (s.hp <= 65 && s.supplies >= 15 && s.cooldown === 0) doNext({ type: 'REPAIR' })
          doNext({ ticks: duration(s) / 4 })
        }
      }
      expect(replay(seed, events, s.config, s.map)).toEqual(s)
      if (stars(s) > 0) wins++
      rows.push({
        chapter,
        seed,
        phase: s.phase,
        stars: stars(s),
        hp: s.hp,
        lives: s.lives,
        ticks: s.tick,
      })
    }
    console.log(chapter, wins)
  }
  const dir = (process.env.QA_DIR || '.local/qa') + '/performance'
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    dir + '/mastery-' + (process.env.RUN || 'suite') + '.json',
    JSON.stringify(rows, null, 2),
  )
  for (const chapter of [0, 1, 2])
    expect(rows.filter((r) => r.chapter === chapter && r.phase === 'WON').length).toBeGreaterThan(0)
}, 20000)
