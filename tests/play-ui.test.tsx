// @vitest-environment jsdom
import { vi, it, expect, beforeEach, afterEach } from 'vitest'
import { cleanup, render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Game from '../apps/web/src/Game'
let choose: (i: number) => void
vi.mock('../packages/game-engine/src', () => ({
  mount: (_: unknown, _read: unknown, cb: (i: number) => void) => {
    choose = cb
    return vi.fn()
  },
}))
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
beforeEach(async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  render(
    <MemoryRouter>
      <Game tutorial />
    </MemoryRouter>,
  )
  await vi.waitFor(() => expect(choose).toBeTypeOf('function'))
  await act(async () => {
    await vi.dynamicImportSettled()
  })
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('teaches selection, recovery, repair, pause, refunds and invalid purchase', () => {
  click('Ẩn gợi ý')
  click('Gợi ý')
  click('Phóng to')
  click('Thu nhỏ')
  act(() => choose(1))
  click(/Khôi phục · 60/)
  click(/Nâng cấp · 25/)
  click(/Nâng cấp · 40/)
  expect(screen.getByRole('alert').textContent).toMatch(/Không đủ/)
  click(/Tháo trạm/)
  click(/Ô 1 trống/)
  click(/Bảo vệ · 45/)
  click('Bắt đầu chặng 1')
  click('Tạm dừng')
  click('Tiếp tục')
  act(() => vi.advanceTimersByTime(7500))
  click('Sửa trạm · 12')
  click(/Sửa đường/)
  act(() => vi.advanceTimersByTime(2500))
  expect(screen.getByText('Bắt đầu chặng 2')).toBeTruthy()
})
it('keeps rescues finite and permits a clean retry', () => {
  for (let i = 1; i <= 6; i++) {
    if (screen.queryByText('Chơi lại')) break
    click('Bắt đầu chặng ' + i)
    act(() => vi.advanceTimersByTime(10000))
  }
  expect(screen.getByText('Chưa hoàn thành')).toBeTruthy()
  click('Chơi lại')
  click(/Gia cố/)
  expect(screen.getByText('20/40')).toBeTruthy()
})
