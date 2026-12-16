// @vitest-environment jsdom
import { it, vi, expect, afterEach } from 'vitest'
import { cleanup, render, fireEvent, screen } from '@testing-library/react'
import { Preferences, reduced } from '../apps/web/src/Preferences'
import { Soundscape, levels } from '../apps/web/src/sound'
import { quality, texture } from '../packages/game-engine/src/visual'
import { initial } from '../packages/game-rules/src/simulation'
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('persists local settings and rejects invalid profile and mix levels', () => {
  localStorage.setItem('ht-quality', 'bad')
  localStorage.setItem('ht-ambient', '500')
  expect(quality()).toBe('medium')
  expect(levels().ambient).toBe(36)
  const volume = vi.fn(),
    preset = vi.fn(),
    still = vi.fn()
  render(<Preferences onQuality={preset} onVolume={volume} onStill={still} />)
  for (const q of ['high', 'low']) {
    fireEvent.change(screen.getByRole('combobox'), { target: { value: q } })
    expect(quality()).toBe(q)
    expect(texture('/rung.png', quality())).toBe('/rung-' + q + '.webp')
  }
  fireEvent.click(screen.getByRole('checkbox'))
  expect(reduced()).toBe(true)
  fireEvent.click(screen.getByRole('checkbox'))
  expect(still).toHaveBeenLastCalledWith(false)
  fireEvent.change(screen.getByLabelText('Âm lượng tổng'), { target: { value: '0' } })
  expect(levels().master).toBe(0)
  expect(volume).toHaveBeenCalledWith(expect.objectContaining({ master: 0 }))
})
it('keeps synthesis bounded, observes pause and tears down on end and navigation', () => {
  vi.useFakeTimers()
  const stop = vi.fn(),
    close = vi.fn(),
    suspend = vi.fn(),
    release = vi.fn(),
    resume = vi.fn()
  const node = () => ({
    frequency: { value: 0 },
    connect: () => ({ connect: vi.fn() }),
    disconnect: release,
    gain: {
      setTargetAtTime: vi.fn(),
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
    start: vi.fn(),
    onended: vi.fn(),
    stop() {
      stop()
      window.setTimeout(() => this.onended(), 1)
    },
  })
  vi.stubGlobal(
    'AudioContext',
    class {
      currentTime = 0
      state = 'suspended'
      sampleRate = 44100
      createGain = node
      createBufferSource = node
      createOscillator = node
      createBiquadFilter = node
      createBuffer = () => ({ getChannelData: () => new Float32Array(500) })
      resume = resume
      suspend = suspend
      close = close
    },
  )
  for (const map of ['forest', 'city']) {
    const audio = new Soundscape(levels(), map)
    const s = initial(77)
    audio.sync(s)
    audio.sync({ ...s, phase: 'PAUSED' }, s)
    expect(suspend).toHaveBeenCalled()
    audio.sync({ ...s, phase: 'RUNNING' }, s)
    expect(resume).toHaveBeenCalled()
    const u = { ...s, stations: [{ kind: 'LOGISTICS' as const, hp: 36, spent: 30, level: 1 }] }
    audio.sync(u, s)
    audio.sync({ ...s, shield: 10 }, s)
    audio.sync({ ...s, hp: s.hp + 1 }, s)
    audio.sync({ ...u, stations: [{ ...u.stations[0], hp: 60 }] }, u)
    audio.sync({ ...s, supplies: 130 }, s)
    audio.sync({ ...s, delivered: 2 }, s)
    audio.sync({ ...s, supplies: 110 }, s)
    audio.sync({ ...s, phase: 'RUNNING' }, { ...s, phase: 'RUNNING' })
    vi.advanceTimersByTime(8100)
    audio.sync({ ...s, phase: map === 'forest' ? 'WON' : 'LOST' }, s)
    audio.sync(s, s)
    audio.close()
    vi.advanceTimersByTime(1000)
    expect(vi.getTimerCount()).toBe(0)
  }
  const a = new Soundscape(levels(), 'delta')
  a.close()
  vi.advanceTimersByTime(10)
  expect(close).toHaveBeenCalledTimes(3)
  expect(release).toHaveBeenCalledTimes(stop.mock.calls.length * 2)
  expect(stop.mock.calls.length).toBeGreaterThan(50)
})
