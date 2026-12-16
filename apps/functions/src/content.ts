import { campaignAtlas } from '../../../packages/contracts/src/atlas'
import { z } from 'zod'
import { parse } from 'csv-parse/sync'
import type { Firestore, Transaction } from 'firebase-admin/firestore'
import { bank, normalize, questionSchema, type PrivateItem } from './questions'
import {
  cardSchema,
  cardInfo,
  questionTypes,
  type Learning,
} from '../../../packages/game-rules/src/education'
import type { Group, RecordData, Draft } from '../../../packages/contracts/src/desk'
import { chapters } from '../../web/src/chapters'
import sources from '../../../content/history/sources.json'
import { Failure } from './errors'
const label = z
  .string()
  .normalize()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[^<>\p{Cc}]+$/u)
const key = label.max(48).regex(/^[\p{L}\p{M}\d _.-]+$/u)
const source = label.refine((k) => sources.some((s) => s.sourceId === k))
const list = z.array(label).max(8)
const qSchema = z
  .strictObject({
    id: key,
    type: z.enum(questionTypes),
    prompt: label,
    options: list,
    stems: list,
    answers: list.min(1),
    explanation: label,
    chapter: z.int().min(0).max(3),
    pool: z.enum(['practice', 'ranked']),
    difficulty: z.int().min(1).max(3),
    seconds: z.int().min(15).max(180),
    asset: z.string().max(80),
    alt: z
      .string()
      .max(400)
      .regex(/^[^<>]*$/u),
    sources: z.array(source).min(1).max(8),
    topic: label,
    objective: label,
  })
  .refine((r) => r.chapter < 3 || r.pool === 'practice')
const card = z.strictObject({ id: key, effect: cardSchema, name: key, source })
const campaign = z
  .strictObject({
    id: key,
    chapter: z.int().min(0).max(2),
    name: key,
    brief: label,
    source,
    terrain: z.enum(['forest', 'city', 'delta']),
    units: z.literal(campaignAtlas.units.id),
    vehicle: z.literal(campaignAtlas.vehicle.id),
    target: z.int().min(80).max(100).default(100),
    stock: z.int().min(120).max(150).default(120),
    bank: z.int().min(0).max(2).optional(),
    pack: z.enum(['standard', 'care', 'supply']).default('standard'),
  })
  .refine((r) => r.terrain === ['forest', 'city', 'delta'][r.chapter])
const shapes = { questions: qSchema, cards: card, campaigns: campaign }
type Bundle = {
  questions: PrivateItem[]
  cards: z.infer<typeof card>[]
  campaigns: z.infer<typeof campaign>[]
}
export const demo: Bundle = {
  questions: bank,
  cards: cardSchema.options.map((effect) => ({
    id: effect,
    effect,
    name: cardInfo[effect][0],
    source: 'VN01',
  })),
  campaigns: chapters.map((c, i) =>
    campaign.parse({
      id: 'chuong-' + (i + 1),
      name: c.name,
      chapter: i,
      brief: c.brief,
      source: c.source.slice(0, 4),
      terrain: ['forest', 'city', 'delta'][i],
      units: campaignAtlas.units.id,
      vehicle: campaignAtlas.vehicle.id,
      bank: i,
    }),
  ),
}
export function catalogRows(bundle: Bundle, group: Group): RecordData[] {
  if (group !== 'questions') return bundle[group]
  return bundle.questions.map((q) => ({
    id: q.id,
    type: q.type,
    prompt: q.prompt,
    options: q.interaction.options,
    stems: q.interaction.stems,
    answers: q.rubric.answers,
    explanation: q.rubric.explanation,
    chapter: q.chapterId,
    pool: q.pool,
    difficulty: q.difficulty,
    seconds: q.timeLimitSeconds,
    asset: q.assetRefs[0] ?? '',
    alt: q.publicAccessibilityText,
    sources: q.sourceRefs,
    topic: q.topicTags[0],
    objective: q.learningObjective,
  }))
}
function privateQuestion(row: RecordData, version: string, at: number, author: string) {
  const q = qSchema.parse(row),
    date = new Date(at).toISOString().slice(0, 10)
  return questionSchema.parse({
    id: q.id,
    revisionId: q.id + '.' + version,
    type: q.type,
    locale: 'vi',
    prompt: q.prompt,
    interaction: { options: q.options, stems: q.stems },
    chapterId: q.chapter,
    pool: q.pool,
    topicTags: [q.topic],
    curriculumTags: ['VNR202'],
    difficulty: q.difficulty,
    learningObjective: q.objective,
    points: 1,
    timeLimitSeconds: q.seconds,
    assetRefs: q.asset ? [q.asset] : [],
    publicAccessibilityText: q.alt,
    sourceRefs: q.sources,
    reviewStatus: 'DEMO_REVIEWED',
    authorId: author,
    createdAt: date,
    updatedAt: date,
    publishedVersionId: version,
    rubric: { answers: q.answers, explanation: q.explanation },
  })
}
export function compile(current: Bundle, draft: Draft, version: string, at: number) {
  const { group, items, author } = draft
  const rest = current[group].filter((r) => !items.some((i) => i.id === r.id))
  const added = items.map((r) =>
    group === 'questions' ? privateQuestion(r, version, at, author) : shapes[group].parse(r),
  )
  const bundle = { ...current, [group]: [...added, ...rest] }
  if (Buffer.byteLength(JSON.stringify(bundle)) > 700000) throw new Failure(400)
  return bundle
}
export function parseBatch(group: Group, text: string, format: 'JSON' | 'CSV', bundle: Bundle) {
  const issues: string[] = [],
    items: RecordData[] = []
  let values: unknown[]
  try {
    values =
      format === 'CSV'
        ? parse(text, {
            bom: true,
            columns: true,
            skip_empty_lines: true,
            cast: (value: string, ctx) => {
              if (typeof ctx.column !== 'string') return value
              if (['seconds', 'chapter', 'difficulty', 'target', 'stock', 'bank'].includes(ctx.column))
                return /^\d+$/.test(value) ? Number(value) : value
              if (['stems', 'sources', 'options', 'answers'].includes(ctx.column))
                return value ? value.split('|') : []
              return value
            },
          })
        : JSON.parse(text)
    if (!Array.isArray(values) || !values.length || values.length > 25) throw Error()
  } catch {
    return { items, issues: ['Cần từ 1 đến 25 dòng JSON hoặc CSV hợp lệ.'] }
  }
  const keys = new Set<string>(),
    prompts = new Set<string>()
  for (const [i, val] of values.entries()) {
    const result = shapes[group].safeParse(val)
    const prefix = 'Dòng ' + (i + 1) + ' · '
    if (!result.success) {
      issues.push(
        prefix +
          'Kiểm tra ' +
          (result.error.issues.map((e) => e.path.join('.')).join(', ') || 'cấu trúc hoặc tham chiếu'),
      )
      continue
    }
    const data = result.data
    if (keys.has(normalize(data.id))) issues.push(prefix + 'Trùng mã trong lô.')
    keys.add(normalize(data.id))
    if (
      'terrain' in data &&
      bundle.campaigns.some((c) => c.id === data.id && c.chapter !== data.chapter)
    )
      issues.push(prefix + 'Không chuyển mã sang chương khác.')
    if ('effect' in data && bundle.cards.some((c) => c.id === data.id && c.effect !== data.effect))
      issues.push(prefix + 'Không thay hiệu ứng của mã thẻ.')
    if ('prompt' in data) {
      const old = bundle.questions.find((q) => q.id === data.id)
      if (old && (old.pool !== data.pool || old.chapterId !== data.chapter))
        issues.push(prefix + 'Không chuyển mã giữa chương hoặc kho.')
      if (
        prompts.has(normalize(data.prompt)) ||
        bundle.questions.some((q) => q.id !== data.id && normalize(q.prompt) === normalize(data.prompt))
      )
        issues.push(prefix + 'Trùng nội dung câu hỏi.')
      prompts.add(normalize(data.prompt))
      try {
        privateQuestion(data, 'check', 0, 'check')
      } catch {
        issues.push(prefix + 'Kiểm tra đáp án, phương án, tranh và mô tả.')
      }
    }
    items.push(data)
  }
  return { items, issues }
}
export function decorate(learn: Learning, bundle: Bundle, chapter: number) {
  const c = bundle.campaigns.find((item) => item.chapter === chapter)!
  const s = sources.find((r) => r.sourceId === c.source)!
  learn.intro = { name: c.name, brief: c.brief, source: s.sourceId + ' · ' + s.title, url: s.url }
  learn.cardLabels = Object.fromEntries([...bundle.cards].reverse().map((r) => [r.effect, r.name]))
}
type Reader = Pick<Transaction, 'get'>
export async function readRelease(
  db: Firestore,
  tx: Reader | undefined,
  version: string,
): Promise<Bundle> {
  if (version === 'demo-1') return demo
  const ref = db.doc('releases/' + version)
  const doc = tx ? await tx.get(ref) : await ref.get()
  if (!doc.exists) throw new Failure(404)
  return doc.get('bundle') as Bundle
}
export function selected(bundle: Bundle, chapter: number, ranked = false) {
  return bundle.questions.filter(
    (q) => q.chapterId === chapter && q.pool === (ranked ? 'ranked' : 'practice'),
  )
}
