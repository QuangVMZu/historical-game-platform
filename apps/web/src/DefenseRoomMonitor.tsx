import { useMoves } from './Presentation24'
import { useState, useRef, useEffect, memo } from 'react'
import { Activity, CircleHelp, RefreshCw, Search, Users, X } from 'lucide-react'
import {
  schoolSchedule,
  statuses,
  type ClassView,
  type TeacherRow,
} from '../../../packages/contracts/src/defense-room'
import { lessons } from './course'

const stamp = (v: number) => (v ? new Date(v).toLocaleTimeString('vi-VN', { hour12: false }) : '—')
const ratio = (s: TeacherRow) =>
  s.submitted
    ? ((100 * s.correct) / s.submitted).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + '%'
    : '—'
const chapterState = [
  'Xem trước',
  'Đang đọc',
  'Đang đọc',
  'Đang đọc',
  'Bố trí',
  'Đếm ngược',
  'Phòng thủ',
  'Tổng kết',
]

function Detail({
  row,
  online,
  linked,
  close,
}: {
  row: TeacherRow
  online: boolean
  linked?: boolean
  close: () => void
}) {
  const root = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = root.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={root} className="edu-detail" aria-labelledby="edu-member" onCancel={close}>
      <header>
        <h2 id="edu-member">{row.name}</h2>
        <button aria-label="Đóng chi tiết" onClick={close}>
          <X />
        </button>
      </header>
      <p>
        {online ? 'Trực tuyến' : 'Ngoại tuyến'} · Lần cập nhật gần nhất {stamp(row.lastSync)}
      </p>
      <section className="edu-detail-summary">
        <span>
          <b>{row.provisional.toLocaleString('vi-VN')}</b>
          {row.rank ? 'Điểm hiện tại' : 'Điểm tạm tính'}
        </span>
        <span>
          <b>{row.knowledge}</b>Kiến thức
        </span>
        <span>
          <b>{row.defense}</b>Phòng thủ
        </span>
        <span>
          <b>{row.hp}/100</b>HP cứ điểm
        </span>
        <span>
          <b>
            {row.resolved}/{row.totalSlots}
          </b>
          Đã xử lý
        </span>
        <span>
          <b>{row.submitted}</b>Đã nộp
        </span>
        <span>
          <b>{ratio(row)}</b>Đúng / đã nộp
        </span>
        <span>
          <b>{row.pending}</b>Đang mở
        </span>
      </section>
      <p>
        {linked
          ? 'Bảo toàn chỉ cộng cho chương đã hoàn thành. Các chương còn lại đang chờ.'
          : 'Chưa cộng điểm bảo toàn cuối trận.'}
      </p>
      <p>
        Đúng {row.correct} · Sai {row.wrong} · Bỏ qua {row.skipped} · Hết giờ {row.expired} · Chưa trả
        lời khi dừng {row.unanswered} · Chưa phát {row.unissued}
      </p>
      {row.chapters.map((ch) => (
        <section key={ch.chapter} className="edu-split">
          <h3>
            Chương {ch.chapter + 1} · {lessons[ch.chapter].short}
          </h3>
          <p>
            {statuses[ch.status]} · Cứ điểm {ch.hp} HP · Kiến thức {ch.knowledge} · Phòng thủ{' '}
            {ch.defense}
          </p>
          <div className="edu-split-table" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {[
                    'Đợt',
                    'Đúng',
                    'Sai',
                    'Bỏ qua',
                    'Hết giờ',
                    'Chưa trả lời',
                    'Kiến thức',
                    'Phòng thủ',
                  ].map((l) => (
                    <th key={l}>{l}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ch.waves.map((w) => (
                  <tr key={w.wave}>
                    <th>{w.wave + 1}</th>
                    <td>{w.correct}</td>
                    <td>{w.wrong}</td>
                    <td>{w.skipped}</td>
                    <td>{w.expired}</td>
                    <td>{w.unanswered}</td>
                    <td>{w.knowledge}</td>
                    <td>{w.defense}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </dialog>
  )
}

type Props = {
  view: ClassView
  online: string[]
  stale: boolean
  busy: boolean
  reload: () => void
  kick: (id: string) => void
}

export const Monitor = memo(function Monitor({ view, online, stale, busy, reload, kick }: Props) {
  const { room: r, clock, teacher: stats = [], now } = view
  const [query, search] = useState(''),
    [sort, order] = useState(r.pacing ? 'rank' : 'roster'),
    motion = useMoves(),
    [filter, show] = useState('all'),
    [member, inspect] = useState('')
  const lobby = r.state === 'LOBBY',
    paused = r.state === 'PAUSED',
    phase = schoolSchedule(r).windows[clock.index]
  const rows = new Map(stats.map((s) => [s.id, s]))
  const roster = r.roster.map((m, i) => {
    const s = rows.get(m.id)
    const status = m.watch
      ? 'Chỉ xem'
      : lobby
        ? m.ready
          ? 'Sẵn sàng'
          : 'Chờ sẵn sàng'
        : s && s.status !== 'PLAYING'
          ? statuses[s.status]
          : paused
            ? 'Tạm dừng'
            : r.between
              ? 'Chờ chương mới'
              : phase?.phase === 'QUESTION' && s && !s.pending
                ? 'Đã xử lý'
                : (chapterState[clock.index % 8] ?? 'Chuẩn bị')
    return { ...m, ordinal: i + 1, s, status, online: online.includes(m.id) }
  })
  const players = roster.filter((m) => !m.watch)
  const n = players.length,
    connected = players.filter((m) => m.online).length,
    ready = players.filter((m) => m.ready).length
  const done = stats.filter((s) => s.status === 'WON').length,
    stopped = stats.filter((s) => ['ABANDONED', 'LOST'].includes(s.status)).length
  const pending = stats.reduce((a, s) => a + s.pending, 0)
  const totalSubmissions = stats.reduce((a, s) => a + s.submitted, 0)
  const visible = roster.filter(
    (m) =>
      m.name.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')) &&
      (filter === 'all' ||
        (filter === 'offline' && !m.watch && !m.online) ||
        (filter === 'pending' && m.s?.pending) ||
        (filter === 'stopped' && m.s && ['ABANDONED', 'LOST'].includes(m.s.status)) ||
        (filter === 'finished' && m.s?.status === 'WON') ||
        (filter === 'waiting' && !m.ready && !m.watch) ||
        (filter === 'watch' && m.watch)),
  )
  if (sort === 'rank') visible.sort((a, b) => (a.s?.rank ?? 99) - (b.s?.rank ?? 99))
  else if (sort === 'points') visible.sort((a, b) => (b.s?.provisional ?? -1) - (a.s?.provisional ?? -1))
  else if (sort === 'name') visible.sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  const details = rows.get(member)
  const metrics = lobby
    ? [
        ['Đã vào', n + '/' + r.settings.capacity],
        ['Sẵn sàng', ready],
        ['Đang chờ', n - ready],
        ['Trực tuyến', connected],
        ['Ngoại tuyến', n - connected],
        ['Chỉ xem', roster.length - n],
      ]
    : [
        ['Đã vào', n + '/' + r.settings.capacity],
        ['Trực tuyến', connected],
        ['Ngoại tuyến', n - connected],
        ['Đang trả lời', pending],
        ['Tổng lượt nộp', totalSubmissions],
        ['Đã dừng', stopped],
        ['Xong chương', done],
      ]
  return (
    <section
      className="edu-monitor"
      aria-label="Theo dõi phòng"
      data-monitor
      data-revision={r.revision}
      data-session-sync={now}
      data-stale={stale}
    >
      <div className="edu-monitor-head">
        <h2>
          <Activity aria-hidden />
          {r.pacing && !lobby ? 'Bảng xếp hạng trực tiếp' : 'Theo dõi phòng'}
        </h2>
        <div className="edu-sync">
          <span role="status">
            {stale ? 'Đang kết nối lại' : (r.pacing ? 'Bản ' + r.standing + ' · ' : '') + stamp(now)}
          </span>
          <button onClick={reload} disabled={busy}>
            <RefreshCw />
            Đồng bộ lại
          </button>
        </div>
      </div>
      <div className="edu-metrics">
        {metrics.map(([label, value]) => (
          <span key={label}>
            <strong>{value}</strong>
            {label}
          </span>
        ))}
      </div>
      {!lobby && phase?.phase === 'QUESTION' && view.pulse && (
        <div className="edu-submissions" data-pulse={view.pulse.submitted}>
          Câu {phase.tier + 1}/3 · Đã nộp {view.pulse.submitted}/{view.pulse.total}{' '}
          <progress
            value={view.pulse.submitted}
            max={view.pulse.total || 1}
            aria-label="Đã nộp câu đang mở"
          />
        </div>
      )}
      <div className="edu-filters">
        <label>
          <Search size={18} />
          <input
            aria-label="Tìm biệt danh"
            type="search"
            placeholder="Tìm biệt danh…"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select aria-label="Lọc trạng thái" value={filter} onChange={(e) => show(e.target.value)}>
          <option value="all">Mọi trạng thái</option>
          <option value="offline">Ngoại tuyến</option>
          {lobby ? (
            <option value="waiting">Chưa sẵn sàng</option>
          ) : (
            <>
              <option value="pending">Đang trả lời</option>
              <option value="stopped">Đã dừng</option>
              <option value="finished">Xong chương</option>
            </>
          )}
          <option value="watch">Chỉ xem</option>
        </select>
        <select aria-label="Sắp xếp học viên" value={sort} onChange={(e) => order(e.target.value)}>
          {r.pacing && <option value="rank">Hạng hiện tại</option>}
          <option value="roster">Thứ tự vào</option>
          <option value="name">Biệt danh A–Z</option>
          {!lobby && <option value="points">Điểm cao trước</option>}
        </select>
      </div>
      <div ref={motion} tabIndex={0} className="edu-table" aria-label="Danh sách học viên">
        <table>
          <thead>
            <tr>
              {[
                ...(r.pacing && !lobby ? ['Hạng', 'Biệt danh', 'Điểm hiện tại'] : ['Biệt danh']),
                'Kết nối',
                'Trạng thái',
                ...(lobby
                  ? []
                  : [
                      'Tiến độ',
                      'Nộp',
                      'Đúng',
                      'Sai',
                      'Bỏ / Giờ',
                      'Dừng / Chờ',
                      'HP',
                      ...(r.pacing ? [] : ['Tạm tính']),
                    ]),
                lobby ? 'Quản lý' : 'Chi tiết',
              ].map((t) => (
                <th scope="col" key={t}>
                  {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((m) => {
              const s = m.s
              return (
                <tr
                  key={m.id}
                  data-motion={m.ordinal}
                  data-rank={s?.rank}
                  data-score={s?.provisional}
                  data-mon-row={m.ordinal}
                  data-submitted={s?.submitted}
                  data-revision={s?.revision}
                  data-state={s?.status}
                  data-online={m.online}
                >
                  {r.pacing && !lobby && (
                    <td data-title="Hạng">
                      <b>{s?.rank ?? '—'}</b>
                    </td>
                  )}
                  <th scope="row">
                    {(!r.pacing || lobby) && <span className="edu-seq">{m.ordinal}</span>}
                    {m.name}
                  </th>
                  {r.pacing && !lobby && (
                    <td data-title="Điểm hiện tại">
                      <b>{s?.provisional ?? '—'}</b>
                    </td>
                  )}
                  <td data-title="Kết nối">
                    <span className="edu-connection">
                      {m.watch ? '—' : stale ? 'Đang nối lại' : m.online ? 'Trực tuyến' : 'Ngoại tuyến'}
                    </span>
                    {s && <small>{stamp(s.lastSync)}</small>}
                  </td>
                  <td data-title="Trạng thái">
                    {m.status}
                    {s && (
                      <small>
                        Ch. {r.settings.chapter + 1} · Đợt {s.wave + 1}
                        {phase?.phase === 'QUESTION' ? ' · Câu ' + (phase.tier + 1) : ''}
                      </small>
                    )}
                  </td>
                  {!lobby &&
                    (s ? (
                      <>
                        <td data-title="Đã xử lý">
                          {s.resolved}/{s.totalSlots}
                          <progress value={s.resolved} max={s.totalSlots} />
                        </td>
                        <td data-title="Đã nộp">{s.submitted}</td>
                        <td data-title="Đúng" className="edu-correct">
                          {s.correct}
                        </td>
                        <td data-title="Sai" className="edu-wrong">
                          {s.wrong}
                        </td>
                        <td data-title="Bỏ qua / Hết giờ">
                          {s.skipped} / {s.expired}
                        </td>
                        <td data-title="Chưa trả lời / Chưa phát">
                          {s.unanswered} / {s.unissued}
                        </td>
                        <td data-title="HP cứ điểm">{s.hp}</td>
                        {!r.pacing && (
                          <td data-title="Điểm tạm tính">
                            <b>{s.provisional.toLocaleString('vi-VN')}</b>
                          </td>
                        )}
                      </>
                    ) : (
                      <td colSpan={r.pacing ? 7 : 8}>—</td>
                    ))}
                  <td>
                    {lobby ? (
                      <button
                        disabled={busy}
                        aria-label={'Mời ' + m.name + ' ra'}
                        onClick={() => {
                          if (confirm('Mời ' + m.name + ' ra khỏi phòng?')) kick(m.id)
                        }}
                      >
                        Mời ra
                      </button>
                    ) : (
                      s && (
                        <button onClick={() => inspect(m.id)} aria-label={'Xem chi tiết ' + m.name}>
                          Xem
                        </button>
                      )
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!visible.length && (
          <p className="edu-empty">
            <Users size={20} />
            {n ? 'Không có người phù hợp.' : 'Mời lớp tham gia bằng mã phòng.'}
          </p>
        )}
      </div>
      <p className="edu-legend">
        <CircleHelp size={16} />
        {lobby
          ? 'Cần tất cả học viên sẵn sàng. Người xem không chiếm chỗ.'
          : (r.linked
              ? 'Điểm bảo toàn chỉ cộng cho chương đã thắng.'
              : 'Chưa cộng điểm bảo toàn cuối trận.') +
            ' Bỏ / Giờ là số bỏ qua và hết giờ. Dừng / Chờ là số chưa trả lời khi dừng và chưa phát.'}
      </p>
      {!lobby && (
        <p className="edu-legend">
          Đã sẵn sàng {ready} · Chỉ xem {roster.length - n} · Các nhóm trạng thái có thể trùng nhau. Mất
          kết nối chưa phải bỏ cuộc.
        </p>
      )}
      {details && (
        <Detail
          row={details}
          online={online.includes(details.id)}
          linked={r.linked}
          close={() => inspect('')}
        />
      )}
    </section>
  )
})
