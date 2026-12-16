import Phaser from 'phaser'
import { tokenPosition } from '../../../game-rules/src/defense'
import { maps } from '../../../game-rules/src/defense-maps'
import { Stage, type View } from './scene'
import { loadAtlas, type Atlas } from './atlas'
import { controls } from './camera'
import { terrain, W, H } from './terrain'

// Phaser 3.90's automatic visibility handler retains an anonymous document
// listener. Own a removable equivalent, as for the legacy campaign canvas.
class BoardGame extends Phaser.Game {
  protected override start() {
    Object.assign(this, { isRunning: true })
    this.config.postBoot(this)
    const scope = new AbortController()
    const e = this.events
    e.once('destroy', () => scope.abort())
    e.on('hidden', this.onHidden, this)
    e.on('visible', this.onVisible, this)
    document.addEventListener('visibilitychange', () => e.emit(document.hidden ? 'hidden' : 'visible'), {
      signal: scope.signal,
    })
    this.loop.start(this.step.bind(this))
  }
}

export async function mount(
  host: HTMLElement,
  read: () => View,
  pick: (site: number) => void,
  fail: (msg: string) => void,
  preload?: Promise<Atlas | null>,
  pickEnemy?: (id: number) => void,
): Promise<() => void> {
  const initial = read(),
    id = initial.battle.campaign
  const atlas = await (
    preload ??
    loadAtlas(
      id,
      initial.quality,
      initial.battle.wave,
      initial.battle.units.map((u) => u.kind),
      undefined,
      !!initial.battle.combat,
    )
  ).catch(() => null)
  if (!atlas) fail('Chưa tải được hình ảnh. Kiểm tra kết nối rồi thử lại.')
  if (!atlas || !host.isConnected) {
    atlas?.release()
    return () => {}
  }
  let alive = true
  void atlas.later?.then((ok) => {
    if (alive && ok) cam.version++
    if (alive && !ok) fail('Chưa tải được hình ảnh cho đợt tiếp theo. Vui lòng thử lại.')
  })
  const textures = atlas.surfaces
  const canvas = document.createElement('canvas')
  const land = document.createElement('canvas')
  land.width = W
  land.height = H
  terrain(land.getContext('2d', { alpha: false })!, id, atlas.ground)
  const stage = new Stage(atlas, land),
    cam = stage.camera,
    sites = maps[id].sites
  const release = controls(
    canvas,
    cam,
    sites,
    pick,
    pickEnemy ? (p) => stage.combat.enemyAt(p) : undefined,
    pickEnemy,
  )
  const density = () => (initial.quality === 'low' ? 1 : Math.min(2, window.devicePixelRatio))
  let dpr = density()
  let width = host.clientWidth || 1,
    height = host.clientHeight || 1,
    version = -1
  let applied = ''
  const ctx = canvas.getContext('2d', { alpha: false })!
  let lost = false
  const graphics = new AbortController()
  const options = { signal: graphics.signal }
  canvas.addEventListener(
    'contextlost',
    () => {
      lost = true
      canvas.dataset.graphics = 'lost'
    },
    options,
  )
  canvas.addEventListener(
    'contextrestored',
    () => {
      lost = false
      cam.release()
      cam.version++
      canvas.dataset.graphics = 'restored'
      paint(performance.now())
    },
    options,
  )
  land.addEventListener(
    'contextrestored',
    () => {
      terrain(land.getContext('2d', { alpha: false })!, id, atlas!.ground)
      cam.release()
      cam.version++
    },
    options,
  )
  function css() {
    canvas.style.cssText =
      'display:block;width:100%;height:100%;touch-action:none;user-select:none;position:absolute;inset:0'
  }
  function paint(time: number) {
    if (!alive || lost) return
    const v = read()
    if (dpr !== density()) {
      dpr = density()
      game.scale.resize(Math.round(width * dpr), Math.round(height * dpr))
      css()
      cam.version++
    }
    if (
      v.battle.campaign !== id ||
      v.battle.tokens.some((t) => !textures.has(t.family)) ||
      v.battle.combat?.events.some((e) => e.token && !textures.has(e.token.family))
    )
      return
    const follow =
      cam.zoom !== v.zoom && v.selectedEnemy != null
        ? v.battle.tokens.find((t) => t.id === v.selectedEnemy)
        : undefined
    cam.place(
      width,
      height,
      v.zoom,
      v.reset,
      follow ? tokenPosition(id, follow) : sites[v.selected ?? -1],
    )
    if (cam.version !== version) {
      version = cam.version
      canvas.dataset.sites = JSON.stringify(sites.map((s) => cam.project(s)))
    }
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
    const start = performance.now()
    if (stage.render(ctx, v, time)) {
      if (v.battle.combat) {
        stage.combat.frame.stats.drawMs = performance.now() - start
        Object.assign(canvas, { combatFrame: stage.combat.frame })
      }
      canvas.dataset.frames = String(stage.draws)
      canvas.dataset.animated = String(stage.moving)
      const data = canvas.dataset,
        b = v.battle
      const tick = String(b.tick),
        seq = String(b.sequence)
      const revision = [tick, b.phase, seq, b.wave].join('/')
      if (revision !== applied) {
        applied = revision
        data.tick = tick
        data.map = String(id)
        data.sequence = seq
        data.targets = String(b.tokens.length)
        data.actions = String(b.units.reduce((count, u) => count + u.actions, 0))
        data.total = String(b.total)
        data.prevented = String(b.prevented)
        data.leaked = String(b.leaked)
        data.clear = stage.clear ? '1' : '0'
      }
      if (data.tokens !== String(stage.tokens)) data.tokens = String(stage.tokens)
      if (data.flags !== String(stage.flags)) data.flags = String(stage.flags)
      if (data.clearFrames !== String(stage.clearFrames)) data.clearFrames = String(stage.clearFrames)
    }
  }
  class DefenseScene extends Phaser.Scene {
    update(time: number) {
      paint(time)
    }
  }
  const game = new BoardGame({
    type: Phaser.CANVAS,
    canvas,
    parent: host,
    width: Math.round(width * dpr),
    height: Math.round(height * dpr),
    transparent: true,
    render: { clearBeforeRender: false },
    audio: { noAudio: true },
    autoFocus: false,
    banner: false,
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    scene: DefenseScene,
    scale: { mode: Phaser.Scale.NONE },
  })
  css()
  canvas.setAttribute('aria-hidden', 'true')
  const observer = new ResizeObserver(() => {
    if (
      (width === host.clientWidth && height === host.clientHeight) ||
      !host.clientWidth ||
      !host.clientHeight
    )
      return
    width = host.clientWidth
    height = host.clientHeight
    game.scale.resize(Math.round(width * dpr), Math.round(height * dpr))
    css()
    paint(performance.now())
  })
  observer.observe(host)
  paint(performance.now())
  return () => {
    alive = false
    observer.disconnect()
    graphics.abort()
    release()
    game.destroy(true)
    canvas.remove()
    cam.release()
    stage.combat.release()
    Reflect.deleteProperty(canvas, 'combatFrame')
    land.width = land.height = 0
    atlas.release()
  }
}
