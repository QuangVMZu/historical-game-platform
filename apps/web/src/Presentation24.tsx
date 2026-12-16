import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { Crown, Medal, Star, EyeOff, ChevronLeft, ChevronRight, Sprout } from 'lucide-react'
import {
  modeName,
  presets,
  estimate,
  resolvePace,
  paceChoice,
  type BaseTiming,
  type PaceChoice,
  type Pacing,
  type Auto,
  type SharedRow,
  type Projection24,
} from '../../../packages/contracts/src/pacing24'
import type { ClassroomSession } from './ClassroomAccess'
import type { ClassView } from '../../../packages/contracts/src/defense-room'
import './presentation24.css'

const mm = (ms: number) =>
  String(Math.floor(ms / 60000)).padStart(2, '0') + ':' + String((ms % 60000) / 1000).padStart(2, '0')
const words = (ms: number) =>
  Math.floor(ms / 60000) + ' phút' + (ms % 60000 ? ' ' + (ms % 60000) / 1000 + ' giây' : '')
export function Estimate({ p, linked }: { p: Pacing; linked: boolean }) {
  const { play, withStarts } = estimate(p, linked)
  return (
    <div className="pace-est" data-play={play} data-estimate={withStarts}>
      <b>
        {modeName[p.preset]} · {linked ? 3 : 1} chương · {mm(play)}
      </b>
      <div>
        {words(play)} chơi · Khoảng {words(withStarts)} kể cả đếm ngược đầu chương
        {linked &&
          (p.auto.next ? ' và chuyển chương' : '. Không tính thời gian chờ giảng viên chuyển chương')}
        .
      </div>
      <small>Chuyển sớm có thể rút ngắn thời gian. Tạm dừng sẽ kéo dài buổi thi.</small>
    </div>
  )
}
const switches = {
  answers: 'Đủ bài nộp · chuyển sau tối đa 2 giây',
  ready: 'Đủ lượt sẵn sàng · đếm ngược giao tranh',
  resolved: 'Kết thúc giao tranh khi tất cả đã phân định',
  next: 'Tự chuyển chương sau 5 giây',
}
const descriptions = {
  Presentation: 'Ưu tiên hỏi đáp, giao tranh ngắn.',
  Fast: 'Giảm thời gian suy nghĩ và bố trí.',
  Standard: 'Nhiều thời gian bố trí, giao tranh theo tốc độ gốc.',
  Custom: 'Sao chép chế độ vừa chọn. Tốc độ chỉ áp dụng cho giao tranh.',
}
export function restoreTiming(): PaceChoice {
  try {
    return paceChoice.parse(JSON.parse(sessionStorage.getItem('an-binh:pace') ?? 'null'))
  } catch {
    return { preset: 'Presentation' }
  }
}
export function Timing({
  value,
  set,
  linked,
}: {
  value: PaceChoice
  set: (p: PaceChoice) => void
  linked: boolean
}) {
  const parsed = paceChoice.safeParse(value),
    p = parsed.success ? resolvePace(parsed.data) : null
  const b = value.preset === 'Custom' ? value.base : presets[value.preset]
  const change = (v: PaceChoice) => {
    set(v)
    if (paceChoice.safeParse(v).success) sessionStorage.setItem('an-binh:pace', JSON.stringify(v))
  }
  function field(label: string, key: Exclude<keyof BaseTiming, 'speed'>, idx = 0) {
    const current = b[key]
    return (
      <label key={label}>
        {label}
        <input
          type="number"
          min={1}
          max={180}
          step={1}
          required
          value={(typeof current === 'number' ? current : current[idx]) || ''}
          onChange={(e) => {
            const n = Number(e.target.value),
              base: BaseTiming = structuredClone(b)
            if (key === 'questions' || key === 'actions') base[key][idx] = n
            else base[key] = n
            change({ preset: 'Custom', auto: value.auto, base })
          }}
        />
      </label>
    )
  }
  return (
    <section className="pace-panel">
      <h3>Cấu hình thời gian thi đấu</h3>
      <div className="pace-choices">
        {(Object.keys(modeName) as PaceChoice['preset'][]).map((preset) => (
          <button
            key={preset}
            type="button"
            aria-pressed={value.preset === preset}
            disabled={preset === 'Custom' && !p}
            onClick={() =>
              change(
                preset === 'Custom' ? { preset, base: structuredClone(b), auto: p!.auto } : { preset },
              )
            }
          >
            {modeName[preset]}
            <small>
              {preset === 'Custom' ? '1–180 giây' : mm(estimate(resolvePace({ preset }), linked).play)}
            </small>
          </button>
        ))}
      </div>
      <div>
        {descriptions[value.preset]} Dễ / vừa / khó · {b.questions.join(' / ')} giây.
      </div>
      {value.preset === 'Custom' && (
        <div className="pace-fields">
          {field('Xem trước', 'preview')}
          {['Dễ', 'Vừa', 'Khó'].map((l, i) => field(l, 'questions', i))}
          {field('Bố trí', 'placement')}
          {field('Đếm ngược', 'countdown')}
          {field('Tổng kết', 'recap')}
          {b.actions.map((_, i) => field('Đợt ' + (i + 1), 'actions', i))}
          <label>
            Tốc độ
            <select
              value={b.speed}
              onChange={(e) =>
                change({
                  ...value,
                  base: { ...b, speed: Number(e.target.value) as BaseTiming['speed'] },
                })
              }
            >
              {[1, 1.5, 2].map((v) => (
                <option key={v} value={v}>
                  {v}×
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {p ? (
        <>
          <Estimate p={p} linked={linked} />
          <details key={p.preset} open={value.preset === 'Custom'}>
            <summary>Thời gian từng đợt và chuyển tự động</summary>
            <p>
              Xem trước {b.preview}s · Bố trí {b.placement}s · Đếm ngược {b.countdown}s · Tổng kết{' '}
              {b.recap}s
            </p>
            <p>Giao tranh thực tế · {p.actionsMs.map((x) => x / 1000).join(' / ')} giây</p>
            {(Object.keys(switches) as (keyof Auto)[]).map((k) => (
              <label key={k} className="class-check">
                <input
                  type="checkbox"
                  checked={p.auto[k]}
                  disabled={!linked && k === 'next'}
                  onChange={(e) => change({ ...value, auto: { ...p.auto, [k]: e.target.checked } })}
                />
                {switches[k]}
              </label>
            ))}
          </details>
        </>
      ) : (
        <p role="alert">Mỗi thời lượng phải từ 1 đến 180 giây nguyên.</p>
      )}
    </section>
  )
}
export function Rules24({ linked }: { linked?: boolean }) {
  return (
    <details className="rank-rules">
      <summary>Cách tính điểm và xếp hạng</summary>
      <p>
        {linked
          ? 'Cộng điểm kiến thức, phòng thủ và làm tròn một lần (1.000 × tổng HP chương thắng / 300).'
          : 'Ba lần tổng điểm kiến thức và phòng thủ, cộng 10 lần HP khi thắng chương.'}{' '}
        Tối đa 10.000 điểm. Dừng sớm vẫn được xếp hạng với điểm đã nhận.
      </p>
      <p>
        So từ cao xuống thấp theo điểm, kiến thức, phòng thủ rồi HP. Nếu còn bằng nhau, ưu tiên người đạt
        điểm trước theo giờ máy chủ, sau đó theo thứ tự mã người chơi trong phòng. Mỗi hạng chỉ có một
        người.
      </p>
    </details>
  )
}
export function Mine({ v }: { v: ClassView }) {
  if (!v.mine?.rank) return null
  return (
    <div
      className="pace-mine"
      data-standing={v.room.standing}
      data-rank={v.mine.rank}
      data-score={v.mine.provisional}
    >
      Điểm hiện tại <b>{v.mine.provisional}</b> · Hạng của bạn{' '}
      <b>
        {v.mine.rank}/{v.size}
      </b>
    </div>
  )
}
export function useMoves() {
  const ref = useRef<HTMLDivElement>(null),
    last = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    if (!ref.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const next = new Map<string, number>()
    ref.current.querySelectorAll<HTMLElement>('[data-motion]').forEach((node) => {
      const key = node.dataset.motion!,
        top = node.offsetTop,
        old = last.current.get(key)
      next.set(key, top)
      if (old !== undefined && top !== old) {
        node.getAnimations().forEach((a) => a.cancel())
        node.animate(
          [{ transform: 'translateY(' + (old - top) + 'px)' }, { transform: 'translateY(0)' }],
          { duration: 320, easing: 'ease-out' },
        )
      }
    })
    last.current = next
  })
  return ref
}
export function Podium({
  title,
  rows,
  early,
  all,
}: {
  title: string
  rows: SharedRow[]
  early: boolean
  all: () => void
}) {
  const [skip, set] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const t = setTimeout(() => set(true), 2000)
    return () => clearTimeout(t)
  }, [])
  return (
    <section className="ab-awards" data-skip={skip}>
      <div className="award-title">
        <Sprout /> AN BÌNH · {early ? 'Kết thúc sớm' : 'Đã hoàn thành'}
      </div>
      <h1>{title}</h1>
      <div className="ab-stage">
        {[2, 1, 3].map((rank) => {
          const entry = rows.find((x) => x.rank === rank)
          return (
            entry && (
              <div key={rank} className="ab-winner" data-place={rank}>
                <span className="ab-medal">
                  {rank === 1 ? <Crown /> : rank === 2 ? <Medal /> : <Star />}
                </span>
                <strong>{entry.name}</strong>
                <div className="ab-plinth">
                  <b>Top {rank}</b>
                  <span>{entry.score} điểm</span>
                </div>
              </div>
            )
          )
        })}
      </div>
      <div className="award-actions">
        {!skip && <button onClick={() => set(true)}>Bỏ qua hiệu ứng</button>}
        <button onClick={all}>Xem toàn bộ bảng xếp hạng</button>
      </div>
    </section>
  )
}
const stages: Record<string, string> = {
  BREAK: 'Nghỉ chuyển chương',
  COUNTDOWN: 'Đếm ngược',
  ACTIVE: 'Giao tranh',
  SETTLE: 'Tổng kết',
  PREVIEW: 'Xem trước',
  QUESTION: 'Hỏi đáp',
  PREPARE: 'Bố trí',
  LOBBY: 'Chờ bắt đầu',
}
export function Project24({ session, id }: { session: ClassroomSession; id: string }) {
  const [data, update] = useState<Projection24>(),
    [failed, fail] = useState(false),
    [page, go] = useState(0),
    [list, show] = useState(false)
  const privacy = 'an-binh:hidden:' + id
  const [hidden, hide] = useState(() => sessionStorage.getItem(privacy) === '1')
  const ref = useMoves()
  useEffect(() => {
    let live = true,
      pending = false,
      timer: ReturnType<typeof setTimeout>
    async function read() {
      if (pending || !live) return
      pending = true
      clearTimeout(timer)
      try {
        const view: Projection24 = await session.request('/rooms/defense', { type: 'PROJECT', id })
        if (live) {
          update((old) => (old && old.revision > view.revision ? old : view))
          fail(false)
        }
      } catch {
        if (live) {
          update(undefined)
          fail(true)
        }
      } finally {
        pending = false
        if (live) timer = setTimeout(read, 560)
      }
    }
    function clear() {
      update(undefined)
    }
    void read()
    window.addEventListener('online', read)
    window.addEventListener('pagehide', clear)
    document.addEventListener('visibilitychange', read)
    return () => {
      live = false
      clearTimeout(timer)
      window.removeEventListener('online', read)
      window.removeEventListener('pagehide', clear)
      document.removeEventListener('visibilitychange', read)
    }
  }, [session, id])
  const pages = Math.ceil((data?.rows.length ?? 0) / 10)
  return (
    <main className="class-home ab-screen" data-standing={data?.revision} data-final={data?.final}>
      <div className="ab-project-bar">
        <span>AN BÌNH / TRÌNH CHIẾU</span>
        <button
          onClick={() => {
            sessionStorage.setItem(privacy, hidden ? '0' : '1')
            hide(!hidden)
          }}
        >
          <EyeOff />
          {hidden ? 'Hiện bảng' : 'Ẩn bảng'}
        </button>
      </div>
      {hidden ? (
        <h1>An Bình</h1>
      ) : !data ? (
        <h1>{failed ? 'Đang kết nối lại · Cần quyền chủ phòng' : 'Đang đồng bộ…'}</h1>
      ) : !data.rows.length ? (
        <h1>{data.cancelled ? 'Đã hủy · Không có kết quả' : 'Đang chờ lớp bắt đầu'}</h1>
      ) : data.final && !list ? (
        <Podium
          title={data.title}
          early={data.early}
          rows={data.rows}
          all={() => {
            go(0)
            show(true)
          }}
        />
      ) : (
        <section className="ab-live">
          <header>
            <h1>{data.final ? 'Bảng xếp hạng cuối' : 'Bảng xếp hạng trực tiếp'}</h1>
            {data.final ? (
              <button onClick={() => show(false)}>Xem lại vinh danh</button>
            ) : (
              <span>
                Chương {data.chapter + 1} · {data.paused ? 'Tạm dừng' : stages[data.phase]}
              </span>
            )}
          </header>
          <div className="ab-line">
            <span>Hạng</span>
            <span>Biệt danh</span>
            <span>{data.final ? 'Điểm cuối' : 'Điểm hiện tại'}</span>
          </div>
          <div ref={ref}>
            {data.rows.slice(page * 10, page * 10 + 10).map((x) => (
              <div className="ab-line" key={x.name} data-motion={x.rank && x.name}>
                <b>{x.rank}</b>
                <strong>{x.name}</strong>
                <b>{x.score}</b>
              </div>
            ))}
          </div>
          <footer>
            <button disabled={!page} onClick={() => go(page - 1)}>
              <ChevronLeft /> Trước
            </button>{' '}
            {page + 1} / {pages}{' '}
            <button disabled={page >= pages - 1} onClick={() => go(page + 1)}>
              Tiếp <ChevronRight />
            </button>
          </footer>
        </section>
      )}
    </main>
  )
}
