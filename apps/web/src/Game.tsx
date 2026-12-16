import { Settings2 } from 'lucide-react'
import { quality } from '../../../packages/game-engine/src/visual'
import { Soundscape, levels } from './sound'
import { Preferences, reduced } from './Preferences'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  Heart,
  Shield,
  Package,
  Plus,
  Minus,
  LifeBuoy,
  Flag,
  Pause,
  Play,
  Clock3,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  act,
  day,
  duration,
  advance,
  initial,
  terminal,
  kinds,
  supports,
  inRange,
  type Command,
  type State,
} from '../../../packages/game-rules/src/simulation'
import type { View } from '../../../packages/game-engine/src/board'
import { useIdentity } from './services'
import './game.css'
import { reward, cardInfo } from '../../../packages/game-rules/src/education'
import { chapters } from './chapters'
import type { Save } from '../../../packages/game-rules/src/campaign'

function hint(s: State, index: number) {
  if (s.round === 0 && !s.stations.some(Boolean))
    return 'Chọn ô 1 hoặc 2 bên tuyến sáng rồi đặt trạm. Khôi phục giúp giữ độ bền sau mỗi đợt.'
  if (s.phase === 'READY' && !s.round)
    return 'Nâng trạm nếu muốn rồi nhấn Bắt đầu. Mỗi chặng có 4 đợt hao mòn.'
  if (s.hp < 75)
    return 'Sửa đường khi độ bền thấp. Khi về 0, mỗi lượt cứu nguy khôi phục 50% độ bền và tiêu tốn tối đa 15 hậu cần.'
  if (s.phase === 'RUNNING')
    return 'Theo dõi đoàn xe trên tuyến. Mỗi dấu chấm than là một thử thách. Gia cố để tạo lớp bảo vệ.'
  if (!inRange(s, index, 'RECOVERY'))
    return 'Chọn ô có viền vàng gần đoạn đường mới. Trạm cũ có thể tháo để thu hồi một nửa chi phí.'
  return 'Giữ độ bền từ 25 trở lên sau mỗi đợt hoặc dùng trạm Hậu cần trong tầm để giao hàng.'
}
type Remote = {
  save: Save
  submit: (payload: object) => Promise<Save>
  update: (s: Save) => void
  soundChoice?: { current: boolean }
  recover: () => void
}
export default function Game({ tutorial = false, remote }: { tutorial?: boolean; remote?: Remote }) {
  const [sample, teach] = useState<'ready' | 'correct' | 'wrong' | 'closed'>('ready')
  const pending = useRef(false)
  const [busy, block] = useState(false),
    [disconnected, offline] = useState(false)
  const [sound, audio] = useState(false)
  const player = useRef<Soundscape | null>(null)
  const [tier, preset] = useState(quality),
    [still, freeze] = useState(reduced),
    [preview, inspect] = useState<number>()
  const settings = useRef<HTMLDialogElement>(null)
  const heard = useRef<State | undefined>(undefined)
  const [brief, readBrief] = useState(!!remote && remote.save.revision === 0)
  const info = { ...chapters[remote?.save.preset.chapter ?? 0], ...remote?.save.learning?.intro }
  useEffect(
    () => () => {
      player.current?.close()
      player.current = null
    },
    [],
  )
  async function commit(payload: object) {
    if (!remote || pending.current || disconnected) return
    pending.current = true
    block(true)
    try {
      const save = await remote.submit(payload)
      player.current?.sync(save.state, heard.current)
      heard.current = save.state
      set(save.state)
      remote.update(save)
      fail('')
    } catch {
      offline(true)
      fail('Lượt chơi chưa đồng bộ. Hãy tải lại trạng thái đã lưu.')
    } finally {
      pending.current = false
      block(false)
    }
  }
  const [s, set] = useState(() => remote?.save.state ?? initial(202)),
    [selected, select] = useState(0),
    [zoom, setZoom] = useState(1)
  const [error, fail] = useState(''),
    [guide, guideOn] = useState(tutorial)
  const [loading, setLoading] = useState(true)
  const reduce =
    useIdentity().me?.reduceMotion ||
    still ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const board = useRef<HTMLDivElement>(null)
  const view = useRef<View>({ state: s, selected, zoom, reduce })
  view.current = { state: s, selected, zoom, reduce, quality: tier, preview }
  useEffect(() => {
    if (!remote || s.phase === 'RUNNING') {
      player.current?.sync(s, heard.current)
      heard.current = s
    }
  }, [s, remote])
  function toggle() {
    if (sound) {
      player.current?.close()
      player.current = null
      if (remote?.soundChoice) remote.soundChoice.current = false
      audio(false)
      return
    }
    try {
      const a = new Soundscape(levels(), s.map.id)
      a.sync(s)
      player.current = a
      heard.current = s
      if (remote?.soundChoice) remote.soundChoice.current = true
      audio(true)
    } catch {
      fail('Trình duyệt chưa mở được âm thanh.')
    }
  }
  useEffect(() => {
    if (remote?.soundChoice?.current && !player.current && navigator.userActivation?.hasBeenActive)
      toggle()
    let active = true,
      cleanup: (() => void) | undefined
    import('../../../packages/game-engine/src')
      .then(({ mount }) => {
        if (active) {
          cleanup = mount(
            board.current!,
            () => view.current,
            (i) => {
              inspect(undefined)
              select(i)
              fail('')
            },
            () => fail('Hãy chọn ô đánh số cạnh đường đi.'),
          )
          setLoading(false)
        }
      })
      .catch(() => {
        fail('Chưa tải được bản đồ. Hãy tải lại trang.')
        setLoading(false)
      })
    return () => {
      active = false
      cleanup?.()
    }
  }, [tier])
  useEffect(() => {
    if (s.phase !== 'RUNNING' || disconnected) return
    let start = performance.now()
    const timer = window.setInterval(() => {
      const ticks = Math.floor((performance.now() - start) / 100)
      if (ticks) {
        start += ticks * 100
        set((prev) => advance(prev, Math.min(6000, ticks)))
      }
    }, 100)
    function pause() {
      if (document.hidden && !remote)
        set((prev) => (prev.phase === 'RUNNING' ? act(prev, { type: 'PAUSE' }) : prev))
    }
    document.addEventListener('visibilitychange', pause)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', pause)
    }
  }, [s.phase, disconnected])
  useEffect(() => {
    if (remote?.save.state.phase === 'RUNNING' && s.phase !== 'RUNNING' && !busy && !disconnected)
      void commit({ checkpoint: true })
  }, [s.phase, busy, remote, disconnected])
  function dispatch(command: Command) {
    try {
      const next = act(view.current.state, command)
      readBrief(false)
      inspect(undefined)
      if (remote) {
        void commit({ command })
        return
      }
      view.current.state = next
      set(next)
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  const unit = s.stations[selected],
    done = terminal(s),
    paused = s.phase === 'PAUSED',
    running = s.phase === 'RUNNING'
  const index = Math.min(5, s.round)
  const recent = remote?.save.learning?.history.at(-1)?.selected
  const metrics = [
    [Heart, 'Độ bền', s.hp + '/' + s.config.hp],
    [Shield, 'Bảo vệ', s.shield + '/40'],
    [LifeBuoy, 'Cứu nguy', s.lives],
    [Package, 'Hậu cần', s.supplies],
    [
      Flag,
      s.waves
        ? 'Chặng giữ'
        : s.map.id === 'city'
          ? 'Hạ tầng'
          : s.map.id === 'delta'
            ? 'Mốc'
            : 'Giao hàng',
      s.waves ? s.round + '/' + s.waves : s.delivered + '/' + s.config.goal,
    ],
  ] as const
  return (
    <main data-quality={tier} className={'game' + (reduce ? ' still' : '')}>
      <div className="gamehead">
        <Link to={remote ? '/campaigns' : '/'} aria-label="Về trang chủ">
          <ArrowLeft />
        </Link>
        <div>
          <small>
            {remote
              ? remote.save.roomId
                ? 'THI ĐẤU'
                : remote.save.preset.mode === 'campaign'
                  ? 'CHIẾN DỊCH'
                  : 'LUYỆN TẬP'
              : guide
                ? 'HƯỚNG DẪN'
                : 'LUYỆN TẬP'}{' '}
            · {info.years}
          </small>
          <h1>{info.name}</h1>
        </div>
        <div className="gameclock">
          <Clock3 size={18} />
          {s.map.id === 'delta'
            ? 'Ngày ' + day(s.tick) + '/55 · ' + Math.ceil((4400 - s.tick) / 10)
            : (s.tick / 10).toFixed(1)}{' '}
          s
        </div>
        <button aria-pressed={sound} aria-label="Âm thanh" onClick={toggle}>
          {sound ? <Volume2 /> : <VolumeX />}
        </button>
        <button aria-label="Tùy chỉnh trò chơi" onClick={() => settings.current?.showModal()}>
          <Settings2 />
        </button>
        <dialog ref={settings} className="field-settings" aria-labelledby="options-title">
          <strong id="options-title">Hình ảnh và âm thanh</strong>
          <Preferences onQuality={preset} onStill={freeze} onVolume={(v) => player.current?.volume(v)} />
          <button onClick={() => settings.current?.close()}>Đóng tùy chỉnh</button>
        </dialog>
        {!done && (
          <button
            aria-label={paused ? 'Tiếp tục' : 'Tạm dừng'}
            disabled={!!remote?.save.roomId || busy || disconnected || (!running && !paused)}
            onClick={() => dispatch({ type: paused ? 'RESUME' : 'PAUSE' })}
          >
            {paused ? <Play /> : <Pause />}
          </button>
        )}
      </div>
      {brief && (
        <section className="intro">
          <div>
            <strong>
              {info.years} · {info.name}
            </strong>
            <p>{info.brief}</p>
            <small>{info.source}</small>
          </div>
          <button onClick={() => readBrief(false)}>Bỏ qua</button>
        </section>
      )}
      <div className="metrics">
        {metrics.map(([Icon, title, value]) => (
          <div key={title}>
            <Icon size={21} />
            <span>
              {title}
              <b data-metric={title}>{value}</b>
            </span>
          </div>
        ))}
      </div>
      {recent && (
        <div className="lastcard">
          Thẻ gần nhất · {remote?.save.learning?.cardLabels?.[recent] ?? cardInfo[recent][0]} ·{' '}
          {cardInfo[recent][1]} {recent === 'COORDINATE' && !s.coordinated && '(đã dùng)'}
        </div>
      )}
      <div className="workspace">
        <section className="playfield" aria-label="Tuyến đường">
          <div className="segment">
            <b>
              Chặng {index + 1}/{s.waves ?? 6} · {s.map.events[index]}
            </b>
            <div>
              <button aria-label="Thu nhỏ" disabled={zoom === 1} onClick={() => setZoom(zoom - 0.5)}>
                <Minus size={17} />
              </button>
              <button aria-label="Phóng to" disabled={zoom === 2} onClick={() => setZoom(zoom + 0.5)}>
                <Plus size={17} />
              </button>
            </div>
          </div>
          <progress
            aria-label="Tiến độ hành trình"
            value={s.round + s.step / duration(s)}
            max={s.waves ?? 6}
          />
          <p className="notice" role={error ? 'alert' : 'status'}>
            {error || (busy ? 'Đang lưu…' : s.notice)}
            {disconnected && <button onClick={remote?.recover}>Tải lại phiên</button>}
          </p>
          <div className="boardwrap">
            <div className="board" ref={board} />
            {(loading || paused) && (
              <div className="shade">{loading ? 'Đang vẽ bản đồ…' : 'Đã tạm dừng'}</div>
            )}
          </div>
        </section>
        <aside>
          {done && remote ? (
            <p>Đang xác nhận kết quả…</p>
          ) : done ? (
            <section className="finish">
              <Flag size={38} />
              <h2>{s.phase === 'WON' ? 'Giữ vững tuyến đường' : 'Chưa hoàn thành'}</h2>
              <p>{s.notice}</p>
              <p>
                Đã vượt {s.round}/6 chặng, giao {s.delivered} chuyến hàng. Còn {s.lives} lượt cứu nguy.
              </p>
              <p>
                {s.hp >= 70 ? '✓' : '○'} Độ bền từ 70
                <br />
                {s.lives === s.config.rescues ? '✓' : '○'} Không dùng cứu nguy
              </p>
              <button
                className="cta"
                onClick={() => {
                  teach('ready')
                  set(initial(202))
                  select(0)
                  setZoom(1)
                  fail('')
                  guideOn(tutorial)
                }}
              >
                <RotateCcw size={17} />
                Chơi lại
              </button>
              <Link className="sub" to="/">
                Về trang chủ
              </Link>
            </section>
          ) : (
            <>
              <div className="sectionhead">
                <h2>Điều phối</h2>
                <button onClick={() => guideOn(!guide)}>{guide ? 'Ẩn gợi ý' : 'Gợi ý'}</button>
              </div>
              {remote && (
                <small>
                  Tinh thần {s.morale}/100 · Hội nghị sau chặng {s.waves ? '1, 2, 3' : '1, 3, 5'}
                </small>
              )}
              {guide && <p className="guide">{remote ? info.brief : hint(s, selected)}</p>}
              <p>
                {s.waves
                  ? 'Bền bỉ · Giữ vững ' + s.waves + ' chặng. Sức ép tăng sau mỗi chặng.'
                  : remote?.save.learning?.template
                    ? 'Mục tiêu tùy chọn · Đạt ' + s.config.goal + ' đơn vị tiến độ trong 6 chặng.'
                    : remote
                      ? info.objective
                      : 'Giao ít nhất 18 chuyến sau 6 chặng.'}
              </p>
              {tutorial && s.round === 1 && !running && !paused && sample !== 'closed' && (
                <section className="guide">
                  {sample === 'ready' ? (
                    <>
                      <p>Hội nghị mẫu · VN01. Đường Trường Sơn còn được gọi bằng tên nào?</p>
                      <button onClick={() => teach('correct')}>Đường Hồ Chí Minh</button>
                      <button onClick={() => teach('wrong')}>Đường Hùng Vương</button>
                      <button onClick={() => teach('closed')}>Bỏ qua hội nghị mẫu</button>
                    </>
                  ) : (
                    <>
                      <p>
                        {sample === 'correct' ? 'Chính xác.' : 'Cùng xem lại.'} Bảo tàng Lịch sử Quốc gia
                        ghi nhận tên Đường Hồ Chí Minh. Thẻ hỗ trợ chỉ có tác dụng trong trò chơi.
                      </p>
                      {sample === 'correct' ? (
                        <>
                          <button
                            onClick={() => {
                              set(reward(reward(s, 'CREDIT'), 'LOGISTICS'))
                              teach('closed')
                            }}
                          >
                            Hậu cần +20 và thưởng +10
                          </button>
                          <button
                            onClick={() => {
                              set(reward(reward(s, 'CREDIT'), 'SHIELD'))
                              teach('closed')
                            }}
                          >
                            Củng cố +15 và thưởng +10
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => {
                            set(reward(s, 'BASE'))
                            teach('closed')
                          }}
                        >
                          Tiếp sức +5
                        </button>
                      )}
                    </>
                  )}
                </section>
              )}
              <fieldset disabled={paused || busy || disconnected}>
                <legend>Chọn ô đặt trạm</legend>
                {s.map.id === 'delta' && (
                  <button
                    disabled={s.phase !== 'READY' || s.boosted}
                    onClick={() => dispatch({ type: 'BOOST' })}
                  >
                    {s.boosted ? 'Đã tăng tốc' : 'Tăng tốc · 15'}
                  </button>
                )}
                <div className="slots">
                  {s.stations.map((u, i) => (
                    <button
                      key={i}
                      aria-label={'Ô ' + (i + 1) + (u ? ' · ' + supports[u.kind].label : ' trống')}
                      aria-pressed={selected === i}
                      onClick={() => {
                        select(i)
                        fail('')
                      }}
                    >
                      {i + 1}
                      {u ? ' •' : ''}
                    </button>
                  ))}
                </div>
                <small>
                  {inRange(s, selected, 'LOGISTICS') ? 'Trong tầm hỗ trợ' : 'Ngoài tầm chặng này'} · 3 ô
                </small>
                <div className="choices">
                  {unit ? (
                    <>
                      <div className={'deployed ' + unit.kind}>
                        <span className="portrait" aria-hidden="true" />
                        <div>
                          <strong>
                            {supports[unit.kind].label} · Cấp {unit.level} · Bền {unit.hp}/60
                          </strong>
                          <small>
                            {!unit.hp ? 'Đã ngưng · sửa để kích hoạt' : supports[unit.kind].hint}
                          </small>
                        </div>
                      </div>
                      <small>
                        {unit.hp
                          ? 'Tự động mỗi ' +
                            (duration(s) / 40).toLocaleString('vi-VN') +
                            ' giây khi trong tầm'
                          : 'Tạm ngưng'}{' '}
                        · Tháo để thay trạm
                      </small>
                      <button
                        disabled={unit.level === 3 || !unit.hp}
                        onClick={() => dispatch({ type: 'UPGRADE_SUPPORT', slot: selected })}
                      >
                        {unit.level === 3
                          ? 'Đã đạt cấp tối đa'
                          : 'Nâng cấp · ' + (unit.level === 1 ? 25 : 40)}
                      </button>
                      <button
                        disabled={unit.hp === 60}
                        onClick={() => dispatch({ type: 'REPAIR_SUPPORT', slot: selected })}
                      >
                        Sửa trạm · 12
                      </button>
                      <button onClick={() => dispatch({ type: 'REMOVE_SUPPORT', slot: selected })}>
                        Tháo trạm · +{Math.floor(unit.spent / 2)}
                      </button>
                    </>
                  ) : (
                    kinds.map((kind, i) => (
                      <button
                        key={kind}
                        className={'unitcard ' + kind}
                        onPointerEnter={() => inspect(i)}
                        onPointerLeave={() => inspect(undefined)}
                        onFocus={() => inspect(i)}
                        onBlur={() => inspect(undefined)}
                        title={supports[kind].hint + ' · Tầm 3 ô · Cấp 1 · Nâng cấp 25'}
                        onClick={() => dispatch({ type: 'PLACE_SUPPORT', slot: selected, kind })}
                      >
                        <span className="portrait" aria-hidden="true" />
                        <b>
                          {supports[kind].label} · {supports[kind].cost}
                        </b>
                        <small>{supports[kind].hint}</small>
                        <small className="unitstats">
                          {s.supplies < supports[kind].cost
                            ? 'Thiếu ' + (supports[kind].cost - s.supplies)
                            : 'Cấp 1'}{' '}
                          · Mỗi {(duration(s) / 40).toLocaleString('vi-VN')} giây · Nâng 25
                        </small>
                      </button>
                    ))
                  )}
                </div>
                <div className="utility">
                  <button
                    disabled={!!s.cooldown || s.hp === s.config.hp}
                    onClick={() => dispatch({ type: 'REPAIR' })}
                  >
                    Sửa đường +25
                  </button>
                  <button
                    disabled={!!s.cooldown || s.shield === 40}
                    onClick={() => dispatch({ type: 'SHIELD' })}
                  >
                    Gia cố +20
                  </button>
                </div>
                <small>
                  15 hậu cần mỗi lần ·{' '}
                  {s.cooldown ? 'Chờ ' + Math.ceil(s.cooldown / 10) + ' giây' : 'Hồi sau 3 giây'}
                </small>
                <button
                  className="cta"
                  disabled={running || loading}
                  onClick={() => dispatch({ type: 'START_SEGMENT' })}
                >
                  <Play size={18} />
                  {running
                    ? 'Đang vận chuyển'
                    : s.round
                      ? 'Bắt đầu chặng ' + (s.round + 1)
                      : 'Bắt đầu chặng 1'}
                </button>
              </fieldset>
            </>
          )}
        </aside>
      </div>
      <footer>
        {remote ? 'Tự lưu theo thao tác' : 'Huấn luyện không xếp hạng'} · Địa hình và thời gian giả lập ·
        Kéo bản đồ khi phóng to
      </footer>
    </main>
  )
}
