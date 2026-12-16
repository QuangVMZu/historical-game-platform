import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import {
  games,
  gameNames,
  type Team,
  type RoomView,
  type RoomIntent,
  type Settings,
  type BoardRow,
  roomDefaults,
  stages,
} from '../../../packages/contracts/src/room'
import type { Config } from '../../../packages/contracts/src/desk'
import { displayName } from '../../../packages/contracts/src'
import { aggregate, balanced, groupName } from '../../../packages/game-rules/src/modes'
import { standings } from '../../../packages/game-rules/src/education'
import { useIdentity, type Services } from './services'
import { SessionPage } from './Campaign'
import { chapters } from './chapters'
import './rooms.css'
function SettingsForm({
  initial,
  capacity = 50,
  publish,
}: {
  initial?: Settings
  capacity?: number
  publish: (input: Settings, phrase?: string) => void
}) {
  const [s, update] = useState(initial ?? { ...roomDefaults, capacity })
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        publish(s, String(new FormData(e.currentTarget).get('phrase') || ''))
      }}
    >
      <label>
        Tên phòng
        <input
          value={s.title}
          onChange={(e) => update({ ...s, title: e.target.value })}
          required
          minLength={2}
          maxLength={60}
        />
      </label>
      <label>
        Thể thức
        <select
          value={s.game ?? 'class'}
          onChange={(e) => update({ ...s, game: e.target.value as Settings['game'] })}
        >
          {games.map((v) => (
            <option key={v} value={v}>
              {gameNames[v]}
            </option>
          ))}
        </select>
      </label>
      {s.game === 'survival' && (
        <label>
          Giới hạn chặng
          <select
            value={s.waves ?? 6}
            onChange={(e) => update({ ...s, waves: Number(e.target.value) as Settings['waves'] })}
          >
            {[4, 5, 6].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      )}
      {s.game === 'tournament' && (
        <label>
          Số vòng
          <select
            value={s.rounds ?? 2}
            onChange={(e) => update({ ...s, rounds: Number(e.target.value) as Settings['rounds'] })}
          >
            <option>2</option>
            <option>3</option>
          </select>
        </label>
      )}
      <label>
        Chương thi
        <select value={s.chapter} onChange={(e) => update({ ...s, chapter: Number(e.target.value) })}>
          {chapters.map((c, i) => (
            <option key={i} value={i}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {s.game !== 'rush' && (
        <>
          <label>
            Độ khó
            <select
              value={s.difficulty}
              onChange={(e) => update({ ...s, difficulty: e.target.value as Settings['difficulty'] })}
            >
              <option value="easy">Dễ</option>
              <option value="standard">Tiêu chuẩn</option>
              <option value="hard">Khó</option>
            </select>
          </label>
          <label>
            Thời lượng
            <select
              value={s.pace}
              onChange={(e) => update({ ...s, pace: e.target.value as Settings['pace'] })}
            >
              <option value="short">Lớp học · tối đa 6 phút</option>
              <option value="full">Đầy đủ · tối đa 20 phút</option>
            </select>
          </label>
        </>
      )}
      <label>
        Số người tối đa
        <input
          type="number"
          min={1}
          max={capacity}
          value={s.capacity}
          onChange={(e) => update({ ...s, capacity: Number(e.target.value) })}
        />
      </label>
      {!initial && (
        <label>
          Mật khẩu phòng (tùy chọn)
          <input
            name="phrase"
            type="password"
            autoComplete="new-password"
            minLength={6}
            maxLength={64}
          />
        </label>
      )}
      <label>
        <input
          type="checkbox"
          checked={s.allowSpectators}
          onChange={(e) => update({ ...s, allowSpectators: e.target.checked })}
        />{' '}
        Cho phép người xem
      </label>
      <button className="cta">{initial ? 'Lưu cấu hình' : 'Tạo phòng'}</button>
    </form>
  )
}
function Entry({ session }: { session: Services }) {
  const me = useIdentity().me!,
    nav = useNavigate(),
    [query] = useSearchParams()
  const [policy, setPolicy] = useState<Config>()
  useEffect(() => {
    let active = true
    void session
      .request('/desk', { op: 'catalog' })
      .then((d) => {
        if (active) setPolicy(d.config)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [session])
  const [error, fail] = useState(''),
    [busy, block] = useState(false)
  async function send(path: string, payload: object, name?: string) {
    block(true)
    fail('')
    try {
      if (name && name !== me.name) await session.update(name, me.reduceMotion)
      const result: RoomView = await session.request(path, payload)
      nav('/rooms/' + result.room.id)
    } catch {
      fail('Không thể mở phòng. Kiểm tra mã, mật khẩu, quyền và số chỗ còn lại.')
      block(false)
    }
  }
  function join(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const alias = displayName.safeParse(data.get('alias'))
    if (!alias.success) {
      fail(
        'Dùng biệt danh từ 2 đến 32 ký tự, gồm chữ, số, khoảng trắng, dấu chấm, gạch dưới hoặc gạch ngang.',
      )
      return
    }
    void send(
      '/rooms/join',
      {
        code: data.get('code'),
        watch: me.role === 'spectator' || data.has('watch'),
        phrase: data.get('phrase'),
      },
      alias.data,
    )
  }
  return (
    <main className="roomback">
      <section className="panel">
        <Link to="/" className="back">
          ← Trang chủ
        </Link>
        <h1>Phòng thi</h1>
        {policy?.announcement && <p>{policy.announcement}</p>}
        {['host', 'admin'].includes(me.role) && (
          <Link className="textlink" to="/host">
            Phòng của tôi
          </Link>
        )}
        <fieldset disabled={busy}>
          <form onSubmit={join}>
            <label>
              Mã phòng
              <input
                required
                name="code"
                autoComplete="off"
                defaultValue={query.get('code') ?? ''}
                maxLength={6}
                pattern="[a-zA-Z0-9]{6}"
              />
            </label>
            <label>
              Biệt danh trong hồ sơ
              <input
                name="alias"
                defaultValue={me.name}
                required
                minLength={2}
                maxLength={32}
                autoComplete="off"
              />
              <small>Biệt danh sẽ được lưu trước khi vào phòng. Hãy tránh dùng tên thật.</small>
            </label>
            <label>
              Mật khẩu nếu có
              <input type="password" name="phrase" autoComplete="off" maxLength={64} />
            </label>
            <label>
              <input
                type="checkbox"
                name="watch"
                disabled={me.role === 'spectator'}
                defaultChecked={me.role === 'spectator' || query.get('watch') === '1'}
              />{' '}
              Vào xem
            </label>
            <button className="cta">Tham gia</button>
          </form>
          {['host', 'admin'].includes(me.role) && (
            <details>
              <summary>Mở phòng mới</summary>
              <SettingsForm
                key={policy?.capacity}
                capacity={policy?.capacity}
                publish={(s, phrase) => send('/rooms', { ...s, ...(phrase ? { phrase } : {}) })}
              />
            </details>
          )}
        </fieldset>
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  )
}
export function Roster({
  view,
  rows,
  online,
  kick,
  assign,
}: {
  view: RoomView
  rows: BoardRow[]
  online: string[]
  assign?: (pid: string, team: Team) => void
  kick?: (pid: string) => void
}) {
  const rank = standings(rows),
    room = view.room
  const players = room.roster.filter((p) => !p.watch)
  const sorted = players
    .map((p) => ({
      ...p,
      row: rank.find((r) => r.id === p.id),
      progress: rows.find((r) => r.id === p.id),
    }))
    .sort((a, b) => (a.row?.rank ?? 999) - (b.row?.rank ?? 999) || a.id.localeCompare(b.id))
  return (
    <section className="roster">
      <h2>
        {room.state === 'LOBBY' ? 'Danh sách lớp' : 'Bảng xếp hạng'} · {players.length}/
        {room.settings.capacity}
      </h2>
      <p>
        {players.filter((m) => m.ready).length} sẵn sàng · {room.roster.length - players.length} người
        xem
      </p>
      {aggregate(room, rows).map((a, _, table) => (
        <div className="teamline" key={a.label}>
          <strong>
            {room.settings.game !== 'coop' && room.state !== 'LOBBY'
              ? '#' + (1 + table.findIndex((row) => row.value === a.value)) + ' · '
              : ''}
            {a.label}
          </strong>
          <b>
            {a.value} / {a.cap}
          </b>
          <small>{a.detail}</small>
        </div>
      ))}
      {sorted.length === 0 ? (
        <p>Chờ người đầu tiên nhập mã phòng.</p>
      ) : (
        <ol>
          {sorted.map((m) => (
            <li key={m.id} className={m.id === view.pid ? 'own' : ''}>
              <span>{m.row?.rank ? '#' + m.row.rank : '–'}</span>
              <div>
                <strong>{m.name}</strong>
                {m.team && <small>{groupName(m.team)}</small>}
                {m.team && assign && (
                  <button
                    aria-label={'Chuyển đội ' + m.name}
                    onClick={() => assign(m.id, m.team === 'A' ? 'B' : 'A')}
                  >
                    Đổi đội
                  </button>
                )}
                <small>
                  {online.includes(m.id) ? 'Trực tuyến' : 'Ngoại tuyến'} ·{' '}
                  {m.progress
                    ? ({ WON: 'Hoàn thành', LOST: 'Chưa đạt', ABANDONED: 'Đã dừng' }[m.progress.phase] ??
                      'Qua ' +
                        m.progress.round +
                        (room.settings.game === 'rush'
                          ? '/3 câu'
                          : '/' +
                            (room.settings.game === 'survival' ? (room.settings.waves ?? 6) : 6) +
                            ' chặng'))
                    : m.ready
                      ? 'Sẵn sàng'
                      : 'Đang chờ'}
                </small>
              </div>
              <b>{m.row?.score.total ?? '—'}</b>
              {kick && (
                <button aria-label={'Mời ra ' + m.name} onClick={() => kick(m.id)}>
                  Mời ra
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
function Lobby({ session, id }: { session: Services; id: string }) {
  const nav = useNavigate(),
    path = '/rooms/' + id
  const [v, display] = useState<RoomView>(),
    [rows, show] = useState<Record<string, BoardRow>>({}),
    [online, present] = useState<string[]>([])
  const [error, fail] = useState(''),
    [busy, block] = useState(false),
    [connected, setConnected] = useState(false),
    [time, tick] = useState(Date.now())
  const seen = useRef(-1),
    offset = useRef(0)
  const accept = useCallback((data: RoomView & { online?: string[] }) => {
    if (data.room.revision < seen.current) return
    seen.current = data.room.revision
    offset.current = Date.now() - data.now
    display(data)
    setConnected(true)
    if (data.online) present(data.online)
    fail('')
    show((last) => combine(last, data.rows))
  }, [])
  const active = useRef(false)
  const refresh = useCallback(async () => {
    if (active.current || !navigator.onLine) return
    active.current = true
    try {
      accept(await session.request(path))
    } catch {
      setConnected(false)
      fail('Chưa đọc được phòng. Kiểm tra kết nối hoặc tư cách thành viên.')
    } finally {
      active.current = false
    }
  }, [accept, path, session])
  useEffect(() => {
    const disconnect = () => setConnected(false)
    const recover = () => {
      if (!document.hidden) void refresh()
    }
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', recover)
    document.addEventListener('visibilitychange', recover)
    const timer = setInterval(recover, 1400)
    void refresh()
    return () => {
      clearInterval(timer)
      window.removeEventListener('offline', disconnect)
      window.removeEventListener('online', recover)
      document.removeEventListener('visibilitychange', recover)
    }
  }, [refresh])
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now() - offset.current), 400)
    return () => clearInterval(timer)
  }, [])
  const r = v?.room
  useEffect(() => {
    if (!r || ['FINISHED', 'ARCHIVED', 'CANCELLED'].includes(r.state)) return
    const end = r.state === 'PAUSED' ? r.pauseAt + 600000 : r.state === 'COUNTDOWN' ? r.starts : r.ends
    const timer = setTimeout(refresh, Math.max(200, end + offset.current - Date.now() + 60))
    return () => clearTimeout(timer)
  }, [r, refresh])
  async function command(input: RoomIntent) {
    if (busy) return
    block(true)
    try {
      const result = await session.request(path + '/commands', input)
      if (input.type === 'LEAVE') nav('/rooms')
      else accept(result)
    } catch {
      await refresh()
      fail('Trạng thái phòng đã thay đổi hoặc lệnh không được phép. Hãy thử lại.')
    } finally {
      block(false)
    }
  }
  if (!v || !r)
    return (
      <main className="roomback">
        <section className="panel">
          {error || 'Đang đọc phòng…'}
          <Link className="textlink" to="/rooms">
            Chọn phòng
          </Link>
        </section>
      </main>
    )
  const { revision, state, settings } = r,
    round = (r.history?.length ?? 0) + 1,
    continued = round > 1,
    game = settings.game ?? 'class',
    owner = v.owner,
    self = r.roster.find((m) => m.id === v.pid)
  const players = r.roster.filter((m) => !m.watch),
    lobby = state === 'LOBBY',
    playing = state === 'IN_PROGRESS'
  const finished = ['FINISHED', 'CANCELLED', 'ARCHIVED'].includes(state)
  const timer = Math.max(
    0,
    Math.ceil(((state === 'COUNTDOWN' ? r.starts : r.ends) - (r.pauseAt || time)) / 1000),
  )
  const watch = self?.watch
  const link = location.origin + '/rooms?code=' + r.code
  const roster = (
    <Roster
      view={v}
      rows={Object.values(rows)}
      online={online}
      assign={
        owner && lobby && game === 'team'
          ? (pid, team) => void command({ type: 'ASSIGN', revision, pid, team })
          : undefined
      }
      kick={
        owner && lobby && !continued
          ? (pid) => {
              if (confirm('Mời người chơi này ra khỏi phòng?'))
                void command({ type: 'KICK', revision, pid })
            }
          : undefined
      }
    />
  )
  return (
    <div className={'roomview' + (watch ? ' projecting' : '')}>
      <div className="roomline" role="navigation" aria-label="Điều hướng phòng">
        <Link to="/rooms">← Phòng thi</Link>
        <b>Mã {r.code}</b>
        <span>{stages[state]}</span>
        {!finished && !lobby && <b role="timer">{timer}s</b>}
        <span>{connected ? 'Đã kết nối' : 'Đang kết nối lại…'}</span>
        {owner && <Link to="/host">Lịch sử lớp</Link>}
        {owner && r.settings.allowSpectators && !finished && (
          <Link target="_blank" rel="noreferrer" to={'/spectate/' + r.code}>
            Liên kết máy chiếu
          </Link>
        )}
        {watch && (
          <button
            onClick={async () => {
              try {
                if (document.fullscreenElement) await document.exitFullscreen()
                else await document.documentElement.requestFullscreen()
              } catch {
                fail('Không thể mở toàn màn hình.')
              }
            }}
          >
            Toàn màn hình
          </button>
        )}
        {owner && finished && <Link to={'/host/report/' + r.id}>Xem báo cáo</Link>}
      </div>
      {error && (
        <p role="alert">
          {error} <button onClick={refresh}>Tải lại</button>
        </p>
      )}
      {v.sessionId && playing && connected && !error ? (
        <>
          <details className="liveboard" aria-label="Bảng điểm trực tiếp">
            <summary>Xem xếp hạng</summary>
            {roster}
          </details>
          <SessionPage
            key={v.sessionId + r.frozen}
            session={session}
            roomSession={v.sessionId}
            offset={r.frozen}
          />
        </>
      ) : (
        <main className="lobbygrid">
          <section className="panel">
            <small>
              {owner ? 'NGƯỜI TỔ CHỨC' : self?.watch ? 'NGƯỜI XEM' : 'NGƯỜI CHƠI'} · {r.version}
            </small>
            <h1>{settings.title}</h1>
            <h2>
              {gameNames[game]}
              {game === 'tournament' && ' · Vòng ' + round + '/' + (settings.rounds ?? 2)}
            </h2>
            {game === 'team' && (
              <p>
                Trung bình điểm cả đội. Vắng hoặc bỏ cuộc tính 0. Đổi đội cần sẵn sàng lại.{' '}
                {lobby && !balanced(players) && 'Cần hai đội, số người chênh tối đa một.'}
              </p>
            )}
            {game === 'coop' && (
              <p>Góp tối đa 6 chặng mỗi người. Cả lớp cần {players.length * 5} chặng.</p>
            )}
            {game === 'survival' && (
              <p>Giữ vững {settings.waves ?? 6} chặng. Sức ép tăng thêm 5 điểm phần trăm mỗi chặng.</p>
            )}
            {game === 'rush' && (
              <p>Ba câu, mỗi câu 15 giây. Đúng cả ba đạt 10.000 điểm. Giới hạn phòng 90 giây.</p>
            )}
            {game === 'tournament' && (
              <p>
                Mọi người đi tiếp cùng danh sách. Cộng điểm từng vòng, bỏ cuộc tính 0. Bằng tổng điểm
                cùng hạng. {continued && 'Vòng này giữ sẵn sàng từ vòng trước.'}
              </p>
            )}
            {r.next && (
              <Link className="cta" to={'/rooms/' + r.next}>
                Vào vòng tiếp theo
              </Link>
            )}
            {r.history?.map((h, i) => (
              <Link className="textlink" key={h.roomId} to={'/rooms/' + h.roomId}>
                Xem vòng {i + 1}
              </Link>
            ))}
            {game !== 'rush' && (
              <>
                <p>
                  {chapters[settings.chapter].name} ·{' '}
                  {{ easy: 'Dễ', standard: 'Tiêu chuẩn', hard: 'Khó' }[settings.difficulty]} ·{' '}
                  {settings.pace === 'short' ? 'Lớp học' : 'Đầy đủ'}
                </p>
              </>
            )}
            {lobby && !continued && (
              <div className="joinbox">
                <QRCodeSVG value={link} size={132} marginSize={2} title="Mã QR tham gia phòng" />
                <div>
                  <strong>{r.code}</strong>
                  <a href={link}>{link}</a>
                  <small>
                    {r.locked ? 'Đã khóa' : 'Đang mở'} · {r.protected ? 'Có mật khẩu' : 'Không mật khẩu'}
                  </small>
                </div>
              </div>
            )}
            {state === 'PAUSED' && (
              <p>Đồng hồ thi và câu hỏi đang tạm dừng. Phòng tự đóng sau 10 phút tạm dừng.</p>
            )}
            {state === 'COUNTDOWN' && <h2>Chuẩn bị · {timer}</h2>}
            <fieldset disabled={busy || !connected} className="actionsroom">
              {owner && lobby && (
                <>
                  <button
                    className="cta"
                    disabled={
                      !players.length ||
                      !players.every((p) => p.ready) ||
                      (game === 'team' && !balanced(players))
                    }
                    onClick={() => command({ type: 'START', revision })}
                  >
                    Bắt đầu thi
                  </button>
                  {!continued && (
                    <button onClick={() => command({ type: r.locked ? 'UNLOCK' : 'LOCK', revision })}>
                      {r.locked ? 'Mở khóa' : 'Khóa phòng'}
                    </button>
                  )}
                  {!r.locked && (
                    <details>
                      <summary>Cấu hình phòng</summary>
                      <SettingsForm
                        initial={settings}
                        publish={(settings) => command({ type: 'CONFIGURE', settings, revision })}
                      />
                    </details>
                  )}
                  <button
                    onClick={() => {
                      if (confirm('Hủy phòng này?')) void command({ type: 'CANCEL', revision })
                    }}
                  >
                    Hủy phòng
                  </button>
                </>
              )}
              {owner && (playing || state === 'PAUSED') && (
                <>
                  <button
                    className="cta"
                    onClick={() => command({ type: playing ? 'PAUSE' : 'RESUME', revision })}
                  >
                    {playing ? 'Tạm dừng thi' : 'Tiếp tục thi'}
                  </button>
                  <button
                    onClick={() => {
                      if (confirm('Kết thúc cho toàn bộ lớp?')) void command({ type: 'END', revision })
                    }}
                  >
                    Kết thúc thi
                  </button>
                </>
              )}
              {owner &&
                state === 'FINISHED' &&
                game === 'tournament' &&
                !r.next &&
                round < (settings.rounds ?? 2) && (
                  <button className="cta" onClick={() => command({ type: 'NEXT', revision })}>
                    Tạo vòng tiếp theo
                  </button>
                )}
              {owner &&
                finished &&
                state !== 'ARCHIVED' &&
                !(
                  state === 'FINISHED' &&
                  game === 'tournament' &&
                  !r.next &&
                  round < (settings.rounds ?? 2)
                ) && <button onClick={() => command({ type: 'ARCHIVE', revision })}>Lưu trữ</button>}
              {lobby && !continued && self && !self.watch && (
                <button className="cta" onClick={() => command({ type: 'READY', ready: !self.ready })}>
                  {self.ready ? 'Hủy sẵn sàng' : 'Sẵn sàng'}
                </button>
              )}
              {self && ((lobby && !continued) || self.watch) && (
                <button onClick={() => command({ type: 'LEAVE' })}>Rời phòng</button>
              )}
            </fieldset>
          </section>
          {roster}
        </main>
      )}
      {v.sessionId && finished && (
        <SessionPage closed key={'result' + v.sessionId} session={session} roomSession={v.sessionId} />
      )}
    </div>
  )
}
export function combine(old: Record<string, BoardRow>, rows: BoardRow[]) {
  const next = { ...old }
  for (const row of rows) if (!next[row.id] || row.revision >= next[row.id].revision) next[row.id] = row
  return next
}
export default function Rooms({ session }: { session: Services }) {
  const { id } = useParams()
  return id ? <Lobby id={id} session={session} /> : <Entry session={session} />
}
