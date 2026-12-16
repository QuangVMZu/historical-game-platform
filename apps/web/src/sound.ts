import type { State } from '../../../packages/game-rules/src/simulation'
export const labels = {
  master: 'Âm lượng tổng',
  music: 'Nhạc nền',
  effects: 'Hiệu ứng',
  ambient: 'Môi trường',
}
export type Levels = Record<keyof typeof labels, number>
export function levels(): Levels {
  const defaults = { master: 55, music: 32, effects: 66, ambient: 36 }
  for (const key of Object.keys(labels) as (keyof Levels)[]) {
    const n = localStorage.getItem('ht-' + key)
    if (n !== null && Number.isInteger(+n) && +n >= 0 && +n <= 100) defaults[key] = +n
  }
  return defaults
}
export class Soundscape {
  private ctx = new AudioContext()
  private master = this.ctx.createGain()
  private ambient = this.ctx.createGain()
  private music = this.ctx.createGain()
  private effects = this.ctx.createGain()
  private motor = this.ctx.createGain()
  private timer: number
  private index = 0
  private finished = false
  constructor(values: Levels, map: string) {
    const c = this.ctx
    this.master.connect(c.destination)
    for (const g of [this.ambient, this.music, this.effects]) g.connect(this.master)
    this.motor.connect(this.effects)
    this.motor.gain.value = 0
    this.volume(values)
    const bed = c.createBuffer(1, 2 * c.sampleRate, c.sampleRate)
    const data = bed.getChannelData(0)
    let seed = 4711
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      data[i] = (seed / 2147483648 - 1) * 0.16
    }
    const stream = c.createBufferSource(),
      wind = c.createBiquadFilter()
    stream.buffer = bed
    stream.loop = true
    wind.frequency.value = map === 'forest' ? 1800 : 940
    stream.connect(wind).connect(this.ambient)
    stream.start()
    const engine = c.createOscillator()
    engine.type = 'triangle'
    engine.frequency.value = 69
    engine.connect(this.motor)
    engine.start()
    const motif = [
      293.66, 392, 440, 0, 523.25, 440, 392, 329.63, 293.66, 0, 261.63, 293.66, 392, 0, 329.63, 0,
    ]
    this.timer = window.setInterval(() => {
      const i = this.index++ % motif.length
      if (motif[i]) {
        this.note(this.music, motif[i], 0.17, 1.2)
        this.note(this.music, motif[i] * 2, 0.034, 0.42)
        if (i % 4 === 0) this.note(this.music, 146.83, 0.16, 1.75)
      }
      if (i === 3 && map !== 'city') {
        this.note(this.ambient, 1830, 0.035, 0.18)
        this.note(this.ambient, 2320, 0.032, 0.22, 0.12)
      }
    }, 490)
    void c.resume()
    this.note(this.effects, 440, 0.19, 0.16)
  }
  volume(v: Levels) {
    for (const key of Object.keys(labels) as (keyof Levels)[]) this[key].gain.value = v[key] / 100
  }
  private note(channel: GainNode, f: number, amplitude: number, len: number, delay = 0) {
    const c = this.ctx,
      at = c.currentTime + delay,
      osc = c.createOscillator(),
      amp = c.createGain()
    osc.frequency.value = f
    amp.gain.setValueAtTime(0.0001, at)
    amp.gain.linearRampToValueAtTime(amplitude, at + 0.015)
    amp.gain.exponentialRampToValueAtTime(0.0001, at + len)
    osc.connect(amp).connect(channel)
    osc.start(at)
    osc.stop(at + len + 0.01)
    osc.onended = () => {
      osc.disconnect()
      amp.disconnect()
    }
  }
  sync(s: State, prior?: State) {
    if (this.finished) return
    if (s.phase === 'PAUSED') {
      void this.ctx.suspend()
      return
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    this.motor.gain.setTargetAtTime(s.phase === 'RUNNING' ? 0.074 : 0, this.ctx.currentTime, 0.06)
    if (!prior) return
    if (['WON', 'LOST', 'ABANDONED'].includes(s.phase)) {
      this.finished = true
      this.ambient.gain.value = this.music.gain.value = 0
      const tune = s.phase === 'WON' ? [392, 523, 659, 784] : [349, 294, 220]
      tune.forEach((f, i) => this.note(this.effects, f, 0.22, 0.54, i * 0.13))
      return
    }
    if (s.stations.some((u, i) => u && (!prior.stations[i] || u.level > prior.stations[i]!.level))) {
      this.note(this.effects, 158, 0.38, 0.11)
      this.note(this.effects, 290, 0.26, 0.15, 0.09)
    } else if (
      s.hp > prior.hp ||
      s.shield > prior.shield ||
      s.stations.some((u, i) => u && u.hp > (prior.stations[i]?.hp ?? 0))
    ) {
      this.note(this.effects, 523, 0.23, 0.33)
      this.note(this.effects, 698, 0.19, 0.25, 0.12)
    } else if (s.supplies > prior.supplies || s.delivered > prior.delivered) {
      this.note(this.effects, 784, 0.2, 0.27)
      this.note(this.effects, 988, 0.16, 0.24, 0.085)
    } else if (s.phase !== prior.phase || s.supplies !== prior.supplies)
      this.note(this.effects, 392, 0.22, 0.15)
  }
  close() {
    clearInterval(this.timer)
    if (this.finished) window.setTimeout(() => void this.ctx.close(), 1000)
    else void this.ctx.close()
  }
}
