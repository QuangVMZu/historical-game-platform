import { flag, person, prop, profiles, type Quality } from './visual'
import { campaignAtlas } from '../../contracts/src/atlas'
import type { Kind, State, Station } from '../../game-rules/src/simulation'
import { duration, inRange } from '../../game-rules/src/simulation'
export const artFiles = {
  depots: campaignAtlas.units.path,
  transport: campaignAtlas.vehicle.path,
  crew: campaignAtlas.crew.path,
  scenery: campaignAtlas.scenery.path,
  banner: campaignAtlas.banner.path,
  carrier: campaignAtlas.carrier.path,
}
export type Art = {
  depots: CanvasImageSource
  transport: CanvasImageSource
  crew?: CanvasImageSource
  scenery?: CanvasImageSource
  banner?: CanvasImageSource
  carrier?: CanvasImageSource
}
type Pen = CanvasRenderingContext2D
const column: Record<Kind, number> = { LOGISTICS: 0, PROTECTION: 1, RECOVERY: 2 }
function ellipse(c: Pen, x: number, y: number, w: number, h: number, color: string) {
  c.beginPath()
  c.ellipse(x, y, w, h, 0, 0, Math.PI * 2)
  c.fillStyle = color
  c.fill()
}
function worker(c: Pen, x: number, y: number, phase: number, carrying: boolean) {
  const stride = Math.sin(phase)
  c.save()
  c.translate(x, y)
  ellipse(c, 2, 4, 11, 7, '#19190985')
  for (const side of [-1, 1]) {
    const shift = side * stride * 3
    ellipse(c, side * 4, 3 + shift, 3, 5, '#241e15')
    ellipse(c, side * 7, -2 - shift, 3.2, 6, '#3d502d')
    ellipse(c, side * 7, 2 - shift, 2.8, 2.8, '#edac6d')
  }
  ellipse(c, 0, -3, 7, 8, '#556535')
  ellipse(c, 0, -6, 6, 6, '#ad7245')
  ellipse(c, 0, -9, 9, 7.5, '#342818')
  ellipse(c, 0, -10, 8, 6, '#a4a659')
  ellipse(c, 1, -10, 6, 5, '#606731')
  ellipse(c, -1, -12, 4, 2, '#868e45')
  if (carrying) {
    c.fillStyle = '#533117'
    c.fillRect(-7, 0, 14, 10)
    c.fillStyle = '#db9542'
    c.fillRect(-6, 1, 12, 8)
    c.fillStyle = '#fcd683'
    c.fillRect(-2, 1, 3, 8)
  }
  c.restore()
}
export function stationSprite(
  c: Pen,
  img: CanvasImageSource,
  s: State,
  slot: number,
  unit: Station,
  tick: number,
  art?: Art,
  q: Quality = 'medium',
  ambient = tick,
) {
  const [x, y] = s.map.slots[slot]
  const active = s.phase === 'RUNNING' && unit.hp && inRange(s, slot, unit.kind)
  const phase = active ? tick * 0.72 : 0
  c.save()
  c.translate(x, y)
  if (!unit.hp) c.filter = 'grayscale(1) brightness(.72)'
  const role = column[unit.kind]
  if (profiles[q].shadow) ellipse(c, 5, 14, 39, 22, q === 'high' ? '#1c18049e' : '#29210e5c')
  c.drawImage(img, column[unit.kind] * 256, 0, 256, 256, -45, -46, 90, 90)
  if (art?.crew && art.scenery && art.banner) {
    if (unit.level >= 2) prop(c, art.scenery, role, -24, 14, 43)
    if (unit.level >= 3) {
      prop(c, art.scenery, role === 0 ? 7 : role === 1 ? 5 : 3, -22, -16, 46)
      flag(c, art.banner, -30, -25, ambient, 29)
    }
    if (unit.hp) {
      const stride = phase * 0.21
      person(
        c,
        art.crew,
        role,
        21 + Math.sin(stride) * 10,
        16 + Math.cos(stride) * 7,
        phase * 1.4,
        -Math.PI / 2 - stride,
        36,
      )
      if (unit.level > 1)
        person(c, art.crew, role, -12, 24 + Math.sin(phase / 5) * 4, phase * 1.25, 0.36, 30)
    } else {
      prop(c, art.scenery, 2, 0, 7, 48)
    }
  } else if (unit.hp) {
    worker(
      c,
      19 + Math.sin(phase / 6) * 8,
      15 + Math.cos(phase / 6) * 4,
      phase,
      unit.kind === 'LOGISTICS',
    )
    if (unit.level > 1) worker(c, -27, 21 + Math.sin(phase / 4) * 5, phase + 1, false)
    if (unit.level > 2) c.drawImage(img, 26, 158, 90, 70, -44, 0, 31, 24)
  }
  c.restore()
  if (active) {
    const period = duration(s) / 4,
      age = (s.step % period) + (tick - s.tick)
    if (s.step >= period && age < 14) {
      c.save()
      c.globalAlpha = 1 - age / 14
      c.font = 'bold 18px sans-serif'
      const label =
        unit.kind === 'LOGISTICS' ? '+' + 3 * unit.level : unit.kind === 'RECOVERY' ? '✚' : '◇'
      c.strokeStyle = '#162a19'
      c.lineWidth = 4
      c.strokeText(label, x, y - 30 - age)
      c.fillStyle = '#fff7be'
      c.fillText(label, x, y - 30 - age)
      c.restore()
    }
  }
}
export function truck(
  c: Pen,
  img: CanvasImageSource,
  x: number,
  y: number,
  heading: number,
  tick: number,
  moving: boolean,
  q: Quality = 'medium',
  tracks = false,
) {
  c.save()
  c.translate(x, y)
  c.rotate(heading)
  if (profiles[q].shadow) ellipse(c, 4, 6, 35, 19, q === 'high' ? '#18140899' : '#24190255')
  if (moving)
    for (let i = 0; i < profiles[q].dust; i++) {
      const t = ((tick + i * 3) % 18) / 18
      ellipse(
        c,
        -26 - t * 19,
        (i % 2 ? 9 : -9) + Math.sin(i * 5) * t * 6,
        3 + t * 4,
        2 + t * 4,
        'rgba(255,218,152,' + (1 - t) * 0.55 + ')',
      )
    }
  if (tracks) {
    c.drawImage(img, -39, -24, 78, 48)
    c.fillStyle = '#efd4a185'
    for (let i = 0; i < 6; i++)
      for (const side of [-1, 1])
        c.fillRect(-29 + i * 10 - (moving ? (tick * 3) % 7 : 0), side * 17 - 2, 3, 4)
  } else c.drawImage(img, -34, -19, 68, 38)
  c.restore()
}
