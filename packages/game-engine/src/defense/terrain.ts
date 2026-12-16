import { maps, position, pathLengths, world, type Point } from '../../../game-rules/src/defense-maps'
export type Pen = CanvasRenderingContext2D
export const { width: W, height: H } = world
export const TAU = Math.PI * 2
export function oval(c: Pen, x: number, y: number, rx: number, ry: number, color: string) {
  c.beginPath()
  c.ellipse(x, y, rx, ry, 0, 0, TAU)
  c.fillStyle = color
  c.fill()
}
export function pathLine(c: Pen, route: Point[], color: string, width: number) {
  c.beginPath()
  c.moveTo(route[0].x, route[0].y)
  for (let i = 1; i < route.length; i++) c.lineTo(route[i].x, route[i].y)
  c.lineWidth = width
  c.strokeStyle = color
  c.stroke()
}

function bridge(c: Pen, x: number, y: number, city: boolean) {
  c.save()
  c.translate(x, y)
  if (city) c.rotate(Math.PI / 2)
  const span = city ? 312 : 170
  c.fillStyle = '#242219bb'
  c.fillRect(-span / 2 + 7, -25, span, 73)
  for (let i = -span / 2; i < span / 2; i += 10) {
    c.fillStyle = city ? '#605b4e' : '#582c1e'
    c.fillRect(i, -31, 11, 62)
    c.fillStyle = city ? '#af9370' : i % 4 ? '#ba7743' : '#d28a51'
    c.fillRect(i, -31, 8.7, 62)
    c.fillStyle = '#ffda92a0'
    c.fillRect(i, -30, 1.3, 56)
    c.fillStyle = '#50321bb0'
    c.fillRect(i + 4, -20, 1, 20 + Math.cos(i) * 12)
  }
  for (const side of [-1, 1]) {
    c.fillStyle = '#291a15'
    c.fillRect(-span / 2, side * 30 - 4, span, 10)
    c.fillStyle = city ? '#a44e31' : '#7d472d'
    c.fillRect(-span / 2, side * 30 - 3, span, 6)
    c.fillStyle = '#ffd282'
    c.fillRect(-span / 2, side * 30 - 4, span, 1.5)
    for (let i = 0; i <= 6; i++) {
      const x = span * (i / 6 - 0.5)
      oval(c, x, side * 30, 6, 8, '#422717')
      oval(c, x, side * 30 - 4, 5, 4, '#e5b15f')
      if (city && i < 6)
        pathLine(
          c,
          [
            { x, y: side * 30 },
            { x: x + span / 12, y: side * 37 },
            { x: x + span / 6, y: side * 30 },
          ],
          '#ac4f2f',
          5,
        )
    }
  }
  c.restore()
}

/** Folded canvas tents and wood boxes at the margin of the friendly camp. */
function camp(c: Pen, x: number, y: number) {
  c.save()
  c.translate(x, y)
  oval(c, 1, 5, 50, 17, '#1d1d1488')
  for (const [points, cloth] of [
    [
      [
        [-36, 9],
        [-18, -22],
        [0, 9],
      ],
      '#7e684b',
    ],
    [
      [
        [-28, 9],
        [-18, -9],
        [-8, 9],
      ],
      '#241b17',
    ],
    [
      [
        [-18, -22],
        [4, -30],
        [22, 1],
        [0, 9],
      ],
      '#c4ae79',
    ],
  ] as const) {
    c.beginPath()
    for (const [x, y] of points) c.lineTo(x, y)
    c.closePath()
    c.fillStyle = cloth
    c.fill()
    c.strokeStyle = '#40311c'
    c.lineWidth = 2.1
    c.stroke()
  }
  for (let k = 0; k < 3; k++) {
    const px = 8 + 15 * k,
      py = 15 - k * 3
    c.fillStyle = '#543f2d'
    c.fillRect(px, py - 15, 16, 16)
    c.fillStyle = '#bd8d57'
    c.fillRect(px + 1.6, py - 13.5, 12, 12)
    c.fillStyle = '#f2c486'
    c.fillRect(px + 1, py - 13.5, 12.5, 2)
    c.fillStyle = '#674329'
    c.fillRect(px + 6, py - 14, 2, 13)
  }
  c.restore()
}
/** Static paint pass. Use the same exact Chaikin centerlines and sample
 * distance used by the authoritative simulation for all surface details. */
export const tint = ['#16302126', '#1743453a', '#532c0d30']
export function terrain(c: Pen, campaign: number, ground: CanvasImageSource) {
  const routes = maps[campaign].paths,
    city = campaign === 1
  const h =
    (W * Number((ground as HTMLImageElement).height)) / Number((ground as HTMLImageElement).width)
  c.drawImage(ground, 0, (H - h) / 2, W, h)
  c.fillStyle = tint[campaign]
  c.fillRect(0, 0, W, H)
  c.lineJoin = 'round'
  c.lineCap = 'round'
  const colors: [number, string][] = city
    ? [
        [70, '#2b272842'],
        [58, '#291e1759'],
        [49, '#f1d7a1'],
        [43, '#695e50'],
        [36, '#887a64'],
      ]
    : [
        [78, '#37271730'],
        [66, '#754b1b60'],
        [57, '#57381873'],
        [53, '#9b5c2a'],
        [50, '#c68645'],
        [42, '#e0ac66'],
        [33, '#e6bb79'],
      ]
  for (const [width, color] of colors) for (const p of routes) pathLine(c, p, color, width)
  let seed = 347
  const rand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  routes.forEach((_, path) => {
    const length = pathLengths[campaign][path]
    for (let i = 2; i < length; i += 4) {
      const a = position(campaign, path, (i - 2) / length),
        b = position(campaign, path, (i + 2) / length)
      c.save()
      c.translate(a.x, a.y)
      c.rotate(Math.atan2(b.y - a.y, b.x - a.x))
      const side = rand() > 0.5 ? 1 : -1
      if (!city) {
        c.fillStyle = '#cb8e4757'
        for (const dy of [-11, 11]) c.fillRect(0, dy + rand(), 4.7, 3.4)
      } else if (i % 24 < 12) {
        c.fillStyle = '#ffe6acaa'
        c.fillRect(0, -1.2, 4.5, 2.4)
      }
      oval(
        c,
        0,
        (rand() - 0.5) * 38,
        rand() * 5 + 0.25,
        rand() * 1.8 + 0.3,
        rand() > 0.5 ? '#f9db935d' : '#73401440',
      )
      if (rand() > 0.38)
        oval(c, 0, (21 + rand() * 7) * side, 2 + rand() * 6, rand() * 2 + 1, '#67361654')
      if (rand() > 0.73) {
        const y = side * (26 + rand() * 8)
        oval(c, 0, y, 4, 3, '#493e25')
        oval(c, -1, y - 1, 3.7, 2.4, city ? '#bcb597' : '#8d803a')
        oval(c, -1, y - 2, 2, 1, '#ebd691')
      }
      c.restore()
    }
  })
  if (city) {
    bridge(c, 800, 420, true)
    bridge(c, 1188, 420, true)
  } else if (campaign === 0) bridge(c, 797, 454, false)
  const [x, y] = [
    [1514, 442],
    [1500, 348],
    [1518, 130],
  ][campaign]
  camp(c, x, y)
  // An unambiguous direction at every entry, without serial numbers on bends.
  for (const path of routes) {
    const a = path[0],
      b = path[1]
    c.save()
    c.translate(a.x, a.y)
    c.rotate(Math.atan2(b.y - a.y, b.x - a.x))
    for (let j = 0; j < 2; j++) {
      const x = j * 16 - 8
      const arrow = [
        { x: x - 5, y: -14 },
        { x: x + 5, y: 0 },
        { x: x - 5, y: 14 },
      ]
      pathLine(c, arrow, '#622e1b', 13)
      pathLine(c, arrow, '#ffd46d', 7)
    }
    c.restore()
  }
}
