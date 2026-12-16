import { vi, it, expect } from 'vitest'
import { initial, act, advance } from '../packages/game-rules/src/simulation'
import { paint, type View } from '../packages/game-engine/src/board'
import { mount } from '../packages/game-engine/src'
const draw = vi.fn()
const pen = new Proxy({}, { get: () => draw }) as CanvasRenderingContext2D
const callbacks: Record<string, (p?: object) => void> = {}
const cam = {
  setBounds: () => cam,
  setZoom: vi.fn(() => cam),
  zoom: 1,
  scrollX: 0,
  scrollY: 0,
  centerOn: vi.fn(),
  getWorldPoint: (x: number, y: number) => ({ x, y }),
}
const refresh = vi.fn(),
  destroy = vi.fn()
let scene: { update: (time: number) => void }
vi.mock('phaser', () => ({
  default: {
    Scene: class {
      load = { image: vi.fn() }
      add = { image: () => ({ setOrigin: vi.fn() }) }
      cameras = { main: cam }
      textures = {
        createCanvas: () => ({ context: pen, refresh }),
        get: () => ({ getSourceImage: () => ({}) }),
      }
      input = {
        on: (name: string, cb: () => void) => {
          callbacks[name] = cb
        },
      }
    },
    Scale: { FIT: 1, CENTER_BOTH: 2 },
    Game: class {
      canvas = { setAttribute: vi.fn() }
      destroy = destroy
      constructor(opts: {
        scene: new () => { create: () => void; preload: () => void; update: () => void }
      }) {
        const instance = new opts.scene()
        instance.preload()
        instance.create()
        scene = instance
      }
    },
  },
}))
it('paints prepared slots, disabled stations, moving challenges, completed path and protection', () => {
  let s = initial(9)
  s.stations[0] = { kind: 'LOGISTICS', level: 2, hp: 60, spent: 55 }
  s.stations[1] = { kind: 'PROTECTION', level: 1, hp: 0, spent: 45 }
  s = advance(act(s, { type: 'START_SEGMENT' }), 27)
  s.shield = 5
  const view = { state: s, selected: 1, zoom: 1, reduce: true }
  paint(pen, view, {} as HTMLImageElement, 0.5)
  expect(draw.mock.calls.some((c) => c[0] === '!')).toBe(true)
  expect(draw.mock.calls.some((c) => c[0] === '×')).toBe(true)
  s.round = 6
  paint(pen, view, {} as HTMLImageElement, 0)
  expect(draw.mock.calls.some((c) => c[0] === '★')).toBe(true)
})
it('scene adapter renders on changes, distinguishes drag and tap and destroys', () => {
  let v: View = { state: initial(8), zoom: 1, selected: 0, reduce: false }
  const choose = vi.fn()
  const close = mount({} as HTMLElement, () => v, choose)
  scene.update(0)
  scene.update(30)
  expect(refresh).toHaveBeenCalledTimes(1)
  v = { ...v, state: act(v.state, { type: 'START_SEGMENT' }) }
  scene.update(50)
  scene.update(80)
  expect(refresh).toHaveBeenCalledTimes(3)
  v = { ...v, selected: 1, zoom: 2, reduce: true }
  scene.update(120)
  scene.update(130)
  expect(cam.centerOn).toHaveBeenLastCalledWith(306, 300)
  callbacks.pointerdown()
  callbacks.pointermove({ isDown: false })
  callbacks.pointermove({
    isDown: true,
    getDistance: () => 8,
    prevPosition: { x: 0, y: 0 },
    x: 10,
    y: 15,
  })
  callbacks.pointerup({ x: 128, y: 360 })
  expect(cam.scrollX).toBe(-10)
  expect(choose).not.toHaveBeenCalled()
  callbacks.pointerdown()
  callbacks.pointerup({ x: 10, y: 20 })
  callbacks.pointerup({ x: 128, y: 360 })
  expect(choose).toHaveBeenCalledExactlyOnceWith(0)
  close()
  expect(destroy).toHaveBeenCalledWith(true)
})

it('renders each distinct atlas cell, animation frame and tier without modifying canonical state', () => {
  const art = { depots: {} as HTMLImageElement, transport: {} as HTMLImageElement }
  for (const [col, kind] of (['LOGISTICS', 'PROTECTION', 'RECOVERY'] as const).entries()) {
    for (const level of [1, 2, 3]) {
      let state = initial(180)
      state.stations[0] = { kind, level, hp: 60, spent: 100 }
      state = advance(act(state, { type: 'START_SEGMENT' }), 27)
      const before = structuredClone(state)
      draw.mockClear()
      for (const frac of [0, 0.17, 0.7, 0.96])
        paint(pen, { state, reduce: false, selected: 0, zoom: 1 }, art.depots, frac, art)
      expect(state).toEqual(before)
      expect(
        draw.mock.calls.some((a) => a[0] === art.depots && a[1] === col * 256 && a[3] === 256),
      ).toBe(true)
      expect(draw.mock.calls.some((a) => a[0] === art.transport && a[3] === 68)).toBe(true)
      expect(
        draw.mock.calls.some(
          (a) => a[0] === (kind === 'LOGISTICS' ? '+' + level * 3 : kind === 'PROTECTION' ? '◇' : '✚'),
        ),
      ).toBe(true)
      expect(advance(state, 100)).toEqual(advance(before, 100))
      state.stations[0]!.hp = 0
      draw.mockClear()
      paint(pen, { state, reduce: true, selected: 1, zoom: 2 }, art.depots, 0, art)
      expect(draw.mock.calls.some((a) => a[0] === '×')).toBe(true)
      state.round = 2
      paint(pen, { state, reduce: true, selected: 1, zoom: 2 }, art.depots, 0, art)
    }
  }
})

it('renders all layered assets, caps labels, clears effects and freezes the scene', async () => {
  const { Feedback } = await import('../packages/game-engine/src/visual')
  const { begin } = await import('../packages/game-rules/src/campaign')
  const im = {} as HTMLImageElement
  const art = { banner: im, scenery: im, crew: im, carrier: im, depots: im, transport: im }
  const buffer = new Feedback()
  for (const chapter of [0, 1, 2]) {
    const state = begin({ mode: 'practice', chapter, pace: 'short', difficulty: 'standard' }, 7)
    state.grace = 12
    const v: View = {
      state,
      selected: 3,
      zoom: 1,
      quality: chapter === 0 ? 'low' : chapter === 1 ? 'medium' : 'high',
      preview: 1,
      reduce: false,
    }
    state.stations[0] = { hp: 0, kind: 'LOGISTICS', spent: 95, level: 3 }
    state.stations[1] = { hp: 45, kind: 'PROTECTION', spent: 110, level: 3 }
    state.stations[2] = { hp: 48, kind: 'RECOVERY', spent: 125, level: 3 }
    const reference = structuredClone(state)
    paint(pen, v, im, 0, art, 8)
    expect(state).toEqual(reference)
    const next = advance(act(state, { type: 'START_SEGMENT' }), 20)
    paint(pen, { ...v, state: next }, im, 0.62, art, 10)
    paint(pen, { ...v, state: { ...state, phase: 'WON', round: 6 } }, im, 0, art)
    buffer.compare(initial(9), state, 12)
    buffer.compare(state, next, 18)
    const delta = structuredClone(next)
    delta.stations[0]!.hp = 60
    delta.stations[1]!.hp = 0
    next.stations[2]!.level = 2
    delta.supplies += 10
    delta.shield = 20
    delta.round = 1
    delta.hp -= 20
    buffer.compare(next, delta, 20)
    buffer.compare(delta, { ...delta, hp: 100 }, 22)
    buffer.compare(delta, { ...delta, lives: 1 }, 23)
    expect(buffer.visible(36)).toBe(true)
    draw.mockClear()
    buffer.draw(pen, 40)
    expect(draw.mock.calls.filter((args) => typeof args[0] === 'string').length).toBeLessThanOrEqual(24)
    expect(draw.mock.calls.some((args) => args[0] === 'Cứu nguy')).toBe(true)
    buffer.compare(next, { ...next, phase: 'PAUSED' }, 60)
    expect(buffer.visible(60)).toBe(false)
  }
})

it('maintains low-quality timing and prevents projected text outside the camera bounds', async () => {
  const { Feedback } = await import('../packages/game-engine/src/visual')
  let v: View = { state: initial(88), quality: 'low', zoom: 1, reduce: false, selected: 2 }
  const miss = vi.fn()
  const close = mount({} as HTMLElement, () => v, vi.fn(), miss)
  callbacks.pointerup({ x: 0, y: 0 })
  expect(miss).toHaveBeenCalledOnce()
  scene.update(0)
  v = { ...v, state: act(v.state, { type: 'START_SEGMENT' }) }
  scene.update(40)
  refresh.mockClear()
  for (let n = 1; n <= 60; n++) scene.update(40 + (n * 1000) / 60)
  expect(refresh.mock.calls.length).toBeGreaterThanOrEqual(29)
  expect(refresh.mock.calls.length).toBeLessThanOrEqual(31)
  const f = new Feedback()
  f.compare(v.state, { ...v.state, hp: 2 }, 0)
  draw.mockClear()
  f.draw(pen, 1, { x: 450, y: 240, bottom: 560, right: 930 })
  expect(draw).not.toHaveBeenCalled()
  close()
})
