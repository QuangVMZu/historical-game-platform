import { Feedback, texture } from './visual'
import { terminal } from '../../game-rules/src/simulation'
import { artFiles } from './sprites'
import Phaser from 'phaser'
import { paint, type View } from './board'

// Phaser 3.90's default visibility callback is anonymous and outlives a destroyed game.
// Our canvas-only lifecycle owns these listeners, including on SPA navigation.
class CampaignCanvas extends Phaser.Game {
  protected override start() {
    Object.assign(this, { isRunning: true })
    this.config.postBoot(this)
    const scope = new AbortController()
    const options = { signal: scope.signal }
    const e = this.events
    e.once('destroy', () => scope.abort())
    e.on('hidden', this.onHidden, this)
    e.on('visible', this.onVisible, this)
    e.on('blur', this.onBlur, this)
    e.on('focus', this.onFocus, this)
    document.addEventListener(
      'visibilitychange',
      () => e.emit(document.hidden ? 'hidden' : 'visible'),
      options,
    )
    window.addEventListener('blur', () => e.emit('blur'), options)
    window.addEventListener('focus', () => e.emit('focus'), options)
    this.loop.start(this.step.bind(this))
  }
}

export function mount(
  container: HTMLElement,
  view: () => View,
  choose: (index: number) => void,
  miss?: () => void,
) {
  const { map } = view().state
  class RouteMap extends Phaser.Scene {
    started = 0
    painted = -1000
    clock = 0
    lastTime = 0
    due = 0
    effects = new Feedback()
    dirty = false
    last?: View
    texture!: Phaser.Textures.CanvasTexture
    preload() {
      this.load.image('land', texture(map.terrain, view().quality ?? 'medium'))
      for (const [key, file] of Object.entries(artFiles))
        if (key !== 'carrier' || map.id === 'delta') this.load.image(key, file.replace('.svg', '.png'))
    }
    create() {
      this.texture = this.textures.createCanvas('route', 960, 640)!
      this.add.image(0, 0, 'route').setOrigin(0)
      const cam = this.cameras.main.setBounds(0, 0, 960, 640)
      let drag = false
      this.input.on('pointerdown', () => {
        drag = false
      })
      this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
        if (p.isDown && p.getDistance() > 6) {
          drag = true
          cam.scrollX -= (p.x - p.prevPosition.x) / cam.zoom
          cam.scrollY -= (p.y - p.prevPosition.y) / cam.zoom
        }
      })
      this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
        if (drag) return
        const at = cam.getWorldPoint(p.x, p.y)
        const hit = map.slots.findIndex(([x, y]) => (x - at.x) ** 2 + (y - at.y) ** 2 < 44 ** 2)
        if (hit >= 0) choose(hit)
        else miss?.()
      })
    }
    update(time: number) {
      const v = view()
      const change = v !== this.last,
        frozen = v.reduce || v.state.phase === 'PAUSED' || terminal(v.state)
      if (!frozen) this.clock += Math.min(75, time - this.lastTime)
      this.lastTime = time
      // Preserve fractional time across uneven refresh intervals and keep input immediate.
      if (v.quality === 'low' && !frozen) {
        if (!change && time + 1 < this.due) return
        if (time + 1 >= this.due) this.due = Math.max(this.due + 1000 / 30, time + 1)
      }
      if (change) {
        if (!this.last || v.selected !== this.last.selected || v.zoom !== this.last.zoom) {
          this.cameras.main.setZoom(v.zoom).centerOn(...map.slots[v.selected])
        }
        if (frozen) this.effects.clear()
        else if (this.last && this.last.state !== v.state)
          this.effects.compare(this.last.state, v.state, time)
        if (v.state.tick !== this.last?.state.tick || v.state.phase !== this.last.state.phase)
          this.started = time
        this.last = v
      } else if (frozen || (!this.dirty && v.state.phase !== 'RUNNING' && time - this.painted < 96))
        return
      this.dirty = this.effects.visible(time)
      this.painted = time
      paint(
        this.texture.context,
        v,
        this.textures.get('land').getSourceImage() as HTMLImageElement,
        frozen || v.state.phase !== 'RUNNING' ? 0 : Math.min(0.99, (time - this.started) / 100),
        {
          crew: this.textures.get('crew').getSourceImage() as HTMLImageElement,
          banner: this.textures.get('banner').getSourceImage() as HTMLImageElement,
          scenery: this.textures.get('scenery').getSourceImage() as HTMLImageElement,
          carrier:
            map.id === 'delta'
              ? (this.textures.get('carrier').getSourceImage() as HTMLImageElement)
              : undefined,
          depots: this.textures.get('depots').getSourceImage() as HTMLImageElement,
          transport: this.textures.get('transport').getSourceImage() as HTMLImageElement,
        },
        this.clock / 100,
      )
      if (this.dirty)
        this.effects.draw(
          this.texture.context,
          time,
          v.zoom > 1 ? this.cameras.main.worldView : undefined,
        )
      this.texture.refresh()
    }
  }
  const game = new CampaignCanvas({
    type: Phaser.CANVAS,
    parent: container,
    // A pooled interactive canvas retains browser event closures from earlier games.
    canvas: container.ownerDocument?.createElement('canvas'),
    width: 960,
    height: 640,
    backgroundColor: '#263728',
    banner: false,
    fps: { target: 60 },
    audio: { noAudio: true },
    scene: RouteMap,
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  })
  game.canvas.setAttribute('aria-label', 'Bản đồ tuyến đường. Có thể chọn ô bằng các nút điều phối.')
  game.canvas.setAttribute('role', 'img')
  return () => game.destroy(true)
}
