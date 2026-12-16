import type { State } from '../../game-rules/src/simulation'
export const profiles = {
  low: { rate: 30, dust: 2, leaves: 4, shadow: 0 },
  medium: { rate: 60, dust: 6, leaves: 12, shadow: 1 },
  high: { rate: 60, dust: 10, leaves: 24, shadow: 2 },
}
export type Quality = keyof typeof profiles
export const texture = (path: string, tier: Quality) => path.replace(/\.png$/, '-' + tier + '.webp')
export function quality(): Quality {
  const q = localStorage.getItem('ht-quality')
  return q === 'high' || q === 'low' ? q : 'medium'
}
type Pen = CanvasRenderingContext2D
export function prop(c: Pen, image: CanvasImageSource, n: number, x: number, y: number, size: number) {
  c.drawImage(
    image,
    (n % 4) * 160,
    Math.floor(n / 4) * 160,
    160,
    160,
    x - size / 2,
    y - size / 2,
    size,
    size,
  )
}
export function flag(c: Pen, image: CanvasImageSource, x: number, y: number, t: number, size = 30) {
  c.drawImage(image, (Math.floor(t) % 8) * 80, 0, 80, 80, x, y - size, size, size)
}
export function person(
  c: Pen,
  image: CanvasImageSource,
  job: number,
  x: number,
  y: number,
  t: number,
  angle: number,
  size = 32,
) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.drawImage(image, (Math.floor(t) % 8) * 96, job * 96, 96, 96, -size / 2, -size / 2, size, size)
  c.restore()
}
export function weather(
  c: Pen,
  s: State,
  t: number,
  q: Quality,
  scenery: CanvasImageSource,
  banner: CanvasImageSource,
) {
  const city = s.map.id === 'city',
    delta = s.map.id === 'delta'
  const level = profiles[q]
  c.save()
  // Small eddies follow the water, independent of vehicle movement.
  for (let i = 0; i < level.leaves * 2; i++) {
    const step = (i * 91 + t * 1.4) % 640
    const x = city
      ? step * 1.5
      : delta
        ? 654 + step * 0.39
        : 463 + 15 * Math.sin(step / 59) + Math.cos(i) * 13
    const y = city ? 305 + Math.sin(i * 4) * 29 : delta ? 572 - step * 0.38 + Math.sin(i) * 5 : step
    c.globalAlpha = 0.16 + 0.14 * Math.cos(i + t / 5)
    c.strokeStyle = '#f8fff0'
    c.lineWidth = 1.8
    c.beginPath()
    c.moveTo(x - 6, y)
    c.quadraticCurveTo(x, y - 3, x + 6, y)
    c.stroke()
  }
  c.globalAlpha = 1
  // Depth ordered palm crowns at the margin, and a small command post.
  if (!city)
    for (const [x, y] of delta
      ? [
          [76, 81],
          [108, 88],
          [86, 108],
          [865, 557],
          [923, 577],
        ]
      : [
          [41, 44],
          [890, 500],
          [849, 545],
          [927, 583],
          [69, 592],
        ]) {
      c.save()
      c.translate(x, y)
      c.rotate(Math.sin(t * 0.13 + x) * 0.055 + x)
      prop(c, scenery, 6, 0, 0, 76 + (x % 32))
      c.restore()
    }
  if (city) {
    prop(c, scenery, 4, 126, 437, 82)
    prop(c, scenery, 5, 838, 211, 84)
    prop(c, scenery, 1, 840, 240, 52)
  } else {
    prop(c, scenery, 4, delta ? 112 : 335, delta ? 119 : 536, 74)
    prop(c, scenery, 0, delta ? 65 : 295, delta ? 131 : 552, 52)
  }
  const [bx, by] = city ? [831, 558] : delta ? [777, 92] : [841, 94]
  prop(c, scenery, 7, bx, by, 80)
  flag(c, banner, bx + 17, by - 21, t)
  prop(c, scenery, 3, city ? 66 : delta ? 433 : 121, city ? 498 : 520, 64)
  for (let i = 0; i < level.leaves; i++) {
    const x = (i * 181 + t * (city ? 1.6 : 0.83)) % 960
    const y = (i * 257 + t * (city ? 3 : 0.55) + 10 * Math.sin(t / 5 + i) + 32) % 640
    c.fillStyle = city ? '#ffeeda8c' : '#fce2848c'
    c.beginPath()
    c.ellipse(x, y, city ? 1 : 3, city ? 6 : 1.5, t * 0.09 + i, 0, Math.PI * 2)
    c.fill()
  }
  if (q === 'high') {
    c.fillStyle = '#fff2af0c'
    for (let i = 0; i < 3; i++) {
      c.beginPath()
      const x = i * 390 + Math.cos(t / 40) * 36
      c.moveTo(x, 0)
      c.lineTo(x + 116, 0)
      c.lineTo(x - 300, 640)
      c.lineTo(x - 346, 640)
      c.fill()
    }
  }
  c.restore()
}
type Popup = { text: string; x: number; y: number; at: number; color: string }
// A circular buffer, strictly view-local. No tick is advanced here.
export class Feedback {
  private labels: Popup[] = Array.from({ length: 12 }, () => ({
    text: '',
    at: -2000,
    x: 0,
    y: 0,
    color: '',
  }))
  private cursor = 0
  private show(text: string, x: number, y: number, at: number, color = '#fff0ae') {
    const prior = this.labels.find((p) => p.x === x && p.y === y && at - p.at < 960)
    Object.assign(prior ?? this.labels[this.cursor++ % this.labels.length], { text, x, y, at, color })
  }
  compare(prev: State, s: State, time: number) {
    if (s.tick < prev.tick || s.phase === 'PAUSED' || prev.phase === 'PAUSED') {
      this.clear()
      return
    }
    s.stations.forEach((unit, i) => {
      const old = prev.stations[i],
        [x, y] = s.map.slots[i]
      if (!unit) return
      const title = !old
        ? 'Đã đặt'
        : unit.level > old.level
          ? 'Cấp ' + unit.level
          : !unit.hp && old.hp
            ? 'Tạm ngưng'
            : unit.hp > old.hp
              ? 'Đã sửa'
              : ''
      if (title) this.show(title, x, Math.max(75, y - 42), time)
    })
    const [x, y] = s.map.path[Math.min(s.round, 6)]
    const cx = Math.max(78, Math.min(884, x)),
      cy = Math.max(104, y - 26)
    if (s.lives < prev.lives) this.show('Cứu nguy', cx, cy, time, '#93ffe2')
    else if (s.hp !== prev.hp)
      this.show(
        (s.hp > prev.hp ? '+' : '') + (s.hp - prev.hp) + ' bền',
        cx,
        cy,
        time,
        s.hp > prev.hp ? '#adffd3' : '#ffc9a6',
      )
    if (s.shield !== prev.shield) this.show('Chắn ' + s.shield, cx, cy + 26, time, '#afebff')
    if (s.supplies > prev.supplies)
      this.show('+' + (s.supplies - prev.supplies) + ' hậu cần', cx, cy - 23, time)
    if (s.round > prev.round) this.show('Đến mốc ' + s.round, cx, cy + 50, time)
  }
  clear() {
    for (const item of this.labels) item.at = -2000
  }
  visible(time: number) {
    return this.labels.some((p) => time >= p.at && time - p.at <= 960)
  }
  draw(c: Pen, time: number, box?: { x: number; y: number; right: number; bottom: number }) {
    for (const l of this.labels) {
      const age = (time - l.at) / 960
      if (age < 0 || age > 1) continue
      if (box && (l.x < box.x + 67 || l.x > box.right - 67 || l.y < box.y + 44 || l.y > box.bottom - 15))
        continue
      c.save()
      c.globalAlpha = Math.min(1, 4 * (1 - age))
      c.translate(l.x, l.y - 29 * age)
      c.font = 'bold 19px sans-serif'
      c.lineWidth = 6
      c.strokeStyle = '#0c201d'
      c.fillStyle = l.color
      c.strokeText(l.text, 0, 0)
      c.fillText(l.text, 0, 0)
      c.restore()
    }
  }
}
