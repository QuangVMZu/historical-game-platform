import { quality } from '../../../packages/game-engine/src/visual'
import { reduced } from './Preferences'
import { useState, useRef, useEffect, useMemo } from 'react'
import { playback, type Tape } from '../../../packages/game-rules/src/playback'
import type { View } from '../../../packages/game-engine/src/board'
import { useIdentity, type Services } from './services'
function Viewer({ tape, close }: { tape: Tape; close: () => void }) {
  const path = useMemo(() => playback(tape), [tape])
  const [tick, seek] = useState(0),
    [active, play] = useState(false),
    [speed, pace] = useState(1),
    [failed, error] = useState(false)
  const { state: s, index } = path.seek(tick)
  const reduce =
    useIdentity().me?.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const surface = useRef<HTMLDivElement>(null)
  const view = useRef<View>({ state: s, selected: 0, zoom: 1, reduce: true })
  view.current = {
    state: s,
    selected: 0,
    zoom: 1,
    reduce: !active || reduce || reduced(),
    quality: quality(),
  }
  useEffect(() => {
    if (tape.rush) return
    let open = true,
      dispose: (() => void) | undefined
    import('../../../packages/game-engine/src')
      .then(({ mount }) => {
        if (open)
          dispose = mount(
            surface.current!,
            () => view.current,
            () => {},
          )
      })
      .catch(() => error(true))
    return () => {
      open = false
      dispose?.()
    }
  }, [tape])
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => seek((x) => Math.min(path.duration, x + speed)), 100)
    return () => clearInterval(timer)
  }, [active, speed, path.duration])
  useEffect(() => {
    if (tick >= path.duration) play(false)
  }, [tick, path.duration])
  const finished = tick === path.duration
  return (
    <section className="recording" aria-label="Xem lại lượt chơi">
      <h2>Bản ghi · {tape.version}</h2>
      {tape.rush ? (
        <ol>
          {tape.events.slice(0, index).map((e, i) => (
            <li key={i}>
              Mốc {i + 1} ·{' '}
              {e.outcome === 'correct' ? 'Đúng' : e.outcome === 'wrong' ? 'Chưa đúng' : 'Bỏ qua'}
            </li>
          ))}
        </ol>
      ) : (
        <div ref={surface} className="record-map" />
      )}
      {failed && <p role="alert">Chưa mở được bản đồ. Hãy đóng và mở lại bản ghi.</p>}
      <p>
        {index}/{tape.events.length} lệnh · {s.tick / 10} giây ·{' '}
        {tape.rush
          ? 'Câu ' + s.round
          : 'Độ bền ' + s.hp + ' · Hậu cần ' + s.supplies + ' · Chặng ' + s.round}
      </p>
      <input
        type="range"
        aria-label="Tua bản ghi"
        value={tick}
        min="0"
        max={path.duration}
        onChange={(e) => {
          play(false)
          seek(Number(e.target.value))
        }}
      />
      <div>
        <button
          onClick={() => {
            if (finished) seek(0)
            play(!active)
          }}
        >
          {active ? 'Dừng phát' : finished ? 'Phát lại' : 'Phát'}
        </button>
        <button
          onClick={() => {
            play(false)
            seek(path.duration)
          }}
        >
          Đến cuối
        </button>
        <select aria-label="Tốc độ phát" value={speed} onChange={(e) => pace(Number(e.target.value))}>
          {[1, 2, 4, 8].map((v) => (
            <option key={v} value={v}>
              {v}×
            </option>
          ))}
        </select>
        <button onClick={close}>Đóng bản ghi</button>
      </div>
      {finished && <strong>Kết quả đã đối chiếu · {tape.score.total} điểm</strong>}
    </section>
  )
}
export default function Playback({ id, session }: { id: string; session: Services }) {
  const [tape, set] = useState<Tape>(),
    [busy, loading] = useState(false),
    [error, fail] = useState(false)
  async function open() {
    loading(true)
    fail(false)
    try {
      const r: Tape = await session.request('/sessions/' + id + '/replay')
      if (r.rules !== '1') throw Error()
      set(r)
    } catch {
      fail(true)
    } finally {
      loading(false)
    }
  }
  return tape ? (
    <Viewer tape={tape} close={() => set(undefined)} />
  ) : (
    <>
      <button className="textlink" onClick={open} disabled={busy}>
        {busy ? 'Đang kiểm tra…' : 'Xem bản ghi'}
      </button>
      {error && (
        <p role="alert">
          Không mở được bản ghi. Kiểm tra kết nối và quyền xem. Bản thiếu sự kiện hoặc dùng phiên bản
          luật cũ không được hỗ trợ.
        </p>
      )}
    </>
  )
}
