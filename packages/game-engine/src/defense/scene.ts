import {
  type Battle,
  type Kind,
  type Unit,
  type Token,
  type Effect,
  registry,
} from '../../../game-rules/src/defense'
import { maps, position } from '../../../game-rules/src/defense-maps'
import { type Atlas, sprite } from './atlas'
import { CombatLayer } from './combat'
import { BoardCamera } from './camera'
import { oval, pathLine, type Pen, TAU, tint } from './terrain'

export type View = {
  battle: Battle
  selected: number | null
  ghost: Kind | null
  zoom: number
  reset: number
  quality: 'low' | 'medium' | 'high'
  reduced: boolean
  paused: boolean
  selectedEnemy?: number | null
  hpMode?: 'always' | 'combat' | 'minimal'
}
const cream = '#ffecbb',
  pine = '#10241c',
  gold = '#ffcb60',
  mint = '#74fad5'
type Pulse = Effect & { at: number }
/** Bounded deduplication. Historical mounts and seeks reset the event cursor. */
export class Pulses {
  list: Pulse[] = []
  sequence = -1
  tick = -1
  wave = -1
  accept(b: Battle, now: number) {
    const prev = this.sequence
    this.sequence = b.sequence
    if (
      prev < 0 ||
      this.wave !== b.wave ||
      this.tick > b.tick ||
      Math.abs(b.tick - this.tick) > 8 ||
      prev > b.sequence ||
      b.sequence - prev > b.effects.length
    )
      this.list = []
    else if (prev < b.sequence) {
      for (const e of b.effects.slice(prev - b.sequence)) {
        if (this.list.length >= 24) this.list.shift()
        this.list.push({ ...e, at: now })
      }
    }
    this.tick = b.tick
    this.wave = b.wave
    while (this.list.length && this.list[0].at + 870 < now) this.list.shift()
  }
}

function ring(c: Pen, x: number, y: number, r: number, color: string, width: number) {
  c.beginPath()
  c.arc(x, y, r, 0, TAU)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}
function caption(c: Pen, text: string, x: number, y: number, size: number, color = cream) {
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = '700 ' + size + 'px "Be Vietnam Pro", sans-serif'
  c.lineWidth = 4
  c.strokeStyle = pine
  c.strokeText(text, x, y)
  c.fillStyle = color
  c.fillText(text, x, y)
}
function pad(c: Pen, x: number, y: number, r: number, active: boolean, available: boolean) {
  c.save()
  c.translate(x, y)
  c.scale(1, 0.72)
  oval(c, 0, 4, r, r, '#2318097a')
  oval(c, 0, 0, r, r, active ? '#94612b' : '#83592f')
  oval(c, 0, -2, r * 0.93, r * 0.93, active ? '#cb984e' : '#c99859')
  oval(c, 0, -2, r * 0.74, r * 0.74, '#74512c69')
  c.setLineDash([r * 0.3, r * 0.25])
  ring(c, 0, -2, r * 0.83, available ? cream : '#f2d396', 1.6)
  c.setLineDash([])
  if (active) ring(c, 0, -2, r + 3, cream, 2.5)
  c.restore()
  const pole = Math.max(r, 12)
  pathLine(
    c,
    [
      { x: x - r * 0.55, y: y - r * 0.15 },
      { x: x - r * 0.55, y: y - pole },
    ],
    pine,
    2.8,
  )
  c.beginPath()
  c.moveTo(x - r * 0.55, y - pole)
  c.lineTo(x + r * 0.05, y - pole * 0.78)
  c.lineTo(x - r * 0.55, y - pole * 0.6)
  c.closePath()
  c.fillStyle = available ? mint : gold
  c.fill()
  c.lineWidth = 1
  c.strokeStyle = '#493723'
  c.stroke()
  if (active) caption(c, '+', x, y, r * 0.95)
}
function signal(c: Pen, unit: Unit, x: number, y: number, t: number, size: number) {
  c.save()
  c.translate(x, y)
  c.scale(size, size)
  if (unit.kind === 'BREAKER') {
    const gap = 2 + t * 14
    for (const side of [-1, 1]) {
      c.save()
      c.scale(side, 1)
      pathLine(
        c,
        [
          { x: gap, y: -20 },
          { x: gap + 13, y: -15 },
          { x: gap + 11, y: 3 },
          { x: gap, y: 11 },
        ],
        pine,
        7,
      )
      pathLine(
        c,
        [
          { x: gap, y: -20 },
          { x: gap + 13, y: -15 },
          { x: gap + 11, y: 3 },
          { x: gap, y: 11 },
        ],
        mint,
        3.6,
      )
      c.restore()
    }
  } else if (unit.kind === 'GUERRILLA' || unit.kind === 'ARMOR') {
    const bush = unit.kind === 'GUERRILLA'
    for (let i = 0; i < 6; i++) {
      const a = (i * TAU) / 6 + t,
        d = 15 + t * 50
      oval(c, d * Math.cos(a), d * Math.sin(a), bush ? 8 : 5, 4, bush ? '#baff6b' : '#f7cb7baf')
    }
  } else if (unit.kind === 'REGULAR') {
    for (let i = 0; i < unit.chain + 1; i++) {
      c.fillStyle = gold
      c.fillRect(-19 + 9 * i, -39, 6, 5)
    }
  } else if (unit.kind === 'MORTAR') {
    ring(c, 0, 0, 12 + t * 75, cream, 4)
  }
  c.restore()
}
// Only an already-resolved wave can show a clear route. These pennants
// and the glint never contribute to the token, leak or action counters.
function pennant(c: Pen, x: number, y: number, size: number, elapsed: number) {
  const lift = Math.min(1, elapsed / 290)
  const flutter = Math.sin(elapsed / 160) * 1.7
  c.save()
  c.translate(x, y)
  c.scale(size, size)
  const top = -11 - 42 * lift
  pathLine(
    c,
    [
      { x: 0, y: -6 },
      { x: 0, y: top },
    ],
    pine,
    6,
  )
  pathLine(
    c,
    [
      { x: 0, y: -6 },
      { x: 0, y: top },
    ],
    cream,
    2.4,
  )
  c.beginPath()
  c.moveTo(0, top)
  c.quadraticCurveTo(11, top - 5 + flutter, 34, top + 1)
  c.lineTo(27, top + 11)
  c.lineTo(34, top + 21)
  c.quadraticCurveTo(13, top + 16 + flutter, 0, top + 21)
  c.closePath()
  c.fillStyle = gold
  c.fill()
  c.strokeStyle = pine
  c.lineWidth = 2.4
  c.stroke()
  pathLine(
    c,
    [
      { x: 7, y: top + 10 },
      { x: 12, y: top + 15 },
      { x: 21, y: top + 5 },
    ],
    pine,
    3.9,
  )
  oval(c, 0, top - 2, 3, 3, cream)
  c.restore()
}

function freeRoutes(
  c: Pen,
  cam: BoardCamera,
  b: Battle,
  size: number,
  elapsed: number,
  reduced: boolean,
) {
  let flags = 0
  for (let i = 0; i < maps[b.campaign].paths.length; i++) {
    const start = cam.project(maps[b.campaign].paths[i][0])
    if (start.x >= 0 && start.y >= 0 && start.x < cam.w && start.y < cam.h) {
      pennant(c, start.x, start.y, Math.max(0.55, size), reduced ? 320 : elapsed)
      flags++
    }
    if (reduced) continue
    const head = (elapsed % 2160) / 1710
    const pts = []
    for (let k = 0; k <= 16; k++) pts.push(cam.project(position(b.campaign, i, head - 0.16 + k * 0.01)))
    pathLine(c, pts, '#ffb833b3', 10 * size)
    pathLine(c, pts, '#fffaca', 3 * size)
  }
  return flags
}
function clearedNotice(c: Pen, width: number, b: Battle, portrait: boolean) {
  if (portrait) {
    const x = width - 56
    c.fillStyle = pine
    c.fillRect(x - 51, 4, 102, 35)
    c.fillStyle = gold
    c.fillRect(x - 51, 39, 102, 2)
    caption(c, 'Đã thông tuyến', x, 15, 11, cream)
    caption(c, 'Cản ' + b.prevented + '/' + b.total, x, 29, 11, gold)
    return
  }
  const label = 'Đã thông tuyến · Cản ' + b.prevented + '/' + b.total
  const x = width / 2,
    y = width < 560 ? 17 : 23
  const font = Math.min(16, Math.max(10, width / 27))
  const w = Math.min(width - 8, 15.8 * font)
  c.fillStyle = pine
  c.fillRect(x - w / 2, y - font / 2 - 6, w, font + 12)
  c.fillStyle = gold
  c.fillRect(x - w / 2, y + font / 2 + 6, w, 2)
  caption(c, label, x, y, font, cream)
}
type Actor = {
  turn?: boolean
  x: number
  y: number
  unit?: Unit
  token?: Token
  pose: number
  dir: number
  z: number
}
export class Stage {
  readonly camera = new BoardCamera()
  readonly pulses = new Pulses()
  readonly combat = new CombatLayer()
  private pool: Actor[] = Array.from({ length: 44 }, () => ({ x: 0, y: 0, pose: 0, dir: 0, z: 0 }))
  private visible: Actor[] = []
  private clock = 0
  private at = 0
  private lastTick = -1
  private begin = 0
  private lastChange = ''
  private due = 0
  draws = 0
  moving = 0
  tokens = 0
  clear = false
  clearFrames = 0
  flags = 0
  private clearAt = 0
  constructor(
    private atlas: Atlas,
    private land: HTMLCanvasElement,
  ) {}
  render(c: Pen, v: View, time: number) {
    const { battle: b, reduced, paused, selected, ghost, quality } = v
    const cam = this.camera,
      map = maps[b.campaign],
      k = cam.scale
    const live = b.phase === 'ACTIVE' && !paused,
      low = quality === 'low'
    const key = [
      v.selectedEnemy,
      v.hpMode,
      cam.version,
      b.phase,
      b.tick,
      b.wave,
      b.sequence,
      b.hp,
      b.units.length,
      selected,
      ghost,
      v.zoom,
      quality,
      reduced,
      paused,
    ].join('/')
    const freeze = paused || b.phase === 'QUESTION' || b.phase === 'LOST' || b.phase === 'WON'
    const modern = !!b.combat
    const ending =
      modern &&
      !paused &&
      (this.combat.frame.tick - b.tick < 22 ||
        this.lastChange !== key ||
        (b.phase === 'PREPARE' && !reduced)) &&
      (b.phase === 'SETTLE' || b.phase === 'LOST' || b.phase === 'WON' || b.phase === 'PREPARE')
    if (
      this.lastChange === key &&
      ((((reduced && !live) || (reduced && !modern) || freeze) && !ending) || time < this.due - 1)
    )
      return false
    if (!freeze && !reduced) this.clock += Math.max(0, Math.min(90, time - this.at))
    this.at = time
    this.lastChange = key
    const budget = live ? (low ? 1000 / 30 : 0) : ending ? 1000 / 24 : 1000 / 12
    if (time >= this.due - 1) this.due = Math.max(this.due + budget, time + budget / 2)
    if (!modern) this.pulses.accept(b, time)
    if (this.lastTick !== b.tick) {
      this.lastTick = b.tick
      this.begin = time
    }
    const motion = reduced ? 0 : this.clock
    const step = live && !reduced ? Math.max(0, Math.min(1, (time - this.begin) / 100)) : 0
    const width = cam.w,
      height = cam.h
    const size = Math.min(1.45, Math.max(0.35, Math.min(0.43, k * 1.32), k))
    c.lineCap = 'round'
    c.lineJoin = 'round'
    cam.background(c, this.land, this.atlas.ground, tint[b.campaign])
    this.draws++
    if (live && b.tokens.length) this.moving++
    if (!reduced) {
      for (let i = 0; i < (low ? 5 : quality === 'high' ? 30 : 16); i++) {
        const t = (i * 53 + motion / 47) % 840
        const p =
          b.campaign === 0
            ? { x: 782 + 13 * Math.sin(t / 87 + i), y: t }
            : b.campaign === 1
              ? { x: t * 1.9, y: 430 + 45 * Math.sin(i) }
              : { x: t * 1.85, y: 750 - 160 * Math.sin(i * 3) }
        const point = cam.project(p)
        oval(c, point.x, point.y, 5 * size, 1.4 * size, '#fff9c966')
        const leaf = cam.project({
          x: (i * 143 + motion / 29) % 1600,
          y: (i * 91 + motion / 85 + 12 * Math.sin(t / 17)) % 840,
        })
        oval(c, leaf.x, leaf.y, 2.4 * size, 1.7 * size, i % 2 ? '#ffe28699' : '#c6ff9166')
      }
    }
    const resolved =
      b.phase === 'ACTIVE' && b.tokens.length === 0 && b.total > 0 && b.prevented + b.leaked === b.total
    if (resolved && !this.clear && !modern) this.clearAt = this.clock
    this.clear = resolved && !b.combat?.events.some((e) => e.outcome === 'PENDING')
    this.flags =
      resolved && !modern ? freeRoutes(c, cam, b, size, this.clock - this.clearAt, reduced) : 0
    this.tokens = 0
    const focus = selected ?? cam.hover
    const existing = b.units.find((u) => u.site === focus)
    const kind = existing?.kind ?? ghost
    if (focus >= 0 && kind && registry[kind].radius && !(modern && b.phase === 'ACTIVE')) {
      const m = cam.project(map.sites[focus]),
        radius = registry[kind].radius * k
      oval(c, m.x, m.y, radius, radius, '#fff5a51d')
      c.setLineDash([8, 6])
      ring(c, m.x, m.y, radius, '#fff7b2bd', 1.8)
      c.setLineDash([])
    }
    this.visible.length = 0
    for (let i = 0; i < map.sites.length; i++) {
      const pt = cam.project(map.sites[i]),
        x = pt.x,
        y = pt.y
      if (x < -100 || x > width + 100 || y < -100 || y > height + 100) continue
      const unit = b.units.find((u) => u.site === i),
        active = selected === i || cam.hover === i
      if (!unit) {
        pad(c, x, y, 35 * size, active, !!ghost)
        if (active && ghost) {
          c.globalAlpha = 0.66
          sprite(c, this.atlas, ghost, 'SELECTED', 1, 0, motion, x, y, 124 * size)
          c.globalAlpha = 1
        }
      } else {
        if (active) {
          oval(c, x, y, 48 * size, 48 * size, '#f4db5966')
          ring(c, x, y, 49 * size, cream, 3)
        }
        if (modern) continue
        const actor = this.pool[this.visible.length]
        actor.x = x
        actor.y = y
        actor.z = y
        actor.unit = unit
        actor.token = undefined
        this.visible.push(actor)
      }
    }
    const base = cam.project(map.base)
    const level = b.hp > 60 ? 1 : b.hp > 25 ? 2 : 3
    const label = Math.min(width - 43, Math.max(43, base.x)),
      by = cam.turn ? Math.max(10, base.y - size * 62 - 7) : base.y + size * 62 + 5
    const drawBase = () => {
      sprite(
        c,
        this.atlas,
        'BASE',
        level === 1 ? 'HEALTHY' : level === 2 ? 'DAMAGED' : 'CRITICAL',
        level,
        0,
        motion,
        base.x,
        base.y,
        149 * size,
      )
      caption(c, 'CỨ ĐIỂM', label, by, Math.max(10, 14 * size))
      c.fillStyle = pine
      const gaugeY = cam.turn ? base.y + size * 49 : by + 10
      const gauge = Math.min(66, size * 115)
      c.fillRect(label - gauge / 2 - 1, gaugeY, gauge + 2, 7)
      c.fillStyle = b.hp > 25 ? mint : '#ff815b'
      c.fillRect(label - gauge / 2, gaugeY + 1, (gauge * b.hp) / 100, 5)
      const top = Math.min(by - 10, base.y - 65 * size)
      const half = Math.max(37, 67 * size)
      return { x: label - half, y: top, w: 2 * half, h: gaugeY + 11 - top }
    }
    if (modern) {
      const fort = drawBase()
      this.tokens = this.combat.paint(c, this.atlas, cam, v, time, size, this.draws, fort)
      if (this.clear) this.clearFrames++
      return true
    }
    for (const token of b.tokens) {
      const f = Math.min(1, token.progress + step / token.duration)
      const at = cam.project(position(b.campaign, token.path, f)),
        x = at.x,
        y = at.y
      if (x < -125 || x > width + 125 || y < -125 || y > height + 125) continue
      const ahead = cam.project(position(b.campaign, token.path, f + 0.009))
      const behind = cam.project(position(b.campaign, token.path, f - 0.009))
      const direction =
        (Math.round(Math.atan2(ahead.y - behind.y, ahead.x - behind.x) / (Math.PI / 4)) + 8) % 8
      const actor = this.pool[this.visible.length]
      actor.x = x
      actor.y = y
      actor.token = token
      actor.unit = undefined
      const entry = Math.atan2(y - behind.y, x - behind.x)
      const exit = Math.atan2(ahead.y - y, ahead.x - x)
      actor.turn = Math.cos(exit - entry) < 0.982
      actor.dir = direction
      actor.pose = reduced ? 0 : f * token.duration * 100
      actor.z = token.family === 'AIR' ? y + height + 250 : y
      this.visible.push(actor)
    }
    this.visible.sort((a, b) => a.z - b.z)
    for (const { x, y, unit, token, pose, dir, turn } of this.visible) {
      if (unit) {
        const recent = this.pulses.list.findLast(
          (e) => e.site === unit.site || (unit.kind === 'MEDICAL' && e.kind === 'HEAL'),
        )
        const age = recent ? time - recent.at : Infinity
        const state =
          age < 500 && !reduced
            ? recent!.kind === 'DEPLOY'
              ? 'DEPLOY'
              : recent!.kind === 'UPGRADE'
                ? 'UPGRADE'
                : recent!.kind === 'HEAL'
                  ? 'RECOVER'
                  : 'ACTIVE'
            : unit.stamina < 60
              ? 'IMPAIRED'
              : focus === unit.site
                ? 'SELECTED'
                : 'IDLE'
        const sz = this.atlas.surfaces.get(unit.kind)!.size * size
        sprite(
          c,
          this.atlas,
          unit.kind,
          state,
          unit.level,
          0,
          age < 500 && !reduced ? age : motion,
          x,
          y,
          sz,
        )
        const bottom = y + sz * 0.38
        oval(c, x, bottom, 14 * size, 6 * size, pine)
        for (let i = 0; i < unit.level; i++)
          oval(c, x + (i - (unit.level - 1) / 2) * 8 * size, bottom, 3 * size, 3 * size, gold)
        if (unit.stamina < 60) caption(c, '!', x + sz * 0.29, bottom, 13, '#ffc798')
      } else if (token) {
        const airborne = token.family === 'AIR',
          sz = this.atlas.surfaces.get(token.family)!.size * size
        const yy = y - (airborne ? 26 * size : 0)
        if (airborne) oval(c, x + 8 * size, y + 10 * size, 21 * size, 10 * size, '#1c150c87')
        if (!low && !reduced && !airborne)
          for (let j = 0; j < 3; j++) {
            const u = (pose / 400 + j * 0.33) % 1
            oval(
              c,
              x - Math.cos((dir * Math.PI) / 4) * u * sz * 0.6,
              y + sz * 0.17 - Math.sin((dir * Math.PI) / 4) * u * sz * 0.6,
              (1 - u) * size * 7,
              (1 - u) * size * 6,
              '#ffdc936e',
            )
          }
        this.tokens++
        sprite(c, this.atlas, token.family, turn ? 'TURN' : 'MOVE', 1, dir, pose, x, yy, sz)
        const len = sz * 0.49
        c.fillStyle = pine
        c.fillRect(x - len / 2 - 1, yy - sz * 0.4 - 1, len + 2, 5)
        c.fillStyle = '#ff7651'
        c.fillRect(x - len / 2, yy - sz * 0.4, (len * token.hp) / token.maxHp, 3)
        if (token.armor) ring(c, x + len / 2 + 3, yy - sz * 0.4 + 1, 3, '#aaffff', 2)
      }
    }
    drawBase()
    if (!reduced)
      for (const ev of this.pulses.list) {
        const t = Math.max(0, time - ev.at) / 870
        const at = cam.project(ev),
          color =
            ev.kind === 'LEAK' ? '#ff734b' : ev.kind === 'HEAL' || ev.kind === 'REPAIR' ? mint : gold
        c.globalAlpha = 1 - t
        if (ev.kind === 'HIT') {
          const start = cam.project(map.sites[ev.site])
          const unit = b.units.find((u) => u.site === ev.site)
          if (unit && t < 0.56) signal(c, unit, at.x, at.y, t, size)
          if (t < 0.38) {
            c.beginPath()
            c.moveTo(start.x, start.y)
            c.quadraticCurveTo((start.x + at.x) / 2, (start.y + at.y) / 2 - 54 * size, at.x, at.y)
            c.strokeStyle = unit?.kind === 'AIR_GUARD' ? '#91ecff' : '#fff5af'
            c.lineWidth = 2.4 * size
            c.stroke()
          }
          if (t < 0.54) ring(c, at.x, at.y, (9 + t * 52) * size, color, 2.7)
        } else {
          if (ev.kind === 'SUPPLY') {
            // A pair of small supply carts follows the delivery cue.
            for (const dx of [0, 30])
              sprite(
                c,
                this.atlas,
                'LOGISTICS',
                'ACTIVE',
                1,
                0,
                t * 500,
                at.x + (t * 90 - 56 - dx) * size,
                at.y + 28 * size,
                41 * size,
              )
          }
          if (ev.kind === 'REPAIR') {
            ring(c, base.x, base.y, (52 + t * 22) * size, mint, 3)
            caption(
              c,
              '+' + ev.amount + ' HP',
              label,
              Math.max(12, by - 24),
              Math.max(13, 18 * size),
              mint,
            )
          }
          const amount = (ev.amount > 0 ? '+' : '') + ev.amount
          const suffix =
            ev.kind === 'REPAIR' || ev.kind === 'LEAK'
              ? ' HP'
              : ev.kind === 'HEAL'
                ? ' TL'
                : ev.kind === 'SUPPLY'
                  ? ' QP'
                  : ''
          ring(c, at.x, at.y, (18 + 40 * t) * size, color, 3)
          caption(
            c,
            amount + suffix,
            at.x,
            Math.max(16, at.y - size * (40 + 42 * t)),
            Math.max(13, 18 * size),
            color,
          )
        }
        c.globalAlpha = 1
      }
    if (resolved) {
      this.clearFrames++
      clearedNotice(c, width, b, cam.turn)
    }
    return true
  }
}
