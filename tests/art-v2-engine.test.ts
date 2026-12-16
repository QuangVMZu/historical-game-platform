// @vitest-environment jsdom
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mount } from '../packages/game-engine/src/defense'
import { identify, loadAtlas, type Clip, type Sheet } from '../packages/game-engine/src/defense/atlas'
import { BoardCamera } from '../packages/game-engine/src/defense/camera'
import { terrain } from '../packages/game-engine/src/defense/terrain'
import { Stage, Pulses, type View } from '../packages/game-engine/src/defense/scene'
import { DefenseSound } from '../packages/game-engine/src/defense/sound'
import {
  initial as newBattle,
  kinds,
  legacySchedule as schedule,
  advance,
  begin,
  order,
  type Effect,
} from '../packages/game-rules/src/defense'
import { maps } from '../packages/game-rules/src/defense-maps'
const initial = (campaign: number) => newBattle(campaign, '2.0')
const read = (n: string) =>
  JSON.parse(readFileSync('apps/web/public/assets/manifests/' + n + '-manifest.json', 'utf8'))
const sheets: Sheet[] = read('asset'),
  clips: Clip[] = read('animation')
let entries: Sheet[], animations: Clip[]
const capture = vi.hoisted(() => ({
  emit: vi.fn(),
  resize: vi.fn(),
  end: vi.fn(),
  paint: vi.fn(),
  observer: vi.fn(),
  disconnect: vi.fn(),
}))
vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    Scale: {},
    Game: class {
      config = { postBoot: vi.fn() }
      step = vi.fn()
      scale = { resize: capture.resize }
      events = {
        once: (_: string, cb: () => void) => {
          capture.end.mockImplementation(cb)
        },
        on: vi.fn(),
        emit: capture.emit,
      }
      loop = { start: vi.fn() }
      destroy() {
        capture.end()
      }
      start() {}
      constructor(opts: {
        parent: HTMLElement
        canvas: HTMLCanvasElement
        scene: new () => { update: (time: number) => void }
      }) {
        opts.parent.append(opts.canvas)
        capture.paint.mockImplementation((t) => new opts.scene().update(t))
        this.start()
      }
    },
  },
}))
function pen() {
  // Record the expensive copy and label operations while using a no-op
  // backend for paths. Pixel assertions live in art-v2-assets and art-v2-scene.
  const drawImage = vi.fn(),
    fillText = vi.fn(),
    strokeText = vi.fn()
  const apply = () => {}
  const ctx = new Proxy(
    { drawImage, fillText, strokeText, createLinearGradient: () => ({ addColorStop: apply }) },
    { get: (o, p) => Reflect.get(o, p) ?? apply },
  ) as unknown as CanvasRenderingContext2D
  return { ctx, drawImage, fillText }
}
const board = (campaign = 0): View => ({
  battle: initial(campaign),
  selected: null,
  ghost: null,
  quality: 'medium',
  reduced: false,
  paused: false,
  zoom: 1,
  reset: 0,
})
beforeEach(() => {
  vi.clearAllMocks()
  entries = sheets
  animations = clips
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      json: () => (url.includes('asset-manifest') ? entries : animations),
    })),
  )
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      async decode() {}
      get naturalWidth() {
        return sheets.find((e) => e.uri === this.src)?.width
      }
      get naturalHeight() {
        return sheets.find((e) => e.uri === this.src)?.height
      }
      get width() {
        return this.naturalWidth
      }
      get height() {
        return this.naturalHeight
      }
    },
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        capture.observer.mockImplementation(cb)
      }
      observe() {}
      disconnect = capture.disconnect
    },
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})
it('rejects stale bounds, overlapping animation IDs, missing states and foreign URIs before exposure', async () => {
  const first = clips[0]
  expect(() => identify([...sheets, sheets[0]], clips)).toThrow('Trùng')
  expect(() => identify(sheets, [first, first])).toThrow()
  expect(() => identify([], clips)).toThrow()
  for (const frames of [[], [-1], [4.4], [33]])
    expect(() => identify(sheets, [{ ...first, frames }])).toThrow()
  expect(() => identify(sheets, [{ ...first, fps: 0 }])).toThrow()
  expect(() => identify(sheets, [{ ...first, loop: undefined } as unknown as Clip])).toThrow()
  animations = clips.slice(0, -1)
  await expect(loadAtlas(1, 'low')).rejects.toThrow('Thiếu hoạt ảnh')
  animations = clips
  for (const patch of [
    { width: 1 },
    { height: 1 },
    { rows: 1 },
    { rows: 3, columns: 11.01 },
    { uri: 'https://example.invalid/x.webp' },
  ]) {
    entries = [{ ...sheets[0], ...patch }, ...sheets.slice(1)]
    await expect(loadAtlas(1, 'low')).rejects.toThrow()
  }
  await expect(loadAtlas(1, 'ultra')).rejects.toThrow('Thiếu hình')
  vi.stubGlobal('fetch', async () => ({ ok: false }))
  const fail = vi.fn()
  const dispose = await mount(document.body, board, vi.fn(), fail)
  dispose()
  expect(fail).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Chưa tải'))
  expect(document.body.querySelector('canvas')).toBeNull()
})
it('presents purchased art immediately, shows a matching portrait during hover, then enables the full sheet after decoding', async () => {
  const original = Image
  let resume!: () => void
  const lock = new Promise<void>((resolve) => {
    resume = resolve
  })
  vi.stubGlobal(
    'Image',
    class extends original {
      async decode() {
        if (this.src.endsWith('/MEDICAL.webp') && !this.src.includes('portraits')) await lock
      }
    },
  )
  const a = await loadAtlas(0, 'high', 0, ['ARMOR'])
  expect(a.surfaces.get('ARMOR')?.id).toBe('ARMOR')
  expect(a.surfaces.get('MEDICAL')?.id).toBe('MEDICAL_PORTRAIT')
  const context = pen()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context.ctx)
  const v = board()
  v.ghost = 'MEDICAL'
  v.selected = 1
  const close = await mount(document.body, () => v, vi.fn(), vi.fn(), Promise.resolve(a))
  expect(
    context.drawImage.mock.calls.some(
      (c) => c[0] === a.surfaces.get('MEDICAL')?.image && c.length === 5,
    ),
  ).toBe(true)
  resume()
  await expect(a.later).resolves.toBe(true)
  expect(a.surfaces.get('MEDICAL')?.id).toBe('MEDICAL')
  capture.paint(13000)
  expect(
    context.drawImage.mock.calls.some(
      (c) => c[0] === a.surfaces.get('MEDICAL')?.image && c.length === 9,
    ),
  ).toBe(true)
  close()
})
it('defers only future opposition, notifies once on failure, safely waits on early seek and ignores disposed callbacks', async () => {
  const context = pen()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context.ctx)
  const a = await loadAtlas(1, 'low', 0)
  await expect(a.later).resolves.toBe(true)
  expect(a.surfaces.has('AIR')).toBe(true)
  const v = board(1)
  const fail = vi.fn()
  const dispose = await mount(document.body, () => v, vi.fn(), fail, Promise.resolve(a))
  dispose()
  expect(fail).not.toHaveBeenCalled()
  entries = sheets.map((e) => (e.id === 'AIR' ? { ...e, height: 12 } : e))
  const blocked = await loadAtlas(1, 'low', 0)
  expect(blocked.surfaces.has('FOOT')).toBe(true)
  await expect(blocked.later).resolves.toBe(false)
  const done = await mount(document.body, () => v, vi.fn(), fail, Promise.resolve(blocked))
  v.battle.tokens = schedule(1, 4)
  capture.paint(100)
  expect(fail).toHaveBeenCalledOnce()
  done()
  let reply!: (ok: boolean) => void
  const interrupted = await loadAtlas(1, 'low', 0)
  interrupted.later = new Promise<boolean>((resolve) => {
    reply = resolve
  })
  const close = await mount(document.body, () => v, vi.fn(), fail, Promise.resolve(interrupted))
  close()
  reply(false)
  await interrupted.later
  expect(fail).toHaveBeenCalledOnce()
})
it('cancels manifest and image decoding without retaining a late texture or updating after teardown', async () => {
  const canceled = new AbortController()
  canceled.abort()
  await expect(loadAtlas(0, 'low', 0, [], canceled.signal)).rejects.toThrow()
  const started = new AbortController()
  const original = Image
  let unlock!: () => void
  const held = new Promise<void>((resolve) => {
    unlock = resolve
  })
  const cancel = vi.fn()
  vi.stubGlobal(
    'Image',
    class extends original {
      async decode() {
        if (this.src.endsWith('AIR.webp')) await held
      }
      removeAttribute = cancel
    },
  )
  const a = await loadAtlas(0, 'low', 0, [], started.signal)
  started.abort()
  expect(cancel).toHaveBeenCalledWith('src')
  unlock()
  await expect(a.later).resolves.toBe(false)
  expect(a.surfaces.size).toBe(0)
  expect(a.clips.size).toBe(0)
})
it('adapts the board to portrait, landscape, short and large hosts without shifting the map centre when zooming', () => {
  for (const [w, h] of [
    [320, 418],
    [980, 424],
    [1600, 840],
    [1024, 1024],
    [1366, 466],
    [380, 610],
    [405, 360],
    [2120, 892],
    [1, 1],
  ]) {
    const cam = new BoardCamera()
    cam.place(w, h, 1, 0)
    const version = cam.version
    cam.place(w, h, 1, 0)
    expect(cam.version).toBe(version)
    expect(cam.scale).toBeGreaterThan(0)
    for (const m of maps)
      for (const p of [m.base, ...m.sites, ...m.paths.map((path) => path[0])]) {
        const q = cam.project(p)
        expect(q.x).toBeGreaterThan(0)
        expect(q.x).toBeLessThan(w)
        expect(q.y).toBeGreaterThan(0)
        expect(q.y).toBeLessThan(h)
      }
    const focus = { x: 800, y: 420 }
    cam.place(w, h, 2, 0, focus)
    expect(cam.project(focus)).toEqual({ x: w / 2, y: h / 2 })
    cam.move(100000, 100000)
    expect(cam.x).toBeLessThanOrEqual(2 * w)
    expect(cam.y).toBeLessThanOrEqual(2 * h)
    cam.place(w, h, 1, 1)
    expect(Math.abs(cam.x) + Math.abs(cam.y)).toBe(0)
  }
})
it('mounts once, skips detached hosts, ignores a stale map, captures tap but not drag/cancel, releases listeners', async () => {
  const context = pen()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context.ctx)
  const host = document.createElement('div')
  const v = board()
  const pick = vi.fn(),
    fail = vi.fn()
  const skip = await mount(host, () => v, pick, fail)
  skip()
  expect(host.children.length).toBe(0)
  document.body.append(host)
  v.quality = 'low'
  const dispose = await mount(host, () => v, pick, fail)
  const el = host.querySelector('canvas')!
  expect(el.dataset.map).toBe('0')
  capture.observer()
  Object.defineProperties(host, {
    clientWidth: { value: 1080, configurable: true },
    clientHeight: { value: 560, configurable: true },
  })
  capture.observer()
  capture.observer()
  expect(capture.resize).toHaveBeenCalledExactlyOnceWith(1080, 560)
  const { x, y } = JSON.parse(el.dataset.sites!)[0]
  el.setPointerCapture = vi.fn()
  const pointer = (event: string, dx = 0, primary = true, button = 0) =>
    el.dispatchEvent(
      Object.assign(new MouseEvent('pointer' + event, { clientX: x + dx, clientY: y, button }), {
        isPrimary: primary,
        pointerId: 1,
      }),
    )
  pointer('down', 0, false)
  pointer('down', 0, true, 2)
  pointer('move', 0, false)
  pointer('up')
  pointer('move', 200)
  pointer('move')
  expect(el.style.cursor).toBe('pointer')
  pointer('down')
  pointer('move', 2)
  pointer('up', 3)
  pointer('down')
  pointer('move', 35)
  pointer('up')
  pointer('down')
  pointer('cancel')
  pointer('up')
  pointer('leave')
  expect(pick).toHaveBeenCalledExactlyOnceWith(0)
  v.zoom = 2
  v.selected = 4
  capture.paint(15000)
  pointer('move', -1000)
  expect(el.style.cursor).toBe('grab')
  pointer('down')
  pointer('move', 14)
  expect(el.style.cursor).toBe('grabbing')
  pointer('up')
  const frames = el.dataset.frames
  v.battle = initial(1)
  capture.paint(16000)
  expect(el.dataset.frames).toBe(frames)
  for (const hidden of [true, false]) {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
    document.dispatchEvent(new Event('visibilitychange'))
  }
  dispose()
  capture.paint(19000)
  document.dispatchEvent(new Event('visibilitychange'))
  pointer('down')
  expect(capture.emit.mock.calls).toEqual([['hidden'], ['visible']])
  expect(capture.disconnect).toHaveBeenCalledOnce()
  expect(host.children.length).toBe(0)
  expect(fail).not.toHaveBeenCalled()
  v.quality = 'high'
  const remount = await mount(host, () => v, pick, fail)
  capture.paint(1)
  remount()
})
const sample = (kind: Effect['kind'], site: number): Effect => ({
  id: '0-0-' + (site + 1),
  tick: 5,
  kind,
  site,
  x: 250,
  y: 332,
  target: 0,
  amount: kind === 'LEAK' ? -9 : 5,
})
it('detaches graphics listeners and restores a fresh drawing after simulated 2D context loss and DPR change', async () => {
  const context = pen()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context.ctx)
  entries = read('combat-asset')
  animations = read('combat-animation')
  const modern = newBattle(0)
  modern.phase = 'ACTIVE'
  modern.wave = 3
  const battle = advance(modern, 15)
  const v: View = { ...board(), battle, selectedEnemy: battle.tokens[0].id }
  const all = entries
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      async decode() {}
      get naturalWidth() {
        return all.find((s) => s.uri === this.src)?.width
      }
      get naturalHeight() {
        return all.find((s) => s.uri === this.src)?.height
      }
      get width() {
        return this.naturalWidth
      }
      get height() {
        return this.naturalHeight
      }
    },
  )
  Object.defineProperties(document.body, {
    clientHeight: { configurable: true, value: 900 },
    clientWidth: { configurable: true, value: 1440 },
  })
  const pick = vi.fn()
  const close = await mount(document.body, () => v, vi.fn(), vi.fn(), undefined, pick)
  const el = document.querySelector('canvas')!
  const frames = el.dataset.frames
  expect(Reflect.get(el, 'combatFrame').actors.length).toBe(battle.tokens.length)
  el.dispatchEvent(new Event('contextlost'))
  capture.paint(performance.now() + 1200)
  expect(el.dataset.frames).toBe(frames)
  expect(el.dataset.graphics).toBe('lost')
  el.dispatchEvent(new Event('contextrestored'))
  expect(Number(el.dataset.frames)).toBeGreaterThan(Number(frames))
  expect(el.dataset.graphics).toBe('restored')
  vi.stubGlobal('devicePixelRatio', 2)
  v.zoom = 2
  capture.paint(performance.now() + 1500)
  expect(capture.resize).toHaveBeenCalledWith(2880, 1800)
  const p = Reflect.get(el, 'combatFrame').actors[0].anchor
  el.setPointerCapture = vi.fn()
  for (const event of ['down', 'up'])
    el.dispatchEvent(
      Object.assign(new MouseEvent('pointer' + event, { clientX: p.x, clientY: p.y }), {
        isPrimary: true,
        pointerId: 2,
      }),
    )
  expect(pick).toHaveBeenCalledWith(battle.tokens[0].id)
  close()
  el.dispatchEvent(new Event('contextlost'))
  expect(el.dataset.graphics).toBe('restored')
  expect(Reflect.get(el, 'combatFrame')).toBeUndefined()
})
it('deduplicates one-time events, bounds the effect list and clears stale effects on rollback, seek and new wave', () => {
  const b = initial(0),
    events = new Pulses()
  events.accept(b, 120)
  b.tick = 5
  b.effects = [sample('HEAL', 0)]
  b.sequence++
  events.accept(b, 130)
  events.accept(b, 131)
  expect(events.list).toHaveLength(1)
  b.sequence += 30
  b.effects = Array.from({ length: 30 }, (_, i) => sample('HIT', i + 1))
  events.accept(b, 180)
  expect(events.list).toHaveLength(24)
  events.accept(b, 1200)
  expect(events.list).toHaveLength(0)
  for (const patch of [{ tick: 0 }, { tick: 99 }, { sequence: 0 }, { wave: 2 }]) {
    b.sequence++
    events.accept(b, 1300)
    expect(events.list).toHaveLength(1)
    events.accept({ ...b, ...patch }, 1350)
    expect(events.list).toHaveLength(0)
    events.accept(b, 1400)
  }
})
it('composes every board, crosses bend, distinguishes all level and feedback states and cannot settle twice', async () => {
  for (const campaign of [0, 1, 2]) {
    const a = await loadAtlas(campaign, 'medium')
    const { ctx, fillText, drawImage } = pen()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx)
    terrain(ctx, campaign, a.ground)
    expect(drawImage).toHaveBeenCalledOnce()
    const stage = new Stage(a, document.createElement('canvas')),
      cam = stage.camera,
      v = board(campaign),
      b = v.battle
    const [w, h] = [
      [1760, 776],
      [385, 514],
      [1200, 900],
    ][campaign]
    cam.place(w, h, 1, 0)
    v.ghost = 'MILITIA'
    v.selected = 0
    expect(stage.render(ctx, v, 1000)).toBe(true)
    expect(stage.render(ctx, v, 1002)).toBe(false)
    v.quality = 'high'
    b.phase = 'ACTIVE'
    b.tokens = schedule(campaign, 4).map((t, i) => ({ ...t, progress: i / 30, armor: i % 2 }))
    b.units = kinds.map((kind, site) => ({
      kind,
      site,
      level: (site % 3) + 1,
      spent: 100,
      actions: 0,
      chain: 0,
      cooldown: 0,
      stamina: site === 1 ? 25 : 100,
    }))
    b.hp = 73
    b.tick = 4
    expect(stage.render(ctx, v, 1200)).toBe(true)
    expect(stage.moving).toBe(1)
    b.effects = (['DEPLOY', 'UPGRADE', 'SUPPLY', 'HIT', 'REPAIR', 'LEAK', 'HEAL'] as const).map(sample)
    b.sequence = b.effects.length
    b.hp += 5
    b.tick = 5
    const snapshot = JSON.stringify(b)
    stage.render(ctx, v, 1300)
    stage.render(ctx, v, 1610)
    stage.render(ctx, v, 1800)
    expect(JSON.stringify(b)).toBe(snapshot)
    for (const text of ['+5 HP', '-9 HP', '+5 TL', '!', 'CỨ ĐIỂM'])
      expect(fillText.mock.calls.some((call) => call[0] === text)).toBe(true)
    v.quality = 'low'
    b.effects = kinds.slice(0, 7).map((_, site) => sample('HIT', site))
    b.sequence += b.effects.length
    b.hp = 31
    expect(stage.render(ctx, v, 2200)).toBe(true)
    expect(stage.render(ctx, v, 2740)).toBe(true)
    v.paused = true
    expect(stage.render(ctx, v, 2750)).toBe(true)
    expect(stage.render(ctx, v, 2790)).toBe(false)
    v.paused = false
    v.reduced = true
    b.hp = 24
    expect(stage.render(ctx, v, 2800)).toBe(true)
    expect(stage.render(ctx, v, 3900)).toBe(false)
    cam.place(w, h, 2, 0, maps[campaign].sites[0])
    stage.render(ctx, v, 4000)
    expect(
      drawImage.mock.calls.some((c) => c[0] === a.surfaces.get('BASE')?.image && c[2] === 320),
    ).toBe(true)
    v.reduced = false
    b.phase = 'SETTLE'
    expect(stage.render(ctx, v, 4100)).toBe(true)
    for (const phase of ['QUESTION', 'LOST', 'WON'] as const) {
      b.phase = phase
      stage.render(ctx, v, 4300)
      expect(stage.render(ctx, v, 5900)).toBe(false)
    }
  }
})
it('signals only fully resolved active routes, freezes the flags with reduced motion, reports real counts and clears at settlement', async () => {
  const { ctx, fillText } = pen()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx)
  const v = board(2),
    b = v.battle
  b.phase = 'ACTIVE'
  Object.defineProperties(document.body, {
    clientWidth: { configurable: true, value: 1450 },
    clientHeight: { configurable: true, value: 800 },
  })
  const close = await mount(document.body, () => v, vi.fn(), vi.fn())
  const now = performance.now()
  const data = document.querySelector('canvas')!.dataset
  expect(data.tokens).toBe('0')
  expect(data.clear).toBe('0')
  b.units = [
    { site: 1, kind: 'MILITIA', actions: 3, level: 1, stamina: 80, cooldown: 2, spent: 30, chain: 0 },
  ]
  b.tokens = [schedule(2, 0)[0]]
  b.tick++
  capture.paint(now + 1500)
  expect(data.tokens).toBe('1')
  b.tokens = []
  b.tick++
  b.prevented = b.total - 1
  capture.paint(now + 1600)
  expect(data.flags).toBe('0')
  b.tick++
  b.leaked++
  const before = JSON.stringify(b)
  capture.paint(now + 1700)
  capture.paint(now + 1800)
  expect(data.actions).toBe('3')
  expect(data.clear).toBe('1')
  expect(data.clearFrames).toBe('2')
  expect(data.flags).toBe('3')
  expect(data.leaked).toBe('1')
  expect(data.prevented).toBe(String(b.prevented))
  expect(
    fillText.mock.calls.some(([t]) => t === 'Đã thông tuyến · Cản ' + b.prevented + '/' + b.total),
  ).toBe(true)
  Object.defineProperties(document.body, {
    clientWidth: { configurable: true, value: 320 },
    clientHeight: { configurable: true, value: 392 },
  })
  capture.observer()
  v.reduced = true
  capture.paint(now + 2100)
  const still = data.clearFrames
  capture.paint(now + 3100)
  expect(data.flags).toBe('3')
  expect(data.clearFrames).toBe(still)
  v.zoom = 2
  capture.paint(now + 3200)
  expect(data.flags).toBe('0')
  expect(JSON.stringify(b)).toBe(before)
  b.phase = 'SETTLE'
  capture.paint(now + 3300)
  expect(data.clear).toBe('0')
  close()
})
it('keeps identical accepted wave and synthetic repair across cadence, quality, interrupted playback and reduced motion', async () => {
  const context = pen()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context.ctx)
  const signatures = new Set<string>()
  for (const [fps, quality] of [
    [15, 'low'],
    [30, 'medium'],
    [60, 'high'],
  ] as const) {
    const a = await loadAtlas(0, quality)
    const make = () => {
      const s = new Stage(a, document.createElement('canvas'))
      s.camera.place(1120, 650, 1, 0)
      return s
    }
    const v = board()
    v.quality = quality
    let stage = make()
    v.battle.phase = 'PREPARE'
    v.battle.hp = 73
    stage.render(context.ctx, v, 0)
    v.battle.hp = 78
    v.battle.sequence++
    v.battle.effects = [sample('REPAIR', 0)]
    for (let f = 1; f < fps; f++) {
      if (f === Math.ceil(fps * 0.5)) stage = make()
      stage.render(context.ctx, v, (f * 1000) / fps)
      expect(v.battle.hp).toBe(78)
      expect(stage.pulses.list.length).toBeLessThanOrEqual(1)
    }
    v.battle = begin(order(v.battle, { type: 'BUY', site: 2, kind: 'MILITIA' }))
    for (let f = 1; f <= 16 * fps; f++) {
      const target = Math.floor((10 * f) / fps)
      v.battle = advance(v.battle, target - v.battle.tick)
      if (f === 6 * fps) stage = make()
      v.reduced = fps === 15 || f === 8 * fps
      stage.render(context.ctx, v, 1000 + (f * 1000) / fps)
    }
    expect(v.battle.phase).toBe('SETTLE')
    signatures.add(createHash('sha256').update(JSON.stringify(v.battle)).digest('hex'))
  }
  expect(signatures.size).toBe(1)
})
it('keeps deterministic rules independent of media, UI, randomness, network and clocks', () => {
  for (const file of ['defense-maps', 'defense']) {
    const code = readFileSync('packages/game-rules/src/' + file + '.ts', 'utf8')
    expect(code).not.toMatch(
      /\b(?:phaser|firebase|document|window|AudioContext|requestAnimationFrame|fetch|performance|Date|React)\b|Math\.random\s*\(/,
    )
  }
  for (const file of ['atlas', 'camera', 'index', 'scene', 'sound', 'terrain']) {
    const code = readFileSync('packages/game-engine/src/defense/' + file + '.ts', 'utf8')
    expect(code).not.toMatch(/\b(?:advance|award|order|nextWave|settle|verifyPlayback)\s*\(/)
  }
})
it('starts air only on construction, pauses and resumes voices, sounds once per event and disconnects', () => {
  const nodes: ReturnType<typeof node>[] = []
  function node() {
    const param = {
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    }
    return {
      connect: (dest: unknown) => dest,
      disconnect: vi.fn(),
      frequency: param,
      gain: { value: 0, ...param },
      onended: () => {},
      start: vi.fn(),
      stop: vi.fn(),
    }
  }
  const make = () => {
    const n = node()
    nodes.push(n)
    return n
  }
  let state = 'suspended'
  const close = vi.fn(),
    suspend = vi.fn(),
    resume = vi.fn()
  vi.stubGlobal(
    'AudioContext',
    class {
      get state() {
        return state
      }
      sampleRate = 16
      currentTime = 3
      createGain = make
      createBiquadFilter = make
      createOscillator = make
      createBufferSource = make
      createBuffer() {
        return { getChannelData: () => new Float32Array(16) }
      }
      close = close
      suspend = suspend
      resume = resume
    },
  )
  const sound = new DefenseSound({ master: 90, ambient: 30, effects: 0 })
  expect(nodes.map((n) => n.gain.value).slice(0, 3)).toEqual([0.9, 0.3, 0])
  sound.volume({ master: 60, ambient: 0, effects: 81 })
  expect(nodes.map((n) => n.gain.value).slice(0, 3)).toEqual([0.6, 0, 0.81])
  const b = initial(1)
  sound.sync(b, false)
  sound.sync(b, true)
  state = 'running'
  b.sequence++
  sound.sync(b, false)
  b.effects.push(sample('REPAIR', 2))
  b.sequence++
  sound.sync(b, false)
  sound.sync(b, false)
  expect(suspend).toHaveBeenCalledOnce()
  expect(resume).toHaveBeenCalled()
  const voices = nodes.filter((n) => n.stop.mock.calls.length)
  expect(voices).toHaveLength(1)
  expect(voices[0].frequency.setValueAtTime).toHaveBeenCalledWith(770, 3)
  voices[0].onended()
  expect(voices[0].disconnect).toHaveBeenCalledOnce()
  sound.close()
  expect(close).toHaveBeenCalledOnce()
})
