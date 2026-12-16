import { useEffect, useState, useRef, useCallback } from 'react'
import { Link, NavLink, useParams, useLocation } from 'react-router-dom'
import {
  BookOpen,
  Library,
  ClipboardList,
  Users,
  NotebookPen,
  Compass,
  Download,
  Printer,
  ScrollText,
  ShieldCheck,
  Images,
  Map,
  Medal,
} from 'lucide-react'
import { type Services, useIdentity } from './services'
import {
  type ConsoleData,
  type Report,
  type Group,
  groups,
  pageSize,
  stages as status,
} from '../../../packages/contracts/src/desk'
import { stages, type Stage } from '../../../packages/contracts/src/room'
import { roles } from '../../../packages/contracts/src'
import Editorial, { stateText, Media, download, type Run } from './Editorial'
import { chapters } from './chapters'
import './desk.css'
const names: Record<string, string> = {
  host: 'Phòng của tôi',
  reports: 'Báo cáo các lớp',
  users: 'Phân quyền',
  audit: 'Nhật ký quản trị',
  settings: 'Thiết lập lớp',
  leaderboard: 'Phòng đã tham gia',
  achievements: 'Thành tựu',
  questions: 'Ngân hàng câu hỏi',
  campaigns: 'Chiến dịch',
  cards: 'Thẻ hỗ trợ',
  media: 'Thư viện ảnh',
  report: 'Kết quả lớp',
}
const labels = {
  admin: 'Quản trị viên',
  editor: 'Biên tập viên',
  reviewer: 'Người duyệt',
  host: 'Người tổ chức',
  spectator: 'Người xem',
  player: 'Người chơi',
}
const links = [
  ['host', ClipboardList],
  ['questions', BookOpen],
  ['campaigns', Map],
  ['cards', Library],
  ['media', Images],
  ['reports', ScrollText],
  ['users', Users],
  ['settings', NotebookPen],
  ['audit', ShieldCheck],
  ['leaderboard', Compass],
  ['achievements', Medal],
] as const
const paths = (key: string) =>
  ['host', 'leaderboard', 'achievements'].includes(key) ? '/' + key : '/admin/' + key
function ReportPage({ r, run, id, term }: { r: Report; run: Run; id: string; term: string }) {
  const exportFile = (format: string) =>
    run({ op: 'report', id, term, format }, (value) => {
      if (format === 'print') {
        window.print()
        return
      }
      const buffer = Uint8Array.from(atob(value.report!.data!), (v) => v.charCodeAt(0))
      download(
        new Blob([buffer], {
          type:
            format === 'csv'
              ? 'text/csv'
              : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        'ket-qua-' + r.code + '.' + format,
      )
    })
  return (
    <article className="paperreport">
      <p className="eyeline">
        {r.code} · {stages[r.state as Stage]} · {r.version}
      </p>
      <h2>{r.title}</h2>
      {r.game && (
        <section>
          <h3>{r.game} · Toàn lớp</h3>
          {r.aggregate?.map((a) => (
            <p key={a.label}>
              <b>
                {a.label} · {a.value}/{a.cap}
              </b>{' '}
              · {a.detail}
            </p>
          ))}
        </section>
      )}
      <p>
        {chapters[r.chapter].name} · {r.players} người đăng ký
      </p>
      <div className="counts">
        <strong>{r.rows.length} kết quả</strong>
        <span>{r.won} đạt</span>
        <span>{r.lost} chưa đạt</span>
        <span>{r.stopped} đã dừng</span>
      </div>
      <p>
        {term && 'Lọc theo “' + term + '”. '}Hạng chung được giữ khi lọc. Điểm tối đa 10.000. Thời gian
        tính khi chơi, không tính lúc tạm dừng và hội nghị.
      </p>
      <div className="deskbuttons">
        <button onClick={() => exportFile('csv')}>
          <Download size={17} />
          CSV
        </button>
        <button onClick={() => exportFile('xlsx')}>
          <Download size={17} />
          XLSX
        </button>
        <button onClick={() => exportFile('print')}>
          <Printer size={17} />
          In hoặc lưu PDF
        </button>
      </div>
      <div className="scrolltable" tabIndex={0} role="region" aria-label="Kết quả theo người">
        <table>
          <caption>Điểm theo người chơi</caption>
          <thead>
            <tr>
              {[
                'Hạng',
                'Biệt danh',
                'Điểm',
                'Kết quả',
                'Đúng',
                'Trống',
                'Giây',
                'Kiến thức',
                'Nhiệm vụ',
              ].map((h) => (
                <th scope="col" key={h}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row, i) => (
              <tr key={i}>
                <td>{row.rank}</td>
                <th scope="row">{row.name}</th>
                <td>{row.score}</td>
                <td>{row.outcome}</td>
                <td>{row.correct}</td>
                <td>{row.missed}</td>
                <td>{row.seconds}</td>
                <td>{row.knowledge}%</td>
                <td>{row.objectives}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!r.rows.length && <p>Không có kết quả phù hợp.</p>}
      <div className="scrolltable" tabIndex={0} role="region" aria-label="Phân tích câu">
        <table>
          <caption>Trả lời theo câu đã nộp</caption>
          <thead>
            <tr>
              <th>Mã</th>
              <th>Đúng</th>
              <th>Sai</th>
              <th>Trống</th>
              <th>Tỉ lệ đúng</th>
            </tr>
          </thead>
          <tbody>
            {r.questions.map((q) => (
              <tr key={q.id}>
                <th>{q.id}</th>
                <td>{q.correct}</td>
                <td>{q.wrong}</td>
                <td>{q.missed}</td>
                <td>{Math.round((q.correct * 100) / (q.correct + q.wrong + q.missed))}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Tỉ lệ đúng tính trên số lượt đã ghi nhận của từng câu, kể cả bỏ qua. Cột trống của người chơi
        tính cả câu chưa tới khi dừng sớm.
      </p>
    </article>
  )
}
export default function Desk({ session }: { session: Services }) {
  const me = useIdentity().me!,
    role = me.role,
    admin = role === 'admin',
    staff = ['reviewer', 'editor', 'admin'].includes(role)
  const permitted = (k: string) =>
    admin ||
    ['leaderboard', 'achievements'].includes(k) ||
    (['host', 'report'].includes(k) && role === 'host') ||
    (['media', ...groups].includes(k) && staff)
  const { id } = useParams(),
    path = useLocation().pathname
  const tab = id ? 'report' : path.split('/').at(-1)!
  const editorial = groups.some((g) => g === tab),
    history = ['host', 'leaderboard', 'reports'].includes(tab)
  const [data, set] = useState<ConsoleData>(),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [notice, say] = useState('')
  const [page, turn] = useState(0),
    [term, search] = useState(''),
    [filter, choose] = useState(history ? 'all' : 'ALL'),
    [refresh, bump] = useState(0)
  const seq = useRef(0)
  const run: Run = useCallback(
    async (input, ok) => {
      const key = ++seq.current
      fail('')
      say('')
      wait(true)
      try {
        const result: ConsoleData = await session.request('/desk', input)
        if (key === seq.current) ok(result)
      } catch (e) {
        if (key === seq.current)
          fail(
            e instanceof Error && e.message.startsWith('Dữ liệu')
              ? 'Dữ liệu không hợp lệ. Kiểm tra loại tệp, nội dung và giới hạn.'
              : 'Không thực hiện được. Kiểm tra quyền, kết nối hoặc phiên bản đang mở.',
          )
      } finally {
        if (key === seq.current) wait(false)
      }
    },
    [session],
  )
  const allowed = permitted(tab)
  useEffect(() => {
    if (!allowed) return
    const list = { term, page }
    const input = editorial
      ? { op: 'library', group: tab, filter, ...list }
      : history
        ? {
            op: 'rooms',
            filter,
            scope: tab === 'host' ? 'own' : tab === 'reports' ? 'admin' : 'member',
            ...list,
          }
        : id
          ? { op: 'report', id, format: 'view', term }
          : tab === 'settings'
            ? { op: tab }
            : { op: tab === 'achievements' ? 'mine' : tab, ...list }
    void run(input, set)
    return () => {
      seq.current++
    }
  }, [page, term, filter, refresh, id, allowed, run, tab, editorial, history])
  const reload = () => bump((x) => x + 1)
  if (!allowed || !names[tab])
    return (
      <main>
        <section className="panel">
          <h1>Không có quyền truy cập</h1>
          <Link to="/profile">Hồ sơ</Link>
        </section>
      </main>
    )
  return (
    <div className="desk">
      <div className="deskwrap">
        <aside>
          <Link className="deskbrand" to="/">
            <Compass size={34} /> Sử Việt
          </Link>
          <p>{labels[role]}</p>
          {links
            .filter(([k]) => permitted(k))
            .map(([k, Icon]) => (
              <NavLink key={k} to={paths(k)}>
                <Icon size={19} />
                {names[k]}
              </NavLink>
            ))}
          <Link to="/profile">
            <Users size={18} />
            Hồ sơ
          </Link>
        </aside>
        <main id="deskmain">
          <div className="deskheadline">
            <div>
              <p className="eyeline">Sổ tay lớp học · {data?.version ?? 'Đang tải'}</p>
              <h1>{names[tab]}</h1>
            </div>
            {history && (
              <Link className="primary" to="/rooms">
                {tab === 'host' ? 'Tạo hoặc mở phòng' : 'Vào phòng'}
              </Link>
            )}
          </div>
          {tab !== 'settings' && (
            <form
              className="toolbar"
              onSubmit={(e) => {
                e.preventDefault()
                turn(0)
                search(String(new FormData(e.currentTarget).get('term')).trim())
              }}
            >
              <input
                type="search"
                aria-label="Từ khóa"
                name="term"
                placeholder={id ? 'Lọc theo biệt danh' : 'Tìm kiếm…'}
                maxLength={80}
              />
              {(editorial || history) && (
                <select
                  aria-label="Lọc trạng thái"
                  value={filter}
                  onChange={(e) => {
                    turn(0)
                    choose(e.target.value)
                  }}
                >
                  {history ? (
                    <>
                      <option value="all">Mọi phòng</option>
                      <option value="live">Đang mở</option>
                      <option value="closed">Đã đóng</option>
                    </>
                  ) : (
                    <>
                      <option value="ALL">Mọi bản thảo</option>
                      {status.map((s) => (
                        <option key={s} value={s}>
                          {stateText[s]}
                        </option>
                      ))}
                    </>
                  )}
                </select>
              )}
              <button>Tìm</button>
              <button type="button" onClick={reload}>
                Làm mới
              </button>
            </form>
          )}
          {error && (
            <p role="alert">
              {error} <button onClick={reload}>Thử lại</button>
            </p>
          )}
          {busy && <p role="status">Đang xử lý…</p>}
          {notice && <p role="status">{notice}</p>}
          {data && (
            <fieldset disabled={busy} className="deskbody">
              {data.counts && (
                <div className="counts">
                  {Object.entries(data.counts).map(([key, n]) => (
                    <span key={key}>
                      <strong>{n}</strong>{' '}
                      {
                        (
                          {
                            rooms: 'phòng',
                            participants: 'lượt đăng ký',
                            closed: 'đã đóng',
                            published: 'mục phát hành',
                            drafts: 'bản thảo',
                            pending: 'chờ duyệt',
                          } as Record<string, string>
                        )[key]
                      }
                    </span>
                  ))}
                </div>
              )}
              {data.rooms?.map((r) => (
                <div className="record" key={r.id}>
                  <div>
                    <small>
                      {r.code} · {stages[r.state as Stage]}
                    </small>
                    <h2>{r.title}</h2>
                    <p>
                      {r.game} · {r.count} người · {r.version} ·{' '}
                      {new Date(r.updated).toLocaleString('vi-VN')}
                    </p>
                  </div>
                  <div className="deskbuttons">
                    {(r.owned || tab === 'leaderboard') && <Link to={'/rooms/' + r.id}>Vào phòng</Link>}
                    {(r.owned || admin) && ['FINISHED', 'CANCELLED', 'ARCHIVED'].includes(r.state) && (
                      <Link to={'/host/report/' + r.id}>Xem báo cáo</Link>
                    )}
                  </div>
                </div>
              ))}
              {data.report && <ReportPage r={data.report} run={run} id={id!} term={term} />}
              {data.awards?.map((row) => (
                <div className="record" key={row.id}>
                  <div>
                    <small>
                      {new Date(row.date).toLocaleString('vi-VN')} · {row.room ? 'Thi đấu' : 'Cá nhân'} ·{' '}
                      {row.version}
                    </small>
                    <h2>
                      {chapters[row.chapter].name} · {row.total} điểm
                    </h2>
                    <p>{row.badges.join(' · ') || 'Chưa có huy hiệu'}</p>
                  </div>
                  <Link to={'/results/' + row.id}>Xem lại</Link>
                </div>
              ))}
              {data.users?.map((u) => (
                <form
                  className="record"
                  key={u.uid + u.revision}
                  onSubmit={(e) => {
                    e.preventDefault()
                    const role = new FormData(e.currentTarget).get('role')
                    if (confirm('Thay đổi quyền của ' + u.name + '?'))
                      void run({ op: 'role', uid: u.uid, revision: u.revision, role }, reload)
                  }}
                >
                  <div>
                    <h2>{u.name}</h2>
                    <small>{u.uid}</small>
                  </div>
                  {u.self || u.role === 'admin' ? (
                    <span>{labels[u.role]}</span>
                  ) : (
                    <div className="deskbuttons">
                      <select name="role" aria-label={'Vai trò của ' + u.name} defaultValue={u.role}>
                        {roles
                          .filter((r) => r !== 'admin')
                          .map((r) => (
                            <option key={r} value={r}>
                              {labels[r]}
                            </option>
                          ))}
                      </select>
                      <button>Cập nhật quyền</button>
                    </div>
                  )}
                </form>
              ))}
              {data.config && (
                <form
                  className="editgrid"
                  key={data.config.revision}
                  onSubmit={(e) => {
                    e.preventDefault()
                    const f = new FormData(e.currentTarget)
                    void run(
                      {
                        op: 'configure',
                        revision: data.config!.revision,
                        announcement: f.get('announcement'),
                        capacity: Number(f.get('capacity')),
                      },
                      (value) => {
                        set(value)
                        say('Đã lưu thiết lập.')
                      },
                    )
                  }}
                >
                  <label>
                    Số chỗ tối đa khi mở phòng
                    <input
                      type="number"
                      min="1"
                      max="50"
                      required
                      name="capacity"
                      defaultValue={data.config.capacity}
                    />
                  </label>
                  <label>
                    Thông báo khi vào lớp
                    <textarea
                      maxLength={160}
                      name="announcement"
                      defaultValue={data.config.announcement}
                    />
                  </label>
                  <button>Lưu thiết lập</button>
                </form>
              )}
              {data.log?.map((l, i) => (
                <article className="record" key={i}>
                  <div>
                    <small>{new Date(l.at).toLocaleString('vi-VN')}</small>
                    <h2>{l.operation}</h2>
                    <p>
                      {l.actor} → {l.target}
                    </p>
                  </div>
                </article>
              ))}
              {editorial && (
                <Editorial run={run} group={tab as Group} data={data} reload={reload} role={role} />
              )}
              {tab === 'media' && <Media run={run} data={data} reload={reload} role={role} />}
              {!data.total && !id && tab !== 'settings' && (
                <p className="empty">
                  {editorial ? 'Chưa có bản thảo phù hợp.' : 'Chưa có dữ liệu phù hợp.'}
                </p>
              )}
              {(page > 0 || data.total > pageSize) && (
                <div className="deskbuttons">
                  <button disabled={!page} onClick={() => turn(page - 1)}>
                    Trang trước
                  </button>
                  <span>
                    Trang {page + 1} · {data.total} mục
                  </span>
                  <button disabled={(page + 1) * pageSize >= data.total} onClick={() => turn(page + 1)}>
                    Trang sau
                  </button>
                </div>
              )}
            </fieldset>
          )}
        </main>
      </div>
    </div>
  )
}
