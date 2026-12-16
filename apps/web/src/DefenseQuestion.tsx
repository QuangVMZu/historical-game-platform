import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  AlarmClock,
  ArrowRight,
  BookOpen,
  Check,
  CircleCheck,
  CircleX,
  Flag,
  RotateCcw,
  SkipForward,
} from 'lucide-react'
import {
  tierLabels,
  type DefensePrompt,
  type Feedback,
} from '../../../packages/contracts/src/defense-content'
import './DefenseQuestion.css'

export type DefenseQuestionProps = {
  question: DefensePrompt
  campaign: number
  wave: number
  feedback?: Partial<Feedback> & {
    correct: boolean
    points: number
    credits: number
    skipped?: boolean
    expired?: boolean
  }
  busy: boolean
  error: string
  onAnswer: (option: string | string[] | null) => void
  onNext?: () => void
  /** Seconds left on the shared room clock. Omit for self-paced solo. */
  standing?: React.ReactNode
  remaining?: number
  onPause?: () => void
  onSync?: () => void
  tutorial?: boolean
  attempt?: string
  onDismissPreview?: () => void
}
export default function DefenseQuestion(props: DefenseQuestionProps) {
  return createPortal(<Slot key={props.question.id} {...props} />, document.body)
}

function Slot({
  question: q,
  campaign,
  wave,
  feedback,
  busy,
  error,
  onAnswer,
  onNext,
  standing,
  remaining,
  onPause,
  onDismissPreview,
  tutorial,
  attempt,
  onSync,
}: DefenseQuestionProps) {
  const root = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const result = useRef<HTMLDivElement>(null)
  const submitLock = useRef(false)
  const field = useId()
  const required = q.required ?? 1
  const multi = required > 1
  const cache = 'an-binh:choice:' + (attempt ? attempt + ':' : '') + q.id
  const [selection, select] = useState<string[]>(() => {
    if (
      import.meta.env.ONLINE ||
      feedback ||
      onDismissPreview ||
      (remaining !== undefined && remaining <= 0)
    )
      return []
    try {
      const stored: unknown = JSON.parse(sessionStorage.getItem(cache) ?? '[]')
      if (
        Array.isArray(stored) &&
        stored.length <= required &&
        new Set(stored).size === stored.length &&
        stored.every((id) => q.options.some((option) => option.id === id))
      )
        return stored
    } catch {
      /* Bộ nhớ riêng có thể bị chặn. */
    }
    return []
  })
  const full = selection.length === required
  const [askSkip, confirmSkip] = useState(false)
  const [imageError, setImageError] = useState(false)
  const timeout = remaining !== undefined && remaining <= 0
  const locked = busy || !!feedback || timeout
  const correct = feedback?.correct
  const reward = [80, 120, 200][q.tier]

  useLayoutEffect(() => {
    const el = root.current!
    const previous = document.activeElement
    el.showModal()
    title.current!.focus()
    return () => {
      el.close()
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true })
    }
  }, [])

  useLayoutEffect(() => {
    if (!busy) submitLock.current = false
    if (feedback) result.current?.focus()
  }, [busy, !!feedback, error])

  useLayoutEffect(() => {
    if (import.meta.env.ONLINE || onDismissPreview) return
    try {
      if (timeout || feedback || !selection.length) sessionStorage.removeItem(cache)
      else sessionStorage.setItem(cache, JSON.stringify(selection))
    } catch {
      /* Giữ thao tác trong bộ nhớ của cửa sổ. */
    }
  }, [cache, selection, timeout, feedback, onDismissPreview])
  function choose(id: string) {
    if (locked || askSkip) return
    select((prev) =>
      !multi
        ? [id]
        : prev.includes(id)
          ? prev.filter((x) => x !== id)
          : prev.length < required
            ? [...prev, id]
            : prev,
    )
  }
  function send(choice: string[] | null) {
    if (locked || submitLock.current || (choice && !full)) return
    submitLock.current = true
    onAnswer(!choice || multi ? choice : choice[0])
  }
  function handleKey(e: KeyboardEvent<HTMLDialogElement>) {
    if (e.key === 'Enter' && e.repeat) e.preventDefault()
    if (locked || e.altKey || e.ctrlKey || e.metaKey || e.repeat || askSkip) return
    const k = e.key.toUpperCase()
    const idx = k.length === 1 ? 'ABCD1234'.indexOf(k) % 4 : -1
    if (idx >= 0) {
      e.preventDefault()
      choose(q.options[idx].id)
      root.current!.querySelectorAll('input')[idx].focus()
    }
    if (k === 'ENTER' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault()
      send(selection)
    }
  }
  return (
    <dialog
      className="dv-question"
      ref={root}
      aria-labelledby={field}
      aria-modal="true"
      onKeyDown={handleKey}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (askSkip) confirmSkip(false)
        else if (onDismissPreview) onDismissPreview()
        else if (!busy) onPause?.()
      }}
    >
      <header>
        <Flag size={20} aria-hidden />
        <span>
          {tutorial
            ? 'Hướng dẫn · Đợt 1/1'
            : (q.required ? 'Chương ' : 'Chiến dịch ') +
              (campaign + 1) +
              '/3 · Đợt ' +
              (wave + 1) +
              '/5'}{' '}
          · Câu {q.tier + 1}/3
        </span>
        {remaining !== undefined && (
          <strong role="timer" className={remaining <= 5 ? 'urgent' : ''}>
            <AlarmClock size={18} aria-hidden /> {Math.max(0, Math.ceil(remaining))} s
          </strong>
        )}
      </header>
      <section className="dv-question-body">
        {standing}
        <div className="dv-prize">
          <b>{tierLabels[q.tier]}</b> +{reward} điểm · +{reward / 4} quân phí
        </div>
        <h2 id={field} tabIndex={-1} ref={title}>
          {q.prompt}
        </h2>
        {q.image &&
          (imageError ? (
            <p role="alert">
              Không tải được ảnh. {q.alt}{' '}
              <button type="button" onClick={() => setImageError(false)}>
                Thử lại ảnh
              </button>
            </p>
          ) : (
            <img
              src={q.image}
              alt={q.alt}
              onError={() => setImageError(true)}
              onLoad={() => result.current?.scrollIntoView?.({ block: 'nearest' })}
            />
          ))}
        <div
          role={multi ? 'group' : 'radiogroup'}
          aria-describedby={multi && !locked ? field + '-count' : undefined}
          aria-labelledby={field}
          className={q.options.some((o) => o.text.length > 46) ? 'dv-choices stack' : 'dv-choices'}
        >
          {q.options.map((o, index) => {
            const chosen = selection.includes(o.id)
            const answer = feedback?.answers?.includes(o.text) ?? feedback?.answer === o.text
            return (
              <label key={o.id} data-picked={chosen} data-key={answer}>
                <input
                  type={multi ? 'checkbox' : 'radio'}
                  name={field}
                  disabled={locked || askSkip}
                  value={o.id}
                  checked={chosen}
                  onChange={() => choose(o.id)}
                />
                <b>{'ABCD'[index]}</b>
                <span>{o.text}</span>
                {answer ? (
                  <CircleCheck aria-label="Đáp án đúng" />
                ) : chosen ? (
                  <Check aria-label="Đã chọn" />
                ) : null}
              </label>
            )
          })}
        </div>
        <div aria-live="polite" aria-atomic="true">
          {feedback && (
            <div tabIndex={-1} className="dv-answer" ref={result} data-ok={!!correct}>
              <strong>
                {correct ? <CircleCheck aria-hidden /> : <CircleX aria-hidden />}
                {correct
                  ? 'Chính xác'
                  : feedback.expired
                    ? 'Hết giờ'
                    : feedback.skipped || askSkip
                      ? 'Đã bỏ qua'
                      : 'Chưa đúng'}
                {' · +'}
                {feedback.points} điểm · +{feedback.credits} quân phí
              </strong>
              {feedback.answer ? (
                <>
                  <p>
                    <b>Đáp án đúng</b> · {feedback.answer}
                  </p>
                  <p>{feedback.explanation}</p>
                  <small>
                    <BookOpen aria-hidden size={16} /> {feedback.source}
                  </small>
                </>
              ) : (
                <p>Đã ghi nhận. Xem lời giải sau khi phòng kết thúc.</p>
              )}
            </div>
          )}
        </div>
      </section>
      <footer>
        {multi && !locked && !askSkip && (
          <span role="status" className="dv-count" id={field + '-count'}>
            {!/chọn\s+\d\s+đáp án/iu.test(q.prompt) && <>Chọn {required} đáp án · </>}
            Đã chọn {selection.length}/{required}
            {full ? ' · Bỏ chọn để đổi đáp án.' : ''}
          </span>
        )}
        {error && (
          <p role="alert">
            {error}{' '}
            {onSync && (
              <button type="button" disabled={busy} onClick={onSync}>
                Đồng bộ lại
              </button>
            )}
          </p>
        )}
        {onDismissPreview && (
          <button type="button" onClick={onDismissPreview}>
            Đóng xem trước
          </button>
        )}
        {feedback ? (
          onNext ? (
            <button type="button" className="primary" disabled={busy} onClick={onNext}>
              {q.tier === 2 ? 'Bố trí lực lượng' : 'Câu tiếp theo'} <ArrowRight />
            </button>
          ) : (
            <span role="status">{onDismissPreview ? 'Kết quả xem trước' : 'Chờ cả lớp…'}</span>
          )
        ) : busy ? (
          <span role="status">Đang gửi lựa chọn…</span>
        ) : timeout ? (
          <span role="status">Hết giờ · Đang đồng bộ…</span>
        ) : askSkip ? (
          <>
            <span>Nhận 0 điểm và 0 quân phí?</span>
            <button type="button" onClick={() => confirmSkip(false)}>
              Quay lại
            </button>
            <button type="button" className="primary" onClick={() => send(null)}>
              Xác nhận bỏ qua
            </button>
          </>
        ) : (
          <>
            {onPause && (
              <button type="button" onClick={onPause}>
                Tạm dừng
              </button>
            )}
            <button type="button" onClick={() => confirmSkip(true)}>
              <SkipForward size={18} />
              Bỏ qua
            </button>
            <button type="button" className="primary" onClick={() => send(selection)} disabled={!full}>
              {error ? (
                <>
                  <RotateCcw size={18} />
                  Gửi lại
                </>
              ) : (
                <>
                  Xác nhận <Check size={20} />
                </>
              )}
            </button>
          </>
        )}
      </footer>
    </dialog>
  )
}
