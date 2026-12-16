// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { CombatLayer } from '../packages/game-engine/src/defense/combat'
import { BoardCamera, controls } from '../packages/game-engine/src/defense/camera'
import {
  validateCombat,
  identify,
  loadAtlas,
  type Atlas,
  type Clip,
  type Sheet,
} from '../packages/game-engine/src/defense/atlas'
import { Stage, type View } from '../packages/game-engine/src/defense/scene'
import {
  advance,
  begin,
  initial,
  kinds,
  order,
  regroup,
  schedule,
  tokenPosition,
  type Battle,
  type CombatEvent,
  type Family,
  type Kind,
} from '../packages/game-rules/src/defense'
import { maps } from '../packages/game-rules/src/defense-maps'
import type { Pen } from '../packages/game-engine/src/defense/terrain'
const read = (n: string) =>
  JSON.parse(readFileSync('apps/web/public/assets/manifests/combat-' + n + '-manifest.json', 'utf8'))
const sheets: Sheet[] = read('asset'),
  clips: Clip[] = read('animation')
const sprite = document.createElement('canvas')
const atlas: Atlas = {
  ground: sprite,
  clips: identify(sheets, clips).bank,
  surfaces: new Map(sheets.map((s) => [s.id, { ...s, image: sprite }])),
  release() {},
}
function makeView(battle = initial(0)): View {
  return {
    battle,
    quality: 'medium',
    selected: null,
    ghost: null,
    reduced: false,
    paused: false,
    zoom: 1,
    reset: 0,
  }
}
function makePen() {
  const noop = () => {}
  const ops = {
    measureText: (s: string) => ({ width: 8 * s.length }),
    createLinearGradient: () => ({ addColorStop: noop }),
  }
  return new Proxy(ops, { get: (o, p) => Reflect.get(o, p) ?? noop }) as unknown as Pen
}
function exchange(visual: Kind = 'MILITIA', family: Family = 'FOOT') {
  const b = initial(0)
  b.phase = 'ACTIVE'
  b.tick = 39
  b.total = 1
  const slot = maps[0].sites[0]
  b.units = [
    {
      instanceId: 'F3',
      site: 0,
      kind: visual,
      spent: 40,
      level: 1,
      unitHp: 30,
      unitMaxHp: 30,
      disabled: false,
      stamina: 85,
      cooldown: 1000,
      chain: 2,
      actions: 0,
    },
  ]
  const t = {
    ...schedule(0, 0)[0],
    id: 7,
    instanceId: 'E7',
    family,
    sky: family === 'AIR',
    progress: 39 / 100,
    duration: 100,
    hp: 24,
    maxHp: 24,
    nextAction: 1000,
  }
  b.tokens = [t]
  const event: CombatEvent = {
    id: 'A',
    source: 'F3',
    recipient: 'E7',
    site: 0,
    target: 7,
    visual,
    launchTick: 40,
    resolveTick: 44,
    from: slot,
    to: tokenPosition(0, t, 0.44),
    power: 9,
    token: { ...t, progress: 0.4 },
    outcome: 'PENDING',
    pool: 'enemyHp',
    before: 0,
    after: 0,
  }
  b.combat!.events = [
    event,
    {
      ...event,
      id: 'B',
      source: 'E7',
      recipient: 'F3',
      visual: family,
      launchTick: 41,
      resolveTick: 46,
      from: tokenPosition(0, t, 0.41),
      to: slot,
      power: 6,
      token: { ...t, progress: 0.41 },
      pool: 'unitHp',
    },
  ]
  return b
}
function display(v: View) {
  const s = new CombatLayer(),
    cam = new BoardCamera(),
    c = makePen()
  cam.place(1600, 840, 1, 0)
  let t = 0,
    draw = 0
  const paint = (b: Battle, elapsed = 100) => {
    v.battle = b
    t += elapsed
    s.paint(c, atlas, cam, v, t, Math.max(0.35, cam.scale), ++draw)
    return s.frame
  }
  return { s, cam, c, paint }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
it('requires covered, unambiguous attachment metadata for each family and frame', async () => {
  const { bank, byID } = identify(sheets, clips)
  validateCombat(bank, byID)
  for (const patch of [
    { version: 'mini-2.2' },
    { height: 2049 },
    { width: 4096 },
    { poses: undefined },
    { poses: [] },
  ]) {
    const rows = new Map(byID)
    rows.set('ARMOR', { ...rows.get('ARMOR')!, ...patch })
    expect(() => validateCombat(bank, rows)).toThrow('tư thế')
  }
  for (const mutate of [
    { heading: 21 },
    { attach: [-2, 0] },
    { elevation: 24 },
    { body: [0, 1000] },
    { bounds: [0, 0, 0, 0] },
    { release: true },
    { contact: true },
    { direction: 4, heading: 180 },
    { level: 3 },
    { action: 'IDLE' },
  ]) {
    const source = structuredClone(byID)
    Object.assign(source.get('AIR')!.poses![0], mutate)
    expect(() => validateCombat(bank, source)).toThrow()
  }
  const incomplete = new Map(bank)
  incomplete.delete('AIR-TURN-1-0')
  expect(() => validateCombat(incomplete, byID)).toThrow()
  vi.stubGlobal('fetch', async (url: string) => ({
    ok: true,
    json: () =>
      url.endsWith('combat-asset-manifest.json')
        ? sheets
        : url.endsWith('combat-animation-manifest.json')
          ? clips
          : [],
  }))
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      async decode() {}
      get naturalWidth() {
        return sheets.find((s) => s.uri === this.src)?.width
      }
      get naturalHeight() {
        return sheets.find((s) => s.uri === this.src)?.height
      }
    },
  )
  const a = await loadAtlas(0, 'medium', 0, ['REGULAR'], undefined, true)
  expect(a.surfaces.get('FOOT')?.version).toBe('mini-2.3')
  expect(await a.later).toBe(true)
  expect(a.surfaces.get('AIR')?.poses?.length).toBe(208)
  a.release()
  expect(a.surfaces.size).toBe(0)
})
it.each([
  ['MILITIA', 'FOOT'],
  ['REGULAR', 'SCOUT'],
  ['GUERRILLA', 'TRACK'],
  ['ARMOR', 'WHEEL'],
  ['MORTAR', 'WHEEL'],
  ['AIR_GUARD', 'AIR'],
  ['BREAKER', 'TRACK'],
] as [Kind, Family][])(
  'draws a reciprocal %s / %s exchange with frame-accurate HP and stable launch origins',
  (role, family) => {
    const base = exchange(role, family),
      v = makeView(),
      { paint, s, cam } = display(v)
    const first = paint(base)
    expect(first.actors.find((a) => a.id === 'F3')?.pose).toBe('ANTICIPATE')
    const a = paint(advance(base, 1))
    const origin = structuredClone(a.flights[0].from)
    expect(a.flights[0].x).toBe(origin.x)
    expect(a.actors.every((a) => a.hp === a.maxHp)).toBe(true)
    expect(paint(advance(base, 2)).flights).toHaveLength(2)
    const b = advance(base, 3),
      snapshot = JSON.stringify(b)
    const mid = paint(b)
    expect(mid.flights[0].from).toEqual(origin)
    const into = mid.flights[0].to
    const f = paint(b, 38)
    expect(f.tick).toBeCloseTo(42.38)
    expect(f.flights[0].from).toEqual(origin)
    v.paused = true
    const before = structuredClone(paint(b, 90))
    expect(paint(b, 800).flights).toEqual(before.flights)
    v.paused = false
    expect(paint(b, 20).flights).toEqual(before.flights)
    expect(JSON.stringify(b)).toEqual(snapshot)
    const hit = paint(advance(base, 5))
    expect(hit.flights.map((f) => f.id)).toEqual(['B'])
    expect(hit.impacts).toEqual([
      expect.objectContaining({ id: 'A', recipient: 'E7', ...into, before: 24, after: 15 }),
    ])
    expect(hit.labels.map((l) => l.text)).toEqual(['−9 HP'])
    const enemy = hit.actors.find((a) => a.id === 'E7')!
    expect(enemy.hp).toBe(15)
    expect(enemy.lost).toBe(9)
    expect(enemy.anchor).toEqual(into)
    expect(enemy.bar).toBeDefined()
    expect(s.enemyAt(enemy.anchor)).toBe(7)
    expect(s.enemyAt({ x: 1550, y: 740 })).toBe(-1)
    if (family === 'AIR') expect(enemy.shadow!.y).toBeGreaterThan(enemy.y)
    const changed = advance(base, 7)
    v.reduced = true
    v.quality = 'low'
    v.selectedEnemy = 7
    cam.place(366, 548, 1, 0)
    const second = paint(changed)
    expect(second.impacts.map((i) => i.recipient)).toEqual(['F3'])
    expect(second.labels.map((l) => l.text)).toEqual(['−6 HP', '−9 HP'])
    expect(second.actors.find((a) => a.id === 'F3')?.hp).toBe(24)
    expect(second.stats.missing).toBe(0)
    expect(paint(changed).labels).toHaveLength(2)
    const other = display(makeView())
    expect(other.paint(changed).labels.map((l) => l.delta)).toEqual([-6, -9])
    expect(paint(advance(base, 16)).labels).toEqual([])
    expect(paint(advance(base, 2)).flights).toHaveLength(2)
    s.release()
    expect(s.frame.actors).toHaveLength(0)
  },
)
it('retains the first missed contact across a slow frame and expires a disappeared recipient without credit or ghost HP', () => {
  const b = exchange('ARMOR', 'AIR')
  const { paint } = display(makeView())
  paint(advance(b, 3))
  const late = paint(advance(b, 8), 580)
  expect(late.stats.recovered).toBe(1)
  expect(late.impacts.map((i) => i.id)).toEqual(['A', 'B'])
  const missing = exchange('ARMOR', 'AIR')
  missing.units = []
  const unbound = paint(advance(missing, 2))
  expect(unbound.flights).toHaveLength(2)
  const contact = paint(advance(missing, 5))
  expect(contact.impacts).toEqual([expect.objectContaining({ id: 'A', outcome: 'HIT' })])
  const gone = paint(advance(missing, 7))
  expect(gone.impacts).toEqual([expect.objectContaining({ outcome: 'EXPIRED' })])
  expect(gone.labels.map((l) => l.recipient)).toEqual(['E7'])
})
it('one grouped arc, separate receipts, strictly capped overkill, exit pose, disabled pose, and a live pending return', () => {
  const b = exchange('MORTAR', 'SCOUT')
  const list = b.combat!.events
  b.tokens[0].hp = 7
  list[0].group = 'wave_1'
  list[0].power = 5
  list[1].power = 32
  list.push({ ...list[0], id: 'A2' })
  const { paint } = display(makeView())
  expect(paint(advance(b, 2)).flights.map((f) => f.id)).toEqual(['A', 'B'])
  const defeated = advance(b, 5)
  expect(defeated.phase).toBe('ACTIVE')
  const frame = paint(defeated)
  expect(frame.stats.coalesced).toBe(1)
  expect(frame.impacts).toHaveLength(2)
  expect(frame.labels.map((l) => l.delta)).toEqual([-7])
  expect(frame.actors.find((a) => a.id === 'E7')?.hp).toBe(0)
  const final = advance(b, 7)
  const end = paint(final)
  expect(end.actors.find((a) => a.id === 'E7')?.pose).toBe('EXIT')
  expect(end.labels.map((l) => l.delta)).toEqual([-30, -7])
  expect(paint(final, 200).actors.find((a) => a.id === 'F3')?.pose).toBe('DISABLED')
  expect(paint(final, 720).actors).toHaveLength(1)
  expect(final.hp).toBe(100)
  expect(final.phase).toBe('SETTLE')
})
it('chip feedback and HP remain separate, low health poses, recovery without phantom attacks', () => {
  const b = exchange('BREAKER', 'TRACK')
  b.tokens[0].armor = 8
  const v = makeView(),
    { paint } = display(v)
  const result = advance(b, 5)
  const frame = paint(result)
  expect(frame.labels.map((l) => l.text).sort()).toEqual(['−23 HP', '−8 giáp'])
  const weak = paint(advance(b, 8))
  expect(weak.actors.find((a) => a.id === 'E7')?.pose).toBe('IMPAIRED')
  const shield = exchange('MILITIA', 'WHEEL')
  shield.combat!.events[0].power = 1
  shield.tokens[0].armor = 2
  v.reduced = true
  expect(paint(advance(shield, 5)).labels.map((l) => l.text)).toEqual(['−1 giáp'])
  const prepared = initial(0)
  prepared.phase = 'PREPARE'
  prepared.wave = 2
  prepared.units = b.units.map((u) => ({ ...u, disabled: true, unitHp: 0 }))
  const regrouped = regroup(prepared)
  const recovered = paint(regrouped)
  expect(recovered.labels.map((l) => l.text)).toEqual(['+11 HP'])
  expect(recovered.actors[0].pose).toBe('RECOVER')
})
it('does not evict cue 25 or 44 when the frame is dense and no earlier movement was seen', () => {
  const b = exchange()
  const first = b.combat!.events[0]
  b.combat!.events = Array.from({ length: 52 }, (_, i) => ({ ...first, id: 'shared' + i, power: 1 }))
  b.tokens[0].hp = b.tokens[0].maxHp = 100
  const { paint } = display(makeView())
  expect(paint(advance(b, 3)).flights).toHaveLength(52)
  const f = paint(advance(b, 5))
  expect(f.impacts).toHaveLength(52)
  expect(f.labels.map((l) => l.delta)).toEqual([-52])
  expect(f.stats).toMatchObject({ peakFlights: 52, peakImpacts: 52, coalesced: 51, missing: 0 })
})
it('keeps movement, settings, support, reactions, regroup, zoom and independent replay decisions deterministic at 15/30/60', () => {
  const v = makeView(),
    { paint, cam } = display(v)
  const b = initial(2)
  b.phase = 'PREPARE'
  b.wave = 3
  b.credits = 5000
  b.total = schedule(2, 3).length
  b.hp = 57
  let start = b
  for (const [site, kind] of kinds.entries()) start = order(start, { site, kind, type: 'BUY' })
  start.units.forEach((u) => {
    u.stamina = 46
    u.unitHp = 24
  })
  const source = begin(start)
  const ending = advance(source, 450)
  for (const fps of [15, 30, 60]) {
    let sim = source
    v.reduced = fps === 15
    v.hpMode = fps === 15 ? 'minimal' : fps === 30 ? 'always' : 'combat'
    v.quality = fps === 30 ? 'low' : 'high'
    const seen = new Set<string>()
    cam.place(1450, 820, 1, 0)
    for (let i = 0; i <= fps * 45; i++) {
      const tick = Math.floor((10 * i) / fps)
      sim = advance(sim, tick - sim.tick)
      const f = paint(sim, 1000 / fps)
      for (const e of f.impacts) seen.add(e.id)
      if (sim.phase !== 'ACTIVE') break
    }
    expect(sim).toEqual(ending)
    expect(seen.size).toBeGreaterThan(12)
    expect(paint(sim).stats.missing).toBe(0)
    cam.place(390, 650, 2, 1, maps[2].sites[5])
    expect(paint(sim).actors.length).toBeGreaterThanOrEqual(10)
  }
})
it('animates real preparation edits, committed support, and exits a leak with visible base cost', () => {
  const c = makePen(),
    v = makeView()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => c)
  const stage = new Stage(atlas, document.createElement('canvas'))
  stage.camera.place(1300, 680, 1, 0)
  const b = initial(0)
  b.phase = 'PREPARE'
  b.credits = 1000
  v.battle = b
  stage.render(c, v, 0)
  let next = b
  for (const [site, kind] of (['MEDICAL', 'ENGINEERS', 'LOGISTICS'] as Kind[]).entries()) {
    v.battle = next = order(next, { site, kind, type: 'BUY' })
    stage.render(c, v, 1000 + 700 * site)
    expect(stage.combat.frame.actors.find((a) => a.site === site)!.pose).toBe('DEPLOY')
  }
  v.battle = next = order(next, { site: 0, type: 'UPGRADE' })
  stage.render(c, v, 4500)
  expect(stage.combat.frame.actors.find((a) => a.site === 0)!.pose).toBe('UPGRADE')
  const start = exchange('LOGISTICS', 'AIR')
  start.tokens[0].duration = 40
  start.combat!.events = []
  start.hp = 79
  start.units = next.units.map((u) => ({ ...u, stamina: 57, unitHp: 63 }))
  const end = advance(start, 1)
  v.battle = end
  stage.render(c, v, 4600)
  const result = stage.combat.frame
  expect(result.impacts.some((i) => i.outcome === 'LEAKED')).toBe(true)
  expect(new Set(result.labels.map((l) => l.pool))).toEqual(
    new Set(['unitHp', 'stamina', 'credits', 'baseHp']),
  )
  expect(result.flights).toEqual([])
  expect(result.actors.find((a) => a.site === 0)!.pose).toBe('ACTIVE')
  expect(stage.flags).toBe(0)
})
it('reserves the city base gauge and moves a nearby portrait squad gauge below its rank', () => {
  const c = makePen()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => c)
  const stage = new Stage(atlas, document.createElement('canvas'))
  const b = initial(1)
  b.phase = 'PREPARE'
  const v = makeView(order(b, { type: 'BUY', site: 7, kind: 'ARMOR' }))
  v.hpMode = 'always'
  v.battle.phase = 'ACTIVE'
  for (const [w, h] of [
    [382, 582],
    [320, 391],
    [390, 624],
  ]) {
    stage.camera.place(w, h, 1, 0)
    stage.render(c, v, h * 10)
    const tank = stage.combat.frame.actors[0]
    const fort = stage.camera.project(maps[1].base)
    expect(tank.bar!.y).toBeGreaterThan(tank.y)
    expect(tank.bar!.y).toBeGreaterThan(fort.y + 36)
  }
})
it('checks pointer parity and exact hit actor on the portrait board when a ground point is covered', () => {
  const cam = new BoardCamera()
  cam.place(380, 712, 1, 0)
  const el = document.createElement('canvas')
  el.setPointerCapture = vi.fn()
  const site = vi.fn(),
    enemy = vi.fn()
  const stop = controls(el, cam, maps[0].sites, site, (p) => (p.x < 50 ? 8 : -1), enemy)
  for (const type of ['move', 'down', 'up'])
    el.dispatchEvent(
      Object.assign(new MouseEvent('pointer' + type, { clientX: 20, clientY: 60 }), {
        isPrimary: true,
        pointerId: 2,
      }),
    )
  expect(cam.opponent).toBe(8)
  expect(enemy).toHaveBeenCalledExactlyOnceWith(8)
  expect(site).not.toHaveBeenCalled()
  stop()
})
