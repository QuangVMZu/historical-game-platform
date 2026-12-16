import { it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  advance,
  initial,
  begin,
  award,
  order,
  nextWave,
  regroup,
  projectBattle,
  pressure,
  versions,
  registry,
  legacyVersions,
  schedules,
  legacySchedules,
  tokenPosition,
  durations,
  waveTicks,
  waveRecord,
  type Battle,
  type CombatEvent,
  type Unit,
  type Kind,
} from '../packages/game-rules/src/defense'
import { maps } from '../packages/game-rules/src/defense-maps'
import plans from './fixtures/defense-play.json'

function fixture(sky = false) {
  const b = begin(
    order(
      { ...initial(0), phase: 'PREPARE' },
      { type: 'BUY', site: 2, kind: sky ? 'AIR_GUARD' : 'MILITIA' },
    ),
  )
  b.tick = 39
  b.total = 1
  const t = {
    ...schedules[0][0][0],
    id: 7,
    instanceId: 'E7',
    family: sky ? ('AIR' as const) : ('FOOT' as const),
    sky,
    progress: 39 / 140,
    hp: 24,
    maxHp: 24,
    nextAction: 1000,
  }
  b.tokens = [t]
  Object.assign(b.units[0], { instanceId: 'F3', unitHp: 30, unitMaxHp: 30, cooldown: 1000 })
  const point = maps[0].sites[2]
  const a: CombatEvent = {
    id: 'A',
    power: 9,
    source: 'F3',
    recipient: 'E7',
    site: 2,
    target: 7,
    visual: b.units[0].kind,
    launchTick: 40,
    resolveTick: 44,
    from: point,
    to: tokenPosition(0, t, 44 / 140),
    outcome: 'PENDING',
    pool: 'enemyHp',
    before: 0,
    after: 0,
    token: t,
  }
  const z: CombatEvent = {
    ...a,
    id: 'B',
    power: 6,
    source: 'E7',
    recipient: 'F3',
    visual: t.family,
    launchTick: 41,
    resolveTick: 46,
    from: tokenPosition(0, t, 41 / 140),
    to: point,
    pool: 'unitHp',
  }
  b.combat!.events = [a, z]
  return b
}
it('T01–02 pins complete balance data and keeps every arrival in bounds', () => {
  expect(
    createHash('sha256')
      .update(
        JSON.stringify([schedules, pressure, registry]) +
          readFileSync('packages/game-rules/src/defense-combat.ts', 'utf8').replaceAll('\\r', ''),
      )
      .digest('hex'),
  ).toBe(versions.balance)
  expect(durations).toEqual([360, 390, 420, 450, 480])
  expect(waveTicks(initial(0, legacyVersions.rules))).toBe(160)
  expect(() => initial(0, '3')).toThrow()
  for (const [c, ws] of schedules.entries())
    for (const [w, arr] of ws.entries()) {
      expect(arr[0].start).toBe(0)
      expect(arr.map((t) => t.duration)).toEqual(legacySchedules[c][w].map((t) => 2 * t.duration))
      expect(Math.max(...arr.map((t) => t.start + t.duration))).toBe(durations[w])
      expect(arr.map((t) => t.family)).toEqual(legacySchedules[c][w].map((t) => t.family))
    }
  const invalid = fixture()
  invalid.tick = 359
  invalid.total = 999
  expect(() => advance(invalid, 1)).toThrow('Lịch đợt')
})
it.each([true, false])('T03 actual launch • overlap • contact • replay • restore, sky %s', (sky) => {
  const b = fixture(sky)
  const orig = structuredClone(b)
  let p = b
  for (let tick = 39; tick <= 47; tick++) {
    const x = projectBattle(b, tick, p)
    expect([x.tokens[0].hp, x.units[0].unitHp, x.hp, x.units[0].stamina]).toEqual([
      tick < 44 ? 24 : 15,
      tick < 46 ? 30 : 24,
      100,
      100,
    ])
    expect(x).toEqual(advance(orig, tick - 39))
    expect(x.combat!.events).toHaveLength(2)
    p = JSON.parse(JSON.stringify(x))
  }
  expect(projectBattle(b, 40, p)).toEqual(advance(b, 1))
  expect(b).toEqual(orig)
})
it('T04 clamps simultaneous 5+5 to 7 and one outcome. Last return can cross the stop tick', () => {
  const b = fixture()
  b.tokens[0].hp = 7
  b.tokens[0].duration = 44
  const [a, z] = b.combat!.events
  a.power = 5
  b.combat!.events = [a, { ...a, id: 'A2' }, { ...a, id: 'A3' }, z]
  const x = advance(b, 5)
  expect(x.combat!.events.map((e) => [e.outcome, e.before - e.after])).toEqual([
    ['HIT', 5],
    ['HIT', 2],
    ['EXPIRED', 0],
    ['PENDING', 0],
  ])
  expect([x.phase, x.prevented, x.leaked]).toEqual(['ACTIVE', 1, 0])
  const y = advance(x, 2)
  expect([y.phase, y.hp, y.units[0].unitHp]).toEqual(['SETTLE', 100, 24])
  expect(advance(y, 400)).toBe(y)
})
it('T04 last legal tick, source gone, inactive recipient, loss priority and no state past expiry', () => {
  const b = fixture()
  b.tokens[0].hp = 1
  b.combat!.events[1].resolveTick = 360
  expect(advance(b, 320).phase).toBe('ACTIVE')
  const x = advance(b, 321)
  expect([x.phase, x.tick, x.units[0].unitHp]).toEqual(['SETTLE', 360, 24])
  const changed = fixture()
  changed.units[0].instanceId = 'F4'
  expect(advance(changed, 7).combat!.events[1].outcome).toBe('EXPIRED')
  const lost = fixture()
  lost.hp = 1
  lost.tokens[0].duration = 42
  const y = advance(lost, 4)
  expect(y.hp).toBe(0)
  expect(y.phase).toBe('LOST')
  expect(y.combat!.events.map((e) => e.outcome)).toEqual(['EXPIRED', 'EXPIRED', 'LEAKED'])
  const exhausted = fixture()
  exhausted.units[0].unitHp = 2
  exhausted.combat!.events.push({ ...exhausted.combat!.events[1], id: 'C' })
  const z = advance(exhausted, 7)
  expect(z.combat!.disabled).toBe(1)
  expect(z.combat!.received).toBe(2)
  expect(z.combat!.events[2].outcome).toBe('EXPIRED')
})
it('T04 distinguishes armor, effective HP and interrupted single effects', () => {
  const b = fixture()
  b.tokens[0].armor = 12
  b.combat!.events[0].power = 1
  const x = advance(b, 5)
  expect([x.tokens[0].hp, x.tokens[0].armor]).toEqual([24, 11])
  expect(x.combat!.events[0].outcome).toBe('ABSORBED')
  b.combat!.events[0].visual = 'BREAKER'
  expect(advance(b, 5).tokens[0].hp).toBe(9)
  const gone = fixture()
  gone.tokens[0].duration = 42
  expect(advance(gone, 6).combat!.events[0].outcome).toBe('EXPIRED')
})
it('T05 identity, upgrade preserves fraction, inactive cannot act, return only once', () => {
  const b = fixture()
  b.phase = 'PREPARE'
  b.credits = 400
  const u = order(b, { type: 'UPGRADE', site: 2 })
  const prior = u.units[0].instanceId
  const v = order(order(u, { type: 'SELL', site: 2 }), { type: 'BUY', kind: 'ARMOR', site: 2 })
  expect(v.units[0].instanceId).not.toBe(prior)
  v.units[0].unitHp = 47
  const promoted = order(v, { type: 'UPGRADE', site: 2 })
  expect(promoted.units[0].unitHp).toBe(
    Math.ceil((47 * promoted.units[0].unitMaxHp!) / v.units[0].unitMaxHp!),
  )
  v.units[0].unitHp = 0
  v.units[0].disabled = true
  expect(order(v, { type: 'UPGRADE', site: 2 }).units[0].unitHp).toBe(0)
  const dead = advance(begin({ ...v, tokens: [], total: 10 }), 360)
  expect(dead.units[0].actions).toBe(0)
  const preview = nextWave(dead)
  expect(regroup(preview)).toBe(preview)
  const prep = regroup({ ...preview, phase: 'PREPARE' })
  expect(prep.units[0].unitHp).toBe(Math.ceil(prep.units[0].unitMaxHp! * 0.35))
  expect(regroup(prep)).toBe(prep)
  expect(prep.units[0].disabled).toBe(false)
})
it('T08 support caps, no inactive income, healing and disabled rest, no final stipend', () => {
  const b = fixture()
  b.hp = 55
  b.credits = 7
  const make = (kind: Kind, site: number, disabled = false): Unit => ({
    ...b.units[0],
    kind,
    site,
    level: 3,
    instanceId: 'F' + site,
    unitHp: disabled ? 0 : 20,
    unitMaxHp: 100,
    disabled,
    stamina: 50,
  })
  b.units = [
    make('MEDICAL', 0),
    make('MEDICAL', 1),
    make('REGULAR', 2),
    make('LOGISTICS', 3),
    make('LOGISTICS', 4),
    make('ENGINEERS', 5),
    make('ENGINEERS', 6),
    make('MEDICAL', 7, true),
  ]
  b.units[2].instanceId = 'F3'
  b.units[3].instanceId = 'F10'
  b.tokens[0].hp = 1
  const z = advance(b, 10)
  expect(z.credits).toBe(57)
  expect(z.hp).toBe(65)
  expect(z.units[2].unitHp).toBe(34)
  expect(z.units[2].stamina).toBe(75)
  expect(z.units[7].unitHp).toBe(0)
  b.units[3].disabled = true
  b.units[4].disabled = true
  expect(advance(b, 10).credits).toBe(27)
  b.wave = 4
  expect(advance(b, 10).credits).toBe(7)
})
it('T02 T06 T08 T10 deterministic 15-wave path and independent loss accounting', () => {
  for (const [c, plan] of plans.entries()) {
    let b: Battle = initial(c)
    for (let w = 0; w < 5; w++) {
      b.phase = 'QUESTION'
      for (let i = 0; i < 3; i++) b = award(b, i, plan.correct[3 * w + i])
      b = regroup({ ...b, phase: 'PREPARE' })
      for (const cmd of plan.ops.filter((o) => o.w === w))
        b = order(b, { ...cmd, type: cmd.type as 'BUY', kind: cmd.kind as Kind })
      const source = begin(b)
      b = source
      let live = 0,
        gap = 0,
        dry = 0,
        received = 0
      while (b.phase === 'ACTIVE') {
        b = advance(b, 1)
        if (b.tokens.length) {
          live++
          gap = Math.max(gap, dry)
          dry = 0
        } else dry++
        for (const e of b.combat!.events) {
          if (e.outcome === 'HIT' && e.resolveTick === b.tick && e.pool === 'unitHp')
            received += e.before - e.after
          if (e.resolveTick > durations[w]) throw Error(e.id)
        }
      }
      expect(b.combat!.received).toBe(received)
      expect(received).toBeGreaterThan(0)
      expect(b.tick).toBe(durations[w])
      expect(live / durations[w]).toBeGreaterThanOrEqual(0.9)
      expect(gap).toBeLessThanOrEqual(20)
      expect(b).toEqual(advance(source, durations[w]))
      expect(waveRecord(b, 'id').combat?.health).toEqual(b.units.map((u) => u.unitHp))
      b = nextWave(b)
    }
    expect(b.phase).toBe('WON')
  }
})
