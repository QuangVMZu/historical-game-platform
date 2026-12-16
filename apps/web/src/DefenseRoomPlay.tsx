import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Pause, Play, Printer } from 'lucide-react'
import {
  projectBattle,
  waveTicks,
  tickMs,
  names,
  campaigns,
  type Battle,
  type Order,
} from '../../../packages/game-rules/src/defense'
import {
  schoolSchedule,
  statuses,
  type ClassView,
  type ClassReplay,
} from '../../../packages/contracts/src/defense-room'
import DefenseQuestion from './DefenseQuestion'
import DefenseField from './DefenseField'
import type { ClassroomSession } from './ClassroomAccess'
import { isAnBinh } from '../../../packages/contracts/src/defense-content'
import { lessons } from './course'
import type { Send } from './DefenseRoom'

// Reuse a local simulation only while the source snapshot is unchanged.
// A rewind, pause update or server reconciliation starts from its own snapshot.
function useBattle(source: Battle, target: number) {
  const cache = useRef<{ source: Battle; frame: Battle } | null>(null)
  const frame = useMemo(() => {
    if (source.phase !== 'ACTIVE') return source
    const previous = cache.current
    return projectBattle(source, target, previous?.source === source ? previous.frame : undefined)
  }, [source, target])
  useEffect(() => {
    cache.current = { source, frame }
  }, [source, frame])
  return frame
}

import { Podium, Rules24, Mine } from './Presentation24'
import { toTick } from '../../../packages/contracts/src/pacing24'
export function Player({
  stale,
  view,
  elapsed,
  busy,
  error,
  send,
  enter,
  exit,
}: {
  view: ClassView
  stale?: boolean
  elapsed: number
  busy: boolean
  error: string
  send: Send
  enter: (order: Order) => void
  exit: () => void
}) {
  const { battle: b, question, feedback, revision } = view.play!,
    modal = useRef<HTMLDialogElement>(null)
  const paused = view.room.state === 'PAUSED',
    id = view.room.id,
    wave = b.wave,
    step = schoolSchedule(view.room).windows[view.clock.index]
  const remaining = Math.max(0, (step.end - elapsed) / 1000)
  const projected = useBattle(
    b,
    paused
      ? b.tick
      : view.room.pacing
        ? toTick(view.room.pacing, wave, elapsed - step.start)
        : Math.floor((elapsed - step.start) / tickMs),
  )
  const waiting = projected.phase === 'SETTLE' && step.phase === 'ACTIVE' && remaining > 0
  const pauseMessage = 'Chủ phòng đã tạm dừng cho cả lớp. Đồng hồ và lượt trả lời đang được giữ.'
  const exitPrompt = () => modal.current?.showModal()
  return (
    <DefenseField
      syncState={stale ? 'reconnecting' : 'online'}
      battle={projected}
      remaining={remaining}
      send={enter}
      busy={busy || !remaining || view.play!.battleReady === true}
      standings={view.room.pacing ? <Mine v={view} /> : undefined}
      readyButton={
        view.room.pacing && b.phase === 'PREPARE' ? (
          <button
            className="battle-ready"
            disabled={paused || busy || !remaining || view.play!.battleReady}
            onClick={() =>
              send({ type: 'BATTLE_READY', id, wave, revision, attemptId: view.play!.attemptId })
            }
          >
            {view.play!.battleReady ? '✓ Đã khóa bố trí' : 'Sẵn sàng giao tranh'}
          </button>
        ) : undefined
      }
      error={error}
      onExit={exitPrompt}
      paused={paused}
      waiting={waiting}
    >
      {question ? (
        <DefenseQuestion
          standing={view.room.pacing ? <Mine v={view} /> : undefined}
          attempt={view.play!.attemptId}
          question={question}
          campaign={b.campaign}
          wave={wave}
          remaining={remaining}
          busy={busy || paused}
          error={paused ? pauseMessage : error}
          feedback={feedback}
          onSync={() => send({ type: 'VIEW', id })}
          onAnswer={(option) =>
            send({ type: 'ANSWER', id, wave, revision, prompt: question.id, option })
          }
        />
      ) : paused ? (
        <div className="class-notice" role="status">
          {pauseMessage}
        </div>
      ) : b.phase === 'PREVIEW' || (b.phase === 'SETTLE' && !waiting) ? (
        <div role="status" className="class-notice">
          {b.phase === 'PREVIEW' ? (
            <>
              Đợt {wave + 1} · {names[wave]}
              <small>Ba câu hỏi sẽ mở trong {Math.ceil(remaining)} giây.</small>
            </>
          ) : (
            <>
              Đã cản {b.prevented}/{b.total} · Cứ điểm {b.hp}/100
              <small>{wave === 4 ? 'Chờ kết quả trận phòng' : 'Đợt kế tiếp sắp bắt đầu'}</small>
            </>
          )}
        </div>
      ) : null}
      <dialog className="df-dialog" ref={modal}>
        <h2>Rời bản đồ?</h2>
        <p>
          Đồng hồ cả lớp vẫn chạy. Bạn có thể vào lại bằng đúng tài khoản này.{' '}
          {view.room.pacing
            ? 'Bỏ cuộc kết thúc lượt, giữ điểm đã nhận và vẫn xếp hạng.'
            : 'Bỏ cuộc sẽ kết thúc lượt và mất quyền xếp hạng.'}
        </p>
        <button className="df-btn" onClick={() => modal.current?.close()}>
          Tiếp tục chơi
        </button>
        <button className="df-minor" onClick={exit}>
          Rời tạm thời
        </button>
        <button
          className="df-minor"
          disabled={busy || paused}
          onClick={() => {
            if (confirm('Xác nhận bỏ cuộc?')) send({ type: 'ABANDON', id, wave, revision })
          }}
        >
          Bỏ cuộc
        </button>
      </dialog>
    </DefenseField>
  )
}
function Replay({ data, exit }: { data: ClassReplay; exit: () => void }) {
  const [wave, select] = useState(0),
    [tick, seek] = useState(0),
    [paused, pause] = useState(false)
  const b = data.frames[wave],
    limit = data.limits?.[wave] ?? waveTicks(b)
  const frame = useBattle(b, tick)
  const ended = frame.phase !== 'ACTIVE' || tick >= limit
  useEffect(() => {
    if (paused || ended) return
    const start = performance.now() - tick * tickMs
    const timer = setInterval(
      () => seek(Math.min(limit, Math.floor((performance.now() - start) / tickMs))),
      40,
    )
    return () => clearInterval(timer)
  }, [paused, ended, wave, limit])
  return (
    <div className="class-replay">
      <DefenseField
        battle={frame}
        send={() => {}}
        busy={false}
        error=""
        remaining={((limit - tick) * tickMs) / 1000}
        onExit={exit}
        paused={paused || ended}
        readonly
      >
        <div className="class-replay-controls">
          <span>
            Phát lại V{b.combat ? '2.1' : '2.0'} · Điểm trận phòng {data.score ?? '—'}
          </span>
          <label className="class-seek">
            <input
              aria-label="Tua Đợt"
              type="range"
              min={0}
              max={limit}
              value={frame.tick}
              onChange={(e) => {
                pause(true)
                seek(Number(e.target.value))
              }}
            />
            <output>{((frame.tick * tickMs) / 1000).toFixed(1)} s</output>
          </label>
          <select
            aria-label="Chọn Đợt"
            value={wave}
            onChange={(e) => {
              select(Number(e.target.value))
              seek(0)
              pause(false)
            }}
          >
            {data.frames.map((f, i) => (
              <option key={f.wave} value={i}>
                Đợt {i + 1}
              </option>
            ))}
          </select>
          <button
            onClick={() => {
              if (ended) {
                seek(0)
                pause(false)
              } else pause(!paused)
            }}
          >
            {paused || ended ? <Play /> : <Pause />}
            {ended ? 'Xem lại' : paused ? 'Tiếp tục' : 'Dừng'}
          </button>
          <button onClick={exit}>Đóng</button>
        </div>
      </DefenseField>
    </div>
  )
}
const outcomes: Record<string, string> = {
  correct: 'Đúng',
  wrong: 'Sai',
  expired: 'Hết giờ',
  unanswered: 'Chưa trả lời',
  skipped: 'Bỏ qua',
}
export function Report({
  view,
  session,
  publicOnly = false,
}: {
  view: ClassView
  session: ClassroomSession
  publicOnly?: boolean
}) {
  const { room: r, owner, play, pid } = view,
    results = view.results!
  const [full, reveal] = useState(false)
  const [query, filter] = useState(''),
    [problem, warn] = useState(''),
    [replay, show] = useState<ClassReplay>()
  const modern = isAnBinh(r.version)
  const total = r.linked ? 45 : 15
  const podium = [1, 2, 3]
    .map((rank) => results.filter((row) => row.rank === rank))
    .filter((group) => group.length)
  const rows = results.filter((row) =>
    row.name.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')),
  )
  const own = results.find((x) => x.id === pid)
  async function download(format: 'csv' | 'xlsx') {
    try {
      const { file, name } = await session.request('/rooms/defense', {
        type: 'EXPORT',
        id: r.id,
        format,
      })
      const type =
        format === 'csv'
          ? 'text/csv;charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      const link = document.createElement('a')
      link.href = URL.createObjectURL(
        new Blob([Uint8Array.from(atob(file), (x) => x.charCodeAt(0))], { type }),
      )
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 3000)
    } catch {
      warn('Không tải được báo cáo. Hãy kiểm tra quyền và thử lại.')
    }
  }
  async function load() {
    try {
      const data: ClassReplay = await session.request('/rooms/defense', { type: 'REPLAY', id: r.id })
      if (data.digest !== own?.digest || !data.frames.length) throw Error()
      show(data)
    } catch {
      warn('Chưa có Đợt nào để xem lại hoặc bản ghi không còn hợp lệ.')
    }
  }
  if (replay) return <Replay data={replay} exit={() => show(undefined)} />
  const counts = [
    ['Hoàn thành', 'WON'],
    ['Thất bại', 'LOST'],
    ['Đã dừng', 'ABANDONED'],
  ]
  if (r.pacing && owner && !full)
    return (
      <Podium
        title={r.settings.title}
        rows={results.map((x) => ({ name: x.name, score: x.score!, rank: x.rank! }))}
        early={r.stopReason === 'END'}
        all={() => reveal(true)}
      />
    )
  return (
    <section className="class-card class-report">
      {r.pacing && owner && <button onClick={() => reveal(false)}>Xem lại vinh danh</button>}
      {r.pacing && <strong>{r.stopReason === 'END' ? 'Kết thúc sớm' : 'Đã hoàn thành'}</strong>}
      {r.pacing && own && (
        <section className="pace-final" data-rank={own.rank} data-score={own.score}>
          <h2>Kết quả của bạn</h2>Điểm cuối <b>{own.score}</b> · Hạng cuối{' '}
          <b>
            {own.rank}/{view.size}
          </b>
          <p>
            {own.name} · {statuses[own.status]}
          </p>
        </section>
      )}
      {(!r.pacing || owner) && (
        <>
          <h2>
            {modern ? 'Bảng xếp hạng phòng' : 'Điểm trận phòng'} ·{' '}
            {r.linked
              ? 'Cả 3 chương'
              : modern
                ? lessons[r.settings.chapter].short
                : campaigns[r.settings.chapter]}
          </h2>
          <p className="class-report-id">
            Mã kết quả {r.id} · {r.settings.title} ·{' '}
            {r.resultRevision !== undefined ? 'Bản ' + r.resultRevision + ' · ' : ''}
            {r.finalizedAt || r.closedAt
              ? new Date(r.finalizedAt ?? r.closedAt!).toLocaleString('vi-VN')
              : ''}
          </p>
          <p>
            {r.versions.schema} · {r.versions.scoring} · {r.version} · {r.code}
          </p>
          <div className="class-totals">
            <b>{results.length} người chơi</b>
            {counts.map(([label, state]) => (
              <span key={state}>
                {label} <b>{results.filter((x) => x.status === state).length}</b>
              </span>
            ))}
          </div>
          {r.pacing ? (
            <Rules24 linked={r.linked} />
          ) : (
            <p>
              {r.linked
                ? 'Tổng kiến thức + tổng phòng thủ + làm tròn (1.000 × tổng HP cuối / 300). Chỉ xếp hạng khi thắng cả ba chương.'
                : '3 × (Kiến thức + Phòng thủ) + 10 × HP. Chỉ người hoàn thành cả 5 đợt được xếp hạng.'}{' '}
              Tối đa 10.000 điểm. Người dừng sớm giữ số liệu thực tế, không có điểm chính thức.
            </p>
          )}
          {!r.pacing && modern && podium.length > 0 && (
            <ol className="edu-podium" aria-label="Ba hạng đầu">
              {podium.map((group) => (
                <li key={group[0].rank} data-own={group.some((x) => x.id === pid)}>
                  <span>
                    Hạng {group[0].rank}
                    {group.length > 1 ? ' · ' + group.length + ' người đồng hạng' : ''}
                  </span>
                  <b>
                    {group
                      .slice(0, 2)
                      .map((x) => x.name)
                      .join(' · ')}
                    {group.length > 2 ? ' và ' + (group.length - 2) + ' người khác' : ''}
                  </b>
                  <strong>{group[0].score?.toLocaleString('vi-VN')} điểm</strong>
                </li>
              ))}
            </ol>
          )}
          {owner && !publicOnly && (
            <div className="class-actions">
              <button onClick={() => download('csv')}>
                <Download />
                Tải CSV
              </button>
              <button onClick={() => download('xlsx')}>
                <Download />
                Tải XLSX
              </button>
              <button onClick={() => window.print()}>
                <Printer />
                In hoặc lưu PDF
              </button>
            </div>
          )}
          {problem && <p role="alert">{problem}</p>}
          <label className="class-search">
            Tìm theo biệt danh
            <input type="search" value={query} onChange={(e) => filter(e.target.value)} />
            <small>
              Hiển thị {rows.length}/{results.length}{' '}
              {owner && !publicOnly && '· Tệp tải và bản in gồm cả lớp'}
            </small>
          </label>
          {!rows.length && <p role="status">Không có biệt danh phù hợp.</p>}
          <div className="class-scroll" tabIndex={0}>
            <table>
              <caption>
                Kết quả · {total} câu mỗi người {r.linked ? ' · Tổng HP của các chương đã tham gia' : ''}
              </caption>
              <thead>
                <tr>
                  {[
                    r.pacing ? 'Hạng cuối' : 'Hạng',
                    'Biệt danh',
                    'Kết quả',
                    r.pacing ? 'Điểm cuối' : 'Điểm trận phòng',
                    'Kiến thức',
                    'Phòng thủ',
                    'HP',
                    'Đợt / 5',
                    'Đúng',
                    'Sai',
                    'Bỏ qua',
                    'Hết giờ',
                    'Chưa trả lời',
                    'Chưa phát',
                    'Ngăn được',
                    'Lọt qua',
                    ...(modern ? ['Nộp', 'Đã xử lý', 'Đã tích lũy'] : []),
                  ]
                    .slice(0, publicOnly ? 4 : undefined)
                    .map((s) => (
                      <th key={s}>{s}</th>
                    ))}
                </tr>
              </thead>
              <tbody>
                {results.map((row) => (
                  <tr key={row.id} data-match={rows.includes(row)} data-own={row.id === pid}>
                    <td>{row.rank ?? '—'}</td>
                    <th scope="row">{row.name}</th>
                    <td>{statuses[row.status]}</td>
                    <td>{row.score ?? '—'}</td>
                    {!publicOnly && (
                      <>
                        <td>{row.knowledge}</td>
                        <td>{row.defense}</td>
                        <td>{row.hp}</td>
                        <td>{row.wave + 1}</td>
                        <td>{row.correct}</td>
                        <td>{row.wrong}</td>
                        <td>{row.skipped}</td>
                        <td>{row.expired}</td>
                        <td>{row.unanswered}</td>
                        <td>{row.unissued}</td>
                        <td>{row.prevented}</td>
                        <td>{row.leaked}</td>
                        {modern && (
                          <>
                            <td>{row.correct + row.wrong}</td>
                            <td>
                              {total - row.unissued}/{total}
                            </td>
                            <td>{row.subtotal ?? '—'}</td>
                          </>
                        )}
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {!owner && problem && <p role="alert">{problem}</p>}
      {own && play && !publicOnly && (
        <div className="class-review">
          <h2>
            {r.pacing ? 'Chi tiết lượt thi' : modern ? 'Kết quả của tôi' : 'Lượt của bạn'} ·{' '}
            {statuses[own.status]}
          </h2>
          <p>
            Kiến thức {own.knowledge}/{r.linked ? '6.000' : '2.000'} · Phòng thủ {own.defense}/
            {r.linked ? '3.000' : '1.000'} · {r.linked ? 'Tổng HP' : 'Cứ điểm'} {own.hp}/
            {r.linked ? 300 : 100}
          </p>
          {own.chapters?.map((ch) => (
            <p key={ch.chapter}>
              <b>
                Chương {ch.chapter + 1} · {statuses[ch.status]}
              </b>{' '}
              · Đúng {ch.correct} · Sai {ch.wrong} · Kiến thức {ch.knowledge} · Phòng thủ {ch.defense} ·{' '}
              {ch.hp} HP
            </p>
          ))}
          {r.linked && play.settlements?.length ? (
            <h3>Chi tiết chương {r.settings.chapter + 1}</h3>
          ) : null}
          {play.settlements?.map((s) => (
            <p key={s.wave}>
              Đợt {s.wave + 1} · Cản {s.prevented}/{s.total} · Lọt qua {s.leaked} · Cứ điểm {s.hp}/100 ·
              +{s.defense} phòng thủ
              {s.combat && (
                <small>
                  {' '}
                  · Đơn vị mất {s.combat.received} HP · Tạm ngưng {s.combat.disabled} · Hồi{' '}
                  {s.combat.healed} HP
                </small>
              )}
            </p>
          ))}
          <button onClick={load}>
            <Play />
            Phát lại
          </button>
          {modern && play.review?.length ? <h3>Xem lại câu hỏi</h3> : null}
          {play.review?.map((s, i) => (
            <details key={s.prompt}>
              <summary>
                Câu {i + 1} · {outcomes[s.outcome]} · {s.prompt}
              </summary>
              <p>
                Bạn chọn <b>{s.choice}</b>
              </p>
              <p>
                Đáp án <b>{s.answers?.join(' · ') ?? s.answer}</b>
              </p>
              <p>{s.explanation}</p>
              <small>{s.source}</small>
            </details>
          ))}
        </div>
      )}
    </section>
  )
}
