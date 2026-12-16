import { useEffect, useState, useRef } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, Hourglass } from 'lucide-react'
import sources from '../../../content/history/sources.json'
import {
  cardInfo,
  type Question,
  type Card,
  type QuizResult,
  type Summary,
} from '../../../packages/game-rules/src/education'
import type { Save } from '../../../packages/game-rules/src/campaign'
import './education.css'
const titles = {
  single: 'Chọn một đáp án',
  multiple: 'Chọn tất cả đáp án đúng',
  boolean: 'Đúng hay sai',
  timeline: 'Chọn lần lượt từ sớm đến muộn',
  match: 'Ghép từng cặp, không lặp đáp án',
  fill: 'Điền vào chỗ trống',
  image: 'Đọc tranh minh họa',
  map: 'Nhận diện trên lược đồ',
  scenario: 'Xử lý tình huống',
  short: 'Trả lời ngắn',
}
const locations: Record<string, [number, number]> = {
  'Hà Nội': [101, 31],
  'Hải Phòng': [143, 57],
  Huế: [135, 94],
  'Đà Nẵng': [158, 116],
  'Sài Gòn': [134, 189],
  'Cà Mau': [99, 215],
}
function MapFigure({ q }: { q: Question }) {
  return (
    <svg
      viewBox="0 0 325 240"
      role="img"
      aria-label={
        q.publicAccessibilityText +
        Object.entries(locations)
          .filter(([k]) => q.options.some((o) => o.label === k))
          .map(([k]) => k)
          .join(', ')
      }
      className="lessonmap"
    >
      <rect width="325" height="240" rx="6" fill="#ceded1" />
      <path
        d="M28 23L48 9 76 19 95 8 121 17 138 13 154 40 147 56 120 64Q125 86 157 104Q184 136 180 168L169 190 148 198 124 220 95 228 90 207 119 182 146 170Q166 136 129 98L99 60 65 58 58 47Z"
        fill="#778653"
        stroke="#365548"
        strokeWidth="2"
      />
      <path d="M25 78v46m-6-36 6-13 6 13" stroke="#224030" strokeWidth="2" fill="none" />
      <text x="12" y="66">
        Bắc
      </text>
      {q.options.map((o) => {
        const [x, y] = locations[o.label]
        return (
          <g key={o.id}>
            <circle cx={x} cy={y} r="6" fill="#8e2520" stroke="white" />
            <path d={'M' + (x + 6) + ' ' + y + 'H214'} stroke="#214833" />
            <text x={220} y={y + 5}>
              {o.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
const art = {
  LOGISTICS: 'M17 33L48 19 79 33 48 47ZM17 33V62L48 80 79 62V33M48 47V80M31 27L64 40V67',
  SHIELD: 'M48 15Q60 26 76 26V50Q71 70 48 82Q25 70 20 50V26Q35 26 48 15ZM34 46L45 57 64 37',
  SPIRIT: 'M48 16L57 37 81 40 63 56 67 79 48 66 28 79 33 56 15 40 38 37Z',
  RESTORE: 'M38 18H58V38H78V58H58V78H38V58H18V38H38Z',
  COORDINATE: 'M23 75L42 23 78 18 61 68 23 75ZM23 75L78 18M42 23L61 68',
  BASE: 'M19 63Q19 39 48 39Q77 39 77 63ZM12 64H84M48 39V16M30 34L20 23M66 34L76 23',
}
function CardButton({ card, pick, label }: { card: Card; pick: () => void; label?: string }) {
  return (
    <button type="button" data-card={card} className="resolution" onClick={pick}>
      <svg
        aria-hidden="true"
        viewBox="0 0 96 96"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinejoin="round"
      >
        <circle cx="48" cy="48" r="44" opacity=".6" />
        <path d={art[card]} />
      </svg>
      <b>{label ?? cardInfo[card][0]}</b>
      <span>{cardInfo[card][1]}</span>
    </button>
  )
}
type Props = {
  q: Question
  result?: QuizResult
  rush?: boolean
  study?: boolean
  error?: string
  busy?: boolean
  onSend: (v: object) => void
  num: number
}
export function Conference({ q, result, study, rush, error, busy, onSend, num }: Props) {
  const { attemptId, options, type } = q
  const [values, choose] = useState<string[]>([]),
    [text, write] = useState(''),
    [seconds, show] = useState<number | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    title.current?.focus()
  }, [result, attemptId])
  useEffect(() => {
    if (!q.expiresAt || result) return
    const end = q.expiresAt
    const refresh = () => show(Math.max(0, Math.ceil((end - Date.now()) / 1000)))
    refresh()
    const timer = setInterval(refresh, 500)
    return () => clearInterval(timer)
  }, [q.expiresAt, result])
  const send = (response: string | string[] | null) => onSend({ submit: { attemptId, response } })
  const written = type === 'short' || type === 'fill',
    match = type === 'match',
    timeline = type === 'timeline',
    multi = type === 'multiple' || timeline
  const valid = written
    ? !!text.trim()
    : match || timeline
      ? values.filter(Boolean).length === options.length && new Set(values).size === options.length
      : values.length > 0
  return (
    <main className="lesson" data-question={type}>
      <section className="panel">
        <div className="lessonhead">
          <span>
            <BookOpen size={18} /> {rush ? 'Đố nhanh' : study ? 'Ôn tập' : 'Hội nghị'} · {num}
            {rush ? ' / 3' : ''}
          </span>
          {!result && seconds !== null && (
            <span role="timer">
              <Hourglass size={16} />
              {seconds}s
            </span>
          )}
        </div>
        <h1 ref={title} tabIndex={-1}>
          {result
            ? result.outcome === 'correct'
              ? 'Chính xác'
              : result.outcome === 'missed'
                ? 'Chưa trả lời'
                : 'Cùng xem lại'
            : q.prompt}
        </h1>
        <fieldset disabled={busy}>
          {result ? (
            <div className="feedback">
              <p>{q.prompt}</p>
              <strong>{result.solution}</strong>
              <p>{result.explanation}</p>
              {sources
                .filter((x) => q.sourceRefs.includes(x.sourceId))
                .map((x) => (
                  <a className="citation" target="_blank" rel="noreferrer" key={x.sourceId} href={x.url}>
                    {x.sourceId} · {x.title} ↗
                  </a>
                ))}
              {study ? (
                <button className="cta" onClick={() => onSend({ next: attemptId })}>
                  Tiếp theo
                </button>
              ) : (
                <>
                  <h2>Chọn một thẻ hỗ trợ</h2>
                  <p>
                    {result.outcome === 'correct' ? 'Đã cộng tối đa 10 hậu cần. ' : 'Không trừ độ bền. '}
                    Hiệu ứng trong trò chơi là giả lập.
                  </p>
                  <div className="cardgrid">
                    {result.cards.map((card) => (
                      <CardButton
                        key={card}
                        card={card}
                        label={result.labels?.[card]}
                        pick={() => onSend({ select: { attemptId, card } })}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (valid) send(written ? text : values)
              }}
            >
              {type === 'image' && <img src={q.assetRefs[0]} alt={q.publicAccessibilityText} />}
              {type === 'map' && (
                <figure>
                  <MapFigure q={q} />
                  <figcaption>Lược đồ minh họa · Không theo tỷ lệ</figcaption>
                </figure>
              )}
              <b>{titles[type]}</b>
              {written ? (
                <label>
                  Câu trả lời
                  <input value={text} maxLength={160} onChange={(e) => write(e.target.value)} />
                </label>
              ) : match ? (
                q.stems.map((name, i) => (
                  <label key={name}>
                    {name}
                    <select
                      value={values[i] || ''}
                      onChange={(e) => {
                        const v = [...values]
                        v[i] = e.target.value
                        choose(v)
                      }}
                    >
                      <option value="">Chọn cặp phù hợp</option>
                      {options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))
              ) : (
                options.map((o, i) => {
                  const active = values.includes(o.id)
                  return (
                    <button
                      key={o.id}
                      type="button"
                      className="choice"
                      aria-pressed={active}
                      onClick={() =>
                        choose(
                          multi
                            ? active
                              ? values.filter((id) => id !== o.id)
                              : [...values, o.id]
                            : [o.id],
                        )
                      }
                    >
                      <span>
                        {timeline
                          ? active
                            ? values.indexOf(o.id) + 1
                            : '–'
                          : String.fromCharCode(65 + i)}
                      </span>
                      {o.label}
                    </button>
                  )
                })
              )}
              {seconds === 0 ? (
                <p role="alert">Hết thời gian. {rush ? 'Hãy chuyển câu.' : 'Hãy xem giải thích.'}</p>
              ) : (
                <button className="cta" disabled={!valid}>
                  Gửi câu trả lời
                </button>
              )}
              <button className="textlink" type="button" onClick={() => send(null)}>
                {seconds === 0 ? (rush ? 'Chuyển câu' : 'Xem giải thích') : 'Bỏ qua câu này'}
              </button>
            </form>
          )}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <footer>
          <span>Nguồn {q.sourceRefs.join(' · ')} · Bản học thử</span>
          <Link to="/campaigns">Về chiến dịch</Link>
        </footer>
      </section>
    </main>
  )
}
export function Lesson({ save, submit }: { save: Save; submit: (input: object) => Promise<void> }) {
  const [error, fail] = useState(''),
    [busy, block] = useState(false)
  const { current: q, history } = save.learning!
  const last = history.at(-1),
    result = last && last.attemptId === q?.attemptId ? last : undefined
  if (!q)
    return (
      <main className="lesson">
        <section className="panel">
          <h1>Đã ôn xong</h1>
          <p>
            Đúng {history.filter((v) => v.outcome === 'correct').length}/{history.length} câu · Không xếp
            hạng
          </p>
          <Link className="cta" to="/campaigns">
            Về chiến dịch
          </Link>
        </section>
      </main>
    )
  return (
    <Conference
      key={q.attemptId}
      rush={save.learning?.rush}
      study={save.preset.study !== undefined}
      q={q}
      result={result}
      num={history.length + Number(!result)}
      busy={busy}
      error={error}
      onSend={async (v) => {
        block(true)
        fail('')
        try {
          await submit(v)
        } catch {
          fail('Chưa đồng bộ. Tải lại trang để kiểm tra lượt đã lưu.')
        } finally {
          block(false)
        }
      }}
    />
  )
}
export function Breakdown({ value: s, ranked = false }: { value: Summary; ranked?: boolean }) {
  return (
    <section className="breakdown">
      <h2>{s.total.toLocaleString('vi-VN')} / 10.000</h2>
      <p>
        Máy chủ xác nhận · {ranked ? 'Xếp hạng phòng' : 'Không xếp hạng'} ·{' '}
        {ranked
          ? 'Thi đấu'
          : s.chapters.length === 1 && s.missed + s.wrong + s.correct === 3
            ? 'Luyện tập'
            : 'Toàn chiến dịch'}
      </p>
      {(['K', 'M', 'R', 'T', 'A'] as const).map((key, i) => (
        <div key={key}>
          <span>{['Kiến thức', 'Nhiệm vụ', 'Quản lý hậu cần', 'Thời gian', 'Mục tiêu phụ'][i]}</span>
          <meter min={0} max={100} value={s[key]} aria-label={key} />
          <b>{s[key]}%</b>
        </div>
      ))}
      <p>
        {s.correct} đúng · {s.wrong} sai · {s.missed} chưa trả lời
      </p>
      <strong>{s.achievements.join(' · ')}</strong>
    </section>
  )
}
