// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { type PropsWithChildren } from 'react'
import { useIdentity, type Services } from '../apps/web/src/services'
import { roomDefaults } from '../packages/contracts/src/room'
import { anBinhVersion } from '../packages/contracts/src/defense-content'
import { initial, begin, versions, legacyVersions } from '../packages/game-rules/src/defense'
import {
  type ClassResult,
  type ClassView,
  type ClassroomIntent,
} from '../packages/contracts/src/defense-room'
import DefenseRoom from '../apps/web/src/DefenseRoom'
import { Player, Report } from '../apps/web/src/DefenseRoomPlay'
import type { FieldProps } from '../apps/web/src/DefenseField'

vi.mock('../apps/web/src/DefenseField', () => ({
  default: ({ battle, children, onExit, send, waiting, syncState }: PropsWithChildren<FieldProps>) => (
    <div data-sync-state={syncState}>
      <span>
        {battle.phase} · {battle.tick}
      </span>
      <button onClick={onExit}>Thoát</button>
      {waiting && <p>Đã giữ vững · Chờ đợt kế</p>}
      <button onClick={() => send({ type: 'BUY', site: 0, kind: 'MILITIA' })}>Mua</button>
      {children}
    </div>
  ),
}))
afterEach(() => {
  cleanup()
  sessionStorage.removeItem('an-binh:choice:Q:q1')
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const id = 'B'.repeat(20)
const row: ClassResult = {
  id: 'P',
  name: 'Sen',
  status: 'WON',
  hp: 90,
  rank: 1,
  knowledge: 2000,
  defense: 900,
  score: 9600,
  revision: 50,
  wave: 4,
  prevented: 73,
  leaked: 9,
  correct: 15,
  wrong: 0,
  expired: 0,
  skipped: 0,
  unissued: 0,
  unanswered: 0,
  digest: 'abc',
}
function fixture(owner = true) {
  const now = Date.now()
  const view: ClassView = {
    now,
    pid: owner ? 'host' : 'P',
    owner,
    clock: { elapsed: -3000, index: -1, closes: 0 },
    room: {
      id,
      code: 'ABCXYZ',
      state: 'LOBBY',
      settings: roomDefaults,
      revision: 2,
      starts: 0,
      ends: now + 7200000,
      updated: now,
      pauseAt: 0,
      frozen: 0,
      pauseLog: [],
      versions: { ...versions, content: 'demo' },
      version: 'demo',
      locked: false,
      protected: false,
      roster: [
        { id: 'P', name: 'Sen', watch: false, ready: true },
        { id: 'Q', name: 'Mây', watch: true, ready: false },
      ],
    },
  }
  const request = vi.fn(async (_: string, cmd: ClassroomIntent): Promise<unknown> => {
    if (cmd.type === 'HISTORY') return { rooms: [view.room] }
    if (cmd.type === 'RELEASES') return [{ version: 'demo', name: 'Mẫu', active: true }]
    if (cmd.type === 'REPLAY')
      return { frames: [begin({ ...initial(0), phase: 'PREPARE' })], score: 9600, digest: 'abc' }
    if (cmd.type === 'EXPORT') return { name: 'x.' + cmd.format, file: 'YQ==' }
    return structuredClone(view)
  })
  useIdentity.setState({
    environment: { profile: 'test', origin: location.origin, projectId: 'demo-hanh-trinh', local: true },
    loading: false,
    error: '',
    me: { name: 'Sen', revision: 0, role: owner ? 'host' : 'player', reduceMotion: true },
  })
  const session = { request } as unknown as Services
  const show = (where = '/classroom/' + id) =>
    render(
      <MemoryRouter initialEntries={[where]}>
        <DefenseRoom session={session} />
      </MemoryRouter>,
    )
  return { view, session, request, show }
}
const click = async (s: string) => {
  const button = await screen.findByRole('button', { name: s })
  await act(async () => fireEvent.click(button))
}
it.each([true, false])('routes the V1 sample through its original path, spectator %s', async (watch) => {
  const { session, request } = fixture(false)
  function Destination() {
    const route = useLocation()
    return <output>{route.pathname + route.search}</output>
  }
  render(
    <MemoryRouter initialEntries={['/classroom?code=vnr202' + (watch ? '&watch=1' : '')]}>
      <Destination />
      <DefenseRoom session={session} />
    </MemoryRouter>,
  )
  expect(screen.queryByRole('checkbox')).toBeNull()
  await click('Tham gia')
  expect(screen.getByText('/rooms?code=VNR202' + (watch ? '&watch=1' : ''))).toBeTruthy()
  expect(request.mock.calls.every(([, cmd]) => cmd.type === 'HISTORY')).toBe(true)
})
it('archives closed and cancelled rooms while retaining the published table', async () => {
  const { show, view, request } = fixture()
  view.room.state = 'FINISHED'
  view.results = [row]
  show()
  await screen.findByText('9600')
  await click('Lưu trữ phòng')
  expect(request.mock.calls.at(-1)![1]).toMatchObject({ type: 'ARCHIVE', revision: 2 })
  view.room.state = 'CANCELLED'
  delete view.results
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(await screen.findByText(/Phòng đã hủy/)).toBeTruthy()
})
function questionFixture() {
  const f = fixture(false)
  const { view } = f
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    value: function (this: HTMLDialogElement) {
      this.open = true
    },
    configurable: true,
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    value: function (this: HTMLDialogElement) {
      this.open = false
    },
    configurable: true,
  })
  view.room.state = 'IN_PROGRESS'
  view.clock = { elapsed: 5000, index: 1, closes: view.now + 25000 }
  view.play = {
    attemptId: 'Q',
    revision: 4,
    status: 'PLAYING',
    battle: { ...initial(0), phase: 'QUESTION' },
    question: {
      id: 'q1',
      prompt: 'Câu kiểm thử',
      tier: 0,
      options: ['Một', 'Hai', 'Ba', 'Bốn'].map((text) => ({ id: text, text })),
    },
  }
  return f
}
it('retains a selection through a pause and requests only a view when resynchronizing', () => {
  const { view } = questionFixture()
  const send = vi.fn()
  const props = {
    view,
    send,
    enter: vi.fn(),
    exit: vi.fn(),
    elapsed: view.clock.elapsed,
    error: '',
    busy: false,
  }
  const { rerender, container } = render(<Player {...props} />)
  const choice = () => screen.getAllByRole('radio')[1] as HTMLInputElement
  fireEvent.click(choice())
  view.room.state = 'PAUSED'
  rerender(<Player {...props} stale />)
  expect(container.querySelector('[data-sync-state="reconnecting"]')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toContain('Chủ phòng đã tạm dừng')
  expect(choice().disabled).toBe(true)
  expect(choice().checked).toBe(true)
  expect(send).not.toHaveBeenCalled()
  view.room.state = 'IN_PROGRESS'
  rerender(<Player {...props} stale error="Mất kết nối" />)
  fireEvent.click(screen.getByRole('button', { name: 'Đồng bộ lại' }))
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'VIEW', id })
  rerender(<Player {...props} />)
  expect(container.querySelector('[data-sync-state="online"]')).toBeTruthy()
  expect(choice().checked).toBe(true)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByRole('button', { name: 'Xác nhận' })).toBeTruthy()
})
it('handles on-page game input, missed question and a private confirmation', async () => {
  const { view, show, request } = questionFixture()
  show()
  await screen.findByText('Câu kiểm thử')
  fireEvent.click(screen.getAllByRole('radio')[1])
  if (!view.play) throw new Error('Expected an active question')
  view.play.feedback = { correct: true, credits: 20, points: 80 }
  await click('Xác nhận')
  expect(request.mock.calls.at(-1)![1]).toMatchObject({ type: 'ANSWER', prompt: 'q1', option: 'Hai' })
  expect(await screen.findByText(/Xem lời giải sau/)).toBeTruthy()
  view.play.status = 'LOST'
  await act(async () => {
    window.dispatchEvent(new Event('online'))
  })
  expect(await screen.findByText(/Bạn có thể theo dõi/)).toBeTruthy()
})
it('opens a pinned room, copies the invitation, checks blocked controls and removes listeners', async () => {
  const { request, show, view } = fixture()
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
    configurable: true,
  })
  Object.defineProperty(window, 'confirm', { value: vi.fn(() => true), configurable: true })
  show('/classroom')
  await screen.findByText('Mẫu · Hiện hành')
  await click('Mở phòng học')
  await click('Sao chép liên kết')
  expect(await screen.findByText('Đã sao chép')).toBeTruthy()
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith(location.origin + '/classroom?code=ABCXYZ')
  await click('Khóa phòng')
  await click('Mời Sen ra')
  await click('Hủy phòng')
  await click('Bắt đầu trận')
  expect(request.mock.calls.map((c) => c[1].type)).toEqual(
    expect.arrayContaining(['CREATE', 'LOCK', 'KICK', 'CANCEL', 'START']),
  )
  Object.assign(view, { online: ['P'], progress: [row] })
  view.room.state = 'IN_PROGRESS'
  view.clock = { elapsed: 100, index: 0, closes: view.now + 5000 }
  view.room.revision++
  await act(async () => window.dispatchEvent(new Event('online')))
  await click('Chế độ máy chiếu')
  await click('Thu nhỏ')
  await click('Tạm dừng')
  await click('Dừng trận')
  view.room.state = 'PAUSED'
  view.room.pauseAt = view.now
  await act(async () => window.dispatchEvent(new Event('online')))
  await click('Tiếp tục')
  await act(async () => window.dispatchEvent(new Event('offline')))
  expect(screen.getByRole('alert').textContent).toMatch(/mất kết nối/)
  await click('Tải lại')
})
it('joins via the invitation and leaves without stale subscriptions', async () => {
  const { request, show } = fixture(false)
  show('/classroom?code=ABCXYZ')
  expect(((await screen.findByLabelText('Mã phòng')) as HTMLInputElement).value).toBe('ABCXYZ')
  await click('Tham gia')
  await click('Hủy sẵn sàng')
  await click('Rời phòng')
  expect(request.mock.calls.map((c) => c[1].type)).toEqual(
    expect.arrayContaining(['JOIN', 'READY', 'LEAVE']),
  )
  await screen.findByText('Phòng của bạn')
})
it('reconciles a failed portal command and failed room read', async () => {
  const { request, show } = fixture()
  show('/classroom')
  await screen.findByText('Mẫu · Hiện hành')
  await click('Vào phòng')
  await click('Tạo phòng')
  request.mockRejectedValueOnce(Error('Trùng tên.'))
  await click('Mở phòng học')
  expect(screen.getByRole('alert').textContent).toMatch(/Trùng tên/)
  request.mockRejectedValueOnce(Error('Lost'))
  await click('Mở phòng học')
  await screen.findByText(/Kết nối bị gián đoạn/)
  request.mockResolvedValueOnce(fixture().view).mockRejectedValueOnce(Error('Không tìm thấy.'))
  await click('Mở phòng học')
  await screen.findByText('Không tìm thấy.')
  await click('Tải lại')
  await screen.findByText('Mã vào phòng')
})
it('keeps a signed-in player on the correct wave and supports temporary exit and abandonment', async () => {
  const { view, show, request } = fixture(false)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    value: function (this: HTMLDialogElement) {
      this.open = true
    },
    configurable: true,
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    value: function (this: HTMLDialogElement) {
      this.open = false
    },
    configurable: true,
  })
  const consent = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  view.room.state = 'IN_PROGRESS'
  view.clock = { elapsed: 80100, index: 4, closes: view.now + 30000 }
  view.play = {
    attemptId: 'T',
    revision: 2,
    status: 'PLAYING',
    battle: { ...initial(0), phase: 'PREPARE' },
  }
  show()
  await click('Mua')
  await click('Thoát')
  await click('Tiếp tục chơi')
  await click('Thoát')
  await click('Bỏ cuộc')
  expect(consent).toHaveBeenCalledWith('Xác nhận bỏ cuộc?')
  expect(request.mock.calls.map((c) => c[1].type)).not.toContain('ABANDON')
  await click('Bỏ cuộc')
  expect(request.mock.calls.map((c) => c[1].type)).toEqual(expect.arrayContaining(['BUY', 'ABANDON']))
  await click('Rời tạm thời')
  await screen.findByText('Phòng của bạn')
})
it('renders the settlement and paused state without paid input', () => {
  const { view } = fixture(false)
  view.room.state = 'IN_PROGRESS'
  view.clock.index = 7
  view.play = {
    attemptId: 'X',
    revision: 5,
    status: 'PLAYING',
    battle: { ...initial(0), phase: 'SETTLE' },
  }
  const props = {
    view,
    busy: false,
    error: '',
    enter: vi.fn(),
    send: vi.fn(),
    exit: vi.fn(),
    elapsed: 149000,
  }
  const mounted = render(<Player {...props} />)
  expect(screen.getByText(/Đợt kế tiếp/)).toBeTruthy()
  view.clock.index = 6
  mounted.rerender(<Player {...props} elapsed={148500} />)
  expect(screen.getByText(/Chờ đợt kế/)).toBeTruthy()
  expect(screen.queryByText(/Đợt kế tiếp/)).toBeNull()
  view.room.state = 'PAUSED'
  mounted.rerender(<Player {...props} />)
  expect(screen.getByText(/Chủ phòng đã tạm dừng/)).toBeTruthy()
  view.room.state = 'IN_PROGRESS'
  view.clock.index = 0
  view.play.battle = { ...initial(0), phase: 'PREVIEW' }
  mounted.rerender(<Player {...props} elapsed={0} />)
  expect(screen.getByText(/Ba câu hỏi sẽ mở/)).toBeTruthy()
  view.clock.index = 39
  view.play.battle = { ...initial(0), wave: 4, phase: 'SETTLE' }
  mounted.rerender(<Player {...props} elapsed={794000} />)
  expect(screen.getByText('Chờ kết quả trận phòng')).toBeTruthy()
  expect(screen.queryByText(/Đợt kế tiếp/)).toBeNull()
  expect(props.send).not.toHaveBeenCalled()
})
it('retains source ranks during filtering and opens both downloads and print', async () => {
  const { view, session, request } = fixture()
  view.results = [row, { ...row, id: 'Q', rank: null, name: 'Mây', score: null, status: 'LOST' }]
  Object.defineProperties(URL, {
    createObjectURL: { configurable: true, value: () => 'blob:report' },
    revokeObjectURL: { configurable: true, value: () => {} },
  })
  const output = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const print = vi.spyOn(window, 'print').mockImplementation(() => {})
  render(<Report session={session} view={view} />)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Chưa có' } })
  expect(screen.getByText(/Không có biệt danh/)).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Sen' } })
  expect(screen.getByText('9600').closest('tr')?.dataset.match).toBe('true')
  await click('Tải CSV')
  await click('Tải XLSX')
  await click('In hoặc lưu PDF')
  expect(output).toHaveBeenCalledTimes(2)
  expect(print).toHaveBeenCalledTimes(1)
  request.mockRejectedValueOnce(Error())
  await click('Tải CSV')
  expect(screen.getByRole('alert').textContent).toMatch(/Không tải/)
})
it('shows own private review and validates the replay digest before opening', async () => {
  const { view, session, request } = fixture(false)
  view.results = [row]
  view.play = {
    attemptId: 'T',
    revision: 1,
    battle: initial(0),
    status: 'WON',
    review: [
      {
        prompt: 'Bài thử',
        choice: 'B',
        outcome: 'wrong',
        correct: false,
        answer: 'D',
        explanation: 'Ví dụ',
        source: 'Mẫu',
      },
    ],
  }
  render(<Report session={session} view={view} />)
  request.mockResolvedValueOnce({ frames: [], digest: 'bad' })
  await click('Phát lại')
  expect(screen.getByRole('alert').textContent).toMatch(/bản ghi/)
  await click('Phát lại')
  await waitFor(() => expect(screen.getByText(/Phát lại V2/)).toBeTruthy())
  await click('Dừng')
  fireEvent.change(screen.getByLabelText('Tua Đợt'), { target: { value: '211' } })
  expect(screen.getByText(/ACTIVE · 211/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Tua Đợt'), { target: { value: '12' } })
  expect(screen.getByText(/ACTIVE · 12/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Chọn Đợt'), { target: { value: '0' } })
  await click('Đóng')
  expect(screen.getByText(/Bài thử/)).toBeTruthy()
})
it('keeps single-chapter results public while limiting explanations to the learner', () => {
  const { view, session } = fixture(false)
  Object.assign(view.room, {
    version: anBinhVersion,
    state: 'FINISHED',
    linked: false,
    closedAt: view.now,
  })
  view.results = [row, { ...row, id: 'R', rank: 2, score: 9100, name: 'Hoa' }]
  view.play = {
    attemptId: 'result',
    revision: 50,
    battle: initial(0),
    status: 'WON',
    settlements: [
      {
        wave: 0,
        tick: 360,
        prevented: 9,
        leaked: 1,
        hp: 90,
        total: 10,
        defense: 180,
        combat: { received: 30, healed: 10, disabled: 1, health: [], ledger: 1 },
      },
    ],
    review: [
      {
        prompt: 'Bài cá nhân',
        choice: 'A',
        correct: true,
        outcome: 'correct',
        answer: 'A',
        explanation: 'Giải thích dành riêng cho học viên',
        source: 'Mẫu',
      },
    ],
  }
  const { rerender } = render(<Report session={session} view={view} />)
  expect(screen.getByText('Xem lại câu hỏi')).toBeTruthy()
  expect(screen.getByText(/Đơn vị mất 30 HP/)).toBeTruthy()
  expect(screen.getByText(/Giải thích dành riêng/)).toBeTruthy()
  rerender(<Report session={session} view={view} publicOnly />)
  expect(screen.getByText('Hạng 1')).toBeTruthy()
  expect(screen.getByText('Hạng 2')).toBeTruthy()
  expect(screen.queryByText(/đồng hạng/)).toBeNull()
  expect(screen.queryByText(/Giải thích dành riêng/)).toBeNull()
  expect(screen.queryByText('Phát lại')).toBeNull()
  expect(screen.queryByText('Tải CSV')).toBeNull()
})
it('stops an incomplete legacy replay at its recorded limit and allows restarting it', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
  const { view, session, request } = fixture(false)
  const battle = begin({ ...initial(0, legacyVersions.rules), phase: 'PREPARE' })
  view.room.state = 'FINISHED'
  view.results = [{ ...row, score: null, rank: null, status: 'ABANDONED' }]
  view.play = { battle, attemptId: 'legacy', revision: 3, status: 'ABANDONED' }
  request.mockResolvedValueOnce({ frames: [battle], digest: row.digest, score: null, limits: [2] })
  render(<Report view={view} session={session} />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Phát lại' }))
  })
  expect(screen.getByText('Phát lại V2.0 · Điểm trận phòng —')).toBeTruthy()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  expect(screen.getByText('ACTIVE · 2')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Xem lại' }))
  expect(screen.getByText('ACTIVE · 0')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Dừng' })).toBeTruthy()
  expect(request).toHaveBeenCalledTimes(1)
})
