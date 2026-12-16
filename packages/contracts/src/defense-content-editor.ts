import { z } from 'zod'
import {
  anBinhVersion,
  defenseImages,
  tierLabels,
  type DefenseItem,
  type DefensePool,
  type DefenseVersion,
} from './defense-content'

export const poolLabels = { solo: 'Chơi đơn', room: 'Thi lớp', tutorial: 'Hướng dẫn' } as const
export const draftLabels = {
  DRAFT: 'Bản nháp',
  IN_REVIEW: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  PUBLISHED: 'Đã phát hành',
  ARCHIVED: 'Đã lưu trữ',
  DELETED: 'Đã xóa',
} as const
export type DraftState = keyof typeof draftLabels
export type DefenseDraft = {
  id: string
  name: string
  revision: number
  status: DraftState
  updated: number
  own: boolean
  reason: string
}
export type StoredDraft = Omit<DefenseDraft, 'own'> & {
  author: string
  reviewer?: string
  items: DefenseItem[]
}
export type DraftCheck = {
  items: DefenseItem[]
  errors: string[]
  missing: string[]
  warnings: string[]
}
export type DeskResult = Partial<DraftCheck> & {
  draft?: DefenseDraft
  drafts?: DefenseDraft[]
  versions?: DefenseVersion[]
  next?: string
}

const clean = (n: number, min = 1) =>
  z
    .string()
    .trim()
    .normalize()
    .min(min)
    .max(n)
    .refine((v) => !/[\p{Cf}\p{Cc}\uFFFD]/u.test(v.replace(/[\n\r\t]/g, '')))
const vietnamese = (n: number, min: number) =>
  clean(n, min).refine((v) => /[ÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝàáâãèéêìíòóôõùúýĂăĐđĨĩŨũƠơƯưẠ-ỹ]/u.test(v))
const index = (max: number) => z.number().int().nonnegative().max(max)
const id = z.string().regex(/^(?:defense-|mln131-an-binh-ch5-)[0-9a-f]{20}$/)
const version = z.union([id, z.literal('defense-demo-1'), z.literal(anBinhVersion)])
const item = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/),
  revision: z.number().int().positive().max(10000000),
  pool: z.enum(['solo', 'room', 'tutorial']),
  campaign: index(2),
  wave: index(4),
  tier: index(2),
  prompt: vietnamese(500, 8),
  options: z.array(clean(160)).length(4),
  correct: index(3),
  source: clean(400, 12).refine((s) => {
    const m = s.match(/https:\/\/[^\s]+$/)
    if (!m || !URL.canParse(m[0])) return false
    const url = new URL(m[0])
    return !url.username && !url.password && url.hostname.includes('.') && url.pathname.length > 1
  }),
  explanation: vietnamese(700, 10),
  image: z.enum(defenseImages).optional(),
  alt: vietnamese(160, 5).optional(),
})
export const privateReferences = {
  'mln131-t0': 'Tài liệu chính · t.0',
  'mln131-study': 'Học liệu · t.22pove1bodck',
  'mln131-slides': 'Bài trình chiếu · An Bình',
} as const
const academic = item.extend({
  profile: z.literal('an-binh'),
  pool: z.literal('solo'),
  stt: z.number().int().min(1).max(45).optional(),
  typeLabel: z.enum(['Đơn chọn', 'Chọn nhiều']),
  originalCognitiveLevel: clean(120),
  topic: clean(250),
  gameDifficulty: z.enum(tierLabels),
  sourceRef: z.enum(['mln131-t0', 'mln131-study', 'mln131-slides']),
  source: clean(400),
  correctIndices: z.array(index(3)).min(1).max(3),
})
const op = z.literal('defenseContent')
const named = { id, revision: z.number().int().positive() }
const reason = clean(340, 3)
export const deskDefenseInput = z.discriminatedUnion('action', [
  z.strictObject({ op, action: z.literal('list'), after: id.optional() }),
  z.strictObject({ op, action: z.literal('read'), id: version }),
  z.strictObject({ op, action: z.literal('history'), ...named }),
  z.strictObject({ op, action: z.literal('delete'), ...named }),
  z.strictObject({
    op,
    action: z.literal('check'),
    format: z.enum(['csv', 'json']),
    text: z.string().max(210000),
  }),
  z.strictObject({
    op,
    action: z.literal('save'),
    name: clean(80, 3),
    items: z.array(z.unknown()).max(93),
    id: id.optional(),
    profile: z.literal('an-binh').optional(),
    revision: index(10000000),
  }),
  z.strictObject({ op, action: z.literal('submit'), ...named }),
  z.strictObject({ op, action: z.literal('approve'), ...named, reason }),
  z.strictObject({ op, action: z.literal('reject'), ...named, reason }),
  z.strictObject({ op, action: z.literal('publish'), ...named }),
  z.strictObject({ op, action: z.literal('archive'), ...named }),
  z.strictObject({ op, action: z.literal('rollback'), version, current: version }),
])
export type DeskDefenseInput = z.infer<typeof deskDefenseInput>

export function coordinates(
  pool: DefensePool,
  campaign: number,
  wave: number,
  tier: number,
  shared = false,
) {
  return (
    (shared ? 'Chương ' : poolLabels[pool] + ' · Chiến dịch ') +
    (campaign + 1) +
    ' · Đợt ' +
    (wave + 1) +
    ' · ' +
    tierLabels[tier]
  )
}
export function cell(i: DefenseItem) {
  return coordinates(i.pool, i.campaign, i.wave, i.tier, !!i.profile)
}
// Firestore may reorder map keys. Compare the actual question, excluding the revision counter.
export function sameItem(left?: DefenseItem, right?: DefenseItem) {
  if (!left || !right) return left === right
  return (
    left.id === right.id &&
    cell(left) === cell(right) &&
    left.prompt === right.prompt &&
    left.options.every((text, index) => text === right.options[index]) &&
    left.correct === right.correct &&
    left.correctIndices?.join(',') === right.correctIndices?.join(',') &&
    left.stt === right.stt &&
    left.topic === right.topic &&
    left.gameDifficulty === right.gameDifficulty &&
    left.typeLabel === right.typeLabel &&
    left.originalCognitiveLevel === right.originalCognitiveLevel &&
    left.sourceRef === right.sourceRef &&
    left.source === right.source &&
    left.explanation === right.explanation &&
    left.image === right.image &&
    left.alt === right.alt
  )
}
export const normalizeKey = (s: string) =>
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

function signature(text: string) {
  return new Set(text.split(' ').filter((w) => w.length > 1))
}
function overlap(a: Set<string>, b: Set<string>) {
  return (2 * [...a].filter((w) => b.has(w)).length) / (a.size + b.size)
}

export function containsAcademic(rows: unknown[]) {
  return rows.some((raw) => (raw as DefenseItem | null)?.profile === 'an-binh')
}
export function inspectDefense(rows: unknown[], shared = containsAcademic(rows)): DraftCheck {
  const items: DefenseItem[] = [],
    errors: string[] = [],
    warnings: string[] = [],
    missing: string[] = []
  const ids = new Set<string>(),
    prompts = new Set<string>(),
    cells = new Set<string>()
  const signs: Set<string>[] = []
  rows.forEach((raw, n) => {
    const parsed = (shared ? academic : item).safeParse(raw)
    const err = (msg: string) => errors.push('Dòng ' + (n + 1) + ' · ' + msg)
    if (!parsed.success) {
      const fields: Record<string, string> = {
        id: 'mã',
        revision: 'lần sửa',
        pool: 'bộ câu',
        campaign: shared ? 'chương' : 'chiến dịch',
        wave: 'đợt',
        tier: 'mức',
        prompt: 'câu hỏi tiếng Việt',
        options: 'bốn lựa chọn',
        correct: 'đáp án',
        source: shared ? 'vị trí nguồn' : 'trích dẫn có đường dẫn HTTPS',
        sourceRef: 'tài liệu đã đăng ký',
        stt: 'STT nguồn',
        profile: 'ngân hàng',
        typeLabel: 'loại câu hỏi',
        correctIndices: 'tập đáp án',
        originalCognitiveLevel: 'mức độ gốc',
        topic: 'mục và luận điểm',
        gameDifficulty: 'độ khó',
        explanation: 'lời giải tiếng Việt',
        image: 'ảnh nội bộ',
        alt: 'mô tả ảnh',
      }
      err(
        'Kiểm tra ' +
          [
            ...new Set(
              parsed.error.issues.map((i) => fields[String(i.path[0])] ?? 'cấu trúc hoặc trường thừa'),
            ),
          ].join(', '),
      )
      return
    }
    const i: DefenseItem = parsed.data
    const c = cell(i)
    if (i.profile === 'an-binh') {
      const indices = i.correctIndices!
      if (
        indices[0] !== i.correct ||
        new Set(indices).size !== indices.length ||
        (i.typeLabel === 'Đơn chọn') !== (indices.length === 1)
      )
        err(c + ' · Loại câu và tập đáp án không khớp')
      if (i.gameDifficulty !== tierLabels[i.tier]) err(c + ' · Sai độ khó')
      if (i.stt !== undefined && i.id !== 'AB05-' + String(i.stt).padStart(3, '0'))
        err(c + ' · STT không khớp mã nguồn')
    }
    if (i.pool === 'tutorial' && (i.campaign !== 0 || i.wave !== 0))
      err('Hướng dẫn chỉ có đợt đầu ở chiến dịch 1')
    if (!!i.image !== !!i.alt) err(c + ' · Cần cả ảnh và mô tả')
    const answers = i.options.map((s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' '))
    if (new Set(answers).size !== 4) err(c + ' · Lựa chọn trùng nhau')
    if (ids.has(i.id)) err('Trùng mã ' + i.id)
    if (cells.has(c)) err(c + ' · Đã có câu')
    const key = normalizeKey(i.prompt)
    if (prompts.has(key) || !key) err(c + ' · Câu trùng hoặc rỗng sau chuẩn hóa')
    const words = signature(key)
    signs.forEach((other, index) => {
      if (overlap(words, other) >= 0.74)
        warnings.push('Kiểm tra ý gần nhau · ' + cell(items[index]) + ' và ' + c)
    })
    signs.push(words)
    cells.add(c)
    ids.add(i.id)
    prompts.add(key)
    items.push(i)
  })
  for (const pool of ['solo', 'room', 'tutorial'] as const) {
    if (shared && pool !== 'solo') continue
    const count = pool === 'tutorial' ? 3 : 45
    for (let n = 0; n < count; n++) {
      const c = coordinates(pool, Math.floor(n / 15), Math.floor((n % 15) / 3), n % 3, shared)
      if (!cells.has(c)) missing.push(c)
    }
  }
  return { items, missing, errors, warnings }
}

export const csvColumns = [
  'id',
  'revision',
  'pool',
  'campaign',
  'wave',
  'tier',
  'prompt',
  'A',
  'B',
  'C',
  'D',
  'correct',
  'source',
  'explanation',
  'image',
  'alt',
]
export const legacyFormat = 'defense-2.0'
export const academicFormat = 'an-binh-1'
export const sharedColumns = [
  'stt',
  'typeLabel',
  'originalCognitiveLevel',
  'topic',
  'gameDifficulty',
  'sourceRef',
]
export function defenseJson(items: DefenseItem[]) {
  return JSON.stringify({ format: containsAcademic(items) ? academicFormat : legacyFormat, items })
}
export function defenseCsv(items: DefenseItem[]) {
  const shared = containsAcademic(items)
  const quote = (value: string | number) => {
    const text = String(value)
    const escaped = /^\s*['=+@-]/.test(text) ? "'" + text : text
    return '"' + escaped.replaceAll('"', '""') + '"'
  }
  return (
    '\uFEFF' +
    [
      [...csvColumns, 'format', ...(shared ? sharedColumns : [])],
      ...items.map((i) => [
        i.id,
        i.revision,
        i.pool,
        i.campaign + 1,
        i.wave + 1,
        i.tier + 1,
        i.prompt,
        ...i.options,
        (i.correctIndices ?? [i.correct]).map((n) => 'ABCD'[n]).join(', '),
        i.source,
        i.explanation,
        i.image ?? '',
        i.alt ?? '',
        shared ? academicFormat : legacyFormat,
        ...(shared
          ? [
              i.stt ?? '',
              i.typeLabel!,
              i.originalCognitiveLevel!,
              i.topic!,
              i.gameDifficulty!,
              i.sourceRef!,
            ]
          : []),
      ]),
    ]
      .map((cols) => cols.map(quote).join(','))
      .join('\r\n')
  )
}
