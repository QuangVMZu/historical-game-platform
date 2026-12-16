import { course, topic, lessons } from './course'
import { Preferences } from './Preferences'
import { lazy, Suspense, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router-dom'
import {
  BookOpen,
  ArrowRight,
  UserRound,
  LogOut,
  Compass,
  Mountain,
  Landmark,
  Waves,
  ArrowLeft,
  TriangleAlert,
} from 'lucide-react'
import { displayName, type Profile } from '../../../packages/contracts/src'
import { useIdentity, ApiError, type Services } from './services'
import Game from './Game'
import { Campaign, SessionPage } from './Campaign'

const DefenseRoom = lazy(() => import('./DefenseRoom'))
const DefenseEditor = lazy(() => import('./DefenseEditor'))
const Defense = lazy(() => import('./Defense'))
const Desk = lazy(() => import('./Desk'))
const deskPath =
  /^\/(?:admin\/(?:questions|campaigns|cards|reports|media|users|settings|audit)|host(?:\/report\/[A-Za-z0-9]{20})?|achievements|leaderboard)$/
const Rooms = lazy(() => import('./Rooms'))
type Props = { session: Services }
const chapters = [
  {
    name: 'Giữ mạch Trường Sơn',
    years: '1965 – 1968',
    icon: Mountain,
    description:
      'Giữa rừng sâu, hãy phân bổ hậu cần để giữ đường thông suốt và đưa từng chuyến hàng tới đích.',
  },
  {
    name: 'Bảo vệ Hà Nội',
    years: '1969 – 1973',
    icon: Waves,
    description:
      'Bên dòng sông Hồng, hãy cân nhắc khi nào cần gia cố và khi nào cần khôi phục các công trình.',
  },
  {
    name: 'Tổng tiến công',
    years: '1973 – 1975',
    icon: Landmark,
    description:
      'Kết nối các cột mốc và hoàn thành hành trình trong 55 ngày giả lập. Mỗi ngày trong trò chơi kéo dài tám giây.',
  },
]
const roleNames = {
  player: 'Người chơi',
  host: 'Người tổ chức',
  admin: 'Quản trị viên',
  editor: 'Biên tập viên',
  reviewer: 'Người duyệt',
  spectator: 'Người xem',
}
function Shell({ children }: { children: ReactNode }) {
  const { me, error, loading } = useIdentity()
  const { pathname } = useLocation()
  useEffect(() => {
    document.getElementById('main')?.focus()
  }, [pathname])
  return (
    <div className={'shell ' + (pathname === '/' ? 'front ' : '') + (me?.reduceMotion ? 'still' : '')}>
      <a className="skip" href="#main">
        Đến nội dung
      </a>
      <header>
        <Link className="brand" to="/" aria-label="Trang chủ">
          <img width="46" height="46" alt="" src="/dau.svg" />
          <span>{pathname === '/legacy' ? 'SỬ VIỆT' : 'AN BÌNH'}</span>
        </Link>
        <nav aria-label="Điều hướng">
          <NavLink to="/">Trang chủ</NavLink>
          <NavLink to="/classroom?tab=join">Vào phòng thi</NavLink>
          <NavLink to="/staff">Giảng viên</NavLink>
          <NavLink to="/help">
            <BookOpen size={18} />
            Hướng dẫn
          </NavLink>
        </nav>
        <Link className="account" to={me ? '/profile' : '/login'}>
          <UserRound size={19} />
          {me ? 'Hồ sơ' : 'Đăng nhập'}
        </Link>
      </header>
      <main tabIndex={-1} id="main">
        {error ? (
          <section className="panel">
            <h1>Kết nối gián đoạn</h1>
            <p role="alert">{error}</p>
            {children}
          </section>
        ) : loading ? (
          <p role="status">Đang mở sổ hành trình…</p>
        ) : (
          children
        )}
      </main>
    </div>
  )
}
function Home({ session }: { session: Services }) {
  const { me } = useIdentity()
  const [ongoing, continueRun] = useState('')
  const legacy = location.pathname === '/legacy'
  useEffect(() => {
    let active = true
    if (me && !legacy)
      session
        .request('/defense', { op: 'HOME' })
        .then((d) => {
          if (active && d.solo && !d.solo.closed) continueRun(d.solo.id)
        })
        .catch(() => {})
    return () => {
      active = false
    }
  }, [me, session, legacy])
  const [chapter, setChapter] = useState(0)
  const current = chapters[chapter]
  return (
    <>
      <div className="hero">
        <div className="overline">
          <span /> {legacy ? 'VIỆT NAM · 1965 – 1975' : course}
        </div>
        <h1>
          Hành trình
          <br />
          <em>{legacy ? 'Thống Nhất' : 'Triết học'}</em>
        </h1>
        {!legacy && <h2 className="ab-topic">{topic}</h2>}
        <p aria-live="polite">
          {legacy
            ? current.description
            : chapter === 0
              ? 'Từ câu chuyện làng An Bình, cùng tìm hiểu xã hội thay đổi như thế nào khi kinh tế phát triển. Trả lời câu hỏi để nhận quân phí và bảo vệ cứ điểm.'
              : lessons[chapter].opening}
        </p>
        {!legacy ? (
          <>
            <div className="actions v2-menu">
              <Link className="cta" to="/defense">
                Chơi cá nhân <ArrowRight size={19} />
              </Link>
              {ongoing && (
                <Link className="sub" to={'/defense/play/' + ongoing}>
                  Tiếp tục
                </Link>
              )}
              <Link className="sub" to="/defense/tutorial">
                <BookOpen size={18} />
                Hướng dẫn
              </Link>
            </div>
            <div className="v2-links">
              <Link to="/classroom?tab=join">
                Vào phòng thi <ArrowRight size={17} />
              </Link>
              <Link to="/staff">
                {me && !['player', 'spectator'].includes(me.role)
                  ? 'Bàn giảng viên'
                  : 'Đăng nhập dành cho giảng viên'}
              </Link>
            </div>
          </>
        ) : (
          <div className="actions">
            <Link className="cta" to="/tutorial">
              Bắt đầu chơi
              <ArrowRight size={20} />
            </Link>
            <Link className="sub" to="/campaigns">
              <Compass size={20} /> Chọn chiến dịch
            </Link>
          </div>
        )}
      </div>
      <section className="chapters" aria-label="Khám phá ba chương">
        {chapters.map(({ name, years, icon: Icon }, i) => (
          <button
            className="chapter"
            key={name}
            aria-pressed={chapter === i}
            onClick={() => setChapter(i)}
          >
            <Icon aria-hidden size={35} strokeWidth={1.4} />
            <span>
              <small>
                CHƯƠNG 0{i + 1} &nbsp; · &nbsp; {legacy ? years : '15 CÂU'}
              </small>
              <strong>{legacy ? name : lessons[i].short}</strong>
            </span>
          </button>
        ))}
      </section>
    </>
  )
}
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel">
      <Link className="back" to="/">
        <ArrowLeft size={16} /> Trang chủ
      </Link>
      <h1>{title}</h1>
      {children}
    </section>
  )
}
const teaching = (role: string) => ['host', 'admin'].includes(role)
const editing = (role: string) => ['admin', 'editor', 'reviewer'].includes(role)

// Accept only known same-app routes. Query strings must match the destination.
export function destination(next: string | null) {
  if (!next) return ''
  if (
    deskPath.test(next) ||
    /^\/(?:admin(?:\/defense)?|profile|campaigns|defense(?:\/tutorial|\/play\/[a-zA-Z0-9]{20})?|play\/[a-zA-Z0-9]{20}|(?:classroom|rooms)(?:\/[a-zA-Z0-9]{20})?)$/.test(
      next,
    )
  )
    return next
  if (/^\/classroom\/[a-zA-Z0-9]{20}\?project=1$/.test(next)) return next
  if (/^\/rooms\?code=[A-Z0-9]{6}(?:&watch=1)?$/.test(next)) return next
  if (/^\/classroom\?tab=(?:create|open|results)$/.test(next)) return next
  if (/^\/classroom\?(?:tab=join(?:&code=[A-Z0-9]{6})?|code=[A-Z0-9]{6})(?:&watch=1)?$/.test(next))
    return next
  return ''
}

function CredentialFields({ register = false }: { register?: boolean }) {
  const environment = useIdentity((s) => s.environment)
  return (
    <>
      {environment && (
        <small className="ab-environment">
          {environment.local ? 'Chỉ máy này' : 'Trực tuyến'} · {environment.projectId} ·{' '}
          {import.meta.env.ONLINE ? 'V2.4' : 'V2.3'}
        </small>
      )}
      <label>
        Email
        <input name="email" autoComplete="username" type="email" required maxLength={254} />
      </label>
      <label>
        Mật khẩu
        <input
          name="password"
          type="password"
          autoComplete={register ? 'new-password' : 'current-password'}
          required
          minLength={register ? 6 : undefined}
          maxLength={128}
        />
      </label>
    </>
  )
}
function accessError(error: unknown, operator = false) {
  const message =
    error instanceof ApiError ? error.message : 'Không thể kết nối. Hãy kiểm tra dịch vụ và thử lại.'
  return operator && !import.meta.env.ONLINE
    ? message + ' Người vận hành có thể kiểm tra bằng pnpm.cmd staff:status.'
    : message
}

function Enter({ session, mode }: Props & { mode: 'guest' | 'login' | 'register' }) {
  const { me, guest } = useIdentity()
  const [params] = useSearchParams()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const next = destination(params.get('next'))
  if (me && guest && mode === 'login') return <Staff session={session} />
  if (me) return <Navigate replace to={next || (me.role === 'player' ? '/profile' : '/staff')} />
  const title = { login: 'Đăng nhập', register: 'Tạo tài khoản', guest: 'Vào với vai trò khách' }[mode]
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      await session.enter(mode, String(data.get('email') ?? ''), String(data.get('password') ?? ''))
    } catch (err) {
      setError(accessError(err))
      setBusy(false)
    }
  }
  return (
    <Panel title={title}>
      <form onSubmit={submit}>
        {mode === 'guest' ? (
          <p>
            Phiên khách được lưu trong hồ sơ trình duyệt này. Dùng lại đúng hồ sơ để tiếp tục tiến độ.
            Nếu xóa dữ liệu trang, bạn sẽ mất quyền truy cập phiên.
          </p>
        ) : (
          <CredentialFields register={mode === 'register'} />
        )}
        {mode === 'register' && <small>Tối thiểu 6 ký tự. Chỉ dùng tài khoản thử nghiệm cục bộ.</small>}
        {mode === 'login' && (
          <Link className="textlink" to={'/staff' + location.search}>
            Đăng nhập dành cho giảng viên
          </Link>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="cta" disabled={busy}>
          {busy ? 'Đang kết nối…' : title} <ArrowRight size={18} />
        </button>
        {!import.meta.env.ONLINE && (
          <Link
            className="textlink"
            to={(mode === 'register' ? '/login' : '/register') + location.search}
          >
            {mode === 'register' ? 'Đã có tài khoản? Đăng nhập' : 'Tạo tài khoản mới'}
          </Link>
        )}
        {mode === 'login' && (
          <Link className="textlink" to={'/guest' + location.search}>
            Dùng phiên khách
          </Link>
        )}
      </form>
    </Panel>
  )
}
function JoinGuest({ session }: Props) {
  const [error, fail] = useState(false)
  const [round, retry] = useState(0)
  useEffect(() => {
    let live = true
    void Promise.resolve().then(async () => {
      if (live)
        await session.enter('guest').catch(() => {
          if (live) fail(true)
        })
    })
    return () => {
      live = false
    }
  }, [session, round])
  return (
    <Shell>
      <Panel title="Vào phòng thi">
        {error ? (
          <>
            <p role="alert">
              {import.meta.env.ONLINE
                ? 'Phiên cũ đã kết thúc hoặc máy chủ chưa sẵn sàng. Kiểm tra lại với giảng viên.'
                : 'Chưa tạo được phiên tham gia. Kiểm tra dịch vụ cục bộ.'}
            </p>
            {import.meta.env.ONLINE && (
              <button
                onClick={() =>
                  void session
                    .logout()
                    .then(() => location.assign('/classroom?tab=join'))
                    .catch(() => fail(true))
                }
              >
                Bỏ phiên cũ và vào lại
              </button>
            )}
            <button
              className="cta"
              onClick={() => {
                fail(false)
                retry(round + 1)
              }}
            >
              Thử lại
            </button>
          </>
        ) : (
          <p role="status">Đang mở phiên khách…</p>
        )}
        <Link to="/staff" className="textlink">
          Đăng nhập dành cho giảng viên
        </Link>
      </Panel>
    </Shell>
  )
}
function Staff({ session }: Props) {
  const { me, guest } = useIdentity()
  const [params] = useSearchParams()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [switching, change] = useState(false)
  const next = destination(params.get('next'))
  const teach = me && teaching(me.role)
  const edit = me && editing(me.role)
  const permitted =
    next === '/admin/defense'
      ? edit
      : next.startsWith('/classroom?tab=') && !next.startsWith('/classroom?tab=join')
        ? teach
        : true
  if (me && me.role !== 'player' && next && permitted) return <Navigate replace to={next} />
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    wait(true)
    fail('')
    try {
      await session.enter('login', String(form.get('email')), String(form.get('password')))
      change(false)
    } catch (err) {
      fail(accessError(err, true))
    } finally {
      wait(false)
    }
  }
  const signingIn = !me || (switching && guest)
  return (
    <Panel title={signingIn ? 'Đăng nhập dành cho giảng viên' : 'Bàn giảng viên'}>
      {me && !signingIn ? (
        <>
          <p>{roleNames[me.role]} · An Bình</p>
          {(!permitted || me.role === 'player') && (
            <p role="alert">
              Phiên này không có quyền vào trang yêu cầu.
              {guest
                ? ' Đổi sang tài khoản giảng viên để giữ lượt của khách, hoặc mở hồ sơ trình duyệt khác.'
                : ' Hãy kiểm tra vai trò đã được cấp.'}
            </p>
          )}
          <div className="ab-staff">
            {guest && (
              <button className="cta" onClick={() => change(true)}>
                Đổi sang tài khoản giảng viên
              </button>
            )}
            {me.role === 'spectator' && (
              <Link className="cta" to="/classroom?tab=join&watch=1">
                Xem phòng thi
              </Link>
            )}
            {edit && (
              <Link className="cta" to="/admin/defense">
                <BookOpen size={18} /> Quản lý câu hỏi
              </Link>
            )}
            {teach && (
              <>
                <Link className="cta" to="/classroom?tab=create">
                  Tạo phòng thi <ArrowRight size={18} />
                </Link>
                <Link className="textlink" to="/classroom?tab=open">
                  Phòng đang mở
                </Link>
                <Link className="textlink" to="/classroom?tab=results">
                  Kết quả các phòng
                </Link>
              </>
            )}
            {!import.meta.env.ONLINE && me.role === 'admin' && (
              <Link className="textlink" to="/admin">
                Quản trị hệ thống
              </Link>
            )}
          </div>
          {(teach || edit) && (
            <small>
              Ngân hàng 45 câu dùng chung cho luyện tập và thi. Người học có thể đã gặp câu hỏi trước khi
              vào phòng.
            </small>
          )}
          <button
            type="button"
            className="textlink"
            onClick={() => {
              if (
                me.role === 'player' &&
                !confirm('Nếu đang dùng phiên khách, bạn sẽ mất quyền truy cập tiến độ. Vẫn đăng xuất?')
              )
                return
              void session.logout().catch(() => fail('Phiên không hợp lệ. Hãy tải lại trang.'))
            }}
          >
            <LogOut size={18} /> Đăng xuất
          </button>
        </>
      ) : (
        <form onSubmit={login}>
          <CredentialFields />
          <button className="cta" disabled={busy}>
            {busy ? 'Đang đăng nhập…' : 'Đăng nhập'} <ArrowRight size={19} />
          </button>
          {switching && (
            <button type="button" className="textlink" disabled={busy} onClick={() => change(false)}>
              Giữ phiên khách
            </button>
          )}
          <small>
            Chỉ dùng tài khoản do người vận hành cấp cho máy chủ này. Mở riêng tệp tài khoản khớp với môi
            trường hiển thị ở trên.
          </small>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </Panel>
  )
}
function MyProfile({ session, me }: { session: Services; me: Profile }) {
  const [name, setName] = useState(me.name),
    [motion, setMotion] = useState(me.reduceMotion)
  const [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false)
  async function save(e: FormEvent) {
    e.preventDefault()
    const value = displayName.safeParse(name)
    if (!value.success) {
      setMessage(
        'Nhập biệt danh từ 2 đến 32 ký tự. Chỉ dùng chữ, số, khoảng trắng, dấu chấm, gạch dưới hoặc gạch ngang.',
      )
      return
    }
    setBusy(true)
    try {
      await session.update(value.data, motion)
      setName(value.data)
      setMessage('Đã lưu thay đổi.')
    } catch {
      setMessage('Không lưu được. Vui lòng thử lại.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Panel title="Hồ sơ của bạn">
      <p>{roleNames[me.role]}</p>
      <form onSubmit={save}>
        <label>
          Biệt danh
          <input
            value={name}
            onChange={(e) => {
              setMessage('')
              setName(e.target.value)
            }}
            maxLength={32}
            required
          />
        </label>
        <label className="line">
          <input
            type="checkbox"
            checked={motion}
            onChange={(e) => {
              setMessage('')
              setMotion(e.target.checked)
            }}
          />
          Giảm chuyển động
        </label>
        {message && <p role="status">{message}</p>}
        <button className="cta" disabled={busy}>
          Lưu thay đổi
        </button>
        <Link className="textlink" to="/achievements">
          Thành tựu
        </Link>
        <Link className="textlink" to="/leaderboard">
          Phòng đã tham gia
        </Link>
        {['host', 'admin'].includes(me.role) && (
          <Link className="textlink" to="/staff">
            Bàn giảng viên
          </Link>
        )}
        {['host', 'admin'].includes(me.role) && (
          <Link className="textlink" to="/host">
            Phòng của tôi
          </Link>
        )}
        {['editor', 'reviewer', 'admin'].includes(me.role) && (
          <Link className="textlink" to="/admin/defense">
            Ngân hàng câu hỏi
          </Link>
        )}
        {['editor', 'reviewer'].includes(me.role) && (
          <Link className="textlink" to="/admin/questions">
            Biên tập nội dung
          </Link>
        )}
        {!import.meta.env.ONLINE && me.role === 'admin' && (
          <Link className="textlink" to="/admin">
            Quản trị hệ thống
          </Link>
        )}
        <button
          type="button"
          className="textlink"
          onClick={() => {
            if (
              useIdentity.getState().guest &&
              !confirm('Đăng xuất sẽ làm mất quyền vào lại phiên khách. Vẫn đăng xuất?')
            )
              return
            void session.logout().catch(() => setMessage('Không thể đăng xuất.'))
          }}
        >
          <LogOut size={18} /> Đăng xuất
        </button>
      </form>
    </Panel>
  )
}
function Admin({ session }: Props) {
  const [stats, setStats] = useState<Awaited<ReturnType<Services['summary']>> | null>(),
    [round, retry] = useState(0)
  useEffect(() => {
    let active = true
    session
      .summary()
      .then((data) => {
        if (active) setStats(data)
      })
      .catch(() => {
        if (active) setStats(null)
      })
    return () => {
      active = false
    }
  }, [session, round])
  return (
    <Panel title="Quản trị hệ thống">
      {stats === undefined ? (
        'Đang đọc dữ liệu…'
      ) : stats === null ? (
        <button onClick={() => retry(round + 1)}>Thử lại</button>
      ) : (
        <ul>
          <li>Hồ sơ đã lưu · {stats.users}</li>
          <li>Phòng · {stats.rooms}</li>
          <li>Phân quyền · {stats.roles}</li>
          <li>
            <Link className="textlink" to="/admin/defense">
              Ngân hàng câu hỏi
            </Link>
            <Link className="textlink" to="/admin/questions">
              Biên tập nội dung
            </Link>
          </li>
          <li>
            <Link className="textlink" to="/admin/users">
              Quản lý tài khoản
            </Link>
          </li>
          <li>
            <Link className="textlink" to="/admin/reports">
              Báo cáo các lớp
            </Link>
          </li>
        </ul>
      )}
    </Panel>
  )
}
export function App({ session }: Props) {
  const { me, error, loading } = useIdentity()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const room = params.get('room')
  const staffLogin = (
    <Navigate replace to={'/staff?next=' + encodeURIComponent(pathname + location.search)} />
  )
  useEffect(() => {
    const section = pathname.startsWith('/classroom')
      ? 'Phòng thi'
      : pathname === '/staff'
        ? 'Giảng viên'
        : pathname === '/admin/defense'
          ? 'Ngân hàng câu hỏi'
          : 'Hành trình Triết học'
    document.title =
      pathname === '/legacy' ? 'Hành trình Thống Nhất · V1' : section + ' · An Bình · MLN131'
  }, [pathname])
  if (
    import.meta.env.ONLINE &&
    /^\/(?:register|legacy|campaigns|rooms|admin(?!\/defense))/.test(pathname)
  )
    return <Navigate replace to="/" />
  if (pathname === '/admin/defense' && !loading && !error)
    return me && ['admin', 'reviewer', 'editor'].includes(me.role) ? (
      <Suspense fallback={<main>Đang mở lưới…</main>}>
        <DefenseEditor session={session} />
      </Suspense>
    ) : (
      staffLogin
    )
  if (/^\/classroom(?:\/[a-zA-Z0-9]{20})?$/.test(pathname) && !loading && !error) {
    if (
      ['create', 'open', 'results'].includes(params.get('tab') ?? '') &&
      (!me || !['host', 'admin'].includes(me.role))
    )
      return staffLogin
    if (!me && params.has('project')) return staffLogin
    if (!me) return <JoinGuest session={session} />
    return (
      <Suspense fallback={<main>Đang mở lớp…</main>}>
        <DefenseRoom session={session} />
      </Suspense>
    )
  }
  const isDefense = /^\/defense(?:\/tutorial|\/play\/[a-zA-Z0-9]{20})?$/.test(pathname)
  if (isDefense && !loading && !error) {
    if (!me) return <Navigate replace to={'/guest?next=' + encodeURIComponent(pathname)} />
    return (
      <Suspense fallback={<main>Đang mở hành trình…</main>}>
        <Routes>
          <Route path="/defense/play/:id" element={<Defense key={pathname} session={session} />} />
          <Route path="*" element={<Defense key={pathname} session={session} />} />
        </Routes>
      </Suspense>
    )
  }
  if (pathname === '/tutorial' || pathname === '/practice')
    return <Game key={pathname} tutorial={pathname === '/tutorial'} />
  const login = <Navigate to={'/login?next=' + encodeURIComponent(pathname + location.search)} replace />
  const team = pathname.match(/^\/room\/([a-z0-9]{6})(?:\/team)?$/i)
  if (team) return <Navigate replace to={'/rooms?code=' + team[1].toUpperCase()} />
  const invite = pathname.match(/^\/(join|spectate)(?:\/([a-z0-9]{6}))?$/i)
  if (invite)
    return (
      <Navigate
        replace
        to={
          '/rooms' +
          (invite[2]
            ? '?code=' + invite[2].toUpperCase() + (invite[1] === 'spectate' ? '&watch=1' : '')
            : '')
        }
      />
    )
  const target = pathname.match(/^\/(host\/rooms|results)\/([A-Za-z0-9]{20})$/)
  if (target)
    return <Navigate replace to={(target[1] === 'results' ? '/play/' : '/rooms/') + target[2]} />
  if (deskPath.test(pathname) && !loading && !error)
    return me ? (
      <Suspense fallback={<main>Đang mở sổ tay…</main>}>
        <Routes>
          <Route path="/host/report/:id" element={<Desk key={pathname} session={session} />} />
          <Route path="*" element={<Desk key={pathname} session={session} />} />
        </Routes>
      </Suspense>
    ) : (
      login
    )
  if (pathname.startsWith('/rooms') && !loading && me && !error)
    return (
      <Suspense fallback={<main>Đang mở phòng…</main>}>
        <Routes>
          <Route path="/rooms/:id?" element={<Rooms key={pathname} session={session} />} />
          <Route path="*" element={<Navigate to="/rooms" replace />} />
        </Routes>
      </Suspense>
    )
  if (pathname.startsWith('/play/') && me && !loading && !error)
    return (
      <Routes>
        <Route path="/play/:id" element={<SessionPage key={pathname} session={session} />} />
        <Route path="*" element={<Navigate to="/campaigns" replace />} />
      </Routes>
    )
  return (
    <Shell>
      {error ? (
        <>
          <button className="cta" onClick={session.retry}>
            Thử lại
          </button>
          <button className="textlink" onClick={() => location.reload()}>
            Tải lại trang
          </button>
          {error.includes('hết hạn') && (
            <button
              className="textlink"
              onClick={() =>
                void session
                  .logout()
                  .then(() => location.assign('/staff'))
                  .catch(() => session.retry())
              }
            >
              Đăng nhập lại
            </button>
          )}
        </>
      ) : (
        <Routes>
          <Route
            path="/rooms/:id?"
            element={
              <Panel title="Phòng thi">
                <p>Vào bằng mã lớp hoặc đăng nhập tài khoản người tổ chức.</p>
                <Link
                  className="cta"
                  to={'/guest?next=' + encodeURIComponent(pathname + location.search)}
                >
                  Dùng phiên khách
                </Link>
                <Link
                  className="textlink"
                  to={'/login?next=' + encodeURIComponent(pathname + location.search)}
                >
                  Đăng nhập
                </Link>
              </Panel>
            }
          />
          <Route path="/staff" element={<Staff session={session} />} />
          <Route path="/legacy" element={<Home session={session} />} />
          <Route path="/campaigns/:slug" element={<Campaign session={session} />} />
          <Route
            path="/settings"
            element={
              <Panel title="Hình ảnh và âm thanh">
                <Preferences />
              </Panel>
            }
          />
          <Route path="/campaigns" element={<Campaign session={session} />} />
          <Route path="/play/:id" element={login} />
          <Route
            path="/"
            element={
              room !== null ? (
                <Panel title="Liên kết phòng">
                  <p>{/^[A-Z0-9]{6}$/.test(room) ? 'Mã ' + room : 'Mã phòng không hợp lệ.'}</p>
                  {/^[A-Z0-9]{6}$/.test(room) && (
                    <Link className="cta" to={'/rooms?code=' + room}>
                      Mở phòng
                    </Link>
                  )}
                </Panel>
              ) : (
                <Home session={session} />
              )
            }
          />
          <Route
            path="/help"
            element={
              <Panel title="Sổ tay hành trình">
                <h2>An Bình · Giữ cứ điểm</h2>
                <p>
                  Ba chương ôn tập, mỗi chương có năm đợt. Trả lời đúng để nhận 80, 120 hoặc 200 điểm và
                  20, 30 hoặc 50 quân phí. Chọn lực lượng, chọn bãi có cờ rồi xác nhận. Chạm lực lượng đã
                  đặt để nâng cấp hoặc thu hồi. Mỗi đợt bắt đầu sau ba giây đếm ngược. Giữ HP trên 0 đến
                  hết đợt năm.
                </p>
                <p>
                  Với câu chọn nhiều, chạm hoặc dùng A–D hay 1–4 để chọn và bỏ chọn. Đủ số đáp án, nhấn
                  Xác nhận hoặc Enter. Trong phòng thi, mỗi câu có 25 giây.
                </p>
                <Link to="/defense/tutorial" className="textlink">
                  Thử một đợt
                </Link>
                <Link to="/defense" className="textlink">
                  Chơi cá nhân
                </Link>
                <h2>Kho lưu trữ · Giữ tuyến đường V1</h2>
                <p>
                  Chọn từng chương ở trang chủ để xem mục tiêu. Hậu cần dùng để bố trí trạm hỗ trợ, nâng
                  cấp và sửa chữa. Theo dõi độ bền mục tiêu và số lượt cứu nguy còn lại.
                </p>
                <p>
                  Trong hội nghị, hãy đọc câu hỏi và chọn thẻ hỗ trợ. Bản đồ, thời gian và hiệu ứng thẻ
                  đều là giả lập.
                </p>
                <Link className="textlink" to="/settings">
                  Hình ảnh và âm thanh
                </Link>
                <p>
                  Chọn ô bằng số hoặc chạm trực tiếp. Khi phóng to, kéo để di chuyển bản đồ. Bấm biểu
                  tượng tùy chỉnh để đổi chất lượng. Mở cài đặt không dừng đồng hồ.
                </p>
                <Link className="textlink" to="/legacy">
                  Giao diện V1
                </Link>
                <Link className="textlink" to="/rooms">
                  Phòng thi V1
                </Link>
                <Link className="textlink" to="/practice">
                  Luyện tập tự do
                </Link>
                <p>Dùng Tab để di chuyển, Enter để chọn. Bạn có thể giảm chuyển động trong hồ sơ.</p>
              </Panel>
            }
          />
          {(['guest', 'login', 'register'] as const).map((mode) => (
            <Route
              key={mode}
              path={'/' + mode}
              element={<Enter session={session} key={mode} mode={mode} />}
            />
          ))}
          <Route path="/profile" element={me ? <MyProfile session={session} me={me} /> : login} />
          <Route
            path="/admin"
            element={
              !me ? (
                login
              ) : ['editor', 'reviewer'].includes(me.role) ? (
                <Navigate to="/admin/questions" replace />
              ) : me.role === 'admin' ? (
                <Admin session={session} />
              ) : (
                <Panel title="Không có quyền truy cập">
                  <TriangleAlert />
                  <p>Trang này dành cho quản trị viên.</p>
                </Panel>
              )
            }
          />
          <Route
            path="*"
            element={
              <Panel title="Không tìm thấy trang">
                <p>Liên kết không đúng hoặc đã thay đổi.</p>
              </Panel>
            }
          />
        </Routes>
      )}
    </Shell>
  )
}
