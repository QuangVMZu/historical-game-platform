// @vitest-environment jsdom
import { it, expect, afterEach, vi } from 'vitest'
import { cleanup, render, fireEvent, screen, waitFor } from '@testing-library/react'
import Playback from '../apps/web/src/Playback'
import type { Services } from '../apps/web/src/services'
import { rushScore } from '../packages/game-rules/src/modes'
import { playback, type Tape } from '../packages/game-rules/src/playback'
const dispose = vi.hoisted(() => vi.fn())
vi.mock('../packages/game-engine/src', () => ({
  mount: (_node: unknown, get: () => unknown, select: () => void) => {
    get()
    select()
    return dispose
  },
}))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const tape: Tape = {
  seed: 7,
  stock: 123,
  goal: 15,
  version: 'demo-1',
  rules: '1',
  solo: true,
  rush: false,
  preset: { mode: 'practice', chapter: 0, difficulty: 'easy', pace: 'short' },
  events: [{ ticks: 0, command: { type: 'START_SEGMENT' } }, { ticks: 70 }, { ticks: 0, end: true }],
  score: rushScore([], 0),
}
const click = (name: string) => fireEvent.click(screen.getByText(name))
it('mounts once, plays a verified tape, pauses on manual seek and releases the map on close', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const request = vi.fn().mockResolvedValueOnce({ rules: 'future' }).mockResolvedValueOnce(tape)
  render(<Playback id="abc" session={{ request } as unknown as Services} />)
  click('Xem bản ghi')
  expect((await screen.findByRole('alert')).textContent).toContain('không được hỗ trợ')
  click('Xem bản ghi')
  await screen.findByText('Phát')
  expect(request).toHaveBeenCalledWith('/sessions/abc/replay')
  const slider = screen.getByLabelText('Tua bản ghi') as HTMLInputElement
  fireEvent.change(screen.getByLabelText('Tốc độ phát'), { target: { value: '8' } })
  click('Phát')
  await waitFor(() => expect(Number(slider.value)).toBeGreaterThan(0))
  click('Dừng phát')
  fireEvent.change(slider, { target: { value: '12' } })
  expect(screen.getByText(/0,?\.?8 giây/)).toBeTruthy()
  click('Đến cuối')
  expect(await screen.findByText('Kết quả đã đối chiếu · 0 điểm')).toBeTruthy()
  click('Phát lại')
  expect(slider.value).toBe('0')
  click('Đóng bản ghi')
  expect(dispose).toHaveBeenCalledTimes(1)
  expect(screen.getByText('Xem bản ghi')).toBeTruthy()
})
it('shows just outcomes for timed quizzes with an interrupted interval', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const rush: Tape = {
    ...tape,
    rush: true,
    events: [
      { ticks: 0 },
      { ticks: 0, outcome: 'wrong', time: 2 },
      { ticks: 0, outcome: 'correct', time: 5 },
      { ticks: 0, outcome: 'missed', time: 8 },
    ],
  }
  expect(playback(rush).last.phase).toBe('WON')
  render(
    <Playback id="xyz" session={{ request: vi.fn().mockResolvedValue(rush) } as unknown as Services} />,
  )
  click('Xem bản ghi')
  fireEvent.click(await screen.findByText('Đến cuối'))
  expect(screen.getByText(/Mốc 4 · Bỏ qua/)).toBeTruthy()
  expect(screen.getByText(/Mốc 2 · Chưa đúng/)).toBeTruthy()
  expect(document.querySelector('canvas')).toBeNull()
})
