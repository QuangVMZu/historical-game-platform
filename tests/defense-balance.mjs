import {
  initial,
  regroup,
  award,
  nextWave,
  order,
  begin,
  advance,
  durations,
  defensePoints,
  registry,
  schedules,
  upgradeCost,
} from '../packages/game-rules/src/defense'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const folder = process.env.QA_DIR ?? '.local/qa/defense-balance'
const n = Number(process.env.SEEDS ?? 100)
const policies = ['empty', 'basic', 'support', 'mixed']
const profiles = [0, 0.5, 0.75, 1]
const rows = []
const summary = []
const digest = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const sites = [
  [2, 6, 3, 5, 1, 7, 0, 4, 9, 8],
  [4, 7, 0, 3, 5, 1, 8, 9, 6, 2],
  [7, 8, 4, 2, 1, 5, 0, 6, 3, 9],
]
const types = {
  basic: ['MILITIA', 'REGULAR'],
  support: [
    'REGULAR',
    'LOGISTICS',
    'ENGINEERS',
    'MEDICAL',
    'MILITIA',
    'ARMOR',
    'REGULAR',
    'AIR_GUARD',
    'GUERRILLA',
    'MORTAR',
  ],
  mixed: [
    'REGULAR',
    'ARMOR',
    'REGULAR',
    'MORTAR',
    'BREAKER',
    'AIR_GUARD',
    'GUERRILLA',
    'MILITIA',
    'MEDICAL',
    'ENGINEERS',
  ],
}
for (let c = 0; c < 3; c++)
  for (const policy of policies)
    for (const profile of profiles) {
      const group = []
      for (let seed = 0; seed < n; seed++) {
        let gen = seed + 411
        function sample(max) {
          gen = (Math.imul(1664525, gen) + 1013904223) >>> 0
          return Math.floor((gen * max) / 4294967296)
        }
        const answers = Array.from({ length: 15 }, (_, i) => i < Math.round(profile * 15))
        for (let i = 14; i > 0; i--) {
          let j = sample(i + 1)
          ;[answers[i], answers[j]] = [answers[j], answers[i]]
        }
        let b = initial(c),
          path = sites[c].slice(),
          ops = [],
          waves = [],
          D = 0,
          K = 0,
          count = 0,
          prevented = 0
        if (seed > 0) {
          for (let i = 0; i < 8; i++) {
            const j = i + sample(3)
            ;[path[i], path[j]] = [path[j], path[i]]
          }
        }
        let upgrade = 0
        for (let w = 0; w < 5; w++) {
          b.phase = 'QUESTION'
          for (let i = 0; i < 3; i++) b = award(b, i, answers[3 * w + i])
          b.phase = 'PREPARE'
          b = regroup(b)
          if (policy !== 'empty') {
            const catalog = types[policy]
            for (let i = 0; i < 10; i++) {
              let idx = b.units.length,
                kind = catalog[idx % catalog.length],
                cmd
              if (idx < 10 && b.credits >= registry[kind].cost)
                cmd = { type: 'BUY', site: path[idx], kind }
              else {
                const can = b.units.filter(
                  (u) =>
                    u.level < 3 && registry[u.kind].power && upgradeCost(u.kind, u.level) <= b.credits,
                )
                if (can.length && idx >= 2) {
                  const u = can[seed === 0 ? 0 : sample(can.length)]
                  cmd = { type: 'UPGRADE', site: u.site }
                  upgrade++
                } else break
              }
              ops.push({ w, ...cmd })
              b = order(b, cmd)
            }
          }
          const setup = begin(b)
          b = advance(setup, durations[w])
          if (process.env.CHECK_PARITY === 'yes' || seed === 0) {
            let projected = setup
            for (let i = 0; i < durations[w]; i += 5) projected = advance(projected, 5)
            assert.deepEqual(projected, b)
          }
          assert.ok(b.credits >= 0 && b.credits === b.earned - b.spent + b.refunds)
          assert.ok(b.phase === 'LOST' || b.prevented + b.leaked === b.total)
          if (b.phase !== 'LOST') D += defensePoints(b.prevented, b.total)
          K = b.points
          count += b.total
          prevented += b.prevented
          waves.push({
            wave: w + 1,
            ticks: b.tick,
            combat: {
              received: b.combat.received,
              disabled: b.combat.disabled,
              healed: b.combat.healed,
              ledger: b.combat.ledger,
            },
            prevented: b.prevented,
            leaked: b.leaked,
            total: b.total,
            hp: b.hp,
            credits: b.credits,
          })
          if (b.phase === 'LOST') break
          b = nextWave(b)
        }
        const row = {
          campaign: c,
          policy,
          profile,
          seed,
          correct: answers.slice(0, 3 * waves.length),
          ops,
          waves,
          upgrade,
          hp: b.hp,
          win: b.phase === 'WON',
          earned: b.earned,
          remaining: b.credits,
          K,
          D,
          prevented,
          count,
          digest: digest([answers.slice(0, 3 * waves.length), ops, waves, b]),
        }
        group.push(row)
        rows.push(row)
      }
      const wins = group.filter((r) => r.win).length
      const avg = (k) => +(group.reduce((s, r) => s + Number(r[k]), 0) / group.length).toFixed(2)
      summary.push({
        c,
        policy,
        profile,
        n,
        wins,
        unique: new Set(group.map((r) => r.digest)).size,
        meanHP: avg('hp'),
        meanCredits: avg('remaining'),
        losses: [1, 2, 3, 4, 5].map((w) => group.filter((r) => !r.win && r.waves.length === w).length),
      })
    }
const risk = schedules.map((ws) =>
  ws.map((tokens) => ({
    count: tokens.length,
    hp: tokens.reduce((n, t) => n + t.hp, 0),
    risk: tokens.reduce((n, t) => n + t.leak, 0),
  })),
)
fs.mkdirSync(folder, { recursive: true })
fs.writeFileSync(
  folder + '/balance.json',
  JSON.stringify({ n, attempts: rows.length, risk, summary, rows }),
)
console.log(JSON.stringify(risk))
for (const s of summary.filter((r) => r.profile === 0.75 || r.profile === 1))
  console.log(s.c, s.policy, s.profile, s.wins, s.meanHP, s.meanCredits)
for (let i = 0; i < 3; i++)
  console.log(
    i,
    JSON.stringify(
      rows.find((r) => r.campaign === i && r.policy === 'mixed' && r.profile === 1 && r.seed === 0)
        .waves,
    ),
  )
assert.ok(summary.every((s) => s.policy !== 'empty' || s.wins === 0))
