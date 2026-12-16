import { test, expect } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { begin } from '../packages/game-rules/src/campaign'
import {
  act,
  advance,
  duration,
  terminal,
  inRange,
  type Command,
  type Event,
  type State,
} from '../packages/game-rules/src/simulation'
import {
  reward,
  chapterScore,
  summarize,
  type QuizResult,
  type Card,
} from '../packages/game-rules/src/education'
type Input = Event | { benefit: Card | 'CREDIT' }
function apply(s: State, e: Input) {
  return 'benefit' in e ? reward(s, e.benefit) : 'ticks' in e ? advance(s, e.ticks) : act(s, e)
}
test('education sweep with fixed seed replay and resource boundaries', () => {
  const samples = []
  for (const policy of ['novice', 'steady', 'skilled']) {
    for (const chapter of [0, 1, 2])
      for (const difficulty of ['easy', 'standard', 'hard'] as const) {
        const runs = []
        for (let seed = 1; seed <= 100; seed++) {
          const start = begin({ chapter, difficulty, pace: 'full', mode: 'campaign' }, seed)
          let s = start
          const history: QuizResult[] = [],
            inputs: Input[] = []
          function send(e: Input) {
            s = apply(s, e)
            inputs.push(e)
          }
          const skilled = policy === 'skilled'
          for (let i = 0; i < 6 && !terminal(s); i++) {
            if (i === 0 && chapter === 2) send({ type: 'BOOST' })
            if ([1, 3, 5].includes(i)) {
              const correct = policy !== 'steady'
              const selected: Card = !correct
                ? 'BASE'
                : i === 1
                  ? 'LOGISTICS'
                  : i === 3
                    ? 'RESTORE'
                    : 'SHIELD'
              history.push({
                id: String(i),
                attemptId: String(i),
                selected,
                outcome: correct ? 'correct' : 'wrong',
                cards: [selected],
                solution: 'synthetic',
                explanation: 'synthetic',
              })
              if (correct) send({ benefit: 'CREDIT' })
              send({ benefit: selected })
            }
            if (skilled)
              s.stations.forEach((u, slot) => {
                if (u && !inRange(s, slot, u.kind)) send({ type: 'REMOVE_SUPPORT', slot })
              })
            const slot = skilled
              ? (chapter === 1 ? [1, 1, 2, 2, 5, 5] : [1, 1, 1, 1, 5, 5])[i]
              : [
                  [0, 1, 3, 4, 5, 5],
                  [0, 1, 2, 3, 4, 5],
                  [0, 1, 1, 3, 4, 5],
                ][chapter][i]
            if (policy !== 'novice') {
              const kind = chapter === 1 && (skilled || i % 2 === 1) ? 'PROTECTION' : 'RECOVERY'
              if (!s.stations[slot] && s.supplies >= (skilled && kind === 'PROTECTION' ? 45 : 60))
                send({ type: 'PLACE_SUPPORT', slot, kind })
              const u = s.stations[slot]
              if (skilled && u && u.hp < 17 && s.supplies >= 12) send({ type: 'REPAIR_SUPPORT', slot })
              if (s.stations[slot]?.level === 1 && s.supplies >= 25)
                send({ type: 'UPGRADE_SUPPORT', slot })
              if (skilled && s.stations[slot]?.level === 2 && s.supplies >= 40)
                send({ type: 'UPGRADE_SUPPORT', slot })
              if (s.hp + 25 <= s.config.hp && s.supplies >= 15) send({ type: 'REPAIR' })
            }
            send({ type: 'START_SEGMENT' } as Command)
            for (let p = 0; p < 4 && !terminal(s); p++) {
              if (skilled && s.hp <= 65 && !s.cooldown && s.supplies >= 15) send({ type: 'REPAIR' })
              send({ ticks: duration(s) / 4 })
            }
          }
          if (!terminal(s) || s.ledger.some((x) => x.after < 0 || x.after > 999))
            throw Error('stuck or out of bounds')
          const replayed = inputs.reduce(apply, start)
          expect(replayed).toEqual(s)
          const report = summarize([chapterScore(s, history, chapter)], 1)
          runs.push({
            seed,
            won: report.completed,
            correct: report.correct,
            livesUsed: s.config.rescues - s.lives,
            supplies: s.supplies,
            seconds: s.tick / 10,
            score: report.total,
          })
        }
        const wins = runs.filter((r) => r.won).length
        console.log(policy, chapter, difficulty, wins)
        samples.push({ policy, chapter, difficulty, wins, runs, stuck: 0 })
      }
  }
  const dir = (process.env.QA_DIR || '.local/qa') + '/performance'
  mkdirSync(dir, { recursive: true })
  writeFileSync(dir + '/education.json', JSON.stringify(samples, null, 2))
  for (const row of samples.filter((r) => r.difficulty === 'standard')) {
    const other = samples.filter((r) => r.chapter === row.chapter && r.policy === row.policy)
    expect(other[0].wins).toBeGreaterThanOrEqual(row.wins)
    if (row.policy === 'novice') expect(row.wins).toBeLessThan(80)
    else expect(row.wins).toBeGreaterThanOrEqual(80)
    if (row.policy === 'steady') expect(other[2].wins).toBeLessThan(row.wins)
  }
}, 60000)
