import { weather, person, flag, type Quality } from './visual'
import { truck, stationSprite, type Art } from './sprites'
import type { State } from '../../game-rules/src/simulation'
import { duration, inRange, supports } from '../../game-rules/src/simulation'
export type View = {
  state: State
  selected: number
  zoom: number
  reduce: boolean
  quality?: Quality
  preview?: number
}
type Pen = CanvasRenderingContext2D
const cream = '#fff0bf',
  ink = '#14291e',
  gold = '#ffcd65'
export function paint(
  c: Pen,
  v: View,
  terrain: CanvasImageSource,
  frac: number,
  art?: Art,
  ambient = 0,
) {
  const { state: s, selected } = v,
    { path, slots } = s.map
  c.drawImage(terrain, 0, 0, 960, 640)
  c.lineCap = 'round'
  c.lineJoin = 'round'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  function line(points: number[][], color: string, width: number) {
    c.beginPath()
    c.moveTo(points[0][0], points[0][1])
    for (const [x, y] of points.slice(1)) c.lineTo(x, y)
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke()
  }
  function disk(x: number, y: number, r: number, color: string, border: string, width = 3) {
    c.beginPath()
    c.arc(x, y, r, 0, 2 * Math.PI)
    c.fillStyle = color
    c.fill()
    c.strokeStyle = border
    c.lineWidth = width
    c.stroke()
  }
  function text(t: string, x: number, y: number, size = 20, color = cream) {
    c.font = 'bold ' + size + 'px Georgia'
    c.fillStyle = color
    c.fillText(t, x, y)
  }
  const q = v.quality ?? 'medium'
  if (art?.scenery && art.banner) weather(c, s, ambient, q, art.scenery, art.banner)
  const city = s.map.id === 'city'
  line(path, '#30210c77', 43)
  line(path, city ? '#635d4f' : '#815328', 36)
  line(path, city ? '#a89e90' : '#c58c50', 32)
  line(path, city ? '#8b8173' : '#deb276', 26)
  c.setLineDash([3, 6, 1, 13])
  line(path, '#4b351636', 21)
  c.setLineDash([])
  if (city) {
    for (const side of [-1, 1]) {
      line(
        [
          [480 + side * 19, 244],
          [480 + side * 19, 388],
        ],
        '#3c443b',
        6,
      )
      for (let y = 244; y <= 388; y += 18) {
        line(
          [
            [480 + side * 19, y],
            [480 + side * 24, y - 10],
          ],
          '#ddc49a',
          5,
        )
      }
    }
  }
  // Timber footbridge at the stream.
  if (s.map.id === 'forest')
    for (let j = 0; j < 14; j++) {
      const x = 414 + 8 * j,
        y = x < 472 ? 228 + (x - 472) * 0.143 : 228 + (x - 472) * 1.32
      c.save()
      c.translate(x, y)
      c.rotate(x < 472 ? 0.14 : 0.92)
      c.fillStyle = '#59351d'
      c.fillRect(-6, -22, 14, 45)
      c.fillStyle = j % 2 ? '#b5753d' : '#c78a47'
      c.fillRect(-5, -20, x < 472 ? 7 : 11, 40)
      c.fillStyle = '#ffcb85'
      c.fillRect(-5, -19, 1, 38)
      c.restore()
    }
  const index = Math.min(s.round, (s.waves ?? 6) - 1),
    [a, b] = path[index],
    [u, w] = path[index + 1]
  c.setLineDash([8, 12])
  line(path, cream, 3)
  line([path[index], path[index + 1]], '#fff396', 7)
  c.setLineDash([])
  path.forEach(([x, y], i) => {
    disk(x, y, i === 6 ? 23 : 18, i <= s.round ? ink : '#744828', cream)
    text(i === 6 ? '★' : i === 0 ? 'A' : String(i), x, y, 20)
  })
  const [sx, sy] = slots[selected]
  const kind = s.stations[selected]?.kind ?? 'PROTECTION'
  disk(sx, sy, supports[kind].range * 80, '#f9da6717', '#f8e69199', 2)
  const order = slots.map((_, i) => i).sort((a, b) => slots[a][1] - slots[b][1])
  order.forEach((i) => {
    const [x, y] = slots[i]
    const station = s.stations[i]
    if (i === selected) disk(x, y, 42, '#fff4b62b', cream, 4)
    if (!station) disk(x, y, 33, '#0d221bdb', inRange(s, i, kind) ? gold : '#f1edcc', 3)
    if (station) {
      if (art) {
        stationSprite(c, art.depots, s, i, station, s.tick + (v.reduce ? 0 : frac), art, q, ambient)
        if (!station.hp) text('×', x, y, 28)
      } else {
        const color = { PROTECTION: '#b63429', LOGISTICS: '#b97d32', RECOVERY: '#247e73' }[station.kind]
        c.fillStyle = station.hp ? color : '#545454'
        c.fillRect(x - 17, y - 12, 34, 27)
        line(
          [
            [x - 20, y - 9],
            [x, y - 23],
            [x + 20, y - 9],
          ],
          cream,
          5,
        )
        text(
          station.hp ? { PROTECTION: 'B', LOGISTICS: 'H', RECOVERY: 'K' }[station.kind] : '×',
          x,
          y + 2,
          19,
        )
      }
      for (let j = 0; j < station.level; j++)
        disk(x + (j - (station.level - 1) / 2) * 9, y + 22, 3, gold, gold, 1)
      line(
        [
          [x - 21, y + 38],
          [x + 21, y + 38],
        ],
        ink,
        7,
      )
      if (station.hp)
        line(
          [
            [x - 21, y + 38],
            [x - 21 + (42 * station.hp) / 60, y + 38],
          ],
          '#a5eb98',
          4,
        )
    } else {
      line(
        [
          [x - 10, y],
          [x + 10, y],
        ],
        cream,
        4,
      )
      line(
        [
          [x, y - 10],
          [x, y + 10],
        ],
        cream,
        4,
      )
    }
    if (!station && selected === i && v.preview !== undefined && art) {
      c.save()
      c.globalAlpha = 0.72
      c.drawImage(art.depots, v.preview * 256, 0, 256, 256, x - 42, y - 42, 84, 84)
      c.restore()
    }
    disk(x + 24, y - 24, 13, i === selected ? '#a62c2b' : ink, cream, 2)
    text(String(i + 1), x + 24, y - 23, 17)
  })
  const t = s.round === (s.waves ?? 6) ? 1 : Math.min(1, (s.step + (v.reduce ? 0 : frac)) / duration(s))
  const x = a + (u - a) * t,
    y = b + (w - b) * t
  if (s.phase === 'RUNNING') {
    for (let k = 1; k <= 4; k++) {
      const distance = k / 4
      if (distance <= t) continue
      const px = a + (u - a) * distance,
        py = b + (w - b) * distance
      disk(px, py, 12, '#a03220', cream, 2)
      text(s.map.id === 'city' ? '☁' : s.map.id === 'delta' ? '◆' : '!', px, py + 1, 18)
    }
  }
  if (art) {
    const prev = path[Math.max(index - 1, 0)]
    const direction = Math.atan2(w - b, u - a),
      prior = index ? Math.atan2(b - prev[1], a - prev[0]) : direction
    const turn = Math.atan2(Math.sin(direction - prior), Math.cos(direction - prior))
    const tracked = !!art.carrier && s.map.id === 'delta'
    if (art.crew && s.grace > 0) person(c, art.crew, 3, x + 38, y - 21, ambient, 0, 40)
    if (s.phase === 'WON' && art.banner) flag(c, art.banner, x - 30, y - 20, 0, 50)
    truck(
      c,
      tracked ? art.carrier! : art.transport,
      x,
      y,
      prior + turn * Math.min(1, (s.step + frac) / 7),
      s.tick + frac,
      !v.reduce && s.phase === 'RUNNING',
      q,
      tracked,
    )
  } else {
    // A sealed supply parcel, with a dark contact shadow and brass straps.
    disk(x, y + 3, 23, '#22180f66', '#22180f66')
    disk(x, y, 21, '#673618', gold, 3)
    c.fillStyle = '#d4964b'
    c.fillRect(x - 13, y - 10, 26, 20)
    line(
      [
        [x - 13, y - 5],
        [x + 13, y - 5],
      ],
      '#583417',
      3,
    )
    for (const dx of [-7, 7])
      line(
        [
          [x + dx, y - 10],
          [x + dx, y + 10],
        ],
        cream,
        3,
      )
  }
  if (s.shield) disk(x, y, 27, '#88caff33', '#b1edff', 3)
}
