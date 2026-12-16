// @vitest-environment jsdom
import { it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import Defense from '../apps/web/src/Defense'
import Field from '../apps/web/src/DefenseField'
import { useIdentity, type Services } from '../apps/web/src/services'
import {
  initial,
  begin,
  order,
  versions,
  waveRecord,
  type Battle,
} from '../packages/game-rules/src/defense'
import type { HomeData, Run } from '../packages/contracts/src/defense'
const hooks = vi.hoisted(() => ({
  failed: false,
  release: vi.fn(),
  sound: vi.fn(),
  pick: (site: number) => {
    void site
  },
}))
vi.mock('../packages/game-engine/src/defense', () => ({
  mount: async (
    _node: unknown,
    view: () => { battle: Battle },
    pick: (s: number) => void,
    fail: (t: string) => void,
  ) => {
    hooks.pick = pick
    if (hooks.failed) fail('Thiếu ảnh')
    expect(view().battle.hp).toBeGreaterThanOrEqual(0)
    return hooks.release
  },
}))
vi.mock('../packages/game-engine/src/defense/sound', () => ({
  DefenseSound: class {
    sync = hooks.sound
    volume = hooks.sound
    close = hooks.sound
  },
}))
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  useIdentity.setState({
    loading: false,
    me: { name: 'Vân', role: 'player', revision: 0, reduceMotion: false },
    error: '',
  })
  hooks.failed = false
  window.confirm = vi.fn(() => true)
  history.replaceState({}, '', '/defense')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
const id = 'a'.repeat(20)
const me: Run = {
  id,
  mode: 'solo',
  release: 'demo',
  attempt: id,
  pins: versions,
  revision: 0,
  battle: initial(0),
  answers: [],
  waves: [],
  wins: [],
  score: null,
  question: null,
  feedback: null,
  paused: false,
  closed: false,
  starts: 0,
  at: 0,
}
const home: HomeData = { solo: null, practice: null, tutorial: null, history: [] }
function display(path: string, request: Services['request']) {
  const session = { request } as Services
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/defense/play/:id" element={<Defense session={session} />} />
        <Route path="*" element={<Defense session={session} />} />
      </Routes>
    </MemoryRouter>,
  )
}
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))
const load = async () => {
  await waitFor(() => expect(screen.queryByText('Đang mở bản đồ…')).toBeNull())
}
it('switches from map to keyboard placement, previews price and sends real typed orders', async () => {
  const send = vi.fn(),
    onPause = vi.fn(),
    onExit = vi.fn(),
    onStart = vi.fn()
  const b: Battle = { ...initial(0), phase: 'PREPARE' }
  const field = (battle: Battle) => (
    <Field {...{ send, onPause, onStart, onExit, battle }} remaining={0} error="" busy={false} />
  )
  const tree = render(field(b))
  await load()
  click('Danh sách vị trí')
  click('Vị trí 2 · Trống')
  click(/Dân quân tự vệ/)
  expect(screen.getByText(/còn 90/)).toBeTruthy()
  click('Hủy chọn')
  expect(send).not.toHaveBeenCalled()
  click('Chọn quân')
  click(/Dân quân tự vệ/)
  act(() => hooks.pick(1))
  click(/Bố trí ·/)
  expect(send).toHaveBeenCalledWith({ type: 'BUY', kind: 'MILITIA', site: 1 })
  tree.rerender(field(order(b, { type: 'BUY', kind: 'MILITIA', site: 1 })))
  click('Nâng cấp · 18')
  click('Thu hồi +15')
  expect(send.mock.calls.map((a) => a[0].type)).toEqual(['BUY', 'UPGRADE', 'SELL'])
  click('Phóng to')
  click('Thu nhỏ')
  click('Đặt lại góc nhìn')
  click('Tùy chỉnh')
  fireEvent.change(screen.getByLabelText('Chất lượng đồ họa'), { target: { value: 'low' } })
  fireEvent.click(screen.getByLabelText(/Giảm chuyển động/))
  click('Đóng tùy chỉnh')
  await load()
  click('Bật âm thanh')
  fireEvent.change(screen.getByLabelText(/Âm lượng tổng/), { target: { value: '31' } })
  click('Tắt âm thanh')
  expect(hooks.sound).toHaveBeenCalled()
  click('Bắt đầu đợt 1')
  click('Rời bản đồ')
  click('Tạm dừng')
  expect(onStart).toHaveBeenCalled()
  expect(onExit).toHaveBeenCalled()
  expect(onPause).toHaveBeenCalled()
  tree.unmount()
  expect(hooks.release).toHaveBeenCalled()
})
it('disables excessive purchases, cancels previews and recovers missing textures', async () => {
  hooks.failed = true
  const props = { send: vi.fn(), busy: false, remaining: 3, onExit: vi.fn(), error: 'Kết nối chậm' }
  const b: Battle = { ...initial(2), phase: 'PREPARE', credits: 10 }
  const tree = render(<Field {...props} battle={b} />)
  await screen.findByText(/Thiếu ảnh/)
  hooks.failed = false
  click('Thử lại')
  await load()
  click(/Xe tăng/)
  expect(screen.getByText(/Thiếu 75/)).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByText(/Thiếu 75/)).toBeNull()
  tree.rerender(<Field {...props} battle={{ ...b, phase: 'COUNTDOWN' }} />)
  expect(screen.getByText('3')).toBeTruthy()
  tree.rerender(<Field {...props} battle={{ ...b, phase: 'ACTIVE' }} />)
  expect(screen.getByText(/Đã cản/)).toBeTruthy()
})
it('protects run restart and distinguishes tutorial and practice', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ ...home, solo: me, practice: me })
    .mockResolvedValue(me)
  display('/defense', request)
  expect(await screen.findByText(/Tiếp tục · Đợt/)).toBeTruthy()
  window.confirm = () => false
  click('Chơi lại từ đầu')
  expect(request.mock.calls.length).toBe(1)
  window.confirm = () => true
  click('Chơi lại từ đầu')
  await screen.findByText('Xem đợt 1')
  expect(request.mock.calls.some((a) => a[1].action?.type === 'ABANDON')).toBe(true)
  cleanup()
  history.replaceState({}, '', '/defense/tutorial')
  display(
    '/defense/tutorial',
    vi
      .fn()
      .mockResolvedValueOnce(home)
      .mockResolvedValue({ ...me, mode: 'tutorial' }),
  )
  await screen.findByText('Bắt đầu hướng dẫn')
  click('Bắt đầu hướng dẫn')
  await screen.findByText('Xem đợt 1')
})
it('reports disconnected reads, resyncs and displays all phase screens', async () => {
  const question = {
    id: 'q',
    tier: 0,
    prompt: 'Câu mẫu?',
    options: ['A', 'B', 'C', 'D'].map((id) => ({ id, text: 'Mục ' + id })),
  }
  const test = (phase: Battle['phase'], rest = {}) => ({
    ...me,
    battle: { ...me.battle, phase },
    ...rest,
  })
  const req = vi
    .fn()
    .mockRejectedValueOnce(Error('Đã mất kết nối.'))
    .mockResolvedValueOnce(me)
    .mockResolvedValueOnce(test('PREVIEW'))
    .mockResolvedValueOnce(test('QUESTION', { question }))
    .mockResolvedValueOnce(
      test('QUESTION', {
        question,
        feedback: { correct: true, credits: 20, points: 80, answer: 'Mục A' },
      }),
    )
    .mockResolvedValueOnce(test('PREPARE'))
    .mockResolvedValueOnce(test('PREPARE', { paused: true }))
    .mockResolvedValueOnce(test('PREPARE'))
    .mockResolvedValue(test('ACTIVE', { starts: 1, at: 150 }))
  display('/defense/play/' + id, req)
  await screen.findByText(/Đã mất kết nối/)
  click('Đồng bộ lại')
  await screen.findByRole('button', { name: 'Xem đợt 1' })
  click('Xem đợt 1')
  await screen.findByRole('button', { name: 'Trả lời để nhận quân phí' })
  click('Trả lời để nhận quân phí')
  await screen.findByRole('radio', { name: /Mục A/ })
  fireEvent.click(screen.getByText('Mục A'))
  click('Xác nhận')
  await screen.findByRole('button', { name: 'Câu tiếp theo' })
  click('Câu tiếp theo')
  await screen.findByRole('button', { name: 'Bắt đầu đợt 1' })
  click('Tạm dừng')
  const resume = await screen.findByRole('button', { name: 'Tiếp tục' }, { timeout: 5000 })
  await waitFor(() => expect(resume.closest('dialog')?.hasAttribute('open')).toBe(true))
  fireEvent.click(resume)
  await screen.findByRole('button', { name: 'Bắt đầu đợt 1' })
  click('Bắt đầu đợt 1')
  await screen.findByText(/Đã cản/)
  click('Rời bản đồ')
  expect(req.mock.calls.some((a) => a[1].action?.type === 'ANSWER')).toBe(true)
})
it('displays verified scores, final summary and tie ranks, seeks a terminal recording', async () => {
  const battle: Battle = { ...me.battle, phase: 'WON', wave: 4 }
  const waves = Array.from({ length: 5 }, (_, i) => waveRecord({ ...battle, wave: i, tick: 160 }, id))
  const score = {
    total: 9000,
    knowledge: 5000,
    defense: 3000,
    integrity: 1000,
    correct: [15, 10, 13],
    prevented: 70,
    leaked: 1,
    hp: 300,
  }
  const run = { ...me, battle, waves, score, wins: [{ campaign: 0, hp: 100, waves, attempt: id }] }
  const rows = [{ id, rank: 1, score, name: 'Mây' }]
  const replay = {
    boards: [begin({ ...battle, wave: 0, phase: 'PREPARE' })],
    waves: [waves[0]],
    record: { hp: 100, total: 9000 },
  }
  const request = vi
    .fn()
    .mockResolvedValueOnce(run)
    .mockResolvedValueOnce(rows)
    .mockResolvedValueOnce(replay)
  display('/defense/play/' + id, request)
  await screen.findByText('Bảng xếp hạng')
  click('Bảng xếp hạng')
  await screen.findByText(/Mây/)
  // Panel calls showModal in an effect. Its text can appear in the DOM
  // before the close button enters the accessibility tree.
  fireEvent.click(await screen.findByRole('button', { name: 'Đóng' }))
  click('Xem bản ghi')
  await screen.findByText('Phát')
  click('Phát')
  await act(() => new Promise((r) => setTimeout(r, 120)))
  click('Tạm dừng phát')
  fireEvent.change(screen.getByLabelText('Tua bản ghi'), { target: { value: '30' } })
  click('Đến cuối')
  expect(screen.getByText(/Đã đối chiếu/)).toBeTruthy()
  click('Đóng bản ghi')
  expect(screen.getByText('Hoàn thành hành trình')).toBeTruthy()
})
it('shows terminal and recoverable outcomes without merging the tutorial', async () => {
  for (const phase of ['LOST', 'SETTLE', 'WON'] as const) {
    const request = vi.fn().mockResolvedValue({ ...me, battle: { ...me.battle, phase } })
    display('/defense/play/' + id, request)
    const action = {
      LOST: 'Chơi lại chương',
      SETTLE: 'Xem đợt 2',
      WON: 'Sang chương tiếp theo',
    }[phase]
    const button = await screen.findByRole('button', { name: action })
    expect(button.closest('dialog')?.hasAttribute('open')).toBe(true)
    await act(async () => {
      fireEvent.click(button)
    })
    expect(request).toHaveBeenCalledTimes(2)
    cleanup()
  }
})
it('opens archived and separate practice entries with status labels', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({
      ...home,
      history: ['LOST', 'WON', 'ABANDONED'].map((phase, i) => ({
        phase,
        mode: 'solo',
        campaign: i,
        attempt: String(i),
        run: id,
        total: i === 1 ? 9000 : null,
      })),
    })
    .mockResolvedValue(me)
  display('/defense', request)
  await screen.findByText(/Lịch sử gần đây/)
  expect(screen.getAllByText('Phát lại')).toHaveLength(2)
  fireEvent.click(screen.getAllByText(/Luyện riêng/)[1])
  await screen.findByText('Xem đợt 1')
  expect(request.mock.calls[1][1]).toMatchObject({ op: 'CREATE', campaign: 1, mode: 'practice' })
})

it('recovers the authoritative result after a stalled read at projected settlement', async () => {
  vi.useFakeTimers()
  try {
    const battle = begin({ ...me.battle, phase: 'PREPARE' })
    let release!: (r: Run) => void
    const late = new Promise<Run>((resolve) => {
      release = resolve
    })
    const req = vi
      .fn()
      .mockResolvedValueOnce({ ...me, battle, at: 37000 })
      .mockReturnValueOnce(late)
      .mockResolvedValueOnce({ ...me, battle: { ...battle, phase: 'SETTLE' } })
    await act(async () => {
      display('/defense/play/' + id, req)
    })
    await act(async () => vi.advanceTimersByTimeAsync(40))
    expect(screen.getByText('Đang xác nhận kết quả…')).toBeTruthy()
    expect(screen.queryByText('Xem đợt 2')).toBeNull()
    await act(async () => vi.advanceTimersByTimeAsync(8001))
    expect(screen.getByText('Chưa nhận được xác nhận từ máy chủ.')).toBeTruthy()
    await act(async () => {
      click('Đồng bộ lại')
    })
    expect(button('Xem đợt 2')).toBeTruthy()
    expect(req.mock.calls.map((call) => call[1].op)).toEqual(['READ', 'READ', 'READ'])
    expect(req.mock.calls[2][2]).toBe(req.mock.calls[1][2])
    await act(async () => {
      release(me)
    })
    expect(button('Xem đợt 2')).toBeTruthy()
  } finally {
    vi.useRealTimers()
  }
})
