// @vitest-environment jsdom
import type { ReactElement } from 'react'
import { it, afterEach, vi, expect } from 'vitest'
import { useIdentity } from '../apps/web/src/services'
import type { ClassroomSession } from '../apps/web/src/ClassroomAccess'
const { paint } = vi.hoisted(() => ({ paint: vi.fn() }))
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: paint }) }))
vi.mock('../apps/web/src/DefenseRoom', () => ({ default: () => null }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.resetModules()
  history.replaceState({}, '', '/')
})
it('keeps the single-room browser on the classroom adapter and rejects unrelated paths', async () => {
  history.replaceState({}, '', '/classroom?code=ABCD23')
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const send = vi.fn(async (path: string) =>
    Response.json({
      data:
        path === '/student/session'
          ? { code: 'ABCD23', room: 'abc' }
          : { room: { id: 'abc' }, revision: 2, online: [] },
    }),
  )
  vi.stubGlobal('fetch', send)
  await import('../apps/web/src/student')
  await vi.waitFor(() => expect(paint).toHaveBeenCalledTimes(1))
  const view = paint.mock.calls[0][0] as ReactElement<{
    children: ReactElement<{ session: ClassroomSession }>
  }>
  const session = view.props.children.props.session
  expect(location.pathname).toBe('/classroom/abc')
  await expect(session.request('/desk', {})).rejects.toThrow(/phòng thi/)
  await expect(session.request('/rooms/defense')).rejects.toThrow()
  await session.request('/rooms/defense', { type: 'JOIN' })
  expect(session.gateway!.room).toBe('abc')
  const data = await session.gateway!.sync()
  expect(data.online).toEqual([])
  await session.request('/rooms/defense', { type: 'LEAVE' })
  expect(session.gateway!.room).toBeUndefined()
  expect(send.mock.calls.map((c) => c[0])).toEqual([
    '/student/session',
    '/student/command',
    '/student/sync',
    '/student/command',
  ])
})
it.each([200, 403])('provides a recovery message when the invitation has expired %s', async (status) => {
  vi.stubGlobal('fetch', async () => Response.json({ message: 'Lỗi phiên' }, { status }))
  await import('../apps/web/src/student')
  await vi.waitFor(() => expect(paint).toHaveBeenCalledTimes(1))
  expect(paint.mock.calls[0][0].type).toBe('main')
  const reload = vi.fn()
  vi.stubGlobal('location', { reload })
  paint.mock.calls[0][0].props.children.props.children.at(-1).props.onClick()
  expect(reload).toHaveBeenCalledOnce()
})
it('turns a code-only LAN root invitation into a classroom route', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.stubGlobal('fetch', async () => Response.json({ data: { code: 'ABC234' } }))
  await import('../apps/web/src/student')
  await vi.waitFor(() => expect(paint).toHaveBeenCalledOnce())
  expect(location.pathname + location.search).toBe('/classroom?code=ABC234')
})
it.each(['new', 'retained', 'staff', 'failed'])(
  'direct entry verifies the same-origin guest before joining %s',
  async (kind) => {
    history.replaceState({}, '', '/student.html?code=ABCD23')
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const env = { profile: 'test', projectId: 'demo-hanh-trinh', origin: location.origin }
    vi.stubGlobal('__BROWSER_PROFILES__', [env])
    useIdentity.setState({ me: null, loading: true, error: '' })
    const send = vi.fn(async (path: string, options: RequestInit) => {
      const data = path.endsWith('/auth/session')
        ? {
            ...env,
            browserOrigin: location.origin,
            guest: kind === 'retained',
            authenticated: kind !== 'new',
          }
        : path.endsWith('/me')
          ? { role: kind === 'staff' ? 'host' : 'player', name: 'Lớp', revision: 0, reduceMotion: false }
          : path === '/student/session'
            ? { code: 'ABCD23', room: 'abc' }
            : { online: ['P'], revision: 1 }
      if (path === '/student/sync') expect(JSON.parse(String(options.body))).toEqual({ id: 'abc' })
      return Response.json(
        { data },
        { status: kind === 'failed' ? 503 : 200, headers: { 'x-an-binh-version': '2.3' } },
      )
    })
    vi.stubGlobal('fetch', send)
    await import('../apps/web/src/student')
    await vi.waitFor(() => expect(paint).toHaveBeenCalledOnce())
    const calls = send.mock.calls.map((c) => c[0])
    expect(calls.includes('/api/v1/auth/guest')).toBe(kind === 'new')
    if (kind === 'failed' || kind === 'staff') {
      expect(calls).not.toContain('/student/session')
      expect(paint.mock.calls[0][0].type).toBe('main')
    } else {
      expect(calls).toContain('/student/session')
      const { session } = paint.mock.calls[0][0].props.children.props
      expect((await session.gateway.sync()).online).toEqual(['P'])
    }
  },
)
