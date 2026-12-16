import type { CombatEvent } from '../../../game-rules/src/defense'
import type { Point } from '../../../game-rules/src/defense-maps'
import type { Role, State } from './atlas'
import type { Pen } from './terrain'
import { oval } from './terrain'

export type Rect = Point & { w: number; h: number }
export type Actor = Point & {
  id: string
  token: number
  site: number
  role: Role
  hp: number
  maxHp: number
  pose: State
  anchor: Point
  bounds: Rect
  shadow?: Point
  bar?: Point
  level: number
  direction: number
  ms: number
  width: number
  selected: boolean
  armor: number
  last: number
  lost: number
  recent: boolean
  exit: number
  stamina: number
  chain: number
}
export type Label = Point & {
  recipient: string
  text: string
  ids: string[]
  pool: CombatEvent['pool']
  delta: number
  age: number
}
const pine = '#0a221e',
  ivory = '#fff6cb',
  mint = '#65f3ce',
  orange = '#ff8b69'
function intersect(box: Rect, other: Rect) {
  return (
    other.x + other.w >= box.x &&
    box.x + box.w >= other.x &&
    other.y + other.h >= box.y &&
    box.y + box.h >= other.y
  )
}
function words(c: Pen, x: number, y: number, text: string, color: string) {
  c.fillStyle = color
  c.strokeStyle = pine
  c.lineWidth = 3.5
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.strokeText(text, x, y)
  c.fillText(text, x, y)
}
function within(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v))
}
/** Label rows are reserved by priority. Store offsets by actor, never by
 * array ordinal. A neighbour advancing cannot inherit another unit's text. */
export class HealthLayer {
  private reserved: Rect[] = []
  private slots = new Map<string, number>()
  private width = 0
  private height = 0
  private fort?: Rect
  reset() {
    this.reserved.length = 0
    this.slots.clear()
  }
  prepare(w: number, h: number, actors: Actor[], fort?: Rect) {
    this.width = w
    this.height = h
    this.reserved.length = 0
    this.fort = fort
    if (fort) this.reserved.push(fort)
    for (const actor of actors) this.reserved.push(actor.bounds)
    if (this.slots.size > 240) this.slots.clear()
  }
  private reserve(
    id: string,
    x: number,
    y: number,
    w: number,
    h: number,
    above: boolean,
    allowShift = false,
  ) {
    const box = { x: within(x - w / 2, 2, this.width - w - 2), y, w, h }
    const last = this.slots.get(id) ?? 0
    const offsets = above ? [0, last, -1, -2, -3, -4] : [0, last, -1, 1, -2, 2, -3, 3, -4, 4]
    let best = 0,
      chosen = 0,
      weight = Infinity
    for (const n of offsets) {
      box.y = within(y + n * (h + 1), 2, this.height - h - 2)
      let score = Math.abs(n) * 1.8 + (n === last ? 0 : 2.4)
      for (const other of this.reserved)
        if (intersect(box, other)) score += other === this.fort ? 90 : 12
      if (score < weight) {
        best = box.y
        chosen = n
        weight = score
      }
      if (!score) break
    }
    box.y = best
    // Stack near the recipient first, including at the screen edge where
    // vertical clamping can collapse several numbers onto a single row.
    if (allowShift && weight >= 12) {
      const left = box.x
      let bestX = left
      let distance = Infinity
      // Search above and below. At each height try the nearest free gap
      // beside overlapping objects before moving further from the actor.
      const row = { ...box }
      for (const n of [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6, 7]) {
        row.y = within(y + n * (h + 1), 2, this.height - h - 2)
        const dy = Math.abs(row.y - y)
        if (dy >= distance) continue
        for (const sign of [-1, 1]) {
          row.x = left
          while (row.x >= 2 && row.x + w <= this.width - 2) {
            const cost = dy + 1.25 * Math.abs(row.x - left)
            if (cost >= distance) break
            const next = this.reserved.find((other) => intersect(row, other))
            if (!next) {
              distance = cost
              bestX = row.x
              best = row.y
              chosen = n
              break
            }
            row.x = sign < 0 ? next.x - w - 1 : next.x + next.w + 1
          }
        }
      }
      box.x = bestX
      box.y = best
    }
    this.slots.set(id, chosen)
    this.reserved.push(box)
    return { x: box.x + w / 2, y: box.y + h / 2 }
  }
  drawBar(c: Pen, a: Actor, k: number, mode: 'always' | 'combat' | 'minimal') {
    const ally = a.site >= 0
    const zone = a.bounds
    const show =
      mode === 'always' ||
      a.selected ||
      a.last < 22 ||
      a.hp <= a.maxHp * 0.3 ||
      (mode === 'combat' && a.recent)
    if (
      !show ||
      zone.x + zone.w < 0 ||
      zone.y + zone.h < 0 ||
      zone.x > this.width ||
      zone.y > this.height
    )
      return false
    const w = Math.max(26, (ally ? 55 : 48) * k),
      h = Math.max(5, 7 * k)
    const y = a.y - a.width * (a.role === 'AIR' ? 0.46 : 0.4)
    const topY = Math.min(y, zone.y) - h - 3
    const below =
      ally && this.fort && intersect(this.fort, { x: a.x - w / 2 - 4, y: topY, w: w + 8, h: h + 3 })
    // At the tight city bend the base gauge sits directly above site 8.
    // Put this squad's gauge just below its rank, keeping a separate slot.
    const at = this.reserve('bar' + a.id, a.x, below ? a.y + a.width * 0.44 : topY, w + 8, h + 3, !below)
    a.bar = at
    const x = at.x - w / 2,
      top = at.y - h / 2
    c.fillStyle = pine
    c.fillRect(x - 2, top - 2, w + 4, h + 4)
    c.fillStyle = '#532e25'
    c.fillRect(x, top, w, h)
    if (a.lost > 0) {
      c.fillStyle = ivory
      c.fillRect(x, top, w * Math.min(1, (a.hp + a.lost) / a.maxHp), h)
    }
    c.fillStyle = ally ? mint : orange
    c.fillRect(x, top, Math.max(a.hp === 0 ? 0 : 1, (w * a.hp) / a.maxHp), h)
    if (ally) {
      c.fillStyle = ivory
      c.fillRect(x - 1, top - 1, 2, h + 2)
      if (a.chain) for (let j = 0; j < a.chain; j++) c.fillRect(x + j * 6, top + h + 3, 4, 2)
    } else {
      oval(c, x + w + 1, at.y, 3.9, 3.9, pine)
      oval(c, x + w + 1, at.y, 2.4, 2.4, a.armor ? '#acecec' : orange)
    }
    return true
  }
  // Reserve every visible gauge before placing text. Otherwise a later actor
  // can paint its gauge through a disabled neighbour's status on narrow maps.
  drawInactive(c: Pen, actors: Actor[]) {
    for (const a of actors) {
      if (a.site < 0 || a.hp || !a.bar) continue
      c.font = '700 11px "Be Vietnam Pro",sans-serif'
      const text = 'Tạm ngưng'
      const width = Math.max(66, Math.ceil(c.measureText(text).width) + 5)
      const pos = this.reserve('down' + a.id, a.x, a.y + a.width * 0.28, width, 16, false, true)
      words(c, pos.x, pos.y, text, '#fff2c7')
    }
  }
  drawLabel(c: Pen, d: Label, a: Actor | undefined, scale: number, reduced: boolean, settled = false) {
    const phone = scale < 0.55
    const gain = d.delta > 0,
      armor = d.pool === 'armor'
    const color = armor
      ? '#a8ebff'
      : d.pool === 'credits'
        ? ivory
        : gain
          ? mint
          : d.pool === 'unitHp'
            ? '#ffb6ca'
            : ivory
    const size = phone ? 11 : Math.min(20, Math.max(13, Math.round(16 * scale)))
    const symbol = armor
      ? 'giáp'
      : d.pool === 'stamina'
        ? 'TL'
        : d.pool === 'credits'
          ? 'QP'
          : d.pool === 'baseHp'
            ? 'HP cứ điểm'
            : 'HP'
    d.text = (gain ? '+' : '−') + Math.abs(d.delta) + ' ' + symbol
    c.font = '800 ' + size + 'px "Be Vietnam Pro",sans-serif'
    const w = (c.measureText(d.text)?.width || d.text.length * size * 0.6) + 7
    const x = a?.x ?? d.x
    if (x < 0 || x > this.width || d.y < 0 || d.y > this.height) return
    const y = a?.bar?.y ?? d.y - 28 * scale
    const key = d.recipient + ':' + d.pool + ':' + gain
    const pos = this.reserve(
      key,
      x,
      a?.bar && a.bar.y > a.y
        ? y + 8 + (reduced ? 0 : Math.min(12, d.age * 2))
        : y - size - 12 - (reduced ? 0 : Math.min(12, d.age * 2)),
      w,
      size + 4,
      a?.role === 'AIR',
      phone || (settled && gain),
    )
    d.x = pos.x
    d.y = pos.y
    words(c, d.x, d.y, d.text, color)
  }
}
