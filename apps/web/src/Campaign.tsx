import { quality, texture } from '../../../packages/game-engine/src/visual'
import { useState, useEffect, useRef } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, MapPin, ArrowRight } from 'lucide-react'
import { chapters } from './chapters'
import { useIdentity, type Services } from './services'
import {
  maps,
  type Save,
  type Progress,
  type Preset,
  stars,
} from '../../../packages/game-rules/src/campaign'
import { terminal } from '../../../packages/game-rules/src/simulation'
import Playback from './Playback'
import type { RecordData } from '../../../packages/contracts/src/desk'
import Game from './Game'
import { Lesson, Breakdown } from './Education'
import './campaign.css'
type Props = { session: Services }
export function Campaign({ session }: Props) {
  const { slug } = useParams()
  const chapterIndex = ['giu-mach-truong-son', 'bao-ve-ha-noi', 'tong-tien-cong'].indexOf(slug ?? '')
  const me = useIdentity().me
  const [templates, list] = useState<RecordData[]>(),
    [choice, pick] = useState(0)
  async function library() {
    try {
      const items = (await session.request('/desk', { op: 'catalog' })).catalog
      fail('')
      list(items)
      pick(0)
    } catch {
      fail('Không lấy được danh mục. Hãy thử lại.')
    }
  }
  const [progress, assign] = useState<Progress>()
  const [error, fail] = useState(''),
    [busy, setBusy] = useState(false)
  const [preset, configure] = useState<Preset>({
    chapter: Math.max(0, chapterIndex),
    difficulty: 'standard',
    pace: 'full',
    mode: 'campaign',
  })
  const nav = useNavigate()
  const chapter = chapters[preset.chapter]
  const continuing = preset.mode === 'campaign' ? progress?.active : progress?.practice
  const locked = preset.mode === 'campaign' && preset.chapter > 0 && !progress?.stars[preset.chapter - 1]
  useEffect(() => {
    if (me)
      session
        .request('/me/campaign')
        .then(assign)
        .catch(() => fail('Không đọc được tiến độ. Hãy tải lại trang.'))
  }, [session, me])
  async function start(study?: number, template?: RecordData) {
    setBusy(true)
    try {
      const { id } = await session.request(
        '/sessions',
        template
          ? { ...preset, mode: 'practice', chapter: Number(template.chapter), template: template.id }
          : study === undefined
            ? preset
            : { ...preset, mode: 'practice', chapter: 0, study },
      )
      nav('/play/' + id)
    } catch {
      fail('Chưa thể bắt đầu. Kiểm tra kết nối và điều kiện mở chương.')
      setBusy(false)
    }
  }
  if (slug && chapterIndex < 0) return <Link to="/campaigns">Không có chương này. Xem danh mục</Link>
  return (
    <section className="catalogue">
      <Link to="/" className="back">
        <ArrowLeft size={18} />
        Trang chủ
      </Link>
      <h1>Chiến dịch 1965 – 1975</h1>
      <div className="mapcards">
        {chapters.map(({ name, years }, i) => (
          <button
            key={name}
            aria-pressed={preset.chapter === i}
            onClick={() => configure({ ...preset, chapter: i })}
          >
            <img src={texture(maps[i].terrain, 'low')} alt="" />
            <span>
              <small>
                0{i + 1} · {years}
              </small>
              <strong>{name}</strong>
              <small>{progress?.stars[i] ? '★'.repeat(progress.stars[i]) : 'Chưa hoàn thành'}</small>
            </span>
          </button>
        ))}
      </div>
      <section className="brief" key={preset.chapter}>
        <div>
          <small>LỊCH SỬ · {chapter.years}</small>
          <h2>{chapter.name}</h2>
          <p>{chapter.brief}</p>
          <a href={chapter.url} target="_blank" rel="noreferrer">
            {chapter.source} ↗
          </a>
          <p>
            <MapPin size={18} /> <b>Mục tiêu giả lập</b> · {chapter.objective}
          </p>
        </div>
        <div className="options">
          <label>
            Chế độ
            <select
              value={preset.mode}
              onChange={(e) => configure({ ...preset, mode: e.target.value as Preset['mode'] })}
            >
              <option value="campaign">Chiến dịch cá nhân</option>
              <option value="practice">Luyện tập từng chương</option>
            </select>
          </label>
          <label>
            Độ khó
            <select
              value={preset.difficulty}
              onChange={(e) =>
                configure({ ...preset, difficulty: e.target.value as Preset['difficulty'] })
              }
            >
              <option value="easy">Dễ</option>
              <option value="standard">Tiêu chuẩn</option>
              <option value="hard">Khó</option>
            </select>
          </label>
          <label>
            Thời lượng
            <select
              value={preset.pace}
              onChange={(e) => configure({ ...preset, pace: e.target.value as Preset['pace'] })}
            >
              <option value="full">Đầy đủ · 5–8 phút</option>
              <option value="short">Lớp học · khoảng 1 phút</option>
            </select>
          </label>
          {me ? (
            <>
              {continuing && (
                <Link className="cta" to={'/play/' + continuing}>
                  Mở lượt gần nhất
                </Link>
              )}
              {locked ? (
                <p>Hoàn thành chương trước hoặc chọn luyện tập.</p>
              ) : (
                <button className="cta" disabled={busy || !progress} onClick={() => start()}>
                  {continuing ? 'Tạo lượt thay thế' : 'Vào chương'}
                  <ArrowRight size={18} />
                </button>
              )}
              <button className="sub" disabled={busy} onClick={() => start(preset.chapter)}>
                Ôn kiến thức chương này
              </button>
              <button className="sub" disabled={busy} onClick={() => start(3)}>
                Ôn lịch sử Việt Nam
              </button>
              {continuing && (
                <small>
                  Lượt mới thay thế lượt đang chơi trong chế độ đã chọn. Sao đã đạt vẫn giữ nguyên.
                </small>
              )}
            </>
          ) : (
            <>
              <Link className="cta" to="/guest?next=/campaigns">
                Dùng phiên khách
              </Link>
              <Link className="sub" to="/login?next=/campaigns">
                Đăng nhập để lưu tiến độ
              </Link>
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      </section>
      {me && (
        <div className="customs">
          <button className="sub" onClick={library}>
            Chiến dịch tùy chọn
          </button>
          {templates && (
            <section className="brief">
              <div>
                <h2>{templates[choice].name}</h2>
                <img
                  src={texture(maps[Number(templates[choice].chapter)].terrain, 'low')}
                  alt="Địa hình mẫu"
                />
                <p>{templates[choice].brief}</p>
              </div>
              <div className="options">
                <label>
                  Bản đã phát hành
                  <select value={choice} onChange={(e) => pick(Number(e.target.value))}>
                    {templates.map((t, i) => (
                      <option key={String(t.id)} value={i}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                <p>
                  Mục tiêu {templates[choice].target ?? 100}% · {templates[choice].stock ?? 120} hậu cần.
                  Dùng độ khó và thời lượng đã chọn. Thay thế lượt luyện tập.
                </p>
                <button
                  className="cta"
                  disabled={busy}
                  onClick={() => start(undefined, templates[choice])}
                >
                  Chơi bản tùy chọn
                </button>
              </div>
            </section>
          )}
        </div>
      )}
    </section>
  )
}
export function SessionPage({
  session,
  roomSession,
  closed = false,
  offset = 0,
}: Props & { roomSession?: string; closed?: boolean; offset?: number }) {
  const param = useParams()
  const id = roomSession ?? param.id,
    nav = useNavigate()
  const soundChoice = useRef(false)
  const [save, got] = useState<Save>()
  const [error, fail] = useState('')
  const [reload, reset] = useState(0)
  useEffect(() => {
    let alive = true
    async function load() {
      let data: Save = await session.request('/sessions/' + id)
      if (!alive) return
      if (data.state.phase === 'RUNNING')
        data = await session.request(
          '/sessions/' + id + '/events',
          {
            revision: data.revision,
            checkpoint: true,
          },
          'restore-' + id + '-' + data.revision,
        )
      if (alive) got(data)
    }
    load().catch(() => {
      if (alive) fail('Không thể mở lượt chơi. Kiểm tra tài khoản và kết nối.')
    })
    return () => {
      alive = false
    }
  }, [id, session, reload])
  async function launch(preset: Preset) {
    try {
      const next = await session.request('/sessions', preset)
      nav('/play/' + next.id)
    } catch {
      fail('Không thể mở chương. Hãy thử lại.')
    }
  }
  if (error)
    return (
      <main>
        <div className="panel">
          <p role="alert">{error}</p>
          <button
            className="cta"
            onClick={() => {
              reset(reload + 1)
              fail('')
            }}
          >
            Thử lại
          </button>
          <Link className="textlink" to="/campaigns">
            Chọn chương
          </Link>
        </div>
      </main>
    )
  if (!save) return <main>Đang mở lượt chơi…</main>
  const { state: s, preset } = save,
    chapter = { ...chapters[preset.chapter], ...save.learning?.intro }
  if (save.roomId && !roomSession)
    return (
      <main>
        <Link className="cta" to={'/rooms/' + save.roomId}>
          Trở về phòng
        </Link>
      </main>
    )
  if (save.learning && (save.learning.current || preset.study !== undefined))
    return (
      <Lesson
        save={
          save.learning.current?.expiresAt && offset
            ? {
                ...save,
                learning: {
                  ...save.learning,
                  current: {
                    ...save.learning.current,
                    expiresAt: save.learning.current.expiresAt + offset,
                  },
                },
              }
            : save
        }
        submit={async (input) =>
          got(
            await session.request('/sessions/' + id + '/events', { revision: save.revision, ...input }),
          )
        }
      />
    )
  const ResultContainer = closed ? 'section' : 'main'
  if (terminal(s) && save.learning?.rush) {
    const score = save.learning.score!
    return (
      <ResultContainer className="debrief" aria-label="Kết quả đố nhanh">
        <section className="panel">
          <small>Đố nhanh · Điểm máy chủ xác nhận</small>
          <h1>{score.completed ? 'Hoàn thành đố nhanh' : 'Đã dừng đố nhanh'}</h1>
          {closed && <Playback id={save.id} session={session} />}
          <h2>{score.total.toLocaleString('vi-VN')} / 10.000</h2>
          <p>
            {score.correct} đúng · {score.wrong} sai · {score.missed} chưa trả lời
          </p>
          <p>Tỉ lệ đúng trên 3 câu. Xếp hạng riêng trong phòng.</p>
          {save.learning.history.map((e) => (
            <p className="released-note" key={e.id}>
              {e.id} · {e.solution} · {e.explanation}
            </p>
          ))}
        </section>
      </ResultContainer>
    )
  }
  if (terminal(s))
    return (
      <ResultContainer
        aria-label="Kết quả lượt chơi"
        data-outcome={s.phase}
        className="debrief"
        style={{
          backgroundImage:
            'linear-gradient(#101f1766,#101f17a6),url(' + texture(s.map.terrain, quality()) + ')',
        }}
      >
        <div className="panel">
          <small>
            {chapter.years} ·{' '}
            {save.roomId ? 'Thi đấu' : preset.mode === 'practice' ? 'Luyện tập' : 'Chiến dịch cá nhân'}
          </small>
          <h1>
            {s.phase === 'WON'
              ? s.waves
                ? 'Hoàn thành thử thách bền bỉ'
                : !save.roomId && preset.chapter === 2 && preset.mode === 'campaign'
                  ? 'Hoàn thành chiến dịch'
                  : 'Hoàn thành chương'
              : 'Chưa hoàn thành'}
          </h1>
          <h2>
            {chapter.name} {'★'.repeat(stars(s))}
          </h2>
          <p>
            <b>
              {s.waves
                ? 'Chặng đã giữ · ' + s.round + '/' + s.waves
                : ['Chuyến hàng', 'Lượt bảo vệ công trình', 'Mốc đã qua'][preset.chapter] +
                  ' · ' +
                  s.delivered +
                  '/' +
                  s.config.goal}
            </b>
          </p>
          <p>
            {s.notice} Đã qua {s.round}/{s.waves ?? 6} chặng trong {s.tick / 10} giây. Độ bền {s.hp}/
            {s.config.hp}, còn {s.lives} lượt cứu và {s.supplies} hậu cần.
          </p>
          <p>
            {s.hp >= 70 ? '✓' : '○'} Độ bền từ 70 · {s.lives === s.config.rescues ? '✓' : '○'} Không dùng
            cứu nguy
          </p>
          {(!save.roomId || closed) && <Playback id={save.id} session={session} />}
          {save.learning?.score && <Breakdown value={save.learning.score} ranked={!!save.roomId} />}
          {save.roomId &&
            save.learning?.history.map((e) => (
              <p className="released-note" key={e.id}>
                {e.id} · {e.solution} · {e.explanation}
              </p>
            ))}
          <p>{chapter.brief}</p>
          <a href={chapter.url} rel="noreferrer" target="_blank">
            {chapter.source} ↗
          </a>
          {!save.roomId && (
            <>
              {!preset.template && s.phase === 'WON' && preset.chapter < 2 && (
                <button
                  className="cta"
                  onClick={() => launch({ ...preset, chapter: preset.chapter + 1 })}
                >
                  Chương tiếp theo
                </button>
              )}
              <button className="textlink" onClick={() => launch(preset)}>
                Chơi lại chương
              </button>
            </>
          )}
          <Link className="textlink" to="/campaigns">
            Chọn chương
          </Link>
        </div>
      </ResultContainer>
    )
  return (
    <Game
      remote={{
        soundChoice,
        save,
        submit: async (input) =>
          session.request('/sessions/' + id + '/events', { revision: save.revision, ...input }),
        update: got,
        recover: () => {
          got(undefined)
          reset(reload + 1)
        },
      }}
    />
  )
}
