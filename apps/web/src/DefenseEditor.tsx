import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRightLeft,
  BookOpen,
  Check,
  ChevronRight,
  Download,
  Eye,
  Plus,
  Save,
  Upload,
  X,
} from 'lucide-react'
import {
  anBinhVersion,
  isAnBinh,
  defenseDemoVersion,
  defenseImages,
  demoTitle,
  tierLabels,
  type DefenseItem,
  type DefensePool,
  type DefenseVersion,
} from '../../../packages/contracts/src/defense-content'
import {
  cell,
  coordinates,
  defenseCsv,
  defenseJson,
  draftLabels,
  inspectDefense,
  sameItem,
  normalizeKey,
  poolLabels,
  privateReferences,
  type DefenseDraft,
  type DeskResult,
} from '../../../packages/contracts/src/defense-content-editor'
import { useIdentity, type Services } from './services'
import DefenseQuestion from './DefenseQuestion'
import { lessons } from './course'
import { QuestionList, QuestionDiff, slots } from './DefenseQuestionList'
import './DefenseEditor.css'

const campaigns = ['Giữ mạch Trường Sơn', 'Bảo vệ Hà Nội', 'Tổng tiến công']
const images = ['Rừng', 'Trường Sơn', 'Phố', 'Cánh đồng']
const keyText = 'ABCD'
function previewFields(i: DefenseItem) {
  const { id, prompt, tier, image, alt } = i
  return {
    id,
    prompt,
    tier,
    image,
    alt,
    required: i.correctIndices?.length,
    options: i.options.map((text, n) => ({ id: keyText[n], text })),
  }
}
function Preview({ item, close }: { item: DefenseItem; close: () => void }) {
  const [answer, set] = useState<string | string[] | null>()
  const indices = item.correctIndices ?? [item.correct]
  const selected = Array.isArray(answer) ? answer : [answer]
  const correct =
    indices.length === selected.length && indices.every((n) => selected.includes(keyText[n]))
  const answers = indices.map((n) => item.options[n])
  const points = correct ? [80, 120, 200][item.tier] : 0
  const feedback =
    answer === undefined
      ? undefined
      : {
          correct,
          answer: answers.join(' · '),
          answers,
          explanation: item.explanation,
          source: item.source,
          points,
          credits: points / 4,
          skipped: answer === null,
        }
  return (
    <DefenseQuestion
      question={previewFields(item)}
      campaign={item.campaign}
      wave={item.wave}
      busy={false}
      error=""
      onAnswer={set}
      feedback={feedback}
      onDismissPreview={close}
    />
  )
}

function Form({
  item,
  readonly,
  close,
  save,
  remove,
  items,
}: {
  item: DefenseItem
  items: DefenseItem[]
  readonly: boolean
  close: () => void
  save: (i: DefenseItem) => void
  remove?: () => void
}) {
  const dlg = useRef<HTMLDialogElement>(null)
  const [edit, set] = useState(item)
  const [preview, show] = useState(false)
  const [errors, invalid] = useState<string[]>([])
  const shared = !!item.profile
  const multi = edit.typeLabel === 'Chọn nhiều'
  const keys = edit.correctIndices ?? [edit.correct]
  const validCount = !shared || (multi ? [2, 3].includes(keys.length) : keys.length === 1)
  const available = shared ? slots(items.filter((i) => i !== item)).filter((s) => !s.row) : []
  const patch = (change: Partial<DefenseItem>) => set({ ...edit, ...change })
  const chooseKey = (n: number) => {
    if (!shared) return patch({ correct: n })
    const next = !multi ? [n] : keys.includes(n) ? keys.filter((k) => n !== k) : [...keys, n].sort()
    patch({ correct: next[0] ?? 0, correctIndices: next })
  }
  const cancel = () => {
    if (edit === item || confirm('Đóng và bỏ các sửa đổi trong ô này?')) close()
  }
  useEffect(() => {
    const el = dlg.current!
    el.showModal()
    return () => el.close()
  }, [])
  function update(e: FormEvent) {
    e.preventDefault()
    const check = inspectDefense([edit])
    invalid(check.errors)
    if (!check.errors.length) save(check.items[0])
  }
  return (
    <dialog
      ref={dlg}
      className="de-modal"
      aria-label="Nội dung ô"
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
    >
      <form onSubmit={update}>
        <div className="de-bar">
          <h2>{cell(edit)}</h2>
          <button type="button" aria-label="Đóng" onClick={cancel}>
            <X />
          </button>
        </div>
        <fieldset disabled={readonly}>
          {shared && (
            <>
              <strong>
                {item.stt ? 'STT ' + item.stt : 'Câu biên tập'} · {item.id} · r{item.revision}
              </strong>
              <div className="de-pair">
                <label>
                  Vị trí trong lưới
                  <select
                    value={cell(edit)}
                    onChange={(e) => {
                      const { campaign, wave, tier } = available.find((s) => s.label === e.target.value)!
                      patch({ campaign, wave, tier, gameDifficulty: tierLabels[tier] })
                    }}
                  >
                    {available.map((s) => (
                      <option key={s.label}>{s.label}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Loại câu hỏi
                  <select
                    value={edit.typeLabel}
                    onChange={(e) =>
                      patch({
                        typeLabel: e.target.value as DefenseItem['typeLabel'],
                        correctIndices: [edit.correct],
                      })
                    }
                  >
                    <option>Đơn chọn</option>
                    <option>Chọn nhiều</option>
                  </select>
                </label>
                <label>
                  Mục và luận điểm
                  <input
                    value={edit.topic}
                    required
                    maxLength={250}
                    onChange={(e) => patch({ topic: e.target.value })}
                  />
                </label>
                <label>
                  Mức độ gốc
                  <input
                    value={edit.originalCognitiveLevel}
                    required
                    maxLength={120}
                    onChange={(e) => patch({ originalCognitiveLevel: e.target.value })}
                  />
                </label>
              </div>
            </>
          )}
          <label>
            Câu hỏi
            <textarea
              required
              autoFocus={!readonly}
              value={edit.prompt}
              maxLength={500}
              onChange={(e) => patch({ prompt: e.target.value })}
            />
          </label>
          <p>
            {multi
              ? 'Đánh dấu 2 hoặc 3 lựa chọn đúng · Đã chọn ' + keys.length
              : 'Đánh dấu một lựa chọn đúng'}
          </p>
          {edit.options.map((o, n) => (
            <div className="de-answer" key={n}>
              <label>
                <input
                  type={multi ? 'checkbox' : 'radio'}
                  name="key"
                  checked={keys.includes(n)}
                  disabled={multi && keys.length >= 3 && !keys.includes(n)}
                  onChange={() => chooseKey(n)}
                />
                {keyText[n]}
              </label>
              {shared ? (
                <textarea
                  aria-label={'Lựa chọn ' + keyText[n]}
                  required
                  maxLength={160}
                  value={o}
                  onChange={(e) =>
                    patch({ options: edit.options.map((v, i) => (i === n ? e.target.value : v)) })
                  }
                />
              ) : (
                <input
                  type="text"
                  aria-label={'Lựa chọn ' + keyText[n]}
                  required
                  maxLength={160}
                  value={o}
                  onChange={(e) =>
                    patch({
                      options: edit.options.map((value, i) => (i === n ? e.target.value : value)),
                    })
                  }
                />
              )}
            </div>
          ))}
          <label>
            Lời giải
            <textarea
              required
              maxLength={700}
              value={edit.explanation}
              onChange={(e) => patch({ explanation: e.target.value })}
            />
          </label>
          {shared && (
            <label>
              Tài liệu đối chiếu
              <select
                value={edit.sourceRef}
                onChange={(e) => patch({ sourceRef: e.target.value as DefenseItem['sourceRef'] })}
              >
                {Object.entries(privateReferences).map(([ref, title]) => (
                  <option key={ref} value={ref}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {shared ? 'Nguồn đối chiếu · trang hoặc đoạn' : 'Nguồn · kết thúc bằng địa chỉ HTTPS'}
            <textarea
              required
              maxLength={400}
              value={edit.source}
              onChange={(e) => patch({ source: e.target.value })}
            />
          </label>
          <label>
            Ảnh minh họa có sẵn
            <select
              value={edit.image ?? ''}
              onChange={(e) =>
                patch({ image: e.target.value || undefined, alt: e.target.value ? edit.alt : undefined })
              }
            >
              <option value="">Không dùng ảnh</option>
              {defenseImages.map((path, n) => (
                <option key={path} value={path}>
                  {images[n]}
                </option>
              ))}
            </select>
          </label>
          {edit.image && (
            <label>
              Mô tả ảnh bằng tiếng Việt
              <input
                required
                maxLength={160}
                value={edit.alt ?? ''}
                onChange={(e) => patch({ alt: e.target.value })}
              />
            </label>
          )}
        </fieldset>
        {errors.length > 0 && <p role="alert">{errors.join('. ')}</p>}
        <div className="de-bar">
          {remove && (
            <button
              type="button"
              onClick={() => {
                if (
                  confirm(
                    shared
                      ? 'Xóa câu khỏi bản nháp? Lưu bản nháp để ghi nhận xóa. Lịch sử và các bản đã phát hành vẫn được giữ.'
                      : 'Gỡ câu này khỏi lưới đang sửa?',
                  )
                )
                  remove()
              }}
            >
              {shared ? 'Xóa câu' : 'Gỡ câu'}
            </button>
          )}
          <button type="button" disabled={!validCount} onClick={() => show(true)}>
            <Eye />
            Xem trước
          </button>
          {!readonly && (
            <button className="de-submit" type="submit" disabled={!validCount}>
              <Check />
              Áp dụng vào lưới
            </button>
          )}
        </div>
      </form>
      {preview && <Preview item={edit} close={() => show(false)} />}
    </dialog>
  )
}

function download(items: DefenseItem[], format: 'csv' | 'json') {
  const blob = new Blob([format === 'csv' ? defenseCsv(items) : defenseJson(items)], {
    type: format === 'csv' ? 'text/csv;charset=UTF-8' : 'application/json',
  })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = 'luoi-cau-hoi.' + format
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
const empty = (
  pool: DefensePool,
  campaign: number,
  wave: number,
  tier: number,
  shared = false,
): DefenseItem => ({
  id: crypto.randomUUID(),
  revision: 1,
  pool,
  campaign,
  wave,
  tier,
  prompt: '',
  options: ['', '', '', ''],
  correct: 0,
  source: '',
  explanation: '',
  ...(shared
    ? {
        profile: 'an-binh',
        sourceRef: 'mln131-t0',
        gameDifficulty: tierLabels[tier],
        typeLabel: 'Đơn chọn',
        originalCognitiveLevel: '',
        topic: '',
        correctIndices: [0],
      }
    : {}),
})

export default function DefenseEditor({ session }: { session: Services }) {
  const role = useIdentity((s) => s.me?.role)
  const editor = role === 'admin' || role === 'editor'
  const reviewer = role === 'admin' || role === 'reviewer'
  const [drafts, setDrafts] = useState<DefenseDraft[]>([])
  const [versions, setVersions] = useState<DefenseVersion[]>([])
  const [next, setNext] = useState<string>()
  const [draft, setDraft] = useState<DefenseDraft>()
  const [items, setItems] = useState<DefenseItem[]>([])
  const [baseline, setBaseline] = useState<DefenseItem[]>([])
  const [shared, setShared] = useState(false)
  const [list, showList] = useState(false)
  const [past, setPast] = useState('')
  const [history, setHistory] = useState<DefenseDraft>()
  const [dirty, changed] = useState(false)
  const [name, setName] = useState('')
  const [reason, setReason] = useState('')
  const [pool, setPool] = useState<DefensePool>('solo')
  const [campaign, setCampaign] = useState(0)
  const [filter, setFilter] = useState('')
  const [edit, setEdit] = useState<DefenseItem>()
  const [swap, setSwap] = useState<DefenseItem>()
  const [compare, setCompare] = useState<DefenseItem[]>()
  const [target, choose] = useState('')
  const [pending, stage] = useState<DefenseItem[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, notify] = useState('')
  const [importErrors, setImportErrors] = useState<string[]>([])
  const [queue, setQueue] = useState('')
  const flight = useRef(false)
  const retry = useRef({ body: '', key: '' })
  const active = versions.find((v) => v.active)?.version ?? defenseDemoVersion
  const writable = editor && (!draft || (draft.status === 'DRAFT' && draft.own))
  const canReview =
    reviewer &&
    draft &&
    !draft.own &&
    draft.id !== defenseDemoVersion &&
    draft.id !== anBinhVersion &&
    (!isAnBinh(active) || shared)
  const check = useMemo(() => inspectDefense(items, shared), [items, shared])
  const ready = !check.errors.length && !check.missing.length
  const call = (action: string, data: object = {}, key?: string): Promise<DeskResult> =>
    session.request('/desk', { op: 'defenseContent', action, ...data }, key)
  const operate = async (work: () => Promise<void>) => {
    if (flight.current) return
    flight.current = true
    setBusy(true)
    setError('')
    notify('')
    try {
      await work()
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : 'Mất kết nối. Thử lại thao tác khi có mạng.',
      )
    } finally {
      flight.current = false
      setBusy(false)
    }
  }
  async function refresh(after?: string) {
    const out = await call('list', { after })
    setDrafts((prev) => [...(after ? prev : []), ...out.drafts!])
    setNext(out.next)
    setVersions(out.versions!)
    return out.versions!.find((v) => v.active)!.version
  }
  function reset(items: DefenseItem[], record?: DefenseDraft) {
    const educational = record ? isAnBinh(record.id) : shared
    setShared(educational)
    if (educational) setPool('solo')
    if (record) setCampaign(0)
    setBaseline(items)
    setPast('')
    setHistory(undefined)
    setDraft(record)
    setName(record?.name ?? 'Chủ đề mới')
    setItems(items)
    changed(!record)
    setCompare(undefined)
    choose('')
    setReason('')
    stage(undefined)
    setImportErrors([])
    setSwap(undefined)
    setFilter('')
  }
  async function load(id: string) {
    const out = await call('read', { id })
    reset(out.items!, out.draft)
  }
  function safe() {
    return !dirty || confirm('Thay lưới đang sửa và bỏ thay đổi chưa lưu?')
  }
  async function start() {
    await load(await refresh())
  }
  useEffect(() => {
    if (editor || reviewer) void operate(start)
  }, [role])
  useEffect(() => {
    if (!dirty) return
    const handler = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirty])
  function change(action: string) {
    void operate(async () => {
      const data =
        action === 'rollback'
          ? { current: active, version: target }
          : {
              id: draft?.id,
              revision: draft?.revision ?? 0,
              ...(action === 'save' ? { name, items, ...(shared ? { profile: 'an-binh' } : {}) } : {}),
              ...(['approve', 'reject'].includes(action) ? { reason } : {}),
            }
      const body = JSON.stringify([action, data])
      if (retry.current.body !== body) retry.current = { body, key: crypto.randomUUID() }
      const output = await call(action, data, retry.current.key)
      await refresh()
      await load(output.draft?.id ?? target)
      retry.current = { body: '', key: '' }
      notify(
        action === 'rollback'
          ? 'Đã khôi phục phiên bản cho lượt mới.'
          : 'Đã cập nhật · ' + draftLabels[output.draft!.status],
      )
    })
  }
  function local(rows: DefenseItem[]) {
    setItems(rows)
    changed(true)
    setEdit(undefined)
    setSwap(undefined)
    setError('')
    notify('')
  }
  function selectCell(row: DefenseItem | undefined, wave: number, tier: number, chapter = campaign) {
    if (!swap) {
      setEdit(row ?? empty(pool, chapter, wave, tier, shared))
      return
    }
    local(
      items.map((i) =>
        i.id === swap.id
          ? {
              ...i,
              campaign: chapter,
              wave,
              tier,
              ...(shared ? { gameDifficulty: tierLabels[tier] } : {}),
            }
          : i.id === row?.id
            ? {
                ...i,
                campaign: swap.campaign,
                wave: swap.wave,
                tier: swap.tier,
                ...(shared ? { gameDifficulty: tierLabels[swap.tier] } : {}),
              }
            : i,
      ),
    )
  }
  async function importFile(file: File) {
    setImportErrors([])
    stage(undefined)
    if (file.size > 210000) throw Error('Tệp vượt giới hạn 210.000 byte.')
    const text = await file.text()
    const format = file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json'
    const check = await call('check', { format, text })
    if (check.errors!.length)
      setImportErrors(
        check.errors!.map((reason) =>
          shared && reason === 'Nhập từ 1 đến 93 câu trong một danh sách'
            ? 'Dùng tệp An Bình gồm 1 đến 45 câu. Cần đủ 45 ô để gửi duyệt.'
            : reason,
        ),
      )
    else if (shared !== !!check.items![0].profile)
      setImportErrors(['Tệp không thuộc ngân hàng đang sửa.'])
    else stage(check.items!)
  }
  if (!editor && !reviewer)
    return (
      <article className="de-desk">
        <h1>Thiết lập câu hỏi</h1>
        <p role="alert">Bạn không có quyền truy cập.</p>
        <Link to="/">Về trang chính</Link>
      </article>
    )
  const single = pool === 'tutorial'
  const rows = items.filter((i) => i.pool === pool && i.campaign === campaign)
  const waves = single ? 1 : 5
  const free = shared ? slots(items).find((s) => !s.row) : undefined
  const listVisible = shared && list
  const seed = versions.find((v) => v.version === anBinhVersion)
  return (
    <article className="de-desk">
      <Link to="/staff">
        <ArrowLeft />
        Trang giảng viên
      </Link>
      <div className="de-bar">
        <h1>{shared ? 'Quản lý câu hỏi' : 'Thiết lập câu hỏi'}</h1>
        <button disabled={busy} onClick={() => safe() && operate(start)}>
          Tải lại
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <p role="status">{busy ? 'Đang đồng bộ…' : message}</p>
      <fieldset className="de-work" disabled={busy}>
        <aside>
          <h2>Phiên bản</h2>
          {seed && (
            <button
              aria-pressed={draft?.id === seed.version}
              onClick={() => safe() && operate(() => load(seed.version))}
            >
              <span>
                An Bình · Bản gốc<small>45 câu{seed.active ? ' · Hiện hành' : ''}</small>
              </span>
            </button>
          )}
          <button
            onClick={() => safe() && operate(() => load(defenseDemoVersion))}
            aria-pressed={draft?.id === defenseDemoVersion}
          >
            {demoTitle}
          </button>
          <select
            aria-label="Trạng thái phiên bản"
            value={queue}
            onChange={(e) => setQueue(e.target.value)}
          >
            <option value="">Tất cả trạng thái</option>
            {Object.entries(draftLabels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          {!drafts.length && <small>Chưa có bản biên tập.</small>}
          {drafts
            .filter((d) => (queue ? queue === d.status : d.status !== 'DELETED'))
            .sort((a, b) => b.updated - a.updated)
            .map((d) => (
              <button
                key={d.id}
                onClick={() => safe() && operate(() => load(d.id))}
                aria-pressed={draft?.id === d.id}
              >
                <span>
                  {d.name}
                  <small>
                    {draftLabels[d.status]} · r{d.revision}
                    {d.own ? ' · Của tôi' : ''}
                    {active === d.id ? ' · Hiện hành' : ''}
                  </small>
                </span>
              </button>
            ))}
          {next && <button onClick={() => operate(() => refresh(next).then(() => {}))}>Xem thêm</button>}
          {editor && (
            <>
              <button onClick={() => safe() && reset([])}>
                <Plus />
                Tạo lưới trống
              </button>
              <button
                onClick={() => {
                  reset(items)
                  setName('Bản sao · ' + name.slice(0, 65))
                }}
                disabled={!draft}
              >
                Tạo bản sao để sửa
              </button>
            </>
          )}
        </aside>
        <div className="de-main">
          <section>
            {shared && (
              <p>
                Chơi đơn và thi lớp dùng chung 45 câu. Hướng dẫn dùng lại 3 câu đầu. Người đã luyện tập
                có thể đã gặp câu thi.
              </p>
            )}
            <div className="de-bar">
              <label>
                Tên phiên bản
                <input
                  value={name}
                  disabled={!writable}
                  maxLength={80}
                  onChange={(e) => {
                    setName(e.target.value)
                    changed(true)
                  }}
                />
              </label>
              <b>
                {draft ? draftLabels[draft.status] + ' · r' + draft.revision : 'Bản mới'}
                {dirty ? ' · Chưa lưu' : ''}
              </b>
              {writable && (
                <button
                  className="de-submit"
                  onClick={() => change('save')}
                  disabled={!!check.errors.length || !dirty || name.trim().length < 3}
                >
                  <Save />
                  Lưu bản nháp
                </button>
              )}
            </div>
            {draft?.reason && <p>{draft.reason}</p>}
            {shared && dirty && <QuestionDiff items={items} baseline={baseline} />}
            <div className="de-bar">
              {writable && (
                <button disabled={dirty || !ready} onClick={() => change('submit')}>
                  Gửi duyệt
                  <ChevronRight />
                </button>
              )}
              {writable && draft && shared && (
                <button
                  disabled={dirty}
                  onClick={() =>
                    confirm('Xóa bản nháp đang mở và giữ lịch sử kiểm tra?') && change('delete')
                  }
                >
                  Xóa bản nháp
                </button>
              )}
              {canReview && draft.status === 'IN_REVIEW' && (
                <>
                  <label>
                    Nhận xét sau khi kiểm tra nguồn và câu gần trùng
                    <textarea
                      value={reason}
                      maxLength={340}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <button disabled={reason.trim().length < 3} onClick={() => change('reject')}>
                    Trả lại
                  </button>
                  <button
                    className="de-submit"
                    disabled={reason.trim().length < 3 || !ready}
                    onClick={() => change('approve')}
                  >
                    Phê duyệt
                  </button>
                </>
              )}
              {canReview && draft.status === 'APPROVED' && (
                <button
                  className="de-submit"
                  onClick={() => confirm('Áp dụng cho các lượt chơi mới?') && change('publish')}
                >
                  Phát hành
                </button>
              )}
              {canReview &&
                draft.status === 'PUBLISHED' &&
                (active === draft.id ? (
                  <small>Đang áp dụng. Hãy đổi bản hiện hành trước khi lưu trữ.</small>
                ) : (
                  <button
                    onClick={() =>
                      confirm('Lưu trữ và ẩn bản này khỏi lựa chọn của chủ phòng?') && change('archive')
                    }
                  >
                    Lưu trữ
                  </button>
                ))}
            </div>
          </section>
          <section>
            <div className="de-bar">
              {shared ? (
                <>
                  <button aria-pressed={!list} onClick={() => showList(false)}>
                    Lưới phân bổ
                  </button>
                  <button aria-pressed={list} onClick={() => showList(true)}>
                    Danh sách câu hỏi
                  </button>
                  {editor && (
                    <button
                      disabled={!writable || !free || !!swap}
                      onClick={() => free && selectCell(undefined, free.wave, free.tier, free.campaign)}
                    >
                      <Plus />
                      Thêm câu hỏi
                    </button>
                  )}
                  <small>{items.length}/45 câu</small>
                </>
              ) : (
                Object.entries(poolLabels).map(([k, label]) => (
                  <button
                    key={k}
                    aria-pressed={pool === k}
                    onClick={() => {
                      setPool(k as DefensePool)
                      setCampaign(0)
                      setSwap(undefined)
                    }}
                  >
                    {label} · {items.filter((i) => i.pool === k).length}/{k === 'tutorial' ? 3 : 45}
                  </button>
                ))
              )}
            </div>
            {shared && editor && !free && (
              <small>
                Đã đủ 45 ô.{' '}
                {writable
                  ? 'Xóa một câu trong bản nháp để thêm câu mới.'
                  : 'Tạo bản sao để sửa hoặc tạo lưới trống để thêm câu.'}
              </small>
            )}
            {!single && !listVisible && (
              <div className="de-bar">
                {(shared ? lessons.map((l) => l.short) : campaigns).map((name, n) => (
                  <button key={name} aria-pressed={campaign === n} onClick={() => setCampaign(n)}>
                    {n + 1}. {name}
                  </button>
                ))}
              </div>
            )}
            <div className="de-bar">
              {!listVisible && (
                <h2>
                  {rows.length}/{waves * 3} ô
                </h2>
              )}
              <input
                type="search"
                placeholder={listVisible ? 'Tìm STT, chủ đề hoặc câu hỏi' : 'Tìm câu hỏi'}
                aria-label="Tìm câu hỏi"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {writable && (
                <button onClick={() => setSwap(swap ? undefined : rows[0])} disabled={!rows.length}>
                  <ArrowRightLeft />
                  {swap ? 'Hủy đổi' : 'Đổi vị trí'}
                </button>
              )}
            </div>
            {swap && (
              <label>
                Đổi câu sau với ô bạn bấm tiếp theo
                <select
                  value={swap.id}
                  onChange={(e) => setSwap(items.find((i) => i.id === e.target.value))}
                >
                  {items
                    .filter((i) => i.pool === pool)
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {cell(i)} · {i.prompt.slice(0, 55)}
                      </option>
                    ))}
                </select>
              </label>
            )}

            {listVisible ? (
              <QuestionList
                items={items}
                search={filter}
                writable={writable}
                state={draft ? draftLabels[draft.status] : 'Bản mới'}
                open={({ row, wave, tier, campaign }) => selectCell(row, wave, tier, campaign)}
              />
            ) : (
              <div className="de-grid">
                <span />
                {tierLabels.map((t) => (
                  <b key={t}>{t}</b>
                ))}
                {Array.from({ length: waves }, (_, wave) => (
                  <div className="de-row" key={wave}>
                    <b>Đợt {wave + 1}</b>
                    {tierLabels.map((level, tier) => {
                      const row = rows.find((i) => i.wave === wave && i.tier === tier)
                      const ref = compare?.find(
                        (i) =>
                          i.pool === pool &&
                          i.campaign === campaign &&
                          i.wave === wave &&
                          i.tier === tier,
                      )
                      const differs = compare && !sameItem(ref, row)
                      const hidden =
                        filter && !normalizeKey(row?.prompt ?? '').includes(normalizeKey(filter))
                      return (
                        <button
                          key={tier}
                          aria-label={coordinates(pool, campaign, wave, tier, shared)}
                          data-empty={!row}
                          data-diff={!!differs}
                          data-origin={!!row && row === swap}
                          disabled={!!hidden || (!row && !writable)}
                          onClick={() => selectCell(row, wave, tier)}
                        >
                          <small>
                            {row?.stt ? 'STT ' + row.stt + ' · ' : ''}
                            {level} · {row ? 'r' + row.revision : 'Thiếu'}
                          </small>
                          {row?.prompt ?? 'Thiếu câu ' + level + ' ở đợt ' + (wave + 1)}
                          {differs && <small>Bản đối chiếu · {ref?.prompt ?? 'Trống'}</small>}
                        </button>
                      )
                    })}
                  </div>
                ))}
              </div>
            )}
            <p>
              <BookOpen />{' '}
              {check.missing.length ? 'Thiếu ' + check.missing.length + ' ô' : 'Đã đủ các ô'} ·{' '}
              {check.errors.length} lỗi · {check.warnings.length} cặp cần soát
            </p>
            {check.errors.map((t, n) => (
              <p role="alert" key={n}>
                {t}
              </p>
            ))}
            {[check.missing, check.warnings].map(
              (list, n) =>
                !!list.length && (
                  <details key={n} open={n === 1}>
                    <summary>{n ? 'Cặp cần người duyệt soát nghĩa' : 'Các ô còn thiếu'}</summary>
                    {list.map((t, i) => (
                      <p key={i}>{t}</p>
                    ))}
                  </details>
                ),
            )}
          </section>
          <section>
            <h2>Đối chiếu phiên bản</h2>
            <div className="de-bar">
              {shared && draft && draft.id !== anBinhVersion && (
                <label>
                  Lịch sử bản đang mở
                  <select
                    value={past}
                    onChange={(e) => {
                      const revision = e.target.value
                      setPast(revision)
                      setHistory(undefined)
                      choose('')
                      setCompare(undefined)
                      if (revision)
                        void operate(async () => {
                          const snapshot = await call('history', {
                            id: draft.id,
                            revision: Number(revision),
                          })
                          setHistory(snapshot.draft)
                          setCompare(snapshot.items)
                        })
                    }}
                  >
                    <option value="">Chọn lần sửa</option>
                    {Array.from({ length: draft.revision }, (_, n) => (
                      <option key={n} value={draft.revision - n}>
                        r{draft.revision - n}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <select
                aria-label="Bản đối chiếu"
                value={target}
                onChange={(e) => {
                  const id = e.target.value
                  setPast('')
                  setHistory(undefined)
                  choose(id)
                  setCompare(undefined)
                  if (id) void operate(async () => setCompare((await call('read', { id })).items))
                }}
              >
                <option value="">Chọn bản đã phát hành</option>
                {versions
                  .filter((v) => shared === isAnBinh(v.version))
                  .map((v) => (
                    <option key={v.version} value={v.version}>
                      {v.name} · {v.version.slice(-5)}
                      {v.active ? ' · Hiện hành' : ''}
                    </option>
                  ))}
              </select>
              {reviewer &&
                compare &&
                target &&
                target !== active &&
                !dirty &&
                (!isAnBinh(active) || shared) && (
                  <button
                    onClick={() =>
                      confirm('Chuyển các lượt mới sang phiên bản được chọn?') && change('rollback')
                    }
                  >
                    Khôi phục bản đã chọn
                  </button>
                )}
            </div>
            {history && (
              <p>
                r{history.revision} · {draftLabels[history.status]} ·{' '}
                {new Date(history.updated).toLocaleString('vi-VN')} · {history.reason}
              </p>
            )}
            {shared && compare && <QuestionDiff items={items} baseline={compare} />}
            {!shared && compare && (
              <p>
                {items.filter((i) => !compare.some((j) => sameItem(i, j))).length} ô mới hoặc khác. Các ô
                thay đổi có viền đậm.
              </p>
            )}
          </section>
          <section>
            <h2>Chuyển dữ liệu</h2>
            {shared && <p>Tệp dành riêng cho giảng viên, có đáp án. Chỉ lưu trong thư mục riêng.</p>}
            <div className="de-bar">
              <button
                disabled={!items.length || !!check.errors.length}
                onClick={() => download(items, 'csv')}
              >
                <Download />
                Xuất CSV
              </button>
              <button
                disabled={!items.length || !!check.errors.length}
                onClick={() => download(items, 'json')}
              >
                <Download />
                Xuất JSON
              </button>
              {writable && (
                <label>
                  <Upload />
                  Nhập CSV hoặc JSON
                  <input
                    type="file"
                    accept=".csv,.json"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (f) void operate(() => importFile(f))
                    }}
                  />
                </label>
              )}
            </div>
            {writable && shared && (
              <p>
                Nhập mẫu UTF-8 An Bình phiên bản 1, tối đa 210.000 byte. Kiểm tra các thay đổi trước khi
                áp dụng.
              </p>
            )}
            {writable && !shared && (
              <p>
                Xuất một bản mẫu để lấy đúng cột. Tệp UTF-8 tối đa 210.000 byte, đủ hai lưới và 3 câu
                hướng dẫn mới được gửi duyệt.
              </p>
            )}
            {importErrors.map((t, n) => (
              <p key={n} role="alert">
                {t}
              </p>
            ))}
            {pending && (
              <div className="de-bar">
                {shared && <QuestionDiff items={pending} baseline={items} />}
                <p>{pending.length} câu hợp lệ. Thay toàn bộ lưới đang sửa?</p>
                <button onClick={() => stage(undefined)}>Hủy nhập</button>
                <button
                  className="de-submit"
                  onClick={() => {
                    local(pending)
                    stage(undefined)
                  }}
                >
                  Áp dụng tệp
                </button>
              </div>
            )}
          </section>
        </div>
      </fieldset>
      {edit && (
        <Form
          key={edit.id}
          item={edit}
          items={items}
          readonly={!writable}
          close={() => setEdit(undefined)}
          save={(item) => {
            setCampaign(item.campaign)
            local([...items.filter((i) => i.id !== item.id), item])
          }}
          remove={
            writable && items.includes(edit) ? () => local(items.filter((i) => i !== edit)) : undefined
          }
        />
      )}
    </article>
  )
}
