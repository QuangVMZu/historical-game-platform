// @vitest-environment jsdom
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { services, useIdentity } from '../apps/web/src/services'
import { validateBrowserProfile } from '../apps/web/src/browser-profile'
import { destination } from '../apps/web/src/App'
const env = { profile: 'test', projectId: 'demo-hanh-trinh', origin: location.origin }
const current = { ...env, browserOrigin: location.origin, authenticated: true, guest: false }
const me = { name: 'Đào', reduceMotion: false, role: 'player' as const, revision: 1 }
const response = (data: unknown, status = 200, version = '2.3') =>
  Response.json(
    { data },
    { status, headers: { 'x-an-binh-version': version, 'x-request-id': 'id_123abc' } },
  )
const fetcher = vi.fn()
const queue = (...data: unknown[]) =>
  data.forEach((d) => fetcher.mockResolvedValueOnce(d instanceof Response ? d : response(d)))
beforeEach(() => {
  vi.stubGlobal('__BROWSER_PROFILES__', [env])
  vi.stubGlobal('fetch', fetcher)
  useIdentity.setState({ me: null, guest: false, loading: false, error: '' })
})
afterEach(() => {
  vi.unstubAllGlobals()
  fetcher.mockReset()
})
it('rejects mismatched project, profile and origin before login', () => {
  expect(validateBrowserProfile(current, location.origin)).toEqual({ ...env, local: true })
  for (const bad of [
    { projectId: 'demo-other' },
    { profile: 'local' },
    { browserOrigin: 'https://example.test' },
  ])
    expect(() => validateBrowserProfile({ ...current, ...bad }, location.origin)).toThrow()
  expect(() => validateBrowserProfile(current, 'http://other')).toThrow()
})
it('fails closed when a response decoder rejects untrusted environment data', async () => {
  const api = services()
  queue({ ...current, projectId: 'demo-other' })
  await api.retry()
  expect(useIdentity.getState().error).toMatch(/môi trường/)
})
it('handles a non-Error thrown while reading the session response', async () => {
  const api = services()
  const malformed = response(current)
  Object.defineProperty(malformed, 'headers', {
    get() {
      throw 'unexpected non-Error'
    },
  })
  queue(malformed)
  await api.retry()
  expect(useIdentity.getState()).toMatchObject({
    error: expect.stringMatching(/Chưa kết nối/),
    me: null,
    loading: false,
  })
})
it('bounds next to internal supported routes and their exact query formats', () => {
  for (const good of [
    '/staff',
    '/classroom?tab=create',
    '/classroom?tab=results',
    '/classroom?tab=open',
    '/classroom?tab=join&watch=1',
    '/classroom?code=ABC234',
    '/rooms?code=ABC234&watch=1',
    '/admin/defense',
    '/host',
    '/defense/tutorial',
    '/admin/users',
    '/campaigns',
  ]) {
    expect(destination(good)).toBe(good === '/staff' ? '' : good)
  }
  for (const bad of [
    null,
    '//example.test',
    '/classroom?tab=create&next=//example.test',
    '/classroom?tab=create#private',
    '/classroom?watch=1',
    '/classroom?code=a',
    'javascript:alert(1)',
    '/staff?next=/staff',
    '/rooms?code=ABC234&watch=0',
  ])
    expect(destination(bad)).toBe('')
})
it('uses only same-origin HTTP sessions and restores guest identifiers across tabs', async () => {
  const api = services(),
    empty = { ...current, authenticated: false }
  queue(empty, empty, {}, me, {}, me, {}, me, {}, current, me)
  await api.retry()
  expect(useIdentity.getState().me).toBeNull()
  await api.enter('guest')
  expect(useIdentity.getState().guest).toBe(true)
  await api.enter('login', ' x ', '')
  expect(useIdentity.getState().guest).toBe(false)
  await api.enter('register')
  await api.logout()
  expect(useIdentity.getState().me).toBeNull()
  await api.enter('guest')
  expect(useIdentity.getState().me).toEqual(me)
  expect(fetcher.mock.calls.map((c) => c[0])).toEqual(
    [
      'session',
      'session',
      'guest',
      'me',
      'login',
      'me',
      'register',
      'me',
      'logout',
      'session',
      'me',
    ].map((n) => '/api/v1/' + (n === 'me' ? n : 'auth/' + n)),
  )
  for (const [, opts] of fetcher.mock.calls) {
    expect(opts.credentials).toBe('same-origin')
    expect(opts.redirect).toBe('error')
    expect(opts.headers['X-An-Binh']).toBe('2.3')
    expect(opts.headers.Authorization).toBeUndefined()
  }
})
it('loads, updates, queries and handles stale responses', async () => {
  const api = services()
  queue(current, me, { ...me, name: 'Cúc' }, { rooms: 1 }, { revision: 1 })
  await api.retry()
  expect(useIdentity.getState().me).toEqual(me)
  await api.update('Cúc', false)
  expect(fetcher.mock.calls[2][1].method).toBe('PATCH')
  expect(useIdentity.getState().me?.name).toBe('Cúc')
  expect(await api.summary()).toEqual({ rooms: 1 })
  expect(await api.request('/student/sync', { id: 'room' })).toEqual({ revision: 1 })
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe('/student/sync')
  queue(current, {}, response({}, 200, '2.2'))
  await api.retry()
  expect(useIdentity.getState().error).toMatch(/hồ sơ/)
  await api.retry()
  expect(useIdentity.getState().error).toMatch(/phiên bản/)
  fetcher.mockRejectedValueOnce(Error())
  await api.retry()
  expect(useIdentity.getState().error).toMatch(/kết nối/)
  queue(current, response({}, 401))
  await api.retry()
  expect(useIdentity.getState().error).toMatch(/hết hạn/)
  expect(useIdentity.getState().me).toBeNull()
})
it('classifies inaccessible Auth, invalid credentials, expired identity, throttling and denial', async () => {
  const api = services()
  for (const [path, status, pattern] of [
    ['/auth/login', 401, /mật khẩu/],
    ['/auth/login', 403, /từ chối/],
    ['/auth/register', 400, /tạo tài khoản/],
    ['/auth/login', 503, /xác thực/],
    ['/rooms/defense', 429, /nhanh/],
    ['/me', 502, /kết nối/],
    ['/desk', 403, /từ chối/],
  ] as const) {
    queue(response({}, status))
    await expect(api.request(path)).rejects.toThrow(pattern)
  }
  fetcher.mockResolvedValueOnce(new Response('invalid', { headers: { 'x-an-binh-version': '2.3' } }))
  await expect(api.request('/me')).rejects.toThrow(/kết nối/)
})
it('serializes simultaneous guest enrollment and returns safe errors without a correlation ID', async () => {
  const api = services()
  const lock = vi.fn((_name: string, work: () => Promise<void>) => work())
  vi.stubGlobal('navigator', { locks: { request: lock } })
  queue({ ...current, authenticated: false }, {}, me)
  await api.enter('guest')
  expect(lock).toHaveBeenCalledOnce()
  queue(
    Response.json({ message: 'Đã đủ chỗ.' }, { status: 409, headers: { 'x-an-binh-version': '2.3' } }),
  )
  await expect(api.request('/rooms/defense')).rejects.toThrow('Đã đủ chỗ.')
})
it('discards stale reads and refreshes cached pages and other tabs without sharing credentials', async () => {
  const api = services(),
    postMessage = vi.fn(),
    close = vi.fn()
  const channels: { onmessage: () => void }[] = []
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      onmessage = () => {}
      constructor() {
        channels.push(this)
      }
      close = close
      postMessage = postMessage
    },
  )
  queue(current, current, me)
  const off = api.listen()
  await api.retry()
  expect(useIdentity.getState().me).toEqual(me)
  queue(current, { ...me, name: 'Lan' })
  channels[0].onmessage()
  await vi.waitFor(() => expect(useIdentity.getState().me?.name).toBe('Lan'))
  queue({ ...current, authenticated: false })
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  await vi.waitFor(() => expect(useIdentity.getState().loading).toBe(false))
  expect(useIdentity.getState().me).toBeNull()
  queue({}, me, {})
  await api.enter('login')
  await api.logout()
  expect(postMessage.mock.calls).toEqual([['refresh'], ['refresh']])
  off()
  expect(close).toHaveBeenCalledOnce()
})
