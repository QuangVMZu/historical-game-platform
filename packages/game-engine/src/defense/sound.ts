import type { Battle } from '../../../game-rules/src/defense'

type Mix = { master: number; effects: number; ambient: number }
/** User gesture creates this voice. A one-second filtered air loop and a
 * finite percussive signal never consult the simulation's clock. */
export class DefenseSound {
  private ctx = new AudioContext()
  private main = this.ctx.createGain()
  private air = this.ctx.createGain()
  private tone = this.ctx.createGain()
  private cursor = -1
  constructor(mix: Mix) {
    const c = this.ctx
    this.main.connect(c.destination)
    this.air.connect(this.main)
    this.tone.connect(this.main)
    this.volume(mix)
    const noise = c.createBuffer(1, c.sampleRate, c.sampleRate)
    const values = noise.getChannelData(0)
    for (let i = 0, n = 111; i < values.length; i++) {
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0
      values[i] = (n / 2147483648 - 1) * 0.19
    }
    const breeze = c.createBufferSource(),
      filter = c.createBiquadFilter()
    breeze.loop = true
    breeze.buffer = noise
    filter.frequency.value = 1100
    breeze.connect(filter).connect(this.air)
    breeze.start()
    void c.resume()
  }
  volume(mix: Mix) {
    this.main.gain.value = mix.master / 100
    this.air.gain.value = mix.ambient / 100
    this.tone.gain.value = mix.effects / 100
  }
  sync(battle: Battle, paused: boolean) {
    const c = this.ctx
    if (paused) {
      void c.suspend()
      return
    }
    if (c.state === 'suspended') void c.resume()
    const prev = this.cursor
    this.cursor = battle.sequence
    if (prev < 0 || prev >= this.cursor) return
    const event = battle.effects.at(-1)
    if (!event) return
    const amp = c.createGain(),
      signal = c.createOscillator(),
      now = c.currentTime
    const hz = { HIT: 320, DEPLOY: 523, UPGRADE: 625, LEAK: 147, REPAIR: 770, HEAL: 650, SUPPLY: 810 }[
      event.kind
    ]
    signal.type = 'triangle'
    signal.frequency.setValueAtTime(hz, now)
    signal.frequency.exponentialRampToValueAtTime(hz * 0.68, now + 0.1)
    amp.gain.setValueAtTime(0.001, now)
    amp.gain.linearRampToValueAtTime(0.17, now + 0.009)
    amp.gain.exponentialRampToValueAtTime(0.001, now + 0.18)
    signal.connect(amp).connect(this.tone)
    signal.onended = () => {
      signal.disconnect()
      amp.disconnect()
    }
    signal.start(now)
    signal.stop(now + 0.2)
  }
  close() {
    void this.ctx.close()
  }
}
