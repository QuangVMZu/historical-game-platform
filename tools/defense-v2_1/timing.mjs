import { writeFileSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import {
  schedules,
  initial,
  begin,
  order,
  advance,
  tokenPosition,
  pressure,
  versions,
  waveTicks,
} from '../../packages/game-rules/src/defense'
import { pathLengths } from '../../packages/game-rules/src/defense-maps'
import { currentSchool, legacySchool } from '../../packages/contracts/src/defense-room'
const qa = process.env.QA_DIR
const original = JSON.parse(readFileSync('artifacts/qa/defense-v2_1/C00/source/before.json'))
const comparison = [],
  cells = []
function distance(c, t) {
  let d = 0
  let prev = tokenPosition(c, t, 0)
  for (let i = 1; i <= 3000; i++) {
    const next = tokenPosition(c, t, i / 3000)
    d += Math.hypot(next.x - prev.x, next.y - prev.y)
    prev = next
  }
  return d
}
for (const [c, ws] of schedules.entries())
  for (const [w, list] of ws.entries()) {
    for (const [i, t] of list.entries()) {
      const old = original.s[c][w][i]
      const path = distance(c, t)
      const ratio = path / t.duration / (path / old.duration)
      assert.ok(ratio >= 0.45 && ratio <= 0.55)
      assert.equal(t.family, old.family)
      if (!t.sky) assert.ok(Math.abs(path - pathLengths[c][t.path]) < 1)
      comparison.push({
        c,
        w,
        id: t.id,
        family: t.family,
        entry: t.start,
        arrival: t.start + t.duration,
        sky: !!t.sky,
        oldSpeed: old.speed,
        path,
        speed: (path * 10) / t.duration,
        normalizedReference: (path * 10) / old.duration,
        ratio,
      })
    }
    // Same hypothetical contact, same actor and recipient, independent of the live wave roster.
    let b = begin(
      order({ ...initial(c), wave: w, phase: 'PREPARE' }, { type: 'BUY', site: 0, kind: 'MILITIA' }),
    )
    b.total = 1
    b.tick = 9
    b.units[0].cooldown = 300
    b.tokens = [
      {
        ...schedules[0][0][0],
        path: 0,
        start: 0,
        duration: 180,
        progress: 0.05,
        nextAction: 10,
        instanceId: 'E',
      },
    ]
    b = advance(b, 15)
    const impact = b.combat.events.find((e) => e.outcome === 'HIT' && e.pool === 'unitHp')
    assert.ok(impact)
    const delta = impact.before - impact.after
    assert.equal(delta, 3 + 5 * c + w)
    const potential = list.reduce(
      (n, t) => n + delta + { FOOT: 0, SCOUT: 0, WHEEL: 1, TRACK: 3, AIR: 2 }[t.family],
      0,
    )
    cells.push({
      c,
      w,
      ticks: waveTicks(b),
      ...pressure[c][w],
      count: list.length,
      hp: list.reduce((n, t) => n + t.hp, 0),
      contact: impact,
      delta,
      potential,
    })
  }
assert.equal(currentSchool.duration, 795000)
assert.equal(legacySchool.duration, 675000)
assert.deepEqual(
  currentSchool.windows.filter((w) => w.phase === 'ACTIVE').map((w) => w.start),
  [113000, 266000, 422000, 581000, 743000],
)
assert.equal(
  cells.reduce((n, t) => n + t.ticks, 0),
  6300,
)
for (const c of cells) {
  for (const other of cells.filter(
    (o) => (o.c === c.c && o.w === c.w - 1) || (o.c === c.c - 1 && o.w === c.w),
  )) {
    assert.ok(c.delta > other.delta && c.potential > other.potential && c.hp > other.hp)
  }
}
writeFileSync(
  qa + '/timing.json',
  JSON.stringify({ versions, comparison, cells, currentSchool, legacySchool }, null, 2),
)
console.log('PASS', cells.length, 'tiers,', comparison.length, 'routes. 795/675 classroom, 630 s solo')
