import { z } from 'zod'
import { terminal, type State } from './simulation'

export const questionTypes = [
  'single',
  'multiple',
  'boolean',
  'timeline',
  'match',
  'fill',
  'image',
  'map',
  'scenario',
  'short',
] as const
export type QuestionType = (typeof questionTypes)[number]
export const cardSchema = z.enum(['LOGISTICS', 'SHIELD', 'SPIRIT', 'RESTORE', 'COORDINATE', 'BASE'])
export type Card = z.infer<typeof cardSchema>
export const cardInfo: Record<Card, [string, string]> = {
  LOGISTICS: ['Hậu cần', '+20 hậu cần'],
  SHIELD: ['Củng cố', '+15 bảo vệ, tối đa 40'],
  SPIRIT: ['Đoàn kết', '+10 tinh thần, tối đa 100'],
  RESTORE: ['Khôi phục', '+10 độ bền nếu chưa đầy'],
  COORDINATE: ['Điều phối', 'Rút ngắn 10% chặng kế tiếp'],
  BASE: ['Tiếp sức', '+5 hậu cần để đi tiếp'],
}
export type Question = {
  id: string
  revisionId: string
  type: QuestionType
  prompt: string
  sourceRefs: string[]
  assetRefs: string[]
  publicAccessibilityText: string
  stems: string[]
  options: { id: string; label: string }[]
  attemptId: string
  expiresAt: number | null
}
export type QuizResult = {
  id: string
  attemptId: string
  outcome: 'correct' | 'wrong' | 'missed'
  explanation: string
  solution: string
  cards: Card[]
  labels?: Partial<Record<Card, string>>
  selected?: Card
}
export type Learning = {
  rush?: boolean
  template?: { pool: number; cards: Card[]; title: string }
  version: string
  intro?: { name: string; brief: string; source: string; url: string }
  cardLabels?: Partial<Record<Card, string>>
  current: Question | null
  history: QuizResult[]
  previous: ChapterScore[]
  score?: Summary
}
export const submission = z.strictObject({
  attemptId: z.uuid(),
  response: z.union([
    z.string().trim().min(1).max(160),
    z.array(z.string().min(1).max(80)).min(1).max(8),
    z.null(),
  ]),
})
export const selection = z.strictObject({ attemptId: z.uuid(), card: cardSchema })
export const clamp = (n: number, limit = 100) => Math.max(0, Math.min(n, limit))
export function reward(old: State, card: Card | 'CREDIT') {
  if (terminal(old) || old.phase !== 'READY') throw Error('Chưa thể nhận thẻ.')
  const s = structuredClone(old)
  if (card === 'SHIELD') s.shield = clamp(s.shield + 15, 40)
  else if (card === 'SPIRIT') s.morale = clamp(s.morale + 10)
  else if (card === 'RESTORE') s.hp = clamp(s.hp + 10, s.config.hp)
  else if (card === 'COORDINATE') s.coordinated = true
  else {
    const before = s.supplies
    s.supplies = clamp(before + { LOGISTICS: 20, BASE: 5, CREDIT: 10 }[card], 999)
    s.ledger.push({
      id: s.ledger.length + 1,
      reason: card,
      before,
      after: s.supplies,
      delta: s.supplies - before,
    })
  }
  s.notice = card === 'CREDIT' ? 'Trả lời đúng · +10 hậu cần' : cardInfo[card].join(' · ')
  return s
}

export type Metrics = { K: number; M: number; R: number; T: number; A: number }
type ChapterScore = Metrics & {
  correct: number
  wrong: number
  missed: number
  won: boolean
  ticks: number
  chapter: number
}
export type Summary = Metrics & {
  total: number
  correct: number
  wrong: number
  missed: number
  achievements: string[]
  chapters: ChapterScore[]
  completed: boolean
  ticks: number
}
const bp = (n: number) => Math.round(clamp(n) * 100)
export function points(value: Metrics) {
  const values = [value.K, value.M, value.R, value.T, value.A]
  if (values.some((v) => !Number.isFinite(v) || v < 0 || v > 100))
    throw Error('Thành phần không hợp lệ.')
  return Math.round(values.reduce((a, v, i) => a + bp(v) * [40, 30, 15, 10, 5][i], 0) / 100)
}
export function chapterScore(
  s: State,
  history: Pick<QuizResult, 'outcome'>[],
  chapter: number,
): ChapterScore {
  if (!terminal(s) || history.length > 3 || !s.config.goal) throw Error('Chưa thể tính điểm.')
  const correct = history.filter((r) => r.outcome === 'correct').length,
    wrong = history.filter((r) => r.outcome === 'wrong').length
  const won = s.phase === 'WON',
    delivered = clamp(s.delivered / s.config.goal, 1)
  const received = 120 + s.ledger.reduce((v, r) => v + Math.max(0, r.delta), 0)
  // Unrecovered investment on dismantled stations, measured by the refund (half cost, rounded down).
  const waste = s.ledger.filter((r) => r.reason === 'REMOVE_SUPPORT').reduce((v, r) => v + r.delta, 0)
  const limit = s.config.deadline,
    target = s.config.segmentTicks === 100 ? 560 : chapter === 2 ? 4100 : 2800
  if (target >= limit) throw Error('Mốc tính giờ không hợp lệ.')
  const time = won ? clamp((limit - s.tick) / (limit - target), 1) : 0
  return {
    chapter,
    correct,
    wrong,
    missed: 3 - correct - wrong,
    won,
    ticks: s.tick,
    K: (100 * correct) / 3,
    M: won ? 100 : 0,
    R: clamp((50 * s.hp) / s.config.hp + 30 * clamp(1 - waste / received, 1) + 20 * delivered),
    T: 100 * time,
    A: won ? 50 * (Number(s.hp >= 70) + Number(s.lives === s.config.rescues)) : 0,
  }
}
export function summarize(chapters: ChapterScore[], count = 3): Summary {
  if (
    ![1, 3].includes(count) ||
    chapters.length > count ||
    new Set(chapters.map((c) => c.chapter)).size !== chapters.length
  )
    throw Error('Cấu hình không hợp lệ.')
  const sum = (key: 'correct' | 'wrong' | 'ticks' | keyof Metrics) =>
    chapters.reduce((a, c) => a + c[key], 0)
  const avg = (key: keyof Metrics) => bp(sum(key) / count) / 100
  const m = { K: avg('K'), M: avg('M'), R: avg('R'), T: avg('T'), A: avg('A') }
  const correct = sum('correct'),
    wrong = sum('wrong'),
    completed = chapters.length === count && chapters.every((c) => c.won)
  const achievements: string[] = []
  if (correct === count * 3) achievements.push('Thông hiểu lịch sử')
  if (completed) achievements.push(count === 3 ? 'Trọn hành trình' : 'Vượt thử thách')
  if (m.A === 100) achievements.push('Bền bỉ')
  return {
    ...m,
    total: points(m),
    correct,
    wrong,
    missed: 3 * count - correct - wrong,
    achievements,
    chapters,
    completed,
    ticks: sum('ticks'),
  }
}
export function standings(items: { id: string; score: Summary }[]) {
  const sport = (a: (typeof items)[number], b: (typeof items)[number]) =>
    b.score.total - a.score.total ||
    b.score.K - a.score.K ||
    b.score.M - a.score.M ||
    (a.score.completed && b.score.completed
      ? a.score.ticks - b.score.ticks
      : Number(b.score.completed) - Number(a.score.completed))
  const sorted = [...items].sort((a, b) => sport(a, b) || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1))
  let rank = 1
  return sorted.map((row, i) => {
    if (i && sport(sorted[i - 1], row)) rank = i + 1
    return { ...row, rank }
  })
}
