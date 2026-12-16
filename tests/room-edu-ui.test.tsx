// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ApiError, useIdentity } from '../apps/web/src/services'
import { roomDefaults } from '../packages/contracts/src/room'
import { initial, versions } from '../packages/game-rules/src/defense'
import { anBinhVersion } from '../packages/contracts/src/defense-content'
import {
  type ClassLookup,
  type ClassView,
  type ClassroomIntent,
  type TeacherRow,
} from '../packages/contracts/src/defense-room'
import { Monitor } from '../apps/web/src/DefenseRoomMonitor'
import DefenseRoom from '../apps/web/src/DefenseRoom'
import { Report } from '../apps/web/src/DefenseRoomPlay'
import { privateOrigin, commandKey } from '../apps/web/src/ClassroomAccess'

afterEach(() => {
  cleanup()
  sessionStorage.removeItem('an-binh:projector:' + id)
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const id = 'M'.repeat(20)
const empty = { correct: 0, wrong: 0, expired: 0, skipped: 0, unanswered: 0, unissued: 15 }
const mock = () => {
  const now = Date.now()
  const row: TeacherRow = {
    id: 'p',
    name: 'An Bình',
    revision: 1,
    status: 'PLAYING',
    wave: 0,
    hp: 100,
    submitted: 0,
    pending: 1,
    resolved: 0,
    knowledge: 0,
    defense: 0,
    totalSlots: 45,
    provisional: 0,
    lastSync: now,
    ...empty,
    unissued: 44,
    chapters: [
      {
        chapter: 0,
        hp: 100,
        status: 'PLAYING',
        knowledge: 0,
        defense: 0,
        ...empty,
        waves: [{ wave: 0, ...empty, knowledge: 0, defense: 0 }],
      },
    ],
  }
  const view: ClassView = {
    owner: true,
    pid: 'host',
    now,
    clock: { elapsed: 7000, index: 1, closes: now + 23000 },
    room: {
      id,
      code: 'ABC234',
      version: anBinhVersion,
      state: 'IN_PROGRESS',
      settings: { ...roomDefaults, capacity: 45 },
      updated: now,
      starts: now - 7000,
      ends: now + 788000,
      pauseAt: 0,
      frozen: 0,
      revision: 1,
      protected: false,
      locked: false,
      linked: true,
      versions: { ...versions, content: anBinhVersion },
      pauseLog: [],
      roster: [
        { id: 'p', name: 'An Bình', ready: true, watch: false },
        { id: 'q', name: 'Đào', ready: false, watch: false },
        { id: 's', name: 'Máy chiếu', ready: false, watch: true },
      ],
    },
    teacher: [
      row,
      {
        ...row,
        id: 'q',
        name: 'Đào',
        submitted: 1,
        pending: 0,
        resolved: 1,
        unissued: 44,
        correct: 1,
        provisional: 80,
        knowledge: 80,
      },
    ],
    pulse: { total: 2, submitted: 1, now, revision: 1 },
  }
  const lookup: ClassLookup = {
    title: 'Phòng An Bình',
    capacity: 45,
    chapter: 0,
    allowSpectators: true,
    occupied: 2,
    linked: true,
    state: 'LOBBY',
    protected: true,
    locked: false,
    version: anBinhVersion,
  }
  const request = vi.fn(async (_path: string, cmd: ClassroomIntent): Promise<unknown> => {
    if (cmd.type === 'HISTORY')
      return { rooms: cmd.cursor ? [] : [view.room], cursor: cmd.cursor ? undefined : id }
    if (cmd.type === 'RELEASES') return [{ version: anBinhVersion, name: 'Mẫu chung', active: true }]
    if (cmd.type === 'LOOKUP') return structuredClone(lookup)
    if (cmd.type === 'PULSE') return view.pulse
    return structuredClone(view)
  })
  useIdentity.setState({
    environment: { profile: 'test', origin: location.origin, projectId: 'demo-hanh-trinh', local: true },
    loading: false,
    error: '',
    me: { name: 'An Bình', role: 'host', reduceMotion: false, revision: 0 },
  })
  return { request, row, view, lookup }
}

function dialog() {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value: function () {
        this.open = true
      },
    },
    close: {
      configurable: true,
      value: function () {
        this.open = false
      },
    },
  })
}

const mount = (
  f: ReturnType<typeof mock>,
  path = '/classroom/' + id,
  gateway?: { code: string; room?: string; sync: () => Promise<{ revision: number; online: string[] }> },
) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <DefenseRoom
        session={{ request: (path, body) => f.request(path, body as ClassroomIntent), gateway }}
      />
    </MemoryRouter>,
  )
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const pick = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

it('accepts only a private IPv4 origin and generates an opaque command key', () => {
  expect(privateOrigin('http://192.168.0.9:8765/')).toBe('http://192.168.0.9:8765')
  expect(privateOrigin('http://10.12.1.4:4000')).toBeTruthy()
  expect(privateOrigin('http://172.16.0.10:5678')).toBeTruthy()
  for (const v of [
    'http://127.0.0.1:5678',
    'http://10.0.0.1:65536',
    'http://172.32.0.1:8714',
    'http://192.168.5.333:4321',
    'http://localhost:1234/',
    'http://8.8.8.8:1234',
  ])
    expect(privateOrigin(v)).toBe('')
  expect(commandKey()).toMatch(/^[a-f0-9]{32}$/)
  expect(commandKey()).not.toBe(commandKey())
})

it('shows only available data, filters the roster, and opens an accessible detail view', () => {
  dialog()
  const { view } = mock(),
    reload = vi.fn(),
    kick = vi.fn()
  const props = { view, online: ['p'], stale: false, busy: false, reload, kick }
  const { rerender } = render(<Monitor {...props} />)
  expect(screen.getByText('Tổng lượt nộp')).toBeTruthy()
  expect(screen.getByText(/Đã nộp 1\/2/)).toBeTruthy()
  const count = () => document.querySelectorAll('[data-mon-row]').length
  expect(count()).toBe(3)
  pick('Tìm biệt danh', 'An BÌnh')
  expect(count()).toBe(1)
  click('Xem chi tiết An Bình')
  expect(screen.getByRole('dialog').textContent).toContain('Đang mở')
  expect(screen.getByRole('dialog').textContent).toContain('—')
  click('Đóng chi tiết')
  pick('Tìm biệt danh', '')
  click('Xem chi tiết Đào')
  expect(screen.getByRole('dialog').textContent).toContain('100%')
  fireEvent(document.querySelector('dialog')!, new Event('cancel', { bubbles: true }))
  pick('Sắp xếp học viên', 'points')
  expect(document.querySelector('[data-mon-row]')?.textContent).toContain('Đào')
  pick('Sắp xếp học viên', 'name')
  for (const [k, n] of [
    ['offline', 1],
    ['pending', 1],
    ['stopped', 0],
    ['finished', 0],
    ['watch', 1],
  ] as const) {
    pick('Lọc trạng thái', k)
    expect(count()).toBe(n)
  }
  pick('Lọc trạng thái', 'all')
  click('Đồng bộ lại')
  expect(reload).toHaveBeenCalled()
  rerender(
    <Monitor
      {...props}
      stale
      view={{ ...view, room: { ...view.room, linked: false, state: 'LOBBY' }, teacher: [] }}
    />,
  )
  expect(screen.getByText('Chậm cập nhật')).toBeTruthy()
  pick('Lọc trạng thái', 'waiting')
  expect(count()).toBe(1)
  const consent = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  click('Mời Đào ra')
  expect(consent).toHaveBeenCalledWith('Mời Đào ra khỏi phòng?')
  expect(kick).not.toHaveBeenCalled()
  expect(count()).toBe(1)
  click('Mời Đào ra')
  expect(kick).toHaveBeenCalledWith('q')
})

it('distinguishes a paused learner, a stopped learner and a viewer between questions', () => {
  dialog()
  const { view } = mock()
  view.room.linked = false
  view.room.state = 'PAUSED'
  view.clock.index = 4
  view.teacher = view.teacher!.map((s) => ({
    ...s,
    totalSlots: 15,
    pending: 0,
    unissued: 15 - s.resolved,
    lastSync: s.id === 'p' ? 0 : s.lastSync,
    status: s.id === 'p' ? 'PLAYING' : 'ABANDONED',
  }))
  const props = { view, online: ['p'], busy: false, reload: vi.fn(), kick: vi.fn() }
  const { rerender } = render(<Monitor {...props} stale />)
  const rows = () => Array.from(document.querySelectorAll('[data-mon-row]'))
  expect(rows()[0].textContent).toContain('Đang nối lại')
  expect(rows()[0].textContent).toContain('Tạm dừng')
  expect(rows()[1].textContent).toContain('Đã dừng')
  expect(rows()[2].textContent).toContain('Chỉ xem')
  expect(rows()[2].querySelector('button')).toBeNull()
  expect(screen.queryByLabelText('Đã nộp câu đang mở')).toBeNull()
  expect(screen.queryByRole('button', { name: /Mời .* ra/ })).toBeNull()
  rerender(<Monitor {...props} stale={false} />)
  click('Xem chi tiết An Bình')
  const detail = screen.getByRole('dialog')
  expect(detail.textContent).toContain('Trực tuyến · Lần cập nhật gần nhất —')
  expect(detail.textContent).toContain('Chưa cộng điểm bảo toàn cuối trận.')
  click('Đóng chi tiết')
  pick('Lọc trạng thái', 'stopped')
  expect(rows()).toHaveLength(1)
  expect(rows()[0].textContent).toContain('Đào')
})

it('preserves roster ordering across partial deltas and drops monitoring on revocation', async () => {
  const f = mock()
  const first = f.request.getMockImplementation()!
  let turns = 0
  f.request.mockImplementation(async (path, cmd) => {
    if (cmd.type === 'MONITOR') {
      if (++turns === 1) {
        expect(cmd.known).toMatchObject({ p: 1, q: 1 })
        return {
          ...f.view,
          now: Date.now(),
          teacher: [
            {
              ...f.row,
              revision: 2,
              submitted: 1,
              correct: 1,
              resolved: 1,
              pending: 0,
              knowledge: 80,
              provisional: 80,
            },
          ],
        }
      }
      throw Error('Bạn không có quyền truy cập.')
    }
    return first(path, cmd)
  })
  mount(f)
  await screen.findByText('Theo dõi phòng')
  await waitFor(
    () => expect(document.querySelector('[data-mon-row="1"]')?.getAttribute('data-submitted')).toBe('1'),
    { timeout: 2800 },
  )
  expect(document.querySelectorAll('[data-submitted]').length).toBe(2)
  await screen.findByText(/Đã mất quyền theo dõi/, {}, { timeout: 3200 })
  expect(document.querySelector('[data-monitor]')).toBeNull()
})
it('publishes a code-only private invitation in a linked lobby and advances without new enrollment', async () => {
  const f = mock()
  f.view.room.state = 'LOBBY'
  mount(f, '/classroom?tab=create')
  await screen.findByText(/Mẫu chung/)
  pick('Chương ôn tập', '2')
  pick('Phạm vi thi', 'all')
  expect(screen.getByText(/39 phút 45 giây/)).toBeTruthy()
  pick('Mã tùy chọn', 'abc234')
  fireEvent.click(screen.getByLabelText('Khóa phòng ngay khi tạo'))
  click('Phòng đang mở')
  click('Kết quả các phòng')
  click('Tất cả')
  click('Mở phòng thi')
  await screen.findByText('Mã vào phòng')
  expect(f.request.mock.calls.map((c) => c[1])).toContainEqual(
    expect.objectContaining({
      type: 'CREATE',
      chapter: 0,
      capacity: 45,
      locked: true,
      linked: true,
      code: 'ABC234',
    }),
  )
  expect(screen.queryByLabelText('Địa chỉ do lệnh cung cấp')).toBeNull()
  expect(document.querySelector('.class-invite')?.getAttribute('href')).toBe(
    location.origin + '/classroom?code=ABC234',
  )
  expect(document.querySelector('svg title')?.textContent).toMatch(/Mã QR vào phòng/)
  expect(screen.getByText('Chỉ máy này')).toBeTruthy()
  f.view.room.between = true
  f.view.room.state = 'FINISHED'
  f.view.room.revision++
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  click('Sang chương 2')
  await waitFor(() =>
    expect(f.request.mock.calls.at(-1)?.[1]).toMatchObject({ type: 'NEXT', id, revision: 2 }),
  )
  expect(document.querySelector('.class-review')).toBeNull()
})
it('validates a room passphrase and scopes the nickname to the automatic student session', async () => {
  const f = mock()
  f.view.owner = false
  f.view.pid = 'p'
  f.view.teacher = undefined
  f.view.room.state = 'LOBBY'
  const sync = vi.fn(async () => ({ revision: 1, online: ['p'] }))
  mount(f, '/classroom', { code: 'ABC234', sync })
  await screen.findByLabelText('Mật khẩu phòng')
  expect(screen.queryByText('Phòng của bạn')).toBeNull()
  expect(screen.queryByText('Chỉ xem và trình chiếu')).toBeNull()
  pick('Mật khẩu phòng', 'test-only')
  pick('Biệt danh', 'Mây  Bình')
  click('Tham gia')
  await screen.findByText('Mã vào phòng')
  expect(f.request.mock.calls.map((c) => c[1])).toContainEqual(
    expect.objectContaining({ type: 'JOIN', nickname: 'Mây Bình', watch: false }),
  )
  await waitFor(() => expect(sync).toHaveBeenCalled())
  await act(async () => {
    window.dispatchEvent(new Event('offline'))
  })
  expect(screen.getByRole('alert')).toBeTruthy()
  await act(async () => {
    window.dispatchEvent(new Event('online'))
  })
  expect(screen.queryByRole('alert')).toBeNull()
})
it('keeps shared ranks and a bounded podium for large tied linked reports', () => {
  const { view, row } = mock()
  view.owner = false
  view.pid = 'p'
  view.room.state = 'FINISHED'
  view.room.resultRevision = 12
  view.room.finalizedAt = Date.now()
  view.play = {
    attemptId: id,
    battle: initial(2),
    revision: 8,
    status: 'WON',
    review: [],
    settlements: [{ wave: 0, defense: 180, prevented: 9, leaked: 1, total: 10, hp: 90, tick: 360 }],
  }
  view.results = Array.from({ length: 45 }, (_, i) => ({
    ...row,
    id: i ? String(i) : 'p',
    name: 'An Bình ' + i,
    status: 'WON' as const,
    score: 9000,
    rank: 1,
    prevented: 260,
    leaked: 11,
    digest: 'test',
    subtotal: 9000,
    unissued: 0,
    correct: 38,
    wrong: 7,
  }))
  render(<Report session={{ request: async () => undefined }} view={view} />)
  expect(document.querySelectorAll('.edu-podium li')).toHaveLength(1)
  expect(screen.getByText(/45 người đồng hạng/)).toBeTruthy()
  expect(document.querySelectorAll('.class-scroll tbody tr')).toHaveLength(45)
  expect(document.querySelectorAll('.class-scroll tr[data-own=true]')).toHaveLength(1)
  expect(screen.queryByText('Tải CSV')).toBeNull()
})
it.each([
  ['CANCELLED', false, 1, true, false, /đã hủy/],
  ['ARCHIVED', false, 1, true, false, /kết thúc/],
  ['IN_PROGRESS', false, 1, true, false, /đã khóa/],
  ['LOBBY', true, 1, true, false, /đã khóa/],
  ['LOBBY', false, 45, true, false, /đủ chỗ/],
  ['LOBBY', false, 1, false, true, /không mở/],
  ['LOBBY', false, 1, true, false, /trùng biệt danh/],
] as const)(
  'explains rejected entry %s / %s / %d',
  async (state, locked, occupied, allowSpectators, watch, pattern) => {
    const f = mock()
    Object.assign(f.lookup, { state, locked, occupied, allowSpectators, protected: false })
    mount(f, '/classroom?tab=join&code=ABC234' + (watch ? '&watch=1' : ''))
    await screen.findByText(/45 chỗ/)
    pick('Biệt danh', 'Bình')
    expect(screen.queryByRole('checkbox')).toBeNull()
    f.request.mockRejectedValueOnce(Error('Lỗi.'))
    click('Tham gia')
    expect((await screen.findByRole('alert')).textContent).toMatch(pattern)
    expect(f.request.mock.calls.at(-1)?.[1]).toMatchObject({ type: 'JOIN', watch })
  },
)
it('requires a room password only when needed, normalizes a name and respects authoritative errors', async () => {
  const f = mock()
  mount(f, '/classroom?tab=join')
  await screen.findByText('Xem thêm')
  click('Xem thêm')
  await waitFor(() => expect(screen.queryByText('Xem thêm')).toBeNull())
  pick('Mã phòng', 'ABC234')
  await screen.findByLabelText('Mật khẩu phòng')
  fireEvent.submit(screen.getByLabelText('Biệt danh').closest('form')!)
  expect(await screen.findByText(/Phòng cần mật khẩu/)).toBeTruthy()
  pick('Mật khẩu phòng', 'abc123')
  pick('Biệt danh', ' _ ')
  click('Tham gia')
  await screen.findByText(/Biệt danh cần từ/)
  pick('Biệt danh', 'Mây Bình')
  f.request.mockRejectedValueOnce(new ApiError(409, 'Đã đủ chỗ.'))
  click('Tham gia')
  await screen.findByText('Đã đủ chỗ.')
  f.request.mockRejectedValueOnce(new Error('Thử lại.'))
  click('Tham gia')
  await screen.findByText(/Kiểm tra mật khẩu/)
})
it('reports a locked private lobby, supports another joined member, and separates public results', async () => {
  const f = mock()
  Object.assign(f.view.room, { state: 'LOBBY', protected: true, locked: true, roster: [] })
  mount(f)
  await screen.findByText('Đã khóa phòng')
  expect(screen.getByText('Cần ít nhất một học viên.')).toBeTruthy()
  await act(async () => {
    click('Mở khóa')
  })
  expect(f.request.mock.calls.at(-1)?.[1]).toMatchObject({ type: 'UNLOCK' })
  cleanup()
  const m = mock()
  Object.assign(m.view, { owner: false, pid: 'p', teacher: undefined, mine: m.row })
  m.view.room.state = 'LOBBY'
  mount(m)
  await screen.findByText('Tiến độ của tôi')
  await act(async () => {
    click('Hủy sẵn sàng')
  })
  expect(m.request.mock.calls.at(-1)?.[1]).toMatchObject({ type: 'READY', ready: false })
  cleanup()
  const pub = mock()
  mount(pub)
  await screen.findByText('Theo dõi phòng')
  click('Chế độ máy chiếu')
  pub.view.room.state = 'FINISHED'
  pub.view.results = []
  await act(async () => window.dispatchEvent(new Event('online')))
  expect(screen.queryByText('Tải CSV')).toBeNull()
  click('Thu nhỏ')
  expect(screen.getByText('Tải CSV')).toBeTruthy()
})
it('chooses inactive releases explicitly, rejects repeated creation, and exposes the matching student seat', async () => {
  const f = mock()
  f.view.room.between = true
  f.view.room.state = 'FINISHED'
  const original = f.request.getMockImplementation()!
  f.request.mockImplementation(async (path, cmd) => {
    if (cmd.type === 'RELEASES') return [{ version: anBinhVersion, name: 'Đã duyệt', active: false }]
    if (cmd.type === 'CREATE') throw new ApiError(409, 'Mã đã sử dụng.')
    return original(path, cmd)
  })
  mount(f, '/classroom?tab=open')
  await screen.findByText('Đã duyệt')
  pick('Bản phát hành đã duyệt', anBinhVersion)
  pick('Mã tùy chọn', 'MGAD78')
  pick('Mật khẩu (tùy chọn, từ 6 ký tự)', 'abcdef')
  click('Mở phòng thi')
  await screen.findByText(/Mã tùy chọn cần hợp lệ/)
  cleanup()
  const g = mock()
  g.lookup.linked = false
  mount(g, '/classroom', { code: 'ABC234', room: id, sync: async () => ({ revision: 1, online: [] }) })
  expect(await screen.findByText('Tiếp tục lượt của tôi')).toBeTruthy()
  await screen.findByText(/15 câu · 2\/45/)
})
function deferred() {
  let resolve!: (value: unknown) => void, reject!: (reason: unknown) => void
  const promise = new Promise<unknown>((ok, no) => {
    resolve = ok
    reject = no
  })
  return { resolve, reject, promise }
}
it('rejects stale reads while a command is pending and after the user changes rooms', async () => {
  const f = mock()
  mount(f)
  await screen.findByText('Theo dõi phòng')
  const read = deferred()
  f.request.mockImplementationOnce(async () => read.promise)
  click('Đồng bộ lại')
  await act(async () => window.dispatchEvent(new Event('online')))
  const write = deferred()
  f.request.mockImplementationOnce(async () => write.promise)
  click('Tạm dừng')
  await act(async () => window.dispatchEvent(new Event('online')))
  await act(async () => {
    read.resolve(f.view)
  })
  await act(async () => {
    write.resolve(f.view)
  })
  expect(f.request).toHaveBeenCalledTimes(3)
  const late = deferred()
  f.request.mockImplementationOnce(async () => late.promise)
  click('Đồng bộ lại')
  cleanup()
  await act(async () => {
    late.reject(new Error('late'))
  })
  expect(screen.queryByRole('alert')).toBeNull()
})
it('clears stale lookups, invites and invalid server responses as the typed code changes', async () => {
  const f = mock()
  const original = f.request.getMockImplementation()!
  f.request.mockImplementation(async (path, cmd) => {
    if (['LOOKUP', 'HISTORY', 'RELEASES'].includes(cmd.type)) throw Error('Kiểm tra kết nối.')
    return original(path, cmd)
  })
  mount(f, '/classroom')
  await screen.findByText('Kiểm tra kết nối.')
  click('Vào phòng')
  pick('Mã phòng', 'JHK234')
  await screen.findByText(/Không tìm thấy phòng/)
  click('Tham gia')
  await screen.findByRole('alert')
  pick('Mã phòng', 'VNR202')
  click('Tham gia')
  expect(screen.queryByLabelText('Biệt danh')).toBeNull()
})
it('polls authenticated membership, handles the public pulse and pauses on removed access', async () => {
  vi.useFakeTimers()
  const f = mock()
  Object.assign(f.view, { owner: false, pid: 's', teacher: undefined, pulse: undefined })
  const original = f.request.getMockImplementation()!
  let turn = 0
  f.request.mockImplementation(async (path, cmd) => {
    if (path === '/student/sync') {
      if (++turn === 1) return { revision: 1, online: ['p'] }
      if (turn === 2) throw Error()
      if (turn === 3) return { revision: 2, online: ['q'] }
      throw new ApiError(403, 'Bị mời ra.')
    }
    if (cmd.type === 'PULSE') return { total: 2, submitted: 1, now: Date.now(), revision: 1 }
    return original(path, cmd)
  })
  mount(f)
  const advance = async (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  await advance(1000)
  click('Chế độ máy chiếu')
  expect(screen.getByText(/1\/2 đã nộp/)).toBeTruthy()
  expect(screen.getByRole('progressbar', { name: 'Số bài đã nộp' })).toBeTruthy()
  await advance(900)
  expect(screen.getByRole('alert').textContent).toMatch(/mất kết nối/)
  await advance(5000)
  expect(screen.getByText(/mất quyền/)).toBeTruthy()
})
it('keeps teacher data current across a revision and revokes stale controls', async () => {
  vi.useFakeTimers()
  const f = mock()
  const original = f.request.getMockImplementation()!
  f.request.mockImplementation(async (path, cmd) => {
    if (cmd.type === 'MONITOR') f.view.room.revision++
    if (cmd.type === 'PAUSE') throw new ApiError(409, 'Đã thay đổi.')
    return original(path, cmd)
  })
  mount(f)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1030)
  })
  expect(document.querySelector('[data-monitor]')?.getAttribute('data-revision')).toBe('2')
  await act(async () => {
    click('Tạm dừng')
  })
  expect(screen.getByRole('alert').textContent).toMatch(/Đã thay đổi/)
  f.request.mockRejectedValueOnce(new ApiError(403, 'Không được phép.'))
  await act(async () => {
    click('Đồng bộ lại')
  })
  expect(screen.queryByText('Theo dõi phòng')).toBeNull()
})
it('keeps a held seat while reporting stale or delayed requests and accepts only the new revision', async () => {
  vi.useFakeTimers()
  const f = mock()
  f.view.room.state = 'LOBBY'
  mount(f)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10)
  })
  const older = structuredClone(f.view)
  older.room.revision = 0
  older.room.state = 'ARCHIVED'
  f.request.mockResolvedValueOnce(older)
  await act(async () => {
    click('Đồng bộ lại')
  })
  expect(screen.getByText('Theo dõi phòng')).toBeTruthy()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  await act(async () => {
    click('Mời Đào ra')
  })
  expect(f.request.mock.calls.at(-1)?.[1]).toMatchObject({ type: 'KICK', pid: 'q' })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4200)
  })
  expect(f.request.mock.calls.some((c) => c[0] === '/student/sync')).toBeTruthy()
})
