// @vitest-environment jsdom
import { vi, it, expect, beforeEach, afterEach } from 'vitest'
import { cleanup, render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { begin, type Preset } from '../packages/game-rules/src/campaign'
import { Campaign, SessionPage } from '../apps/web/src/Campaign'
import { useIdentity, type Services } from '../apps/web/src/services'
vi.mock('../packages/game-engine/src', () => ({ mount: () => vi.fn() }))
const preset: Preset = { chapter: 0, mode: 'campaign', difficulty: 'easy', pace: 'short' }
const snapshot = { id: 'abc', state: begin(preset, 9), revision: 0, preset }
const show = (request: ReturnType<typeof vi.fn>, catalog = false) => {
  const session = { request } as unknown as Services
  render(
    <MemoryRouter initialEntries={[catalog ? '/campaigns' : '/play/abc']}>
      <Routes>
        <Route path="/campaigns" element={<Campaign session={session} />} />
        <Route path="/play/:id" element={<SessionPage session={session} />} />
      </Routes>
    </MemoryRouter>,
  )
}
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  useIdentity.setState({
    loading: false,
    me: { role: 'player', revision: 0, name: 'Cúc', reduceMotion: false },
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
it('guards locked chapters and permits independent practice', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce({ stars: [0, 0, 0], active: 'old' })
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce(snapshot)
  show(api, true)
  expect(await screen.findByText('Mở lượt gần nhất')).toBeTruthy()
  fireEvent.click(screen.getByText('Bảo vệ Hà Nội'))
  expect(screen.getByText(/Hoàn thành chương trước/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Chế độ'), { target: { value: 'practice' } })
  fireEvent.change(screen.getByLabelText('Độ khó'), { target: { value: 'hard' } })
  fireEvent.change(screen.getByLabelText('Thời lượng'), { target: { value: 'short' } })
  fireEvent.click(screen.getByText('Vào chương'))
  expect(await screen.findByText('Bỏ qua')).toBeTruthy()
  expect(api.mock.calls[1][1]).toEqual({
    chapter: 1,
    mode: 'practice',
    difficulty: 'hard',
    pace: 'short',
  })
})
it('recovers after failed resume and can restart a terminal session', async () => {
  const won = { ...snapshot, state: { ...snapshot.state, phase: 'WON' } }
  const api = vi
    .fn()
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce({ ...snapshot, state: { ...snapshot.state, phase: 'RUNNING' } })
    .mockResolvedValueOnce(won)
    .mockRejectedValueOnce(Error())
  show(api)
  fireEvent.click(await screen.findByText('Thử lại'))
  fireEvent.click(await screen.findByText('Chương tiếp theo'))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(api.mock.calls[2][1]).toEqual({ revision: 0, checkpoint: true })
})
it('blocks double effects and refetches a failed write', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ ...snapshot, revision: 1, state: { ...snapshot.state, shield: 20 } })
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(snapshot)
  show(api)
  fireEvent.click(await screen.findByText('Bỏ qua'))
  fireEvent.click(screen.getByText('Gia cố +20'))
  expect(await screen.findByText('20/40')).toBeTruthy()
  fireEvent.click(screen.getByText('Gia cố +20'))
  fireEvent.click(await screen.findByText('Tải lại phiên'))
  expect(await screen.findByText('0/40')).toBeTruthy()
  await act(async () => {
    await vi.dynamicImportSettled()
  })
})
it('renders the loss debrief and allows retry', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce({ ...snapshot, state: { ...snapshot.state, phase: 'LOST' } })
    .mockResolvedValueOnce({ id: 'another' })
    .mockResolvedValueOnce(snapshot)
  show(api)
  fireEvent.click(await screen.findByText('Chơi lại chương'))
  expect(api.mock.calls[1][1]).toEqual(preset)
  expect(await screen.findByText('Bỏ qua')).toBeTruthy()
})

it('loads and selects a published template after a failed request without affecting the campaign', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce({ stars: [0, 0, 0], active: 'old' })
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce({
      catalog: [
        { chapter: 0, id: 'a', name: 'Cũ' },
        { chapter: 1, id: 'b', name: 'Mới', stock: 130, target: 80 },
      ],
    })
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce(snapshot)
  show(api, true)
  await screen.findByText('Mở lượt gần nhất')
  const library = screen.getByText('Chiến dịch tùy chọn')
  fireEvent.click(library)
  expect((await screen.findByRole('alert')).textContent).toContain('danh mục')
  fireEvent.click(library)
  fireEvent.change(await screen.findByLabelText('Bản đã phát hành'), { target: { value: '1' } })
  expect(screen.getByText(/80% · 130 hậu cần/)).toBeTruthy()
  fireEvent.click(screen.getByText('Chơi bản tùy chọn'))
  await screen.findByText('Bỏ qua')
  expect(api.mock.calls[3][1]).toMatchObject({ mode: 'practice', template: 'b', chapter: 1 })
})
