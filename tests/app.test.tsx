// @vitest-environment jsdom

import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { App } from '../apps/web/src/App'
import { ApiError, useIdentity, type Services } from '../apps/web/src/services'
vi.mock('../apps/web/src/DefenseRoom', () => ({ default: () => <p>class-screen</p> }))
vi.mock('../apps/web/src/DefenseEditor', () => ({ default: () => <p>editor-screen</p> }))
vi.mock('../apps/web/src/Defense', () => ({ default: () => <p>defense-screen</p> }))
vi.mock('../apps/web/src/Desk', () => ({ default: () => <p>desk-screen</p> }))
vi.mock('../apps/web/src/Rooms', () => ({ default: () => <p>rooms-screen</p> }))
vi.mock('../apps/web/src/Game', () => ({ default: () => <p>game-screen</p> }))
vi.mock('../apps/web/src/Campaign', () => ({
  Campaign: () => null,
  SessionPage: () => <p>play-screen</p>,
}))
const me = { name: 'Mây', role: 'player' as const, revision: 0, reduceMotion: false }
function show(path: string, props: Partial<Services> = {}) {
  const session = {
    request: vi.fn(),
    listen: vi.fn(),
    retry: vi.fn(),
    enter: vi.fn(),
    logout: vi.fn(),
    update: vi.fn(),
    summary: vi.fn(),
    ...props,
  }
  render(
    <MemoryRouter initialEntries={[path]}>
      <App session={session} />
    </MemoryRouter>,
  )
  return session
}
beforeEach(() => useIdentity.setState({ loading: false, me: null, error: '', guest: false }))
afterEach(cleanup)
it('supports chapter selection and help', async () => {
  const u = userEvent.setup()
  show('/')
  await u.click(screen.getByText('Kinh tế và biến đổi xã hội'))
  expect(screen.getByText(/An Bình có thêm/)).toBeTruthy()
  await u.click(
    screen
      .getAllByRole('link', { name: 'Hướng dẫn' })
      .find((el) => el.getAttribute('href') === '/help')!,
  )
  expect(await screen.findByText('Sổ tay hành trình')).toBeTruthy()
})
it.each([
  ['/?room=VNR202', /Mã VNR/],
  ['/?room=x', /không hợp lệ/],
  ['/no', /Không tìm thấy/],
  ['/profile', /Mật khẩu/],
] as const)('handles %s', async (path, text) => {
  show(path)
  expect(await screen.findByText(text)).toBeTruthy()
})
it.each(['login', 'register', 'guest'])('explains %s errors', async (mode) => {
  const enter = vi.fn().mockRejectedValue(Error())
  show('/' + mode, { enter })
  fireEvent.submit(screen.getByRole('button').closest('form')!)
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(enter.mock.calls[0][0]).toBe(mode)
})
it('redirects signed-in visitors', async () => {
  useIdentity.setState({ me })
  show('/login')
  expect(await screen.findByText('Hồ sơ của bạn')).toBeTruthy()
})
it('handles native input, invalid, offline, retry, log out and preference', async () => {
  const u = userEvent.setup()
  useIdentity.setState({ me })
  const update = vi.fn().mockRejectedValueOnce(Error()).mockResolvedValue(undefined)
  show('/profile', { update, logout: vi.fn().mockRejectedValue(Error()) })
  const input = screen.getByLabelText('Biệt danh'),
    save = screen.getByText('Lưu thay đổi')
  await u.clear(input)
  await u.type(input, '<')
  await u.click(save)
  expect(screen.getByText(/Nhập biệt danh/)).toBeTruthy()
  await u.clear(input)
  await u.type(input, 'Tây')
  await u.click(screen.getByRole('checkbox'))
  await u.click(save)
  expect(await screen.findByText(/Không lưu/)).toBeTruthy()
  await u.click(save)
  expect(await screen.findByText(/Đã lưu/)).toBeTruthy()
  expect(update).toHaveBeenCalledWith('Tây', true)
  await u.click(screen.getByText('Đăng xuất'))
  expect(await screen.findByText(/Không thể đăng xuất/)).toBeTruthy()
})
it('protects staff route even when logged in', () => {
  useIdentity.setState({ me })
  show('/admin')
  expect(screen.getByText('Không có quyền truy cập')).toBeTruthy()
})
it('renders counts after recovering', async () => {
  useIdentity.setState({ me: { ...me, role: 'admin', reduceMotion: true } })
  show('/admin', {
    summary: vi.fn().mockRejectedValueOnce(Error()).mockResolvedValue({ users: 7, rooms: 3, roles: 5 }),
  })
  fireEvent.click(await screen.findByText('Thử lại'))
  expect(await screen.findByText(/Phòng · 3/)).toBeTruthy()
})
it('announces pending identity', () => {
  useIdentity.setState({ loading: true })
  show('/')
  expect(screen.getByRole('status')).toBeTruthy()
})
it('offers retry after network loss', () => {
  useIdentity.setState({ error: 'Mất mạng' })
  const s = show('/')
  fireEvent.click(screen.getByText('Thử lại'))
  expect(s.retry).toHaveBeenCalled()
})

it.each(['admin', 'editor', 'reviewer', 'host', 'player', 'spectator'] as const)(
  'chooses staff actions by role %s',
  async (role) => {
    useIdentity.setState({ me: { ...me, role } })
    const logout = vi.fn().mockRejectedValue(Error())
    show('/staff', { logout })
    expect(!!screen.queryByText('Tạo phòng thi')).toBe(['admin', 'host'].includes(role))
    expect(!!screen.queryByText('Quản lý câu hỏi')).toBe(['admin', 'editor', 'reviewer'].includes(role))
    if (role === 'player') {
      const guard = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
      fireEvent.click(screen.getByText('Đăng xuất'))
      expect(logout).not.toHaveBeenCalled()
      fireEvent.click(screen.getByText('Đăng xuất'))
      guard.mockRestore()
    } else fireEvent.click(screen.getByText('Đăng xuất'))
    expect(await screen.findByText(/Phiên không hợp lệ/)).toBeTruthy()
  },
)
it('shows a local operator hint when staff credentials fail on a protected link', async () => {
  const enter = vi.fn().mockRejectedValue(Error())
  show('/admin/defense', { enter })
  fireEvent.submit((await screen.findByLabelText('Email')).closest('form')!)
  expect((await screen.findByRole('alert')).textContent).toContain('staff:status')
  expect(enter).toHaveBeenCalledTimes(1)
})
it('prevents a guest joining as host and retains the anonymous session', async () => {
  useIdentity.setState({ me })
  show('/classroom?tab=create')
  expect((await screen.findByRole('alert')).textContent).toContain('không có quyền')
})
it('retries an anonymous entry without asking for a password', async () => {
  const enter = vi.fn().mockRejectedValue(Error())
  show('/classroom?tab=join', { enter })
  fireEvent.click(await screen.findByText('Thử lại'))
  await screen.findByRole('alert')
  expect(enter.mock.calls).toEqual([['guest'], ['guest']])
})
it('displays continued progress and the three lesson anchors', async () => {
  useIdentity.setState({ me })
  show('/', { request: vi.fn().mockResolvedValue({ solo: { id: 'current' } }) })
  expect((await screen.findByText('Tiếp tục')).getAttribute('href')).toBe('/defense/play/current')
  fireEvent.click(screen.getByText('Lợi ích và liên minh'))
  expect(screen.getByText(/Nông dân muốn bán/)).toBeTruthy()
})
it.each([
  ['/login', 'host', 'Tạo phòng thi'],
  ['/staff?next=%2Fadmin%2Fdefense', 'editor', 'editor-screen'],
  ['/staff?next=%2Fclassroom%3Ftab%3Dcreate', 'admin', 'class-screen'],
  ['/staff?next=%2Fclassroom%3Ftab%3Djoin', 'spectator', 'class-screen'],
  ['/staff?next=%2Fclassroom%3Ftab%3Dresults', 'editor', /không có quyền/],
  ['/staff?next=%2Fadmin%2Fdefense', 'host', /không có quyền/],
  ['/profile', 'admin', 'Ngân hàng câu hỏi'],
  ['/profile', 'reviewer', 'Biên tập nội dung'],
  ['/admin', 'editor', 'desk-screen'],
  ['/room/abc234/team', 'player', 'rooms-screen'],
  ['/join/abc234', 'player', 'rooms-screen'],
  ['/spectate/abc234', 'spectator', 'rooms-screen'],
  ['/join', 'player', 'rooms-screen'],
  ['/host/rooms/' + 'A'.repeat(20), 'host', 'rooms-screen'],
  ['/results/' + 'A'.repeat(20), 'player', 'play-screen'],
  ['/defense/tutorial', 'player', 'defense-screen'],
  ['/tutorial', 'player', 'game-screen'],
  ['/practice', 'player', 'game-screen'],
] as const)('restores authorized route %s as %s', async (path, role, screenName) => {
  useIdentity.setState({ me: { ...me, role } })
  show(path)
  expect(await screen.findByText(screenName)).toBeTruthy()
})
it.each([
  ['/defense', 'Vào với vai trò khách'],
  ['/host', 'Đăng nhập'],
  ['/admin', 'Đăng nhập'],
  ['/legacy', 'Thống Nhất'],
])('guards direct access %s', async (path, heading) => {
  if (path === '/legacy') history.replaceState({}, '', path)
  show(path)
  expect(await screen.findAllByText(heading)).toBeTruthy()
  history.replaceState({}, '', '/')
})
it('returns an expired session to the staff entrance after a successful explicit sign-out', async () => {
  const assign = vi.fn(),
    reload = vi.fn()
  vi.stubGlobal('location', { search: '', assign, reload })
  try {
    useIdentity.setState({ me: null, guest: false, error: 'Phiên hết hạn.' })
    show('/staff', { logout: vi.fn().mockResolvedValue(undefined) })
    fireEvent.click(screen.getByText('Tải lại trang'))
    expect(reload).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByText('Đăng nhập lại'))
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/staff'))
  } finally {
    vi.unstubAllGlobals()
  }
})
it('allows explicit guest-to-staff switch without logging out and reports a denied form', async () => {
  useIdentity.setState({
    me,
    guest: true,
    environment: { profile: 'test', projectId: 'demo-test', origin: location.origin, local: true },
  })
  const enter = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(401, 'Đăng nhập thất bại.'))
    .mockResolvedValueOnce(undefined)
  const s = show('/login', { enter })
  const toggle = () => fireEvent.click(screen.getByText('Đổi sang tài khoản giảng viên'))
  toggle()
  fireEvent.click(screen.getByText('Giữ phiên khách'))
  toggle()
  fireEvent.submit(screen.getByLabelText('Email').closest('form')!)
  expect((await screen.findByRole('alert')).textContent).toMatch(/thất bại/)
  fireEvent.submit(screen.getByLabelText('Email').closest('form')!)
  await screen.findByText('Đổi sang tài khoản giảng viên')
  expect(s.logout).not.toHaveBeenCalled()
})
it('keeps guest progress after a canceled logout and recovers an expired staff session', async () => {
  useIdentity.setState({ me, guest: true })
  const guard = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
  const s = show('/profile')
  fireEvent.click(screen.getByText('Đăng xuất'))
  expect(s.logout).not.toHaveBeenCalled()
  guard.mockRestore()
  cleanup()
  useIdentity.setState({ me: null, guest: false, error: 'Phiên hết hạn.' })
  const t = show('/staff', { logout: vi.fn().mockRejectedValue(new Error()) })
  fireEvent.click(screen.getByText('Đăng nhập lại'))
  await vi.waitFor(() => expect(t.retry).toHaveBeenCalled())
})
