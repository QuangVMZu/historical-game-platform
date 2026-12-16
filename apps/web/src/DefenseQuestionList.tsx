import { useMemo, useState } from 'react'
import { tierLabels, type DefenseItem } from '../../../packages/contracts/src/defense-content'
import {
  cell,
  coordinates,
  normalizeKey,
  privateReferences,
  sameItem,
} from '../../../packages/contracts/src/defense-content-editor'

export function slots(items: DefenseItem[]) {
  const byCell = new Map(items.map((i) => [cell(i), i]))
  return Array.from({ length: 45 }, (_, n) => {
    const campaign = Math.floor(n / 15),
      wave = Math.floor((n % 15) / 3),
      tier = n % 3
    const label = coordinates('solo', campaign, wave, tier, true)
    return { label, campaign, wave, tier, row: byCell.get(label) }
  })
}

type Slot = ReturnType<typeof slots>[number]

export function QuestionList({
  items,
  writable,
  search,
  state,
  open,
}: {
  items: DefenseItem[]
  writable: boolean
  search: string
  state: string
  open: (slot: Slot) => void
}) {
  const [chapter, setChapter] = useState('')
  const [difficulty, setDifficulty] = useState('')
  const [kind, setKind] = useState('')
  const [source, setSource] = useState('')
  const index = useMemo(
    () =>
      slots(items).map((slot) => {
        const i = slot.row
        const text = normalizeKey(
          [i?.stt, i?.prompt, i?.topic, i?.originalCognitiveLevel, i?.source, i?.id, slot.label].join(
            ' ',
          ),
        )
        return { slot, text }
      }),
    [items],
  )
  const term = normalizeKey(search)
  const visible = index.filter(
    ({ slot: { campaign, tier, row }, text }) =>
      (!chapter || Number(chapter) === campaign + 1) &&
      (!difficulty || difficulty === tierLabels[tier]) &&
      (!kind || (kind === 'empty' ? !row : kind === row?.typeLabel)) &&
      (!source || source === row?.sourceRef) &&
      (term && /^\d+$/.test(term) ? row?.stt === Number(term) : text.includes(term)),
  )
  return (
    <>
      <div className="de-bar">
        <select aria-label="Lọc chương" value={chapter} onChange={(e) => setChapter(e.target.value)}>
          <option value="">Tất cả chương</option>
          {[1, 2, 3].map((n) => (
            <option key={n} value={n}>
              Chương {n}
            </option>
          ))}
        </select>
        <select
          aria-label="Lọc độ khó"
          value={difficulty}
          onChange={(e) => setDifficulty(e.target.value)}
        >
          <option value="">Mọi độ khó</option>
          {tierLabels.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
        <select aria-label="Lọc loại câu" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Tất cả loại câu</option>
          <option>Đơn chọn</option>
          <option>Chọn nhiều</option>
          <option value="empty">Ô trống</option>
        </select>
        <select aria-label="Lọc nguồn" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Tất cả nguồn</option>
          {Object.entries(privateReferences).map(([k, label]) => (
            <option value={k} key={k}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <p role="status">
        {visible.length} ô phù hợp · {state}
      </p>
      <div className="de-list">
        {visible.map(({ slot }) => {
          const i = slot.row
          return (
            <button
              key={slot.label}
              aria-label={i ? 'Mở câu ' + (i.stt ?? i.id) : 'Thêm · ' + slot.label}
              disabled={!i && !writable}
              onClick={() => open(slot)}
            >
              <strong>{i ? (i.stt ? 'STT ' + i.stt : 'Mới') : 'Trống'}</strong>
              <span>
                {i?.prompt ?? 'Thiếu câu'}
                <small>{i?.topic}</small>
              </span>
              <span>
                {slot.label}
                <small>
                  {i && [i.typeLabel, i.originalCognitiveLevel, 'r' + i.revision].join(' · ')}
                </small>
              </span>
            </button>
          )
        })}
      </div>
    </>
  )
}

const fields = {
  prompt: 'Câu hỏi',
  options: 'Lựa chọn',
  correctIndices: 'Tập đáp án',
  source: 'Vị trí nguồn',
  sourceRef: 'Tài liệu',
  explanation: 'Lời giải',
  typeLabel: 'Loại câu',
  originalCognitiveLevel: 'Mức độ gốc',
  topic: 'Mục và luận điểm',
  image: 'Ảnh',
  alt: 'Mô tả ảnh',
} as const
function differences(before: DefenseItem, after: DefenseItem) {
  const names = Object.keys(fields) as (keyof typeof fields)[]
  const changes = names
    .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .map((k) => fields[k])
  return [...changes, ...(cell(before) !== cell(after) ? ['Từ ' + cell(before)] : [])].join(' · ')
}
export function QuestionDiff({ items, baseline }: { items: DefenseItem[]; baseline: DefenseItem[] }) {
  const before = new Map(baseline.map((i) => [i.id, i]))
  const edited = items.filter((i) => !sameItem(i, before.get(i.id)))
  const removed = baseline.filter((i) => !items.some((j) => i.id === j.id))
  return (
    <details open>
      <summary>
        {edited.length} câu mới hoặc thay đổi · {removed.length} câu đã xóa
      </summary>
      {edited.map((i) => {
        const original = before.get(i.id)
        return (
          <p key={i.id}>
            {cell(i)} · {original ? differences(original, i) : 'Tạo mới'}
          </p>
        )
      })}
      {removed.map((i) => (
        <p key={i.id}>
          {cell(i)} · Xóa {i.id}
        </p>
      ))}
    </details>
  )
}
