import type { Point } from '../../../game-rules/src/defense-maps'
import { H, W, type Pen } from './terrain'

export class BoardCamera {
  x = 0
  y = 0
  zoom = 1
  turn = false
  scale = 1
  w = 0
  h = 0
  hover = -1
  opponent = -1
  version = 0
  private reset = -1
  private safe = 0
  place(w: number, h: number, zoom: number, reset: number, focus?: Point) {
    if (this.w === w && this.h === h && this.zoom === zoom && this.reset === reset) return
    this.w = w
    this.h = h
    this.turn = h > w * 1.18
    this.safe = zoom === 1 ? Math.min(h * 0.16, this.turn ? 56 : h < 445 ? 38 : 0) : 0
    this.scale = Math.min(w / (this.turn ? H : W), (h - this.safe) / (this.turn ? W : H)) * zoom
    const focusNew = zoom !== this.zoom && zoom > 1 && focus
    this.zoom = zoom
    this.reset = reset
    this.x = 0
    this.y = 0
    if (focusNew) {
      const pos = this.project(focusNew)
      this.x = w / 2 - pos.x
      this.y = h / 2 - pos.y
    }
    this.move(0, 0)
  }
  move(dx: number, dy: number) {
    const clamp = (n: number, room: number) =>
      Math.sign(n) * Math.min(Math.abs(n), Math.max(0, room / 2))
    this.x = clamp(this.x + dx, this.scale * (this.turn ? H : W) - this.w)
    this.y = clamp(this.y + dy, this.scale * (this.turn ? W : H) - this.h)
    this.version++
  }
  project(p: Point) {
    const x = p.x - W / 2,
      y = p.y - H / 2
    return {
      x: this.w / 2 + this.x + (this.turn ? y : x) * this.scale,
      y: this.h / 2 - this.safe * 0.29 + this.y + (this.turn ? -x : y) * this.scale,
    }
  }
  private backdrop?: HTMLCanvasElement
  private shot = ''
  background(c: Pen, land: HTMLCanvasElement, ground: CanvasImageSource, tint: string) {
    const key = [this.w, this.h, this.x, this.y, this.scale, this.safe].join('/')
    if (!this.backdrop) this.backdrop = document.createElement('canvas')
    if (key !== this.shot) {
      this.shot = key
      this.backdrop.width = this.w
      this.backdrop.height = this.h
      this.compose(this.backdrop.getContext('2d', { alpha: false })!, land, ground, tint)
    }
    c.drawImage(this.backdrop, 0, 0, this.w, this.h)
  }
  release() {
    if (this.backdrop) this.backdrop.width = this.backdrop.height = 0
    this.backdrop = undefined
    this.shot = ''
  }
  private compose(c: Pen, land: HTMLCanvasElement, ground: CanvasImageSource, tint: string) {
    c.save()
    c.translate(this.w / 2 + this.x, this.h / 2 - this.safe * 0.29 + this.y)
    if (this.turn) c.rotate(-Math.PI / 2)
    c.scale(this.scale, this.scale)
    c.translate(-W / 2, -H / 2)
    // Extend the original painting beyond the world. Draw its remaining
    // top and bottom margins before reflecting only unused outer terrain.
    // No road, site, actor or interface is repeated in an extension.
    const extX = Math.ceil((this.turn ? this.h + this.safe : this.w) / this.scale / 2 - W / 2)
    const extY = Math.ceil((this.turn ? this.w : this.h + this.safe) / this.scale / 2 - H / 2)
    const h =
      (W * Number((ground as HTMLImageElement).height)) / Number((ground as HTMLImageElement).width)
    if (extX > 0 || extY > 0) {
      const cols = extX > 0 ? 1 : 0,
        rows = extY > (h - H) / 2 ? 1 : 0
      for (let j = -rows; j <= rows; j++) {
        for (let i = -cols; i <= cols; i++) {
          c.save()
          c.translate((i + 0.5) * W, j * h + H / 2)
          c.scale(i ? -1 : 1, j ? -1 : 1)
          c.drawImage(ground, -W / 2, -h / 2, W, h)
          c.restore()
        }
      }
      c.fillStyle = tint
      c.fillRect(-W, -H, 3 * W, 3 * H)
      // Attenuate reflected landscape beyond the authored map.
      for (const [x, y, dx, dy] of [
        [0, 0, -180, 0],
        [W, 0, 180, 0],
        [0, 0, 0, -195],
        [0, H, 0, 195],
      ]) {
        const shade = c.createLinearGradient(x, y, x + dx, y + dy)
        shade.addColorStop(0, '#10251e00')
        shade.addColorStop(1, '#10251e78')
        c.fillStyle = shade
        c.fillRect(-W, -H, 3 * W, 3 * H)
      }
    }
    c.drawImage(land, 0, 0)
    c.restore()
  }
}
export function controls(
  el: HTMLCanvasElement,
  camera: BoardCamera,
  sites: Point[],
  pick: (n: number) => void,
  enemyAt?: (point: Point) => number,
  pickEnemy?: (id: number) => void,
) {
  const ac = new AbortController(),
    options = { signal: ac.signal }
  let origin: Point | null = null,
    last: Point | null = null,
    drag = false
  const target = (e: PointerEvent) => {
    const rect = el.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  function hit(p: Point) {
    let best = Math.max(22, 48 * camera.scale),
      index = -1
    for (let i = 0; i < sites.length; i++) {
      const site = camera.project(sites[i])
      const d = Math.hypot(p.x - site.x, p.y - site.y)
      if (d <= best) {
        index = i
        best = d
      }
    }
    return index
  }
  el.addEventListener(
    'pointerdown',
    (e) => {
      if (!e.isPrimary || e.button !== 0) return
      el.setPointerCapture(e.pointerId)
      drag = false
      last = origin = target(e)
    },
    options,
  )
  el.addEventListener(
    'pointermove',
    (e) => {
      if (!e.isPrimary) return
      const pos = target(e)
      if (origin && last) {
        if (Math.hypot(pos.x - origin.x, pos.y - origin.y) > 6) drag = true
        if (drag) camera.move(pos.x - last.x, pos.y - last.y)
        last = pos
      }
      const enemy = drag ? -1 : (enemyAt?.(pos) ?? -1)
      const at = drag || enemy !== -1 ? -1 : hit(pos)
      if (camera.hover !== at || camera.opponent !== enemy) {
        camera.opponent = enemy
        camera.hover = at
        camera.version++
      }
      el.style.cursor =
        at !== -1 || enemy !== -1
          ? 'pointer'
          : camera.zoom > 1
            ? drag
              ? 'grabbing'
              : 'grab'
            : 'default'
    },
    options,
  )
  el.addEventListener(
    'pointerup',
    (e) => {
      if (!e.isPrimary || !origin) return
      const pos = target(e),
        index = hit(pos)
      if (!drag && Math.hypot(pos.x - origin.x, pos.y - origin.y) <= 6) {
        const enemy = enemyAt?.(pos) ?? -1
        if (enemy >= 0) pickEnemy?.(enemy)
        else if (index >= 0) pick(index)
      }
      origin = null
      drag = false
    },
    options,
  )
  el.addEventListener(
    'pointerleave',
    () => {
      camera.hover = -1
      camera.opponent = -1
      camera.version++
    },
    options,
  )
  el.addEventListener(
    'pointercancel',
    () => {
      origin = null
      drag = false
    },
    options,
  )
  return () => ac.abort()
}
