// @vitest-environment jsdom
import { it, vi, expect } from 'vitest'
import { mount } from '../packages/game-engine/src'
import { initial } from '../packages/game-rules/src/simulation'
const events = vi.hoisted(() => vi.fn())
let stop: () => void
vi.mock('phaser', () => ({
  default: {
    Game: class {
      canvas = document.createElement('canvas')
      config = { postBoot: vi.fn() }
      step = vi.fn()
      events = {
        once: (_: string, cb: () => void) => {
          stop = cb
        },
        on: vi.fn(),
        emit: events,
      }
      loop = { start: vi.fn() }
      destroy() {
        stop()
      }
      constructor() {
        this.start()
      }
      start() {}
    },
    Scale: {},
    Scene: class {},
  },
}))
it('binds and releases canvas lifecycle listeners independently of window focus', () => {
  const dispose = mount(
    document.createElement('div'),
    () => ({ state: initial(1), selected: 0, zoom: 1, reduce: false }),
    vi.fn(),
  )
  window.dispatchEvent(new Event('focus'))
  window.dispatchEvent(new Event('blur'))
  for (const hidden of [true, false]) {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }
  dispose()
  window.dispatchEvent(new Event('focus'))
  document.dispatchEvent(new Event('visibilitychange'))
  expect(events.mock.calls).toEqual([['focus'], ['blur'], ['hidden'], ['visible']])
})
