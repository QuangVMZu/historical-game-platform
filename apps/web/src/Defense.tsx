import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, BookOpen, Flag, Lock, Play, Trophy } from 'lucide-react'
import type { Services } from './services'
import type {
  Action,
  HomeData,
  Intent,
  Mode,
  Ranking,
  ReplayData,
  Run,
} from '../../../packages/contracts/src/defense'
import {
  projectBattle,
  begin,
  campaigns,
  defensePoints,
  waveTicks,
  versions,
  names,
  type Battle,
} from '../../../packages/game-rules/src/defense'
import { isAnBinh } from '../../../packages/contracts/src/defense-content'
import { course, topic, lessons } from './course'
import { chapters } from './chapters'
import DefenseQuestion from './DefenseQuestion'
import DefenseField, { fmt } from './DefenseField'
const base = '/defense'
const play = (id: string) => base + '/play/' + id
type PageProps = { session: Services }
function message(e: unknown) {
  return e instanceof Error &&
    /^[\p{L}]/u.test(e.message) &&
    e.message.includes(' ') &&
    /[à-ỹ]/u.test(e.message)
    ? e.message
    : 'Chưa kết nối được máy chủ. Vui lòng thử lại.'
}
function Panel({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      className="df-dialog df-sheet"
      ref={dialog}
      onCancel={(e) => e.preventDefault()}
      aria-labelledby="df-title"
    >
      {children}
    </dialog>
  )
}
function End({
  run: r,
  send,
  busy,
  onReplay,
  onRanks,
  recovery,
}: {
  run: Run
  send: (a: Action) => void
  busy: boolean
  onReplay: () => void
  onRanks: () => void
  recovery?: ReactNode
}) {
  const b = r.battle,
    c = b.campaign,
    w = b.wave,
    won = b.phase === 'WON',
    lost = b.phase === 'LOST',
    s = r.score,
    learn = r.mode === 'tutorial',
    modern = isAnBinh(r.release)
  const [show, setShow] = useState(!b.combat || Date.now() - r.at > 1800)
  useEffect(() => {
    if (show) return
    const handle = setTimeout(() => setShow(true), 1050)
    return () => clearTimeout(handle)
  }, [show])
  if (!show) return null
  const stop = r.waves.reduce((n, x) => n + x.prevented, 0),
    leaks = r.waves.reduce((n, x) => n + x.leaked, 0)
  return (
    <Panel>
      <div className="df-tag">
        <Flag size={20} />
        {learn
          ? 'Hướng dẫn'
          : r.mode === 'solo'
            ? (modern ? 'Chương ' : 'Chiến dịch ') + (c + 1) + '/3'
            : 'Luyện tập'}{' '}
        · {campaigns[c]}
      </div>
      <h2 id="df-title">
        {s
          ? 'Hoàn thành hành trình'
          : lost
            ? 'Cứ điểm đã thất thủ'
            : won
              ? 'Giữ vững cứ điểm'
              : 'Đã qua đợt ' + (w + 1)}
      </h2>
      {s ? (
        <>
          <strong className="df-total">{fmt(s.total)} / 10.000 điểm</strong>
          <div className="df-score">
            {[
              ['Kiến thức', s.knowledge],
              ['Phòng thủ', s.defense],
              ['Bảo toàn cứ điểm', s.integrity],
            ].map(([label, n]) => (
              <div key={label}>
                {label}
                <strong>{fmt(Number(n))}</strong>
              </div>
            ))}
          </div>
          <p>
            Số câu đúng · Dễ {s.correct[0]}/15 · Vừa {s.correct[1]}/15 · Khó {s.correct[2]}/15
            <br />
            Đã cản {s.prevented} · Lọt qua {s.leaked}
          </p>
          {r.wins.map((v) => {
            const x = v.waves[4]
            return (
              <div key={v.attempt}>
                <b>
                  {campaigns[v.campaign]} · {v.hp} HP
                </b>
                <br />
                <small>
                  Quân phí nhận {x.earned} · Đã chi {x.spent} · Thu hồi {x.refunds}
                </small>
              </div>
            )
          })}
        </>
      ) : (
        <>
          <div className="df-score">
            <div>
              Cứ điểm<strong>{b.hp} HP</strong>
            </div>
            <div>
              Đã cản<strong>{won || lost ? stop : b.prevented}</strong>
            </div>
            <div>
              Lọt qua<strong>{won || lost ? leaks : b.leaked}</strong>
            </div>
          </div>
          <p>
            {r.answers.filter((a) => a.correct).length}/{r.answers.length} câu đúng · {b.points} điểm
            kiến thức · {b.credits} quân phí còn lại
          </p>
          {lost ? (
            <p>
              HP về 0 ở đợt {w + 1}. Hãy thử phủ thêm vị trí dọc đường đi và giữ quân phí để nâng cấp.
              Lần chơi lại bắt đầu từ đợt 1 của chương này.
            </p>
          ) : won ? (
            <p>
              {learn
                ? 'Bạn đã biết cách giữ cứ điểm. Kết quả hướng dẫn được lưu riêng.'
                : 'Hoàn tất năm đợt. Quân phí và HP sẽ được đặt lại khi sang chương mới.'}
            </p>
          ) : (
            <p>
              +{defensePoints(b.prevented, b.total)} điểm phòng thủ · Nhận{' '}
              {b.earned -
                (r.waves.at(-2)?.earned ?? 120) -
                r.answers.filter((a) => a.wave === w).reduce((sum, a) => sum + a.credits, 0)}{' '}
              quân phí cuối đợt. Tiếp theo là {names[w + 1]}.
            </p>
          )}
        </>
      )}
      {b.combat && (
        <div className="df-settle">
          <strong>Đợt {w + 1} · Đội hình</strong>
          <span>
            −{b.combat.received} HP đơn vị · Tạm ngưng {b.combat.disabled} · Hồi {b.combat.healed} HP
          </span>
          {b.combat.events
            .filter((e) => e.outcome === 'RECOVERED' && e.pool !== 'unitHp')
            .map((e) => (
              <small key={e.id}>
                +{e.after - e.before}{' '}
                {e.pool === 'baseHp'
                  ? 'HP cứ điểm'
                  : e.pool === 'credits'
                    ? 'quân phí hỗ trợ'
                    : 'thể lực · vị trí ' +
                      ((b.units.find((u) => u.instanceId === e.recipient)?.site ?? 0) + 1)}
              </small>
            ))}
          {!won && !lost && (
            <small>Khi bố trí đợt sau, mỗi đội còn dưới 35% HP sẽ được bổ sung đến mốc này.</small>
          )}
        </div>
      )}
      {won && modern && !learn && (
        <div className="ab-summary">
          <strong>
            Kết quả chương {c + 1} · {lessons[c].short}
          </strong>
          <p>{lessons[c].closing}</p>
          <details>
            <summary>Xem lại kiến thức</summary>
            <p>
              {
                [
                  'Mỗi người có thể thuộc nhiều nhóm xã hội. Nghề nghiệp, tuổi, giới hoặc tiền lương riêng lẻ chưa đủ để xác định giai cấp. Cơ cấu giai cấp có vị trí quan trọng nhưng những cơ cấu khác vẫn có ý nghĩa.',
                  'Chuyển dịch ngành, vùng và tổ chức lao động có thể làm thay đổi cả bên trong một nhóm. Tỷ trọng lao động từ 29,1% xuống 25,7% giảm 3,4 điểm phần trăm. Chưa thể kết luận số người giảm hay xác định tỷ trọng giai cấp.',
                  'Công nhân, nông dân và trí thức có những lợi ích chung và riêng. Thương lượng giá lúa chỉ là ví dụ về lợi ích. Liên minh chính trị – xã hội rộng hơn quan hệ cung ứng. Tỷ lệ việc làm phi chính thức 63,1% năm 2025 chưa cho biết mức độ liên minh hay bất bình đẳng có giảm hay không.',
                ][c]
              }
            </p>
          </details>
        </div>
      )}
      {won && !modern && (
        <div>
          <small>{chapters[c].brief} </small>
          <a className="df-source" href={chapters[c].url} target="_blank" rel="noreferrer">
            {chapters[c].source}
          </a>
        </div>
      )}
      {recovery}
      {!r.closed && (
        <button
          className="df-btn"
          disabled={busy}
          onClick={() => send({ type: lost ? 'RETRY' : 'NEXT' })}
        >
          {lost ? 'Chơi lại chương' : won ? 'Sang chương tiếp theo' : 'Xem đợt ' + (w + 2)}
          <ArrowRight />
        </button>
      )}
      <div className="df-actions">
        {learn && won && (
          <Link className="df-btn" to={base}>
            Chơi cá nhân
          </Link>
        )}
        {(lost || won) && (
          <button className="df-minor" onClick={onReplay}>
            Xem bản ghi
          </button>
        )}
        {s && (
          <button className="df-minor" onClick={onRanks}>
            Bảng xếp hạng
          </button>
        )}
        <Link className="df-minor" to="/">
          Về trang chính
        </Link>
      </div>
    </Panel>
  )
}
function Replay({ data, close }: { data: ReplayData; close: () => void }) {
  const [time, set] = useState(0),
    [playing, toggle] = useState(false)
  const length = data.waves.reduce((n, w) => n + w.tick, 0)
  useEffect(() => {
    if (!playing) return
    const start = performance.now(),
      t0 = time
    const t = setInterval(() => {
      const n = t0 + Math.floor((performance.now() - start) / 100)
      set(Math.min(length, n))
      if (n >= length) toggle(false)
    }, 50)
    return () => clearInterval(t)
  }, [playing, length])
  let tick = time,
    i = 0
  while (i + 1 < data.waves.length && tick >= data.waves[i].tick) tick -= data.waves[i++].tick
  const cache = useRef<{ source: Battle; state: Battle } | undefined>(undefined)
  const source = data.boards[i]
  const b = projectBattle(
    source,
    tick,
    cache.current?.source === source ? cache.current.state : undefined,
  )
  cache.current = { source, state: b }
  return (
    <DefenseField
      battle={b}
      send={() => {}}
      busy={false}
      readonly
      error=""
      remaining={Math.max(0, (data.waves[i].tick - b.tick) / 10)}
      onExit={close}
      paused={!playing}
    >
      <section className="df-replay" aria-label="Xem lại lượt chơi">
        <b>
          Bản ghi V{b.combat ? '2.1' : '2'} · {Math.floor(time / 10)} s
        </b>
        <button
          className="df-minor"
          onClick={() => {
            if (time === length) set(0)
            toggle(!playing)
          }}
        >
          {playing ? 'Tạm dừng phát' : 'Phát'}
        </button>
        <input
          type="range"
          min={0}
          max={length}
          value={time}
          aria-label="Tua bản ghi"
          onChange={(e) => {
            toggle(false)
            set(Number(e.target.value))
          }}
        />
        <button
          className="df-minor"
          onClick={() => {
            toggle(false)
            set(length)
          }}
        >
          Đến cuối
        </button>
        <button className="df-minor" onClick={close}>
          Đóng bản ghi
        </button>
        {time === length && (
          <span>
            Đã đối chiếu · {data.record.hp} HP{' '}
            {data.record.total !== null ? '· ' + fmt(data.record.total) + ' điểm' : ''}
          </span>
        )}
      </section>
    </DefenseField>
  )
}
function Menu({
  home,
  start,
  busy,
  openReplay,
  more,
  tutorial,
}: {
  home: HomeData
  start: (m: Mode, c: number) => void
  busy: boolean
  more: (after: string) => void
  openReplay: (id: string) => void
  tutorial: boolean
}) {
  const current = home.solo,
    study = home.tutorial
  return (
    <main className="df-home">
      <article>
        <div className="df-row">
          <Link to="/" className="df-tag">
            <ArrowLeft />
            Trang chính
          </Link>
          <Link className="df-minor" to={tutorial ? base : '/defense/tutorial'}>
            <BookOpen size={17} />
            {tutorial ? 'Chọn chương' : 'Hướng dẫn'}
          </Link>
        </div>
        <h1>{tutorial ? 'Học cách giữ cứ điểm' : 'Chọn chương ôn tập'}</h1>
        <small className="df-build">
          An Bình V2.2 · Luật V{versions.rules} · {versions.art} · {versions.balance.slice(0, 8)}
          {(tutorial ? study : current)?.pins.rules === '2.0' ? ' · Bản lưu V2.0 giữ luật gốc.' : ''}
        </small>
        {tutorial ? (
          <>
            <p>
              Dùng ba câu đầu của chương I. Điểm và quân phí được lưu riêng, không tính vào hành trình.
            </p>
            <div className="df-cards">
              {[
                'Trả lời ba câu để nhận quân phí. Mỗi câu chỉ tính một lần.',
                'Chọn Dân quân tự vệ, chọn bãi có cờ và bấm Bố trí. Nâng cấp hoặc thu hồi khi cần.',
                'Bắt đầu đợt. Chạm vào mỗi bên để xem HP. Giữ cứ điểm còn HP để thắng.',
              ].map((t, i) => (
                <section key={t}>
                  <img
                    src={['/rung-low.webp', '/assets/portraits/MILITIA.webp', '/pho-low.webp'][i]}
                    alt=""
                  />
                  <div>
                    <h2>0{i + 1}</h2>
                    {t}
                  </div>
                </section>
              ))}
            </div>
            {study && !study.closed ? (
              <Link className="df-btn" to={play(study.id)}>
                Tiếp tục hướng dẫn
              </Link>
            ) : (
              <button className="df-btn" disabled={busy} onClick={() => start('tutorial', 0)}>
                Bắt đầu hướng dẫn
              </button>
            )}
          </>
        ) : (
          <>
            <p>
              {course}
              <br />
              {topic}
              <br />
              Ba chương · 15 đợt · 45 câu hỏi. Mỗi đợt, trả lời để nhận quân phí rồi bố trí lực lượng.
              Giữ HP cứ điểm trên 0 cho đến hết đợt thứ năm.
            </p>
            {current && !current.closed && !isAnBinh(current.release) && (
              <p role="status">
                Lượt đang chơi giữ nội dung gốc · {current.release}. Chọn Chơi lại từ đầu để học với An
                Bình.
              </p>
            )}
            <div className="df-cards">
              {campaigns.map((name, c) => {
                const open = !c || !!current?.wins[c - 1]
                return (
                  <section key={name}>
                    <img src={['/rung-low.webp', '/pho-low.webp', '/dong-low.webp'][c]} alt="" />
                    <div>
                      <small>
                        Chương 0{c + 1} · {name}
                      </small>
                      <h2>{lessons[c].short}</h2>
                      {current?.wins[c] ? (
                        <span>Đã giữ vững · {current.wins[c].hp} HP</span>
                      ) : open ? (
                        <span>5 đợt · 15 câu</span>
                      ) : (
                        <span className="df-tag">
                          <Lock size={14} />
                          Thắng chương {c} để mở
                        </span>
                      )}
                      {open && !current?.closed && current?.battle.campaign === c && (
                        <Link className="df-btn" to={play(current.id)}>
                          Tiếp tục · Đợt {current.battle.wave + 1}
                        </Link>
                      )}
                      {c === 0 && (!current || current.closed) && (
                        <button className="df-btn" disabled={busy} onClick={() => start('solo', 0)}>
                          <Play size={18} />
                          {current ? 'Hành trình mới' : 'Bắt đầu hành trình'}
                        </button>
                      )}
                      <button disabled={busy} className="df-minor" onClick={() => start('practice', c)}>
                        Luyện riêng · Không xếp hạng
                      </button>
                    </div>
                  </section>
                )
              })}
            </div>
            <div className="df-actions">
              {current?.score && (
                <Link className="df-minor" to={play(current.id)}>
                  <Trophy />
                  Kết quả · {fmt(current.score.total)}
                </Link>
              )}
              {current && !current.closed && (
                <button className="df-minor" disabled={busy} onClick={() => start('solo', 0)}>
                  Chơi lại từ đầu
                </button>
              )}
              {home.practice && !home.practice.closed && (
                <Link className="df-minor" to={play(home.practice.id)}>
                  Tiếp tục luyện riêng
                </Link>
              )}
              <Link className="df-minor" to="/campaigns">
                Kho ôn tập và chiến dịch V1
              </Link>
            </div>
            {!!home.history.length && (
              <>
                <h2>Lịch sử gần đây</h2>
                <div className="df-history">
                  {home.history.map((row) => (
                    <div className="df-row" key={row.attempt}>
                      <span>
                        {campaigns[row.campaign]} ·{' '}
                        {{ practice: 'Luyện', tutorial: 'Hướng dẫn', solo: 'Cá nhân' }[row.mode]} ·{' '}
                        {row.phase === 'WON' ? 'Thắng' : row.phase === 'LOST' ? 'Thua' : 'Dừng'} ·{' '}
                        {row.hp} HP
                      </span>
                      {row.total !== null && (
                        <Link className="df-minor" to={play(row.run)}>
                          {fmt(row.total)} điểm
                        </Link>
                      )}
                      {row.phase !== 'ABANDONED' && (
                        <button className="df-minor" onClick={() => openReplay(row.attempt)}>
                          Phát lại
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                {home.after && (
                  <button className="df-minor" disabled={busy} onClick={() => more(home.after!)}>
                    Xem thêm lượt cũ
                  </button>
                )}
              </>
            )}
          </>
        )}
        <small>Làng An Bình là ví dụ hư cấu. Bản đồ và diễn biến phòng thủ là bối cảnh mô phỏng.</small>
      </article>
    </main>
  )
}
export default function Defense({ session }: PageProps) {
  const { id } = useParams(),
    nav = useNavigate()
  const [home, setHome] = useState<HomeData>(),
    [run, accept] = useState<Run>(),
    [error, fail] = useState(''),
    [busy, loading] = useState(false)
  const [replay, show] = useState<ReplayData>(),
    [ranks, rank] = useState<Ranking[]>()
  const locked = useRef(false),
    retry = useRef<{ input: string; key: string } | null>(null),
    sync = useRef(0)
  const [elapsed, setElapsed] = useState(0)
  const projection = useRef<{ source: Battle; state: Battle } | undefined>(undefined)
  async function exec(cmd: Intent) {
    if (locked.current) return
    locked.current = true
    loading(true)
    fail('')
    const input = JSON.stringify(cmd),
      key = retry.current?.input === input ? retry.current.key : crypto.randomUUID()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      // A locally projected finish is not a receipt. Limit only reads so a
      // stalled response cannot hide the retry action or overwrite a later read.
      const pending = session.request(base, cmd, key)
      const value =
        cmd.op === 'READ'
          ? await Promise.race([
              pending,
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('Chưa nhận được xác nhận từ máy chủ.')), 8000)
              }),
            ])
          : await pending
      retry.current = null
      if (cmd.op === 'HOME')
        setHome((old) =>
          cmd.after && old ? { ...value, history: [...old.history, ...value.history] } : value,
        )
      else if (cmd.op === 'RANK') rank(value)
      else if (cmd.op === 'REPLAY') show(value)
      else if (cmd.op === 'CREATE') nav(play(value.id))
      else {
        sync.current = performance.now()
        setElapsed(0)
        accept(value)
      }
    } catch (e) {
      retry.current = { input, key }
      fail(message(e))
    } finally {
      clearTimeout(timer)
      locked.current = false
      loading(false)
    }
  }
  function read() {
    void exec(id ? { op: 'READ', run: id } : { op: 'HOME' })
  }
  useEffect(() => {
    read()
  }, [id])
  const r = run,
    phase = r?.battle.phase
  const playing = !!r && !r.paused && !r.closed && (phase === 'COUNTDOWN' || phase === 'ACTIVE')
  useEffect(() => {
    if (!r || !playing || error || replay) return
    let last = -Infinity
    let preview = phase === 'COUNTDOWN' ? begin(r.battle) : r.battle
    const handle = setInterval(() => {
      const ms = performance.now() - sync.current,
        delta = r.at + ms - r.starts
      const tick = Math.floor(delta / 100)
      if (tick !== last) {
        setElapsed(ms)
        last = tick
        if (tick >= 0) {
          preview = projectBattle(preview, tick)
          projection.current = { source: r.battle, state: preview }
        }
      }
      if (tick >= waveTicks(r.battle) || preview.phase !== 'ACTIVE') {
        clearInterval(handle)
        read()
      }
    }, 16)
    return () => clearInterval(handle)
  }, [r, playing, error, replay])
  useEffect(() => {
    function focus() {
      if (id && !document.hidden) read()
    }
    document.addEventListener('visibilitychange', focus)
    window.addEventListener('online', focus)
    return () => {
      document.removeEventListener('visibilitychange', focus)
      window.removeEventListener('online', focus)
    }
  }, [id])
  const recover = (
    <div className="df-error" role="alert">
      {error}{' '}
      <button className="df-minor" onClick={read}>
        Đồng bộ lại
      </button>
      <Link className="df-minor" to="/">
        Về trang chính
      </Link>
    </div>
  )
  if (replay) return <Replay data={replay} close={() => show(undefined)} />
  const openReplay = (attempt: string) => void exec({ op: 'REPLAY', attempt })
  async function start(mode: Mode, campaign: number) {
    const old = home?.[mode]
    if (old && !old.closed) {
      if (!confirm('Đóng lượt đang chơi và bắt đầu lại? Lượt cũ sẽ không thể tiếp tục.')) return
      try {
        const stopped = await session.request(base, {
          op: 'DO',
          run: old.id,
          revision: old.revision,
          action: { type: 'ABANDON' },
        })
        if (!stopped.closed) {
          nav(play(old.id))
          return
        }
      } catch (e) {
        fail(message(e))
        return
      }
    }
    await exec({ op: 'CREATE', mode, campaign })
  }
  if (!id && home)
    return (
      <>
        {error && recover}
        <Menu
          home={home}
          start={start}
          busy={busy}
          tutorial={location.pathname.endsWith('/tutorial')}
          openReplay={openReplay}
          more={(after) => void exec({ op: 'HOME', after })}
        />
      </>
    )
  if (!r || r.id !== id)
    return <main className="df-home">{error ? recover : 'Đang mở hành trình…'}</main>
  if (r.closed && phase !== 'WON' && phase !== 'LOST')
    return (
      <main className="df-home">
        <article>
          <h1>Lượt này đã dừng</h1>
          <Link className="df-btn" to={base}>
            Về danh sách chương
          </Link>
        </article>
      </main>
    )
  const send = (action: Action) => void exec({ op: 'DO', run: r.id, revision: r.revision, action })
  const delta = r.at + elapsed - r.starts
  let b: Battle = r.battle
  if (playing && delta >= 0) {
    const source = phase === 'COUNTDOWN' ? begin(b) : b
    b = projectBattle(
      source,
      Math.floor(delta / 100),
      projection.current?.source === b ? projection.current.state : undefined,
    )
  }
  const c = b.campaign,
    w = b.wave,
    chapter = chapters[c],
    intro = phase === 'INTRO',
    learn = r.mode === 'tutorial',
    modern = isAnBinh(r.release)
  const pause = () => send({ type: r.paused ? 'RESUME' : 'PAUSE' })
  const exit = () => {
    if (
      !playing ||
      confirm('Rời bản đồ? Đợt đang chạy vẫn tiếp tục. Bạn có thể tạm dừng trước khi rời.')
    )
      nav(base)
  }
  const next = () => send({ type: 'NEXT' })
  return (
    <DefenseField
      key={r.attempt}
      battle={b}
      busy={busy}
      send={send}
      error={playing || phase === 'PREPARE' ? '' : error}
      tutorial={learn}
      onExit={exit}
      onStart={() => send({ type: 'START' })}
      onPause={!r.paused && !['WON', 'LOST', 'SETTLE'].includes(b.phase) ? pause : undefined}
      paused={r.paused}
      remaining={playing ? (delta < 0 ? -delta / 1000 : (waveTicks(b) * 100 - delta) / 1000) : 0}
    >
      {ranks ? (
        <Panel>
          <h2 id="df-title">Bảng xếp hạng</h2>
          <small>
            Ba chương · V{r.pins.rules} · {r.release}
          </small>
          {ranks.map((x) => (
            <div className="df-row" key={x.id}>
              <span>
                #{x.rank} · {x.name} {x.id === r.id ? '(Bạn)' : ''}
                <br />
                <small>
                  Kiến thức {x.score.knowledge} · Phòng thủ {x.score.defense} · Bảo toàn{' '}
                  {x.score.integrity}
                </small>
              </span>
              <strong>{fmt(x.score.total)}</strong>
            </div>
          ))}
          <button className="df-btn" onClick={() => rank(undefined)}>
            Đóng
          </button>
        </Panel>
      ) : r.paused ? (
        <Panel>
          <h2 id="df-title">Đã tạm dừng</h2>
          {error && recover}
          <p>Tiến độ đã lưu. Khi trở lại, bạn sẽ tiếp tục đúng đợt này.</p>
          <button className="df-btn" onClick={pause} disabled={busy}>
            Tiếp tục
          </button>
          <Link className="df-minor" to={base}>
            Rời và lưu
          </Link>
        </Panel>
      ) : intro || phase === 'PREVIEW' ? (
        <Panel key={phase}>
          <div className="df-tag">
            {learn
              ? 'Hướng dẫn'
              : r.mode === 'practice'
                ? 'Luyện riêng'
                : (modern ? 'Chương ' : 'Chiến dịch ') + (c + 1) + '/3'}{' '}
            · {modern ? campaigns[c] : chapter.years}
          </div>
          <h2 id="df-title">
            {intro ? (modern ? lessons[c].title : campaigns[c]) : 'Đợt ' + (w + 1) + ' · ' + names[w]}
          </h2>
          {intro ? (
            <>
              <p>{modern ? lessons[c].opening : chapter.brief}</p>
              {b.combat && (
                <small>
                  Vệt sáng vàng từ đội của bạn, vệt tím đỏ từ đối phương. Chạm vào từng bên để xem HP.
                  Đơn vị hết HP tạm ngưng đến đợt sau.
                </small>
              )}
              {modern ? (
                <p>{course} · Chương 5, Phần I</p>
              ) : (
                <a className="df-source" href={chapter.url} target="_blank" rel="noreferrer">
                  {chapter.source}
                </a>
              )}
              <p>
                Giữ cứ điểm qua {learn ? 'một' : 'năm'} đợt. Bản đồ, thời gian và lực lượng là mô phỏng
                hư cấu.
              </p>
            </>
          ) : (
            <>
              <div className="df-score">
                <div>
                  Mục tiêu<strong>{b.total}</strong>
                </div>
                <div>
                  Di chuyển<strong>{waveTicks(b) / 10} s</strong>
                </div>
                <div>
                  Quân phí<strong>{b.credits}</strong>
                </div>
              </div>
              <p>
                Trả lời ba câu từ dễ đến khó để nhận tối đa 400 điểm và 100 quân phí. Bạn có thể bố trí
                trước khi bắt đầu.
              </p>
              <small>
                {w === 0
                  ? 'Chọn Dân quân tự vệ, chọn bãi có cờ, rồi bấm Bố trí.'
                  : w === 1
                    ? 'Chạm vào lực lượng đã đặt để nâng cấp.'
                    : w === 2
                      ? 'Quân y hỗ trợ đồng đội trong vùng khi qua đợt.'
                      : w === 3
                        ? 'Nhóm bay xuất hiện cùng các đoàn xe.'
                        : 'Đợt cuối có đủ năm nhóm di chuyển.'}
              </small>
            </>
          )}
          <button className="df-btn" disabled={busy} onClick={next}>
            {intro ? 'Xem đợt 1' : 'Trả lời để nhận quân phí'}
            <ArrowRight />
          </button>
          <Link className="df-minor" to={base}>
            Lưu và rời
          </Link>
          {error && recover}
        </Panel>
      ) : r.question ? (
        <DefenseQuestion
          tutorial={learn}
          onSync={read}
          question={r.question}
          feedback={r.feedback ?? undefined}
          campaign={c}
          wave={w}
          busy={busy}
          error={error}
          onAnswer={(option) => send({ type: 'ANSWER', question: r.question!.id, option })}
          onPause={pause}
          onNext={next}
        />
      ) : phase === 'SETTLE' || phase === 'LOST' || phase === 'WON' ? (
        <End
          run={r}
          send={send}
          busy={busy}
          onReplay={() => openReplay(r.attempt)}
          recovery={error && recover}
          onRanks={() => void exec({ op: 'RANK', run: r.id })}
        />
      ) : null}
      {playing && busy && ['SETTLE', 'WON', 'LOST'].includes(b.phase) && (
        <div role="status" className="df-confirming">
          Đang xác nhận kết quả…
        </div>
      )}
      {error && !r.paused && (playing || phase === 'PREPARE') && recover}
    </DefenseField>
  )
}
