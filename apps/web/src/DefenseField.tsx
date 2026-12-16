import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronUp,
  Coins,
  Flag,
  HeartPulse,
  MapPin,
  Maximize,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Star,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import {
  campaigns,
  schedules,
  versions,
  type Family,
  type CombatEvent,
  waveTicks,
  kinds,
  names,
  refund,
  registry,
  strength,
  upgradeCost,
  type Battle,
  type Kind,
  type Order,
} from '../../../packages/game-rules/src/defense'
import { quality } from '../../../packages/game-engine/src/visual'
import { loadAtlas } from '../../../packages/game-engine/src/defense/atlas'
import { DefenseSound } from '../../../packages/game-engine/src/defense/sound'
import { Preferences, reduced } from './Preferences'
import { levels } from './sound'
import { useIdentity } from './services'
import './defense.css'
export type FieldProps = {
  battle: Battle
  send: (action: Order) => void
  busy: boolean
  error: string
  remaining: number
  onExit: () => void
  onPause?: () => void
  paused?: boolean
  standings?: ReactNode
  readyButton?: ReactNode
  children?: ReactNode
  waiting?: boolean
  readonly?: boolean
  syncState?: 'reconnecting' | 'online'
  onStart?: () => void
  tutorial?: boolean
}
export const picture = (k: Kind) => '/assets/portraits/' + k + '.webp'
export const fmt = (n: number) => n.toLocaleString('vi-VN')
const labels = {
  INTRO: 'Mở đầu',
  PREVIEW: 'Sắp tới',
  QUESTION: 'Hội ý',
  PREPARE: 'Bố trí',
  COUNTDOWN: 'Sắp bắt đầu',
  ACTIVE: 'Đang phòng thủ',
  SETTLE: 'Tổng kết',
  LOST: 'Thất bại',
  WON: 'Giữ vững',
}
const families: Record<Family, string> = {
  FOOT: 'Bộ binh',
  SCOUT: 'Đặc công',
  WHEEL: 'Xe bánh lốp',
  TRACK: 'Xe bánh xích',
  AIR: 'Máy bay',
}
function recent(b: Battle, e?: CombatEvent) {
  if (!e) return ''
  const ally = b.units.find((u) => u.instanceId === e.recipient)
  const who = ally
    ? registry[ally.kind].label
    : e.pool === 'baseHp'
      ? 'Cứ điểm'
      : families[e.token!.family]
  return who + ' · −' + (e.before - e.after) + ' HP · còn ' + e.after
}
export default function DefenseField({
  battle: b,
  send,
  busy,
  error,
  remaining,
  onExit,
  onPause,
  paused = false,
  standings,
  readyButton,
  children,
  readonly = false,
  syncState,
  waiting = false,
  onStart,
  tutorial,
}: FieldProps) {
  const [selected, setSite] = useState<number | null>(null),
    [kind, setKind] = useState<Kind | null>(null),
    [zoom, setZoom] = useState(1),
    [reset, setReset] = useState(0)
  const [enemy, setEnemy] = useState<number | null>(null)
  const [hpMode, setHpMode] = useState<'always' | 'minimal' | 'combat'>(() => {
    const mode = localStorage.getItem('defense:hp')
    return mode === 'always' || mode === 'minimal' ? mode : 'combat'
  })
  const [drawer, setDrawer] = useState(false),
    [ready, setReady] = useState(false),
    [problem, setProblem] = useState(''),
    [reload, refresh] = useState(0)
  const [muted, mute] = useState(true),
    [tier, choose] = useState(quality),
    [still, freeze] = useState(reduced)
  const board = useRef<HTMLDivElement>(null),
    sites = useRef<HTMLDialogElement>(null),
    settings = useRef<HTMLDialogElement>(null),
    audio = useRef<DefenseSound | null>(null)
  const reduceMotion = useIdentity((s) => s.me?.reduceMotion)
  const prep = b.phase === 'PREPARE' && !readonly,
    unit = b.units.find((u) => u.site === selected),
    active = b.phase === 'ACTIVE'
  const ghost = prep && !unit ? kind : null
  const frame = {
    battle: b,
    selected,
    ghost,
    selectedEnemy: enemy,
    hpMode,
    zoom,
    reset,
    quality: tier,
    reduced: !!(
      still ||
      reduceMotion ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ),
    paused,
  }
  const view = useRef(frame)
  view.current = frame
  function inspect(id: number) {
    setEnemy(id)
    setSite(null)
    setKind(null)
    setDrawer(false)
  }
  const pick = (site: number) => {
    setEnemy(null)
    setSite(site)
    setDrawer(false)
  }
  const clear = () => {
    setEnemy(null)
    setSite(null)
    setKind(null)
    setDrawer(false)
  }
  useEffect(() => {
    const host = board.current!
    let detached = false,
      failed = false,
      dispose: (() => void) | undefined
    setReady(false)
    setProblem('')
    const fail = (message: string) => {
      if (!detached) {
        failed = true
        setReady(false)
        setProblem(message)
      }
    }
    const loading = new AbortController()
    const atlas = loadAtlas(
      b.campaign,
      tier,
      b.wave,
      b.units.map((u) => u.kind),
      loading.signal,
      !!b.combat,
    ).catch(() => null)
    import('../../../packages/game-engine/src/defense')
      .then(async ({ mount }) => {
        if (detached) return
        const close = await mount(host, () => view.current, pick, fail, atlas, inspect)
        if (detached) close()
        else {
          dispose = close
          setReady(!failed)
        }
      })
      .catch(() => fail('Không mở được bản đồ. Kiểm tra kết nối rồi thử lại.'))
    return () => {
      detached = true
      dispose?.()
      loading.abort()
    }
  }, [b.campaign, tier, reload, !!b.combat])
  useEffect(() => {
    audio.current?.sync(b, paused)
  }, [b, paused])
  useEffect(() => () => audio.current?.close(), [])
  useEffect(() => {
    clear()
    setZoom(1)
    setReset((n) => n + 1)
  }, [b.campaign, b.wave])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) clear()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  // Some touch browsers suppress the compatibility click immediately after a canvas pan.
  // Keep keyboard click, but only recenter on a short primary tap inside the button.
  const resetTap = useRef<{ x: number; y: number; id: number } | null>(null)
  const recenter = () => {
    setZoom(1)
    setReset(reset + 1)
  }
  function toggleAudio() {
    if (muted) {
      audio.current = new DefenseSound(levels())
      audio.current.sync(b, paused)
    } else {
      audio.current?.close()
      audio.current = null
    }
    mute(!muted)
  }
  const price = unit ? upgradeCost(unit.kind, unit.level) : kind ? registry[kind].cost : 0
  const disabled = busy || paused || !ready || b.credits < price
  const target = b.tokens.find((t) => t.id === enemy)
  const focus = unit?.kind ?? (prep ? kind : null)
  const hits = b.combat?.events.filter(
    (e) => (e.outcome === 'HIT' || e.outcome === 'LEAKED') && e.after < e.before,
  )
  const latest = hits?.reduce<CombatEvent | undefined>(
    (a, e) => (!a || a.resolveTick <= e.resolveTick ? e : a),
    undefined,
  )
  const count = b.units.filter((u) => !u.disabled).length
  const upcoming =
    active && b.combat && !b.tokens.length
      ? schedules[b.campaign][b.wave]
          .filter((t) => t.start >= b.tick)
          .sort((a, b) => a.start - b.start)[0]
      : undefined
  const status = paused
    ? 'Đã dừng'
    : waiting
      ? 'Đã giữ vững · Chờ đợt kế'
      : active && b.combat
        ? upcoming
          ? 'Nhóm tiếp theo · ' + Math.ceil((upcoming.start + 1 - b.tick) / 10) + ' s'
          : b.prevented + b.leaked === b.total
            ? 'Chờ va chạm cuối'
            : 'Đang giao tranh'
        : labels[b.phase]
  const regrouped = b.combat?.events.filter((e) => e.outcome === 'REGROUPED') ?? []
  const recommend = !b.units.some((u) => registry[u.kind].power)
  const hint = recommend
    ? 'Hãy bố trí Dân quân tự vệ hoặc Bộ đội chủ lực trước khi bắt đầu.'
    : b.wave >= 3 && !b.units.some((u) => u.kind === 'AIR_GUARD')
      ? 'Đợt này có nhóm bay. Phòng không giúp tăng sức cản.'
      : 'Chọn một vị trí để xem, nâng cấp hoặc thu hồi.'
  const remainingLabel = Math.max(0, Math.ceil(remaining))
  return (
    <main
      className={'df-stage ' + (frame.reduced ? 'df-reduce' : '')}
      data-phase={b.phase}
      data-sync-state={syncState}
      data-rules={b.combat ? '2.1' : '2.0'}
      data-tick={b.tick}
      data-unit-hp={b.combat ? b.units.map((u) => u.site + '=' + u.unitHp).join(',') : undefined}
      data-wave={b.wave + 1}
      data-campaign={b.campaign + 1}
    >
      <div className="df-head">
        <button className="df-icon" aria-label="Rời bản đồ" onClick={onExit}>
          <ArrowLeft />
        </button>
        <div className="df-title">
          <small>
            {tutorial ? 'HƯỚNG DẪN' : 'CHƯƠNG ' + (b.campaign + 1) + '/3'} ·{' '}
            {['DỄ', 'VỪA', 'KHÓ'][b.campaign]}
          </small>
          <h1>{campaigns[b.campaign]}</h1>
        </div>
        <div className="df-wave">
          <b>
            Đợt {b.wave + 1}/{tutorial ? 1 : 5}
          </b>
          <div aria-hidden>
            {Array.from({ length: tutorial ? 1 : 5 }, (_, i) => (
              <i key={i} className={i <= b.wave ? 'lit' : ''} />
            ))}
          </div>
        </div>
        <div className="df-stats">
          <div className="df-base">
            <HeartPulse aria-hidden />
            <span>
              Cứ điểm <b data-currency="hp">{b.hp}/100</b>
              <progress max={100} value={b.hp} aria-label="HP cứ điểm" />
            </span>
          </div>
          <div>
            <Coins aria-hidden />
            <span>
              Quân phí <b data-currency="credits">{fmt(b.credits)}</b>
            </span>
          </div>
          <div>
            {standings ?? (
              <>
                <Star aria-hidden />
                <span>
                  Điểm <b data-currency="points">{fmt(b.points)}</b>
                </span>
              </>
            )}
          </div>
          <div className="df-phase">
            <span>
              {status}
              <b>{remaining > 0 ? remainingLabel + ' s' : active ? '0 s' : names[b.wave]}</b>
            </span>
          </div>
        </div>
        <div className="df-tools">
          <button
            className="df-icon"
            aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'}
            onClick={toggleAudio}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
          <button
            className="df-icon"
            aria-label="Tùy chỉnh"
            onClick={() => settings.current?.showModal()}
          >
            <Settings2 />
          </button>
          {onPause && (
            <button
              className="df-icon"
              aria-label={paused ? 'Tiếp tục' : 'Tạm dừng'}
              disabled={busy}
              onClick={onPause}
            >
              {paused ? <Play /> : <Pause />}
            </button>
          )}
        </div>
      </div>
      <div className="df-world">
        <section className="df-board" aria-label="Bản đồ phòng thủ">
          <div
            className="df-surface"
            ref={board}
            role="img"
            aria-label={
              'Đợt ' +
              (b.wave + 1) +
              ', ' +
              b.units.length +
              ' đơn vị, đã cản ' +
              b.prevented +
              ', lọt qua ' +
              b.leaked
            }
          />
          {!ready && !problem && (
            <div className="df-loader" role="status">
              Đang mở bản đồ…
            </div>
          )}
          {problem && (
            <div className="df-loader" role="alert">
              {problem}
              <button className="df-btn" onClick={() => refresh((n) => n + 1)}>
                Thử lại
              </button>
            </div>
          )}
          <div className="df-camera">
            <button aria-label="Thu nhỏ" disabled={zoom <= 1} onClick={() => setZoom(zoom - 0.5)}>
              <Minus />
            </button>
            <button
              aria-label="Đặt lại góc nhìn"
              onPointerDown={(e) => {
                resetTap.current =
                  e.isPrimary && e.pointerType === 'touch'
                    ? { x: e.clientX, y: e.clientY, id: e.pointerId }
                    : null
              }}
              onPointerCancel={() => {
                resetTap.current = null
              }}
              onPointerUp={(e) => {
                const start = resetTap.current
                resetTap.current = null
                if (
                  start?.id === e.pointerId &&
                  Math.hypot(e.clientX - start.x, e.clientY - start.y) < 8
                )
                  recenter()
              }}
              onClick={recenter}
            >
              <RotateCcw />
            </button>
            <button aria-label="Phóng to" disabled={zoom >= 2} onClick={() => setZoom(zoom + 0.5)}>
              <Plus />
            </button>
            <button
              aria-label="Toàn màn hình"
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen()
                else
                  document.documentElement
                    .requestFullscreen?.()
                    .catch(() => setProblem('Trình duyệt chưa hỗ trợ toàn màn hình.'))
              }}
            >
              <Maximize />
            </button>
          </div>
          {b.phase === 'COUNTDOWN' && (
            <div className="df-count" aria-live="polite">
              {remainingLabel || 1}
            </div>
          )}
          {!b.combat && (active || b.phase === 'SETTLE') && (
            <div className="df-float" role="status">
              Đã cản {b.prevented}/{b.total} · Lọt qua {b.leaked}
            </div>
          )}
        </section>
        <aside className={'df-panel ' + (drawer ? 'df-open' : '')} aria-label="Lực lượng">
          <div className="df-bar">
            {readyButton ?? <h2>{prep ? 'Lực lượng' : names[b.wave]}</h2>}
            <button
              aria-label="Danh sách vị trí"
              title="Danh sách vị trí"
              className="df-sites"
              onClick={() => sites.current?.showModal()}
            >
              <MapPin size={17} />
              <span>Vị trí</span>
            </button>
            {prep && (
              <button className="df-mobile" onClick={() => setDrawer(!drawer)}>
                {drawer ? <X /> : <Users />}
                {drawer ? 'Đóng' : 'Chọn quân'}
              </button>
            )}
          </div>
          {active && b.combat && (
            <div className="df-tally">
              Cản {b.prevented}/{b.total} · Đang đi {b.tokens.length} · Lọt {b.leaked}
            </div>
          )}
          {prep ? (
            <div className="df-roster">
              {kinds.map((k) => (
                <button
                  key={k}
                  data-kind={k}
                  disabled={busy}
                  title={registry[k].hint}
                  aria-pressed={kind === k}
                  onClick={() => {
                    setKind(k)
                    if (unit) setSite(null)
                    setDrawer(false)
                  }}
                >
                  <img src={picture(k)} alt="" />
                  <span>
                    {registry[k].label}
                    <b>
                      <Coins size={14} />
                      {registry[k].cost}
                    </b>
                  </span>
                </button>
              ))}
            </div>
          ) : b.combat ? (
            <section className="df-combat">
              <div className="df-watch">
                <div>
                  <Flag size={17} />
                  {status}
                </div>
                <small>
                  {b.total} mục tiêu · {waveTicks(b) / 10} giây
                </small>
                <progress aria-label="Tiến trình đợt" max={waveTicks(b)} value={b.tick} />
                <div className="df-counts">
                  <span>
                    Đang đi<b>{b.tokens.length}</b>
                  </span>
                  <span>
                    Đã cản<b>{b.prevented}</b>
                  </span>
                  <span>
                    Lọt qua<b>{b.leaked}</b>
                  </span>
                </div>
              </div>
              <div className="df-team">
                <b>Cứ điểm {b.hp}/100</b>
                <span>
                  Đang hoạt động {count}/{b.units.length} · Tạm ngưng {b.units.length - count}
                </span>
              </div>
              <div className="df-members">
                {b.units.map((u) => (
                  <button
                    key={u.instanceId}
                    onClick={() => pick(u.site)}
                    aria-pressed={selected === u.site}
                  >
                    <img src={picture(u.kind)} alt="" />
                    <span>
                      <b>{registry[u.kind].label}</b>
                      <progress
                        aria-label={'HP ' + registry[u.kind].label}
                        value={u.unitHp}
                        max={u.unitMaxHp}
                      />
                    </span>
                    <strong>{u.disabled ? 'Tạm ngưng' : u.unitHp + '/' + u.unitMaxHp}</strong>
                  </button>
                ))}
              </div>
              {active && (
                <div className="df-recent">
                  {recent(b, latest) || 'Chọn một đội hoặc đối phương để xem HP.'}
                </div>
              )}
            </section>
          ) : (
            <div className="df-intel">
              <Flag />
              <p>{labels[b.phase]}</p>
              <strong>
                {b.total} mục tiêu · {waveTicks(b) / 10} giây
              </strong>
              <progress value={b.tick} max={waveTicks(b)} aria-label="Tiến trình đợt" />
              <p>
                {b.units.length} lực lượng · {b.hp} HP
              </p>
              <small>
                Chạm vào lực lượng để xem trạng thái. Mỗi mục tiêu lọt qua làm giảm HP cứ điểm.
              </small>
            </div>
          )}
          <div className="df-detail" aria-live={active ? 'off' : 'polite'}>
            {prep && regrouped.length > 0 && (
              <small>Tập hợp {regrouped.length} đội · Hồi đến 35% HP</small>
            )}
            {target ? (
              <>
                <div className="df-row">
                  <b>
                    {families[target.family]} · #{target.id}
                  </b>
                  <button aria-label="Hủy chọn" onClick={clear}>
                    <X size={18} />
                  </button>
                </div>
                <strong>
                  HP {target.hp}/{target.maxHp} · Giáp {target.armor}
                </strong>
                <small>
                  {target.sky ? 'Trên không' : 'Mặt đất'} ·{' '}
                  {b.tick < (target.nextAction ?? 0) ? 'Đang di chuyển' : 'Sẵn sàng'}
                </small>
              </>
            ) : focus ? (
              <>
                <div className="df-row">
                  <b>
                    {registry[focus].label} · Cấp {unit?.level ?? 1}
                  </b>
                  <button aria-label="Hủy chọn" onClick={clear}>
                    <X size={18} />
                  </button>
                </div>
                {!active && (
                  <p>
                    {b.combat && focus === 'MEDICAL'
                      ? 'Hồi tối đa 20 HP và 25 thể lực cho đội còn hoạt động trong vùng sau đợt 1–4.'
                      : b.combat && focus === 'MORTAR'
                        ? 'Vòng cản theo cung, tối đa ba mục tiêu.'
                        : registry[focus].hint}
                    {!!registry[focus].power && b.units.filter((u) => u.kind === focus).length >= 2
                      ? ' Có 3 nhóm cùng loại còn 78% sức cản cơ bản, từ 4 nhóm còn 60%.'
                      : ''}
                  </p>
                )}
                {unit ? (
                  <>
                    {b.combat ? (
                      <>
                        <strong>
                          HP {unit.unitHp}/{unit.unitMaxHp} · Thể lực {unit.stamina}/100
                        </strong>
                        {active && (
                          <small>
                            {unit.disabled
                              ? 'Tạm ngưng'
                              : !registry[unit.kind].power
                                ? 'Hỗ trợ khi kết thúc đợt'
                                : unit.cooldown
                                  ? 'Đang hồi nhịp'
                                  : 'Sẵn sàng'}{' '}
                            · Vị trí {unit.site + 1}
                          </small>
                        )}
                      </>
                    ) : (
                      !!registry[unit.kind].power && (
                        <small>
                          Thể lực {unit.stamina} · Sức cản {strength(unit, b.units)} · {unit.actions}{' '}
                          nhịp
                        </small>
                      )
                    )}
                    {prep && (
                      <div className="df-row">
                        <button
                          className="df-minor"
                          disabled={disabled || unit.level === 3}
                          onClick={() => send({ type: 'UPGRADE', site: unit.site })}
                        >
                          <ChevronUp size={15} />
                          {unit.level === 3 ? 'Cấp tối đa' : 'Nâng cấp · ' + price}
                        </button>
                        <button
                          className="df-minor"
                          disabled={busy}
                          onClick={() => {
                            send({ type: 'SELL', site: unit.site })
                            clear()
                          }}
                        >
                          Thu hồi +{refund(unit)}
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  prep && (
                    <>
                      {selected === null ? (
                        <strong>Chọn vị trí trên bản đồ</strong>
                      ) : (
                        <button
                          className="df-btn df-buy"
                          disabled={disabled}
                          onClick={() => {
                            send({ type: 'BUY', site: selected, kind: focus })
                            setKind(null)
                          }}
                        >
                          <Check size={17} /> Bố trí · {price} → còn {Math.max(0, b.credits - price)}
                        </button>
                      )}
                    </>
                  )
                )}
                {prep && price > b.credits && unit?.level !== 3 && (
                  <strong>Thiếu {price - b.credits} quân phí.</strong>
                )}
              </>
            ) : (
              prep && (
                <p>{selected !== null ? 'Vị trí ' + (selected + 1) + ' · Hãy chọn lực lượng.' : hint}</p>
              )
            )}
            {active && b.combat && !target && !focus && (
              <small className="df-phone-recent">
                Hoạt động {count}/{b.units.length} · {recent(b, latest) || 'Chọn để xem HP'}
              </small>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
          {prep && onStart && (
            <button disabled={!ready || busy} className="df-btn df-start" onClick={onStart}>
              <Play size={19} />
              Bắt đầu đợt {b.wave + 1}
            </button>
          )}
        </aside>
      </div>
      <dialog className="df-dialog" ref={settings}>
        {b.combat && (
          <label className="df-hp-choice">
            Thanh HP
            <select
              value={hpMode}
              onChange={(e) => {
                const mode = e.target.value as typeof hpMode
                setHpMode(mode)
                localStorage.setItem('defense:hp', mode)
              }}
            >
              <option value="always">Luôn hiện HP</option>
              <option value="combat">Khi giao tranh</option>
              <option value="minimal">Tối giản</option>
            </select>
          </label>
        )}
        <Preferences onQuality={choose} onStill={freeze} onVolume={(v) => audio.current?.volume(v)} />
        <button className="df-btn" onClick={() => settings.current?.close()}>
          Đóng tùy chỉnh
        </button>
        <small className="df-build">
          Luật{' '}
          {b.combat
            ? versions.rules +
              ' · ' +
              versions.combat +
              ' · ' +
              versions.art +
              ' · ' +
              versions.balance.slice(0, 8)
            : '2.0 · mini-2.2'}{' '}
          · {location.host}
        </small>
      </dialog>
      <dialog className="df-dialog" ref={sites}>
        <h2>Vị trí trên bản đồ</h2>
        <div className="df-pads">
          {Array.from({ length: 10 }, (_, i) => {
            const u = b.units.find((t) => t.site === i)
            return (
              <button
                key={i}
                className="df-minor"
                onClick={() => {
                  pick(i)
                  sites.current?.close()
                }}
              >
                Vị trí {i + 1} · {u ? registry[u.kind].label : 'Trống'}
              </button>
            )
          })}
        </div>
        {active && b.combat && (
          <>
            <h3>Đối phương</h3>
            <div className="df-pads">
              {b.tokens.map((t) => (
                <button
                  className="df-minor"
                  key={t.instanceId}
                  onClick={() => {
                    inspect(t.id)
                    sites.current?.close()
                  }}
                >
                  {families[t.family]} #{t.id} · {t.hp}/{t.maxHp} HP
                </button>
              ))}
            </div>
          </>
        )}
        <button className="df-btn" onClick={() => sites.current?.close()}>
          Đóng
        </button>
      </dialog>
      {children}
    </main>
  )
}
