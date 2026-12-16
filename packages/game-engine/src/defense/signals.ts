import { families, type CombatEvent, type Family, type Kind } from '../../../game-rules/src/defense'
import type { Point } from '../../../game-rules/src/defense-maps'
import { oval, type Pen, TAU } from './terrain'

type Cue = Pick<CombatEvent, 'id' | 'source' | 'recipient' | 'visual'>
export type Flight = Cue &
  Point & { from: Point; to: Point; progress: number; age: number; elevated: boolean }
export type Impact = Cue & Point & Pick<CombatEvent, 'before' | 'after' | 'outcome' | 'pool'>
export const enemySignal = (id: Kind | Family) => families.some((f) => f === id)
const ink = '#131e24',
  ivory = '#fffde1',
  amber = '#ffb525',
  coral = '#ff7880',
  mist = '#ffd6e8',
  violet = '#773d79',
  mint = '#8ffee2'
const points: Partial<Record<Kind | Family, number[]>> = {
  MILITIA: [-7, -3, 6, -3, 9, 0, 6, 3, -7, 3],
  REGULAR: [-8, -4, 3, -4, 11, 0, 3, 4, -8, 4, -5, 0],
  GUERRILLA: [-12, 1, 1, -4, 9, -2, 5, 3, -4, 4],
  BREAKER: [-7, -9, 9, 0, -7, 9, -4, 0],
  ARMOR: [-9, -5, 3, -6, 11, 0, 3, 6, -9, 5, -5, 0],
  MORTAR: [-7, 0, 0, -9, 8, 0, 0, 9],
  AIR_GUARD: [-9, -5, 13, 0, -9, 5, -4, 0],
  SCOUT: [-10, 0, 5, -3, 11, 0, 5, 3],
  TRACK: [-7, -7, 6, -6, 9, 0, 6, 6, -7, 7, -4, 0],
  AIR: [-8, -6, 2, -6, 11, 0, 2, 6, -8, 6, -4, 0],
}
function path(c: Pen, pts: number[], color: string, border: string, width: number) {
  c.beginPath()
  c.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1])
  c.closePath()
  c.strokeStyle = border
  c.lineWidth = width
  c.stroke()
  c.fillStyle = color
  c.fill()
}
function ring(c: Pen, r: number, color: string, width: number) {
  c.beginPath()
  c.arc(0, 0, r, 0, TAU)
  c.lineWidth = width
  c.strokeStyle = color
  c.stroke()
}
function spark(c: Pen, color: string, r: number) {
  const pts: number[] = []
  for (let i = 0; i < 12; i++) {
    const d = r * (i % 2 ? 0.43 : 1)
    pts.push(d * Math.cos((i * TAU) / 12), d * Math.sin((i * TAU) / 12))
  }
  path(c, pts, color, ink, 3)
  oval(c, 0, 0, r * 0.44, r * 0.44, ivory)
}
/** The same parametric point is used for telemetry and the painted head.
 * Short tails intentionally never span the distance between the two actors. */
export function travel(c: Pen, f: Flight, scale: number, reduced: boolean, low: boolean) {
  const { from: a, to: b, progress: t, visual: key } = f
  const back = enemySignal(key),
    hue = back ? coral : amber
  const dx = b.x - a.x,
    dy = b.y - a.y
  const arc = reduced ? 0 : key === 'MORTAR' ? 105 : key === 'AIR_GUARD' ? 47 : key === 'AIR' ? 24 : 0
  const k = Math.max(0.76, scale)
  const rise = Math.min(arc * k, Math.max(0, Math.min(a.y, b.y) - 14))
  f.x = a.x + dx * t
  f.y = a.y + dy * t - rise * 4 * t * (1 - t)
  c.save()
  if (key === 'MORTAR' && !reduced) {
    oval(c, f.x, a.y + dy * t, 7 * k, 3 * k, '#28190d9c')
  }
  if (f.age < 0.84) {
    c.save()
    c.translate(a.x, a.y)
    spark(c, hue, k * (reduced ? 8 : 13))
    c.restore()
  }
  c.translate(f.x, f.y)
  c.rotate(Math.atan2(dy - 4 * (1 - 2 * t) * rise, dx))
  const s =
    k *
    (key === 'AIR_GUARD' && !reduced ? 0.77 + 0.62 * t : key === 'AIR' && !reduced ? 1.3 - t * 0.36 : 1)
  c.scale(s, s)
  const length = Math.min(reduced ? 12 : low ? 20 : 34, (Math.hypot(dx, dy) * t) / s)
  if (length > 4) {
    for (let j = 0; j < 3; j++) {
      c.globalAlpha = 0.78 - 0.19 * j
      path(
        c,
        [-2, -3, (-length * (j + 1)) / 3, 0, -2, 3],
        j === 0 ? ivory : hue,
        back ? violet : '#9b5713',
        1.6,
      )
    }
  }
  c.globalAlpha = 1
  const shape = points[key]
  if (shape) path(c, shape, hue, ink, 3.5)
  else {
    const r = key === 'FOOT' ? 5.2 : 7.3
    oval(c, 0, 0, r + 2, r + 2, ink)
    oval(c, 0, 0, r, r, hue)
  }
  if (back) {
    oval(c, -2, 0, 3.9, 3.9, violet)
    oval(c, 0, 0, 2.1, 2.1, mist)
    if (key === 'SCOUT') oval(c, -11, 0, 2.8, 2.8, mist)
  } else if (key === 'BREAKER') {
    path(c, [-3, -5, 6, 0, -3, 5, 0, 0], ivory, '#fffbc8', 1)
  } else {
    oval(c, 0, 0, key === 'MORTAR' ? 3.8 : 4.5, key === 'ARMOR' ? 3.7 : 2.2, ivory)
  }
  c.restore()
}
/** Directional contact motif and secondary feedback only use the signed
 * receipt. A harmless expiration has a hollow, dissolving end. */
export function contact(
  c: Pen,
  e: CombatEvent,
  at: Point,
  age: number,
  scale: number,
  reduced: boolean,
  first: boolean,
  from: Point,
) {
  const k = Math.max(0.65, scale),
    t = Math.min(1, age / 2)
  const back = enemySignal(e.visual),
    hue = back ? coral : amber
  c.save()
  c.translate(at.x, at.y)
  c.scale(k, k)
  if (e.outcome === 'EXPIRED') {
    c.globalAlpha = (1 - t) * 0.7
    c.setLineDash([3, 4])
    ring(c, 7 + 4 * t, '#ede1c2', 1.9)
  } else if (e.pool === 'armor') {
    for (const sign of [-1, 1]) {
      c.save()
      c.scale(sign, 1)
      c.translate(reduced ? 0 : 5 * t, 0)
      path(c, [2, -9, 11, -6, 10, 6, 2, 12, 5, 1], '#a7e8ed', ink, 2)
      c.restore()
    }
  } else if (e.after > e.before) {
    const u = Math.min(age / 5, 1)
    ring(c, 14 + (reduced ? 0 : 18 * u), e.pool === 'credits' ? amber : mint, 2)
    if (e.visual === 'MEDICAL' && !reduced) {
      c.translate(((from.x - at.x) * (1 - u)) / k, ((from.y - at.y) * (1 - u)) / k - 48 * u * (1 - u))
      oval(c, 0, 0, 10, 10, ink)
      c.fillStyle = mint
      c.fillRect(-6, -2, 12, 4)
      c.fillRect(-2, -6, 4, 12)
    } else if (e.pool === 'baseHp' && !reduced) {
      for (let j = -1; j < 2; j++) {
        c.save()
        c.translate(32 * j, 21 * Math.cos(j + u * 4))
        spark(c, mint, 7)
        c.restore()
      }
    }
  } else if (e.before > e.after) {
    if (e.visual === 'MORTAR' && first) ring(c, 15 + (reduced ? 0 : 13 * t), ivory, 3)
    const heavy = e.visual === 'TRACK' || e.visual === 'ARMOR'
    if (heavy && !reduced)
      for (let j = 0; j < 4; j++)
        oval(c, (12 + t * 16) * Math.sin(j * 4), 10 + t * 4, 4 + j, 3 + j, '#d0aa7aa1')
    spark(c, hue, (heavy ? 18 : 13) * (reduced ? 1 : 1 - 0.45 * t))
  }
  c.restore()
}
