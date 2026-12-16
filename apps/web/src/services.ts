import { create } from 'zustand'
import { profile, type Profile } from '../../../packages/contracts/src'
import { validateBrowserProfile, type BrowserProfile } from './browser-profile'

export type Identity = {
  me: Profile | null
  loading: boolean
  error: string
  environment?: BrowserProfile
  guest?: boolean
}
export const useIdentity = create<Identity>(() => ({ me: null, loading: true, error: '' }))
const apiVersion = import.meta.env.ONLINE ? '2.4-pc1' : '2.3'
const expired = import.meta.env.ONLINE
  ? 'Phiên đã hết hạn hoặc máy chủ đã khởi động lại. Phòng cũ trong bộ nhớ không thể khôi phục sau khi máy chủ tắt. Hãy đăng nhập lại.'
  : 'Phiên đã hết hạn hoặc bị thu hồi. Hãy đăng nhập lại.'
const stale = 'Giao diện và máy chủ khác phiên bản. Hãy tải lại trang trước khi tiếp tục.'
const unavailable = 'Chưa kết nối được máy chủ. Kiểm tra dịch vụ rồi thử lại.'
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    id?: string,
  ) {
    super(message + (id && /^[\w-]{6,64}$/.test(id) ? ' Mã tra cứu ' + id + '.' : ''))
  }
}

function explain(path: string, status: number, message: string) {
  if (status === 429) return 'Bạn thao tác quá nhanh. Vui lòng thử lại sau một phút.'
  if (status === 401 && path === '/auth/login')
    return 'Email hoặc mật khẩu chưa đúng. Kiểm tra tài khoản của đúng môi trường.'
  if (status === 401) return expired
  if (import.meta.env.ONLINE && status === 404 && path === '/rooms/defense')
    return 'Không tìm thấy phòng. Phòng đã đóng, hết hạn hoặc máy chủ đã khởi động lại.'
  if (path === '/auth/register' && status < 500)
    return 'Chưa thể tạo tài khoản. Hãy kiểm tra thông tin hoặc dùng tài khoản sẵn có.'
  if (path.startsWith('/auth/'))
    return status === 403
      ? 'Yêu cầu đăng nhập bị từ chối. Hãy mở đúng địa chỉ trò chơi.'
      : 'Dịch vụ xác thực chưa sẵn sàng. Hãy thử lại sau.'
  if (status >= 500) return unavailable
  return message || 'Yêu cầu bị từ chối.'
}

export function services() {
  let version = 0
  let channel: BroadcastChannel | undefined
  function fail(error: string) {
    version++
    useIdentity.setState({ me: null, guest: false, error, loading: false })
  }
  async function request(path: string, body?: object, key: string = crypto.randomUUID()) {
    const seq = version
    const sync = path === '/student/sync'
    const res = await fetch(sync ? path : '/api/v1' + path, {
      method: body ? (path === '/me' ? 'PATCH' : 'POST') : 'GET',
      headers: {
        'X-An-Binh': apiVersion,
        ...(body ? { 'Content-Type': 'application/json', 'Idempotency-Key': key } : {}),
      },
      signal: AbortSignal.timeout(sync ? 3000 : 12000),
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      body: JSON.stringify(body),
    }).catch(() => {
      throw new ApiError(0, unavailable)
    })
    if (res.status < 500 && res.headers.get('X-An-Binh-Version') !== apiVersion) {
      if (seq === version) fail(stale)
      throw new ApiError(res.status, stale)
    }
    const json = await res.json().catch(() => null)
    if (!res.ok) {
      const reason = new ApiError(
        res.status,
        explain(path, res.status, json?.message),
        res.headers.get('x-request-id') ?? undefined,
      )
      if (seq === version && res.status === 401 && !path.startsWith('/auth/')) fail(reason.message)
      throw reason
    }
    if (!json || !('data' in json)) throw new ApiError(0, unavailable)
    return json.data
  }
  async function sessionInfo() {
    const data = await request('/auth/session')
    const environment = validateBrowserProfile(data, location.origin)
    return { environment, authenticated: data.authenticated, guest: data.guest }
  }
  async function load(seq: number, info: Awaited<ReturnType<typeof sessionInfo>>) {
    if (seq !== version) return
    try {
      const me = info.authenticated ? profile.parse(await request('/me')) : null
      if (seq === version)
        useIdentity.setState({
          me,
          guest: info.guest,
          environment: info.environment,
          error: '',
          loading: false,
        })
    } catch {
      if (seq === version) fail('Đã xác thực nhưng chưa tải được hồ sơ. Kiểm tra kết nối rồi thử lại.')
    }
  }
  async function sync() {
    const seq = ++version
    useIdentity.setState({ loading: true, me: null, error: '' })
    try {
      await load(seq, await sessionInfo())
    } catch (e) {
      if (seq === version) fail(e instanceof Error ? e.message : unavailable)
    }
  }
  function exclusive(work: () => Promise<void>) {
    return navigator.locks ? navigator.locks.request('an-binh.session', work) : work()
  }
  return {
    request,
    listen() {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('an-binh.identity')
        channel.onmessage = () => void sync()
      }
      const restored = (e: PageTransitionEvent) => {
        if (e.persisted) void sync()
      }
      window.addEventListener('pageshow', restored)
      void sync()
      return () => {
        version++
        channel?.close()
        window.removeEventListener('pageshow', restored)
      }
    },
    retry: sync,
    enter(mode: 'guest' | 'login' | 'register', email = '', password = '') {
      return exclusive(async () => {
        const seq = ++version
        if (mode === 'guest') {
          const active = await sessionInfo()
          if (active.authenticated) return load(seq, active)
        }
        await request('/auth/' + mode, mode === 'guest' ? {} : { email: email.trim(), password })
        channel?.postMessage('refresh')
        await load(seq, {
          authenticated: true,
          guest: mode === 'guest',
          environment: useIdentity.getState().environment!,
        })
      })
    },
    logout: () =>
      exclusive(async () => {
        await request('/auth/logout', {})
        version++
        useIdentity.setState({ me: null, guest: false, loading: false, error: '' })
        channel?.postMessage('refresh')
      }),
    async update(name: string, reduceMotion: boolean) {
      const seq = version
      const me = profile.parse(await request('/me', { name, reduceMotion }))
      if (seq === version) useIdentity.setState({ me })
    },
    summary: (): Promise<{ users: number; roles: number; rooms: number }> => request('/admin/summary'),
  }
}
export type Services = ReturnType<typeof services>
