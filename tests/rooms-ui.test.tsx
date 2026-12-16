// @vitest-environment jsdom
import { afterEach, it, vi, expect } from 'vitest'
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { useIdentity, type Services } from '../apps/web/src/services'
import Rooms, { combine } from '../apps/web/src/Rooms'
import {
  roomDefaults,
  stages,
  type Stage,
  type RoomView,
  type BoardRow,
} from '../packages/contracts/src/room'
import { summarize } from '../packages/game-rules/src/education'
vi.mock('../apps/web/src/Campaign', () => ({
  SessionPage: ({ roomSession }: { roomSession: string }) => <p>{roomSession}</p>,
}))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const el = (name: string) => screen.getByText(name, { exact: true })
const input = (name: string) => screen.getByLabelText(name, { exact: false })
function fixture(as = 'host') {
  const now = Date.now()
  const ready = { id: 'p', name: 'Sao', watch: false, ready: true }
  const other = { id: 'q', name: 'Mây', watch: false, ready: false }
  const v: RoomView & { online?: string[] } = {
    pid: as,
    owner: as === 'host',
    now,
    sessionId: null,
    rows: [],
    room: {
      id: 'test',
      version: 'demo-1',
      state: 'LOBBY',
      roster: [ready, other, { ...other, id: 'w', watch: true }],
      code: 'ABC123',
      settings: roomDefaults,
      revision: 2,
      updated: now,
      ends: now + 260000,
      starts: now + 3000,
      pauseAt: 0,
      frozen: 0,
      locked: false,
      protected: false,
    },
  }
  const send = vi.fn(async () => structuredClone(v))
  const show = (url = '/rooms/test') => {
    useIdentity.setState({
      me: {
        role: as === 'host' ? 'host' : as === 'w' ? 'spectator' : 'player',
        name: 'Hoa',
        revision: 0,
        reduceMotion: false,
      },
    })
    const session = { request: send, update: vi.fn() } as unknown as Services
    render(
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/rooms/:id?" element={<Rooms session={session} />} />
        </Routes>
      </MemoryRouter>,
    )
  }
  const update = async (state: Stage) => {
    v.room.state = state
    v.room.revision++
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    expect(el(stages[state])).toBeTruthy()
  }
  const click = async (text: string, type: string) => {
    await act(async () => {
      fireEvent.click(el(text))
    })
    expect(send).toHaveBeenCalledWith('/rooms/test/commands', expect.objectContaining({ type }))
  }
  return { v, send, show, click, update }
}
it('validates join errors, lets a host choose all settings and creates via the intended action', async () => {
  const { show, send } = fixture()
  show('/rooms?code=ABC123')
  expect((input('Mã phòng') as HTMLInputElement).value).toBe('ABC123')
  fireEvent.change(input('Biệt danh'), { target: { value: '<<<' } })
  fireEvent.click(el('Tham gia'))
  expect(screen.getByText(/Dùng biệt danh/)).toBeTruthy()
  expect(send).toHaveBeenCalledExactlyOnceWith('/desk', { op: 'catalog' })
  fireEvent.change(input('Biệt danh'), { target: { value: 'Nhóm Vàng' } })
  send.mockRejectedValueOnce(Error())
  fireEvent.click(el('Tham gia'))
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('/rooms/join', expect.objectContaining({ code: 'ABC123' })),
  )
  expect(await screen.findByRole('alert')).toBeTruthy()
  fireEvent.click(el('Mở phòng mới'))
  for (const [label, value] of [
    ['Tên phòng', 'Sử Việt'],
    ['Chương thi', '1'],
    ['Độ khó', 'easy'],
    ['Thời lượng', 'full'],
    ['Số người tối đa', '35'],
    ['Mật khẩu phòng', 'sample'],
  ])
    fireEvent.change(input(label), { target: { value } })
  fireEvent.click(input('Cho phép người xem'))
  fireEvent.click(el('Tạo phòng'))
  await screen.findByText('Đã kết nối')
  expect(send).toHaveBeenCalledWith('/rooms', {
    capacity: 35,
    chapter: 1,
    title: 'Sử Việt',
    pace: 'full',
    difficulty: 'easy',
    allowSpectators: false,
    phrase: 'sample',
  })
})
it('allows host controls and confirms permanent actions while tracking live status', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const { v, update, click, show, send } = fixture()
  show()
  await screen.findByText('Đã kết nối')
  expect((el('Bắt đầu thi') as HTMLButtonElement).disabled).toBe(true)
  await act(async () => fireEvent.click(input('Mời ra Mây')))
  expect(send).toHaveBeenCalledWith('/rooms/test/commands', { type: 'KICK', revision: 2, pid: 'q' })
  v.room.roster[1].ready = true
  fireEvent.click(el('Cấu hình phòng'))
  await click('Lưu cấu hình', 'CONFIGURE')
  v.room.locked = true
  v.room.protected = true
  await click('Khóa phòng', 'LOCK')
  await click('Mở khóa', 'UNLOCK')
  await click('Hủy phòng', 'CANCEL')
  await click('Bắt đầu thi', 'START')
  await update('COUNTDOWN')
  expect(screen.getByRole('timer')).toBeTruthy()
  await update('IN_PROGRESS')
  await click('Tạm dừng thi', 'PAUSE')
  v.room.pauseAt = Date.now()
  await update('PAUSED')
  await click('Tiếp tục thi', 'RESUME')
  await click('Kết thúc thi', 'END')
  await update('FINISHED')
  await click('Lưu trữ', 'ARCHIVE')
  await update('ARCHIVED')
  expect(screen.queryByText('Lưu trữ')).toBeNull()
})
it('rejects stale room/score data, reconciles after failed command and offline events', async () => {
  const { v, show, send, click, update } = fixture('q')
  show()
  await screen.findByText('Đã kết nối')
  send.mockRejectedValueOnce(Error())
  await click('Sẵn sàng', 'READY')
  expect(screen.getByRole('alert')).toBeTruthy()
  await act(async () => fireEvent.click(el('Tải lại')))
  v.room.roster[1].ready = true
  await click('Sẵn sàng', 'READY')
  await click('Hủy sẵn sàng', 'READY')
  const row: BoardRow = {
    phase: 'RUNNING',
    round: 2,
    id: 'p',
    score: summarize([], 1),
    revision: 3,
    at: 10,
  }
  expect(combine({ p: row }, [{ ...row, revision: 1 }]).p).toEqual(row)
  v.online = ['p']
  v.rows = [row, { ...row, id: 'q', phase: 'LOST' }]
  await update('LOBBY')
  expect(screen.getByText('Trực tuyến · Qua 2/6 chặng')).toBeTruthy()
  expect(screen.getByText(/Chưa đạt/)).toBeTruthy()
  v.sessionId = 'served-session'
  await update('IN_PROGRESS')
  expect(el('served-session')).toBeTruthy()
  act(() => window.dispatchEvent(new Event('offline')))
  expect(el('Đang kết nối lại…')).toBeTruthy()
  expect(screen.queryByText('served-session')).toBeNull()
  await act(async () => window.dispatchEvent(new Event('online')))
  expect(el('served-session')).toBeTruthy()
  v.room.revision = 0
  await act(async () => window.dispatchEvent(new Event('online')))
  send.mockRejectedValueOnce(Error())
  await act(async () => window.dispatchEvent(new Event('online')))
  expect(screen.getByRole('alert')).toBeTruthy()
  v.room.revision = 7
  await update('FINISHED')
  expect(el('served-session')).toBeTruthy()
})
it('keeps the watcher read-only, supports leave and disposes subscriptions', async () => {
  const { show, send, click } = fixture('w')
  show('/rooms')
  expect((input('Vào xem') as HTMLInputElement).disabled).toBe(true)
  fireEvent.change(input('Mã phòng'), { target: { value: 'ABC123' } })
  fireEvent.click(el('Tham gia'))
  await screen.findByText('Đã kết nối')
  expect(send).toHaveBeenCalledWith('/rooms/join', { code: 'ABC123', phrase: '', watch: true })
  expect(screen.queryByText('Sẵn sàng')).toBeNull()
  await click('Rời phòng', 'LEAVE')
  await waitFor(() => expect(el('Tham gia')).toBeTruthy())
})
it('handles no match and an empty class', async () => {
  const { show, send, v } = fixture()
  v.room.roster = []
  send.mockRejectedValueOnce(Error())
  show()
  await screen.findByText(/Chưa đọc được phòng/)
  await act(async () => fireEvent.click(el('Chọn phòng')))
  fireEvent.change(input('Mã phòng'), { target: { value: 'ABC123' } })
  fireEvent.click(el('Tham gia'))
  await screen.findByText(/Chờ người đầu tiên/)
})

it('offers bounded durations specific to the selected competition', async () => {
  const { show, send } = fixture()
  show('/rooms')
  fireEvent.click(await screen.findByText('Mở phòng mới'))
  for (const [label, value] of [
    ['Thể thức', 'survival'],
    ['Giới hạn chặng', '4'],
    ['Thể thức', 'tournament'],
    ['Số vòng', '3'],
  ]) {
    fireEvent.change(input(label), { target: { value } })
  }
  expect(screen.queryByLabelText('Giới hạn chặng')).toBeNull()
  fireEvent.click(el('Tạo phòng'))
  await screen.findByText('Đã kết nối')
  expect(send).toHaveBeenCalledWith('/rooms', expect.objectContaining({ game: 'tournament', rounds: 3 }))
})
it('shows tied team averages, assigns members and advances a finished tournament', async () => {
  const { show, send, v, update, click } = fixture()
  v.room.settings = { ...roomDefaults, game: 'team' }
  v.room.roster[0].team = 'A'
  v.room.roster[1].team = 'B'
  show()
  await screen.findByText('Đã kết nối')
  await act(async () => fireEvent.click(input('Chuyển đội Sao')))
  expect(send).toHaveBeenCalledWith('/rooms/test/commands', {
    type: 'ASSIGN',
    revision: 2,
    pid: 'p',
    team: 'B',
  })
  await update('IN_PROGRESS')
  expect(screen.getAllByText(/^#1 · Đội/)).toHaveLength(2)
  v.room.settings.game = 'tournament'
  await update('FINISHED')
  await click('Tạo vòng tiếp theo', 'NEXT')
})
it('coalesces pending refreshes, suspends hidden polling and disposes the timer', async () => {
  vi.useFakeTimers()
  const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const connectivity = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  const { v, show, send } = fixture('w')
  let finish!: (room: typeof v) => void
  send.mockImplementationOnce(
    () =>
      new Promise<typeof v>((resolve) => {
        finish = resolve
      }),
  )
  show()
  expect(send).toHaveBeenCalledExactlyOnceWith('/rooms/test')
  await act(async () => {
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(2800)
  })
  expect(send).toHaveBeenCalledTimes(1)
  await act(async () => {
    finish(structuredClone(v))
  })
  expect(el('Đã kết nối')).toBeTruthy()
  visibility.mockReturnValue(true)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1400)
  })
  expect(send).toHaveBeenCalledTimes(1)
  connectivity.mockReturnValue(false)
  visibility.mockReturnValue(false)
  act(() => {
    window.dispatchEvent(new Event('offline'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(send).toHaveBeenCalledTimes(1)
  expect(el('Đang kết nối lại…')).toBeTruthy()
  connectivity.mockReturnValue(true)
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(el('Đã kết nối')).toBeTruthy()
  expect(send).toHaveBeenCalledTimes(2)
  cleanup()
  window.dispatchEvent(new Event('online'))
  await vi.advanceTimersByTimeAsync(2800)
  expect(send).toHaveBeenCalledTimes(2)
})

it('never sends a cancelled host action and blocks an unbalanced team start', async () => {
  const { v, show, send, update } = fixture()
  v.room.settings = { ...roomDefaults, game: 'team' }
  for (const m of v.room.roster.filter((r) => !r.watch)) {
    m.team = 'B'
    m.ready = true
  }
  const consent = vi.spyOn(window, 'confirm').mockReturnValue(false)
  show()
  await screen.findByText('Đã kết nối')
  expect(screen.getByText(/Cần hai đội/)).toBeTruthy()
  expect((el('Bắt đầu thi') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(input('Mời ra Sao'))
  fireEvent.click(el('Hủy phòng'))
  await act(async () => fireEvent.click(input('Chuyển đội Sao')))
  expect(send).toHaveBeenCalledWith('/rooms/test/commands', {
    type: 'ASSIGN',
    revision: 2,
    pid: 'p',
    team: 'A',
  })
  v.room.roster[0].team = 'A'
  await update('IN_PROGRESS')
  fireEvent.click(el('Kết thúc thi'))
  expect(consent).toHaveBeenCalledTimes(3)
  expect(send).not.toHaveBeenCalledWith(
    '/rooms/test/commands',
    expect.objectContaining({ type: expect.stringMatching(/KICK|CANCEL|END/) }),
  )
})

it('keeps the spectator read-only if the browser denies fullscreen', async () => {
  const { show } = fixture('w')
  const enter = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('denied'))
  const leave = vi.fn().mockResolvedValue(undefined)
  const root = document.documentElement
  const previous = [
    [document, 'fullscreenElement'],
    [document, 'exitFullscreen'],
    [root, 'requestFullscreen'],
  ] as const
  const descriptors = previous.map(([obj, key]) => Object.getOwnPropertyDescriptor(obj, key))
  let fullscreen = false
  try {
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => (fullscreen ? root : null),
    })
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: leave })
    Object.defineProperty(root, 'requestFullscreen', { configurable: true, value: enter })
    show()
    await screen.findByText('Đã kết nối')
    expect(screen.getByText(/NGƯỜI XEM/)).toBeTruthy()
    const toggle = () => fireEvent.click(el('Toàn màn hình'))
    await act(async () => toggle())
    expect(enter).toHaveBeenCalledTimes(1)
    fullscreen = true
    await act(async () => toggle())
    expect(leave).toHaveBeenCalledTimes(1)
    fullscreen = false
    await act(async () => toggle())
    expect(screen.getByRole('alert').textContent).toContain('Không thể mở toàn màn hình')
    expect(screen.queryByText('Hủy phòng')).toBeNull()
    expect(screen.queryByText('Bắt đầu thi')).toBeNull()
  } finally {
    previous.forEach(([obj, key], i) => {
      const descriptor = descriptors[i]
      if (descriptor) Object.defineProperty(obj, key, descriptor)
      else Reflect.deleteProperty(obj, key)
    })
  }
})

it.each([
  ['rush', undefined, /Ba câu, mỗi câu 15 giây/, /Qua 2\/3 câu/],
  ['survival', undefined, /Giữ vững 6 chặng/, /Qua 2\/6 chặng/],
  ['survival', 4, /Giữ vững 4 chặng/, /Qua 2\/4 chặng/],
  ['coop', undefined, /Cả lớp cần 10 chặng/, /Qua 2\/6 chặng/],
] as const)(
  'shows %s progress and duration for wave setting %s',
  async (game, waves, hint, progress) => {
    const { v, show } = fixture('w')
    v.room.state = 'IN_PROGRESS'
    v.room.settings = { ...roomDefaults, game, pace: 'full', waves }
    v.rows = [{ phase: 'RUNNING', round: 2, id: 'p', score: summarize([], 1), revision: 3, at: 10 }]
    show()
    await screen.findByText('Đã kết nối')
    expect(screen.getByText(hint)).toBeTruthy()
    expect(screen.getByText(progress)).toBeTruthy()
    if (game !== 'rush') expect(screen.getByText(/Đầy đủ/)).toBeTruthy()
  },
)
it('links the preceding and following rounds and preserves the roster of a tournament', async () => {
  const { v, show } = fixture()
  v.room.settings = { ...roomDefaults, game: 'tournament', rounds: 3 }
  v.room.state = 'FINISHED'
  v.room.history = [{ roomId: 'first', points: { p: 6000, q: 4500 } }]
  v.room.next = 'third'
  show()
  await screen.findByText('Đã kết nối')
  expect(screen.getByText(/Vòng 2\/3/)).toBeTruthy()
  expect(screen.getByText(/giữ sẵn sàng từ vòng trước/)).toBeTruthy()
  expect(el('Xem vòng 1').getAttribute('href')).toBe('/rooms/first')
  expect(el('Vào vòng tiếp theo').getAttribute('href')).toBe('/rooms/third')
  expect(screen.queryByText('Tạo vòng tiếp theo')).toBeNull()
})
