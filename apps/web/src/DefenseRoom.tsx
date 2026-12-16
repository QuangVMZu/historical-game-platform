import { useEffect, useState, useCallback, useRef, type FormEvent } from 'react'
import { Timing, Estimate, Mine, Rules24, Project24, restoreTiming } from './Presentation24'
import { newer } from '../../../packages/contracts/src/pacing24'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clipboard,
  DoorOpen,
  Eye,
  GraduationCap,
  Lock,
  Maximize,
  MonitorPlay,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Users,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { campaigns, names, type Order } from '../../../packages/game-rules/src/defense'
import { stages } from '../../../packages/contracts/src/room'
import {
  pauseLimit,
  schoolSchedule,
  roomNickname,
  statuses,
  type ClassIndex,
  type ClassLookup,
  type Classroom,
  type ClassPulse,
  type ClassVersions,
  type ClassView,
  type ClassroomIntent,
  type LiveClassRow,
} from '../../../packages/contracts/src/defense-room'
import { ApiError, useIdentity } from './services'
import { Player, Report } from './DefenseRoomPlay'
import { isAnBinh } from '../../../packages/contracts/src/defense-content'
import { lessons } from './course'
import { Monitor } from './DefenseRoomMonitor'
import { type ClassroomSession, commandKey } from './ClassroomAccess'
import './DefenseRoom.css'
import './DefenseRoomMonitor.css'
function roomChapter(r: Classroom) {
  return isAnBinh(r.version)
    ? 'Chương ' + (r.settings.chapter + 1) + ' · ' + lessons[r.settings.chapter].short
    : campaigns[r.settings.chapter]
}
const endpoint = '/rooms/defense'
type Send = (cmd: ClassroomIntent) => void
const errorText = (e: unknown) =>
  e instanceof Error && e.message.endsWith('.')
    ? e.message
    : 'Kết nối bị gián đoạn. Kiểm tra mạng và thử lại.'
const clock = (n: number) =>
  Math.floor(Math.max(0, n) / 60) + ':' + String(Math.max(0, n) % 60).padStart(2, '0')
const lengthText = (ms: number) => Math.floor(ms / 60000) + ' phút ' + ((ms / 1000) % 60) + ' giây'
const instructions = [
  'Xem trước',
  'Câu Dễ',
  'Câu Vừa',
  'Câu Khó',
  'Bố trí lực lượng',
  'Đếm ngược',
  'Phòng thủ',
  'Tổng kết',
]
function Heading({
  title,
  home = false,
  lan = false,
  rules = '2.1',
}: {
  title: string
  home?: boolean
  lan?: boolean
  rules?: string
}) {
  return (
    <div className="class-heading">
      <Link to={home && !lan ? '/' : '/classroom'}>
        <ArrowLeft size={19} />
        {lan ? 'Phòng thi' : home ? 'Trang chính' : 'Lớp học'}
      </Link>
      <span>
        Hành trình Triết học <b>Luật {rules}</b>
      </span>
      <h1>{title}</h1>
    </div>
  )
}

function Portal({ session }: { session: ClassroomSession }) {
  const [params] = useSearchParams(),
    navigate = useNavigate(),
    me = useIdentity((s) => s.me)!
  const host = !session.gateway && ['host', 'admin'].includes(me.role)
  const tab = params.get('tab')
  const [versions, setVersions] = useState<ClassVersions>([]),
    [index, setIndex] = useState<ClassIndex>({ rooms: [] }),
    [filter, choose] = useState(tab === 'open' || tab === 'results' ? tab : 'all'),
    [version, selectVersion] = useState(''),
    [timing, setTiming] = useState(restoreTiming),
    [linked, link] = useState(true),
    [chapter, selectChapter] = useState(0),
    [code, updateCode] = useState(
      session.gateway?.code ?? params.get('code')?.trim().toUpperCase() ?? '',
    ),
    [lookup, found] = useState<{ code: string; details?: ClassLookup; message?: string }>(),
    [error, setError] = useState(''),
    [busy, lock] = useState(false),
    [create, setCreate] = useState(host && tab !== 'join' && !params.has('code'))
  const room = lookup?.code === code ? lookup.details : undefined
  const modern = !!version && isAnBinh(version)
  const page = useCallback(
    async (cursor?: string) => {
      if (session.gateway) return
      try {
        const data: ClassIndex = await session.request(endpoint, { type: 'HISTORY', cursor })
        setIndex((i) => ({ ...data, rooms: cursor ? [...i.rooms, ...data.rooms] : data.rooms }))
      } catch (e) {
        setError(errorText(e))
      }
    },
    [session],
  )
  useEffect(() => {
    void page()
    if (host)
      void session
        .request(endpoint, { type: 'RELEASES' })
        .then((list: ClassVersions) => {
          setVersions(list)
          selectVersion(list.find((v) => v.active)?.version ?? list[0]?.version ?? '')
        })
        .catch((e) => setError(errorText(e)))
  }, [host, page, session])
  useEffect(() => {
    if (create || code.length !== 6 || code === 'VNR202') return
    let active = true
    const timer = setTimeout(
      () =>
        void session
          .request(endpoint, { type: 'LOOKUP', code })
          .then((details: ClassLookup) => {
            if (active) found({ code, details })
          })
          .catch(() => {
            if (active)
              found({ code, message: 'Không tìm thấy phòng. Kiểm tra mã gồm sáu ký tự và kết nối.' })
          }),
      160,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [create, session, code])
  const pending = useRef<{ body: string; key: string } | undefined>(undefined)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const data = new FormData(e.currentTarget),
      phrase = String(data.get('phrase') || ''),
      rawNickname = String(data.get('nickname') || ''),
      parsed = roomNickname.safeParse(rawNickname),
      nickname = parsed.success ? parsed.data : '',
      custom = String(data.get('custom') || '')
        .toUpperCase()
        .trim(),
      watch = me.role === 'spectator' || data.has('watch')
    if (!create && code === 'VNR202' && !session.gateway) {
      navigate('/rooms?code=VNR202' + (watch ? '&watch=1' : ''))
      return
    }
    lock(true)
    setError('')
    let details = room
    try {
      if (!create) {
        if (!details) {
          details = await session.request(endpoint, { type: 'LOOKUP', code })
          found({ code, details })
        }
        if (details?.protected && !phrase)
          return setError('Phòng cần mật khẩu. Hãy nhập mật khẩu do giảng viên cấp.')
        if (
          (!nickname && !watch && details?.version && isAnBinh(details.version)) ||
          (rawNickname && !parsed.success)
        )
          return setError('Biệt danh cần từ 2 đến 24 ký tự và có ít nhất một chữ cái hoặc chữ số.')
      }
      const cmd: ClassroomIntent = create
        ? {
            type: 'CREATE',
            timing,
            title: String(data.get('title')),
            version,
            chapter: modern && linked ? 0 : chapter,
            capacity: Number(data.get('capacity')),
            allowSpectators: data.has('allow'),
            ...(phrase ? { phrase } : {}),
            ...(modern
              ? { linked, locked: data.has('locked'), ...(custom ? { code: custom } : {}) }
              : {}),
          }
        : { type: 'JOIN', code, watch, phrase, ...(nickname ? { nickname } : {}) }
      const body = JSON.stringify(cmd)
      if (pending.current?.body !== body) pending.current = { body, key: commandKey() }
      const view: ClassView = await session.request(endpoint, cmd, pending.current.key)
      navigate('/classroom/' + view.room.id)
    } catch (e) {
      if (create)
        return setError(errorText(e) + (custom ? ' Mã tùy chọn cần hợp lệ và chưa được sử dụng.' : ''))
      if (e instanceof ApiError) return setError(errorText(e))
      if (!details) return setError('Không tìm thấy phòng. Kiểm tra mã và kết nối mạng.')
      if (details.state === 'CANCELLED') return setError('Phòng đã hủy. Hãy xin giảng viên mã mới.')
      if (['FINISHED', 'ARCHIVED'].includes(details.state))
        return setError('Phòng đã kết thúc. Dùng danh sách kết quả để mở lại lượt của bạn.')
      if (!watch && (details.locked || details.state !== 'LOBBY'))
        return setError(
          'Phòng đã khóa hoặc đang thi. Hãy dùng đúng trình duyệt đã tham gia để kết nối lại.',
        )
      if (!watch && details.occupied >= details.capacity)
        return setError('Phòng đã đủ chỗ. Nếu đã tham gia, hãy vào lại từ đúng trình duyệt cũ.')
      if (watch && !details.allowSpectators) return setError('Chủ phòng không mở chế độ xem.')
      setError(
        errorText(e) +
          (details.protected
            ? ' Kiểm tra mật khẩu và chọn biệt danh khác nếu tên đã dùng.'
            : ' Nếu trùng biệt danh, hãy chọn tên khác.'),
      )
    } finally {
      lock(false)
    }
  }
  const rooms = index.rooms.filter(
    (r) =>
      filter === 'all' ||
      (filter === 'open') ===
        (!['FINISHED', 'CANCELLED', 'ARCHIVED'].includes(r.state) || r.between === true),
  )
  return (
    <main className="class-home">
      <div className="class-wrap">
        <Heading title={host ? 'Quản lý phòng thi' : 'Vào phòng thi'} home lan={!!session.gateway} />
        <div className="class-columns">
          <section className="class-card class-entry">
            {host ? (
              <div className="class-tabs">
                <button
                  aria-pressed={create}
                  onClick={() => {
                    setCreate(true)
                    setError('')
                  }}
                >
                  <Plus />
                  {modern ? 'Tạo phòng thi' : 'Tạo phòng'}
                </button>
                <button
                  aria-pressed={!create}
                  onClick={() => {
                    setCreate(false)
                    setError('')
                  }}
                >
                  <DoorOpen />
                  {modern ? 'Vào phòng thi' : 'Vào phòng'}
                </button>
              </div>
            ) : (
              <h2>
                <GraduationCap />
                Tham gia cùng lớp
              </h2>
            )}
            {session.gateway?.room && (
              <Link className="class-rejoin" to={'/classroom/' + session.gateway.room}>
                Tiếp tục lượt của tôi <ArrowRight />
              </Link>
            )}
            <form onSubmit={submit} key={create ? 'create' : 'join'}>
              {create ? (
                <>
                  <label>
                    Tên phòng
                    <input
                      name="title"
                      required
                      minLength={2}
                      maxLength={60}
                      defaultValue="Ôn tập An Bình"
                    />
                  </label>
                  <label>
                    Bản phát hành đã duyệt
                    <select
                      name="version"
                      required
                      value={version}
                      onChange={(e) => selectVersion(e.target.value)}
                    >
                      {versions.map((v) => (
                        <option key={v.version} value={v.version}>
                          {v.name}
                          {v.active ? ' · Hiện hành' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  {modern && (
                    <>
                      <div className="class-release" aria-live="polite">
                        {version}
                      </div>
                      <label>
                        Phạm vi thi
                        <select
                          value={linked ? 'all' : 'one'}
                          onChange={(e) => link(e.target.value === 'all')}
                        >
                          <option value="one">Một chương · 15 câu</option>
                          <option value="all">Cả 3 chương · 45 câu</option>
                        </select>
                      </label>
                    </>
                  )}
                  {(!modern || !linked) && (
                    <label>
                      {modern ? 'Chương ôn tập' : 'Chiến dịch'}
                      <select value={chapter} onChange={(e) => selectChapter(Number(e.target.value))}>
                        {campaigns.map((c, i) => (
                          <option key={c} value={i}>
                            {modern
                              ? 'Chương ' + (i + 1) + ' · ' + lessons[i].short
                              : c + ' · ' + ['Dễ', 'Vừa', 'Khó'][i]}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Số người chơi
                    <input type="number" name="capacity" min="1" max="50" required defaultValue={45} />
                  </label>
                  <Timing value={timing} set={setTiming} linked={linked && modern} />
                  <label className="class-check">
                    <input type="checkbox" name="allow" defaultChecked />
                    Cho phép người xem (không có bảng hạng)
                  </label>
                  <details className="class-options">
                    <summary>Tùy chọn vào phòng</summary>
                    {modern && (
                      <>
                        <label>
                          Mã tùy chọn
                          <input
                            name="custom"
                            placeholder="Để trống để tạo tự động"
                            minLength={6}
                            maxLength={6}
                            pattern="[A-HJ-KM-NP-Za-hj-km-np-z2-9]{6}"
                            title="Sáu chữ hoặc số, trừ I, L, O, 0 và 1"
                          />
                        </label>
                        <label className="class-check">
                          <input type="checkbox" name="locked" />
                          Khóa phòng ngay khi tạo
                        </label>
                      </>
                    )}
                    <label>
                      Mật khẩu (tùy chọn, từ 6 ký tự)
                      <input
                        type="password"
                        name="phrase"
                        minLength={6}
                        maxLength={64}
                        autoComplete="new-password"
                      />
                    </label>
                  </details>
                </>
              ) : (
                <>
                  <label>
                    Mã phòng
                    <input
                      className="class-code"
                      name="code"
                      autoCapitalize="characters"
                      minLength={6}
                      maxLength={6}
                      required
                      placeholder="6 ký tự"
                      value={code}
                      readOnly={!!session.gateway}
                      onChange={(e) => {
                        updateCode(e.target.value.trim().toUpperCase())
                        setError('')
                      }}
                    />
                  </label>
                  {room?.title && (
                    <div className="class-duration" role="status">
                      <Users size={18} />
                      <span>
                        {room.pacing && <Estimate p={room.pacing} linked={room.linked} />}
                        {room.title} · {room.linked ? '45 câu' : '15 câu'} · {room.occupied}/
                        {room.capacity} chỗ · {room.locked ? 'Đã khóa' : stages[room.state]}
                      </span>
                    </div>
                  )}
                  {!error && lookup?.code === code && lookup.message && (
                    <p role="status">{lookup.message}</p>
                  )}
                  {code !== 'VNR202' && (
                    <label>
                      Biệt danh
                      <input
                        name="nickname"
                        minLength={2}
                        maxLength={120}
                        autoComplete="off"
                        placeholder="Tên bạn dùng trong phòng"
                      />
                    </label>
                  )}
                  {room?.protected && (
                    <label>
                      Mật khẩu phòng
                      <input type="password" name="phrase" maxLength={64} required autoComplete="off" />
                    </label>
                  )}
                  {!session.gateway && (
                    <label className="class-check">
                      <input
                        type="checkbox"
                        name="watch"
                        defaultChecked={me.role === 'spectator' || params.has('watch')}
                        disabled={me.role === 'spectator'}
                      />
                      <Eye size={17} />
                      Chỉ xem và trình chiếu
                    </label>
                  )}
                </>
              )}
              {error && <p role="alert">{error}</p>}
              <button className="class-main" disabled={busy || (create && !versions.length)}>
                {create ? (modern ? 'Mở phòng thi' : 'Mở phòng học') : 'Tham gia'}
                <ArrowRight />
              </button>
            </form>
          </section>
          <section className="class-companion">
            <div className="class-guide">
              <div className="class-mark">
                <MonitorPlay />
                MLN131 · Chương 5 · Phần I
              </div>
              <h2>Chung đề thi, riêng đội hình</h2>
              <p>
                Mỗi chương có 5 đợt và 15 câu. Thời gian trả lời và bố trí theo cấu hình của phòng. Đồng
                hồ chung vẫn chạy khi bạn rời trang.
              </p>
              {host ? (
                <p>
                  Chơi cá nhân và thi cùng lớp dùng chung 45 câu. Người đã ôn tập có thể đã gặp câu hỏi.
                  Hãy chọn đúng bản phát hành trước khi mời lớp.
                </p>
              ) : (
                <p>
                  Giữ nguyên thiết bị và trình duyệt để vào lại. Nếu mất phiên, liên hệ giảng viên. Biệt
                  danh không thể thay thế phiên đăng nhập.
                </p>
              )}
              {!session.gateway && (
                <Link to="/rooms?code=VNR202">
                  Phòng V1 · VNR202, đấu đội và giải đấu <ArrowRight size={16} />
                </Link>
              )}
            </div>
            {!session.gateway && (
              <div className="class-history">
                <h2>Phòng của bạn</h2>
                <div className="class-actions class-filters">
                  {[
                    ['all', 'Tất cả'],
                    ['open', 'Phòng đang mở'],
                    ['results', 'Kết quả các phòng'],
                  ].map(([id, name]) => (
                    <button key={id} aria-pressed={filter === id} onClick={() => choose(id)}>
                      {name}
                    </button>
                  ))}
                </div>
                {!rooms.length && (
                  <p>
                    {filter === 'all'
                      ? 'Phòng đã tham gia sẽ xuất hiện ở đây.'
                      : 'Chưa có phòng trong danh sách này.'}
                  </p>
                )}
                {rooms.map((r) => (
                  <Link key={r.id} to={'/classroom/' + r.id}>
                    <span>
                      <b>{r.settings.title}</b>
                      <small>
                        {r.code} · {r.linked ? '3 chương' : roomChapter(r)} · {r.version}
                      </small>
                    </span>
                    <span>
                      {r.between ? 'Chờ chuyển chương' : stages[r.state]}
                      <ArrowRight size={16} />
                    </span>
                  </Link>
                ))}
                {index.cursor && <button onClick={() => page(index.cursor)}>Xem thêm</button>}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  )
}
function useRoom(session: ClassroomSession, id: string) {
  const navigate = useNavigate()
  const [data, update] = useState<ClassView>(),
    [busy, lock] = useState(false),
    [error, warn] = useState(''),
    [time, tell] = useState(0),
    [online, presence] = useState<string[]>([]),
    [progress, show] = useState<Record<string, LiveClassRow>>({}),
    [pulse, count] = useState<{ index: number; submitted: number; total: number }>(),
    [stale, markStale] = useState(false)
  const latest = useRef<ClassView | undefined>(undefined),
    anchor = useRef(0),
    writer = useRef(false),
    reader = useRef(0),
    serial = useRef(0),
    denied = useRef(false),
    confirmed = useRef(0)
  const pending = useRef<{ body: string; key: string } | undefined>(undefined)
  const revoke = useCallback(() => {
    denied.current = true
    latest.current = undefined
    serial.current++
    presence([])
    show({})
    count(undefined)
    update(undefined)
    warn('Đã mất quyền theo dõi phòng. Bạn có thể đã được mời ra. Hãy kiểm tra tài khoản và tải lại.')
  }, [])
  const send = useCallback(
    async (cmd: ClassroomIntent = { type: 'VIEW', id }): Promise<void> => {
      if (writer.current) return
      const mutation = cmd.type !== 'VIEW' && cmd.type !== 'MONITOR'
      if (!mutation && reader.current) return
      if (mutation) {
        writer.current = true
        lock(true)
      }
      const before = performance.now(),
        seq = ++serial.current
      if (!mutation) reader.current = seq
      try {
        const body = JSON.stringify(cmd)
        if (mutation && pending.current?.body !== body) pending.current = { body, key: commandKey() }
        const v: ClassView & { online?: string[] } = await session.request(
          endpoint,
          cmd,
          mutation ? pending.current?.key : undefined,
        )
        if (seq !== serial.current) return
        if (cmd.type === 'LEAVE' || (import.meta.env.ONLINE && cmd.type === 'ARCHIVE')) {
          navigate('/classroom')
          return
        }
        const prev = latest.current
        if (
          prev &&
          (!newer(prev.room, v.room) || (v.room.revision === prev.room.revision && v.now < prev.now))
        )
          return
        if (
          cmd.type === 'MONITOR' &&
          cmd.known &&
          v.teacher &&
          prev?.teacher &&
          v.room.revision === prev.room.revision
        ) {
          const merged = new Map(prev.teacher.map((row) => [row.id, row]))
          for (const row of v.teacher)
            if (row.revision >= (merged.get(row.id)?.revision ?? 0)) merged.set(row.id, row)
          v.teacher = Array.from(merged.values())
        }
        if (cmd.type === 'MONITOR' && cmd.known && prev && v.room.revision !== prev.room.revision) {
          // A new child match may restart player revisions. Read the whole new roster.
          reader.current = 0
          void send()
          return
        }
        if (
          mutation &&
          prev?.room.settings.chapter === v.room.settings.chapter &&
          v.owner &&
          !v.teacher
        ) {
          v.teacher = prev.teacher
          v.pulse = prev.pulse
        }
        denied.current = false
        latest.current = v
        if (v.online) presence(v.online)
        if (v.progress) show(Object.fromEntries(v.progress.map((row) => [row.id, row])))
        anchor.current = performance.now() - Math.min(1000, (performance.now() - before) / 2)
        confirmed.current = performance.now()
        markStale(false)
        update(v)
        tell(0)
        if (mutation) {
          pending.current = undefined
          warn('')
        } else if (!pending.current || v.play?.feedback || prev?.clock.index !== v.clock.index) {
          pending.current = undefined
          warn('')
        }
      } catch (e) {
        if (seq !== serial.current) return
        const message = errorText(e)
        if (
          (e instanceof ApiError && [401, 403, 404].includes(e.status)) ||
          /không có quyền|đăng nhập lại/i.test(message)
        ) {
          revoke()
          return
        }
        if (!mutation) {
          markStale(true)
          warn(latest.current ? 'Mất kết nối. Đang kết nối lại. Đồng hồ phòng vẫn chạy.' : message)
        } else {
          if (e instanceof ApiError && e.status >= 400 && e.status < 500) pending.current = undefined
          warn(message)
        }
      } finally {
        if (mutation) {
          writer.current = false
          lock(false)
        } else if (reader.current === seq) reader.current = 0
      }
    },
    [id, navigate, revoke, session],
  )
  useEffect(() => {
    let ended = false,
      waiting = false,
      missed = 0,
      turn = 0
    let timer: ReturnType<typeof setTimeout>
    // Only one periodic reader at a time. A command or a deadline read invalidates
    // an older heartbeat. Re-entry and periodic full reads rebuild missing deltas.
    const offline = () => {
      markStale(true)
      warn('Bạn đang mất kết nối. Đang kết nối lại, đồng hồ phòng vẫn chạy.')
    }
    async function poll() {
      if (ended || waiting || denied.current) return
      waiting = true
      try {
        if (document.hidden || !navigator.onLine || reader.current || writer.current) return
        const v = latest.current
        if (!v || missed) {
          await send()
          if (latest.current !== v) missed = 0
          else missed++
          return
        }
        const r = v.room
        if (
          r.pacing &&
          (v.owner || r.between || !['FINISHED', 'CANCELLED', 'ARCHIVED'].includes(r.state))
        ) {
          await send(v.owner ? { type: 'MONITOR', id } : { type: 'VIEW', id })
          return
        }
        if (!r.between && ['FINISHED', 'CANCELLED', 'ARCHIVED'].includes(r.state)) return
        turn++
        if (v.owner && isAnBinh(r.version) && r.state !== 'LOBBY' && !r.between) {
          const known =
            turn % 8 && v.teacher?.length
              ? Object.fromEntries(v.teacher.map((row) => [row.id, row.revision]))
              : undefined
          await send({ type: 'MONITOR', id, known })
          if (performance.now() - confirmed.current > 4500) markStale(true)
          return
        }
        const seq = serial.current
        const heartbeat: { revision: number; online: string[] } = session.gateway
          ? await session.gateway.sync()
          : await session.request('/student/sync', { id })
        if (ended || seq !== serial.current) return
        if (heartbeat.online) presence(heartbeat.online)
        const fullRead = performance.now() - confirmed.current > (v.owner ? 2800 : 12000)
        if (fullRead || heartbeat.revision > r.revision) {
          await send()
          return
        }
        if (
          !v.owner &&
          !v.play &&
          !r.between &&
          isAnBinh(r.version) &&
          schoolSchedule(r).windows[v.clock.index]?.phase === 'QUESTION'
        ) {
          const info: ClassPulse = await session.request(endpoint, { type: 'PULSE', id })
          if (!ended && seq === serial.current && info.revision === r.revision)
            count({ index: v.clock.index, submitted: info.submitted, total: info.total })
        }
      } catch (err) {
        if (!ended) {
          if (err instanceof ApiError && [401, 403, 404].includes(err.status)) revoke()
          else {
            missed++
            offline()
          }
        }
      } finally {
        waiting = false
        if (!ended && !denied.current)
          timer = setTimeout(
            poll,
            Math.min(2600, (latest.current?.room.pacing ? 530 : 740) * 2 ** Math.min(missed, 2)) +
              Math.random() * 160,
          )
      }
    }
    const recover = () => {
      if (!document.hidden && !denied.current) {
        missed = 0
        void send()
      }
    }
    void poll()
    document.addEventListener('visibilitychange', recover)
    window.addEventListener('online', recover)
    window.addEventListener('offline', offline)
    return () => {
      ended = true
      serial.current++
      reader.current = 0
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', recover)
      window.removeEventListener('online', recover)
      window.removeEventListener('offline', offline)
    }
  }, [id, send, session, revoke])
  const index = data?.clock.index
  useEffect(() => {
    if (!data || (!data.room.handoff && ['FINISHED', 'CANCELLED', 'ARCHIVED'].includes(data.room.state)))
      return
    const r = data.room,
      paused = r.state === 'PAUSED'
    const cutoff = paused
      ? r.pauseAt + pauseLimit - r.frozen
      : r.state === 'LOBBY'
        ? r.ends
        : (data.room.handoff ?? data.clock.closes)
    const advance = () => tell(performance.now() - anchor.current)
    const tick = setInterval(advance, data.play?.battle.phase === 'ACTIVE' ? 50 : 250)
    const next = setTimeout(
      () => void send(),
      Math.max(70, cutoff - data.now - (performance.now() - anchor.current) + 45),
    )
    return () => {
      clearInterval(tick)
      clearTimeout(next)
    }
  }, [data, send])
  const elapsed = (data?.clock.elapsed ?? 0) + (data?.room.state === 'PAUSED' ? 0 : time)
  return {
    data,
    send,
    busy,
    error,
    online,
    progress,
    elapsed,
    wallTime: data?.room.pauseAt || (data?.now ?? 0) + time,
    stale,
    pulse: pulse?.index === index ? pulse : data?.pulse,
  }
}
function Board({ session, id }: { session: ClassroomSession; id: string }) {
  const { data, send, busy, error, online, progress, elapsed, wallTime, stale, pulse } = useRoom(
    session,
    id,
  )
  const [projector, project] = useState(() => sessionStorage.getItem('an-binh:projector:' + id) === '1')
  useEffect(() => {
    if (projector) sessionStorage.setItem('an-binh:projector:' + id, '1')
    else sessionStorage.removeItem('an-binh:projector:' + id)
  }, [projector, id])
  const navigate = useNavigate()
  if (!data)
    return (
      <main className="class-home">
        <div className="class-wrap">
          <Heading title="Mở phòng thi" lan={!!session.gateway} />
          <span hidden data-sync-state={stale ? 'reconnecting' : 'loading'} />
          <p role="status">{error || 'Đang đồng bộ…'}</p>
          <button onClick={() => send()}>
            <RotateCcw />
            Tải lại
          </button>
        </div>
      </main>
    )
  const { room: r, owner, pid, play, clock: c } = data
  const me = r.roster.find((m) => m.id === pid),
    lobby = r.state === 'LOBBY',
    paused = r.state === 'PAUSED'
  const players = r.roster.filter((m) => !m.watch),
    ready = players.filter((m) => m.ready).length
  const open = ['COUNTDOWN', 'IN_PROGRESS', 'PAUSED'].includes(r.state)
  const modern = isAnBinh(r.version),
    watching = !!me?.watch
  const schedule = schoolSchedule(r),
    phase = schedule.windows[c.index],
    left = Math.ceil(Math.max(0, phase ? phase.end - elapsed : -elapsed) / 1000)
  const manage = (
    type:
      | 'LOCK'
      | 'UNLOCK'
      | 'START'
      | 'PAUSE'
      | 'RESUME'
      | 'CANCEL'
      | 'END'
      | 'ARCHIVE'
      | 'NEXT'
      | 'HOLD',
  ) => void send({ type, id, revision: r.revision })
  const enter = (action: Order) => {
    if (play) void send({ ...action, id, wave: play.battle.wave, revision: play.revision })
  }
  if (open && play?.status === 'PLAYING' && phase)
    return (
      <Player
        stale={stale}
        view={data}
        elapsed={elapsed}
        busy={busy}
        error={error}
        send={send}
        enter={enter}
        exit={() => navigate('/classroom')}
      />
    )
  const active = lobby || open || r.between
  const teacher = owner && (modern || !!r.pacing) && active && !projector
  const summary = active && (
    <>
      <div className="class-mark">
        <MonitorPlay />
        {r.between
          ? 'Chờ chuyển chương'
          : paused
            ? 'Tạm dừng cho cả lớp'
            : phase
              ? 'Đợt ' + (phase.wave + 1) + '/5 · ' + names[phase.wave]
              : 'Cả lớp chuẩn bị'}
      </div>
      {!r.between && (
        <>
          <strong className="class-id" role="timer">
            {clock(left)}
          </strong>
          <h2>{phase ? instructions[c.index % 8] : 'Bắt đầu sau'}</h2>
          <progress value={Math.max(0, elapsed)} max={schedule.duration} aria-label="Thời gian thi" />
          {phase?.phase === 'QUESTION' && (
            <p>
              Câu {phase.tier + 1}/3
              {pulse ? ' · ' + pulse.submitted + '/' + pulse.total + ' đã nộp' : ''}
            </p>
          )}
          {paused && (
            <p>Tạm dừng tối đa 10 phút cho mỗi chương. Tất cả thời hạn được giữ trong lúc dừng.</p>
          )}
        </>
      )}
      {r.between && (
        <p>
          Chương {r.settings.chapter + 1} đã kết thúc.{' '}
          {r.handoff ? (
            <b>
              {paused ? 'Tạm dừng · ' : ''}Sang chương sau{' '}
              {Math.max(0, Math.ceil((r.handoff - wallTime) / 1000))} giây.{' '}
            </b>
          ) : (
            'Chờ giảng viên chuyển chương. '
          )}
          Bạn sẽ thi tiếp trong cùng phòng. Lời giải mở sau khi kết thúc cả ba chương.
        </p>
      )}
      {play && play.status !== 'PLAYING' && (
        <p role="status">
          {statuses[play.status]} · {play.battle.points} điểm kiến thức. Bạn có thể theo dõi đến khi đóng
          phòng.
        </p>
      )}
      {!r.pacing && !play && (
        <button aria-pressed={projector} onClick={() => project(!projector)}>
          <Maximize />
          {projector ? 'Thu nhỏ' : 'Chế độ máy chiếu'}
        </button>
      )}
    </>
  )
  const controls =
    owner && (!projector || !modern) ? (
      <Host
        lobby={lobby}
        room={data}
        busy={busy}
        allow={!!ready && ready === players.length}
        act={manage}
      />
    ) : (
      <>
        {lobby && me && !me.watch && (
          <button
            className="class-main"
            disabled={busy}
            onClick={() => send({ type: 'READY', id, ready: !me.ready })}
          >
            <Check />
            {me.ready ? 'Hủy sẵn sàng' : 'Sẵn sàng'}
          </button>
        )}
        {!owner && (lobby || watching) && (
          <button disabled={busy} onClick={() => send({ type: 'LEAVE', id })}>
            Rời phòng
          </button>
        )}
      </>
    )
  return (
    <main
      className={
        'class-home' + (projector ? ' class-projector' : '') + (teacher ? ' class-dashboard' : '')
      }
      data-sync-state={stale ? 'reconnecting' : 'online'}
      data-standing={r.standing}
      data-room-state={r.state}
      data-room-chapter={r.settings.chapter}
      data-room-window={c.index}
    >
      <div className="class-wrap">
        <Heading title={r.settings.title} rules={r.versions.rules} lan={!!session.gateway} />
        <div className="class-meta">
          <b>{roomChapter(r)}</b>
          <span>{r.between ? 'Chờ chuyển chương' : stages[r.state]}</span>
          <span>{r.linked ? '3 chương · 45 câu' : '1 chương · 15 câu'}</span>
          <span>{r.version}</span>
          <span>
            {r.pacing ? 'Lớp V2.4 · ' : ''}Luật V{r.versions.rules}
          </span>
          <span>{r.code}</span>
        </div>
        {r.pacing && owner && (
          <div className="share24">
            <a href={'/classroom/' + id + '?project=1'} target="_blank" rel="noopener noreferrer">
              Mở màn hình trình chiếu ↗
            </a>
            <span>Chỉ chia sẻ cửa sổ mới. Thay đổi điểm có thể gợi ý ai trả lời đúng.</span>
          </div>
        )}
        {error && (
          <div role="alert">
            {error} <button onClick={() => send()}>Tải lại</button>
          </div>
        )}
        {r.pacing && open && !r.between && c.index === 39 && left === 0 && (
          <p role="status">Đang chốt kết quả…</p>
        )}
        {active ? (
          <div className="class-columns">
            <section className="class-card class-controls">
              {lobby ? (
                <Invite room={r} host={owner} lan={!!session.gateway} duration={schedule.duration}>
                  <div className="class-actions">{controls}</div>
                  {owner && (!players.length || ready !== players.length) && (
                    <p className="class-hint">
                      {!players.length
                        ? 'Cần ít nhất một học viên.'
                        : 'Còn ' + (players.length - ready) + ' học viên chưa sẵn sàng.'}
                    </p>
                  )}
                </Invite>
              ) : (
                <>
                  {summary}
                  <div className="class-actions">{controls}</div>
                </>
              )}
              {r.pacing && (
                <>
                  <Mine v={data} />
                  <Rules24 linked={r.linked} />
                </>
              )}
              {!r.pacing && modern && !owner && !watching && data.mine && (
                <div className="class-personal">
                  <b>Tiến độ của tôi</b>
                  <p>
                    {data.mine.resolved}/{data.mine.totalSlots} câu · {data.mine.submitted} đã nộp
                  </p>
                  <p>
                    Đúng {data.mine.correct} · Sai {data.mine.wrong} · Tạm tính {data.mine.provisional}{' '}
                    điểm
                  </p>
                </div>
              )}
            </section>
            {teacher ? (
              <Monitor
                view={data}
                online={online}
                stale={stale}
                busy={busy}
                reload={() => send()}
                kick={(member) => send({ type: 'KICK', pid: member, id, revision: r.revision })}
              />
            ) : (
              <section className="class-history">
                <h2>
                  <Users />
                  {data.size ?? players.length}/{r.settings.capacity} người chơi
                </h2>
                <p>
                  {lobby
                    ? ready + ' sẵn sàng'
                    : players.filter((m) => online.includes(m.id)).length + ' đang kết nối'}{' '}
                  · {r.roster.length - players.length} người xem
                </p>
                {modern && !lobby && (projector || watching) && (
                  <div className="projection-note">
                    <b>
                      {r.between
                        ? 'Chờ giảng viên chuyển chương'
                        : phase?.phase === 'QUESTION'
                          ? 'Thời gian trả lời · ' +
                            (r.pacing?.base.questions[phase.tier] ?? 25) +
                            ' giây'
                          : 'Cùng theo dõi tiến độ của lớp'}
                    </b>
                    {pulse && (
                      <progress
                        value={pulse.submitted}
                        max={Math.max(1, pulse.total)}
                        aria-label="Số bài đã nộp"
                      />
                    )}
                    <p>
                      Không hiển thị lựa chọn hoặc kết quả từng câu trên màn chiếu.{' '}
                      {!r.pacing && 'Bảng xếp hạng sẽ hiện khi kỳ thi khép lại.'}
                    </p>
                  </div>
                )}
                <ul className="class-roster">
                  {r.roster.map((m) => {
                    const line = progress[m.id]
                    return (
                      <li key={m.id}>
                        <span>
                          <b>
                            {m.name}
                            {pid === m.id ? ' (bạn)' : ''}
                          </b>
                          {!m.watch && (
                            <small>{online.includes(m.id) ? 'Đang kết nối' : 'Ngoại tuyến'}</small>
                          )}
                        </span>
                        <span>
                          {m.watch
                            ? 'Chỉ xem'
                            : lobby
                              ? m.ready
                                ? 'Sẵn sàng'
                                : 'Đang chờ'
                              : line
                                ? statuses[line.status] + ' · Cứ điểm ' + line.hp + '/100'
                                : 'Chuẩn bị'}
                        </span>
                        {owner && !projector && lobby && (
                          <button
                            disabled={busy}
                            aria-label={'Mời ' + m.name + ' ra'}
                            onClick={() => send({ type: 'KICK', pid: m.id, id, revision: r.revision })}
                          >
                            Mời ra
                          </button>
                        )}
                      </li>
                    )
                  })}
                </ul>
                {!r.roster.length && <p>Chia sẻ mã phòng để mời cả lớp tham gia.</p>}
              </section>
            )}
          </div>
        ) : (
          <>
            {data.results ? (
              <Report session={session} view={data} publicOnly={projector || watching} />
            ) : (
              <p>
                {watching && r.resultRevision
                  ? 'Buổi thi đã kết thúc. Kết quả dành riêng cho người tham gia.'
                  : 'Phòng đã hủy trước khi tính điểm.'}
              </p>
            )}
            {owner && projector && <button onClick={() => project(false)}>Thu nhỏ</button>}
            {owner && !projector && r.state !== 'ARCHIVED' && (
              <div>
                {import.meta.env.ONLINE && (
                  <p role="status">
                    Kết quả chỉ ở trong bộ nhớ
                    {r.finalizedAt
                      ? ' đến ' + new Date(r.finalizedAt + 7200000).toLocaleString('vi-VN')
                      : ''}
                    . Xuất CSV hoặc XLSX trước khi đóng phòng hay tắt máy chủ.
                  </p>
                )}
                <button
                  disabled={busy}
                  onClick={() => {
                    if (
                      !import.meta.env.ONLINE ||
                      confirm(
                        'Đóng phòng sẽ xóa vĩnh viễn kết quả và các lượt thi. Bạn đã tải tệp cần giữ và muốn tiếp tục?',
                      )
                    )
                      manage('ARCHIVE')
                  }}
                >
                  {import.meta.env.ONLINE ? 'Đóng và xóa phòng' : 'Lưu trữ phòng'}
                </button>
              </div>
            )}
            <Link className="class-return" to="/classroom">
              Về phòng học <ArrowRight />
            </Link>
          </>
        )}
      </div>
    </main>
  )
}

function Invite({
  children,
  room,
  host,
  lan,
  duration,
}: {
  children: React.ReactNode
  room: Classroom
  host: boolean
  lan: boolean
  duration: number
}) {
  const [copied, copy] = useState(false)
  const environment = useIdentity((s) => s.environment)
  const link = environment?.origin + '/classroom?code=' + room.code
  return (
    <>
      <div className="class-mark">
        {room.protected ? <Lock /> : <Users />}
        {room.locked ? 'Đã khóa phòng' : 'Mã vào phòng'}
      </div>
      <strong className="class-id">{room.code}</strong>
      {children}
      {!lan && environment && (
        <>
          <div className="class-share">
            <QRCodeSVG
              className="class-qr"
              value={link}
              size={148}
              level="L"
              boostLevel={false}
              marginSize={4}
              title="Mã QR vào phòng thi"
            />
            <div>
              {environment.local && (
                <>
                  <b className="class-local">Chỉ máy này</b>
                  <p className="class-hint">
                    Liên kết và QR chỉ mở được trên máy đang chạy trò chơi. Điện thoại khác chưa vào
                    được.
                  </p>
                </>
              )}
              {room.protected && <p className="class-hint">Thông báo mật khẩu phòng riêng.</p>}
            </div>
          </div>
          <a className="class-invite" href={link}>
            {link}
          </a>
          <button
            onClick={() =>
              void navigator.clipboard
                ?.writeText(link)
                .then(() => copy(true))
                .catch(() => copy(false))
            }
          >
            <Clipboard />
            {copied ? 'Đã sao chép' : 'Sao chép liên kết'}
          </button>
          {!room.pacing && host && room.settings.allowSpectators && (
            <p className="class-hint">
              Để chiếu trên máy này, mở liên kết ở cửa sổ riêng tư và chọn “Chỉ xem và trình chiếu”.
            </p>
          )}
        </>
      )}
      {room.pacing && <Estimate p={room.pacing} linked={!!room.linked} />}
      <p>
        {room.linked ? '15 đợt · 45 câu' : '5 đợt · 15 câu'} ·{' '}
        {room.pacing ? null : lengthText(duration * (room.linked ? 3 : 1)) + '.'} Hãy dùng cùng trình
        duyệt nếu cần kết nối lại.
      </p>
    </>
  )
}
function Host({
  lobby,
  room: { room: r },
  busy,
  allow,
  act,
}: {
  lobby: boolean
  room: ClassView
  busy: boolean
  allow: boolean
  act: (
    type: 'LOCK' | 'UNLOCK' | 'START' | 'PAUSE' | 'RESUME' | 'CANCEL' | 'END' | 'NEXT' | 'HOLD',
  ) => void
}) {
  const confirmation = useRef<HTMLDialogElement>(null)
  const cancel = lobby || (r.state === 'COUNTDOWN' && (!r.pacing || r.eventStarts === r.starts))
  return (
    <>
      {r.between ? (
        <>
          {r.handoff && (
            <>
              <button disabled={busy || r.state === 'PAUSED'} onClick={() => act('HOLD')}>
                Giữ chuyển chương
              </button>
              <button
                disabled={busy || (r.frozen >= pauseLimit && r.state !== 'PAUSED')}
                onClick={() => act(r.state === 'PAUSED' ? 'RESUME' : 'PAUSE')}
              >
                {r.state === 'PAUSED' ? 'Tiếp tục' : 'Tạm dừng'}
              </button>
            </>
          )}
          <button
            disabled={busy || r.state === 'PAUSED'}
            className="class-main"
            onClick={() => act('NEXT')}
          >
            <Play />
            Sang chương {r.settings.chapter + 2}
          </button>
        </>
      ) : lobby ? (
        <>
          <button disabled={busy || !allow} className="class-main" onClick={() => act('START')}>
            <Play />
            Bắt đầu trận
          </button>
          <button disabled={busy} onClick={() => act(r.locked ? 'UNLOCK' : 'LOCK')}>
            <Lock />
            {r.locked ? 'Mở khóa' : 'Khóa phòng'}
          </button>
        </>
      ) : (
        (!cancel || !!r.pacing) &&
        (r.state === 'PAUSED' ? (
          <button disabled={busy} className="class-main" onClick={() => act('RESUME')}>
            <Play />
            Tiếp tục
          </button>
        ) : (
          <button disabled={busy || r.frozen >= pauseLimit} onClick={() => act('PAUSE')}>
            <Pause />
            Tạm dừng
          </button>
        ))
      )}
      {r.pacing && !cancel ? (
        <>
          <button disabled={busy} onClick={() => confirmation.current?.showModal()}>
            Dừng trận
          </button>
          <dialog className="end-confirm" ref={confirmation} aria-labelledby="stop-title">
            <h2 id="stop-title">Dừng trận và chốt kết quả?</h2>
            <p>
              Điểm hiện tại của mọi học viên sẽ được giữ và xếp hạng ngay. Bạn không thể tiếp tục buổi
              thi sau khi chốt.
            </p>
            <div className="class-actions">
              <button disabled={busy} onClick={() => confirmation.current?.close()}>
                Quay lại
              </button>
              <button disabled={busy} className="class-main" onClick={() => act('END')}>
                {busy ? 'Đang chốt kết quả…' : 'Chốt kết quả'}
              </button>
            </div>
          </dialog>
        </>
      ) : (
        <button
          disabled={busy}
          onClick={() => {
            if (
              confirm(
                cancel ? 'Hủy phòng này?' : 'Dừng trận sớm? Các lượt đang chơi sẽ không được xếp hạng.',
              )
            )
              act(cancel ? 'CANCEL' : 'END')
          }}
        >
          {cancel ? 'Hủy phòng' : 'Dừng trận'}
        </button>
      )}
    </>
  )
}
export default function DefenseRoom({ session }: { session: ClassroomSession }) {
  const id = useLocation().pathname.split('/')[2]
  const [params] = useSearchParams()
  if (id && params.get('project') === '1') return <Project24 key={id} session={session} id={id} />
  return id ? <Board key={id} session={session} id={id} /> : <Portal session={session} />
}
export type { Send }
