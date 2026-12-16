import { z } from 'zod'
import { randomUUID, randomInt } from 'node:crypto'
import sources from '../../../content/history/sources.json'
import a from '../../../content/history/private/part0.json'
import b from '../../../content/history/private/part1.json'
import c from '../../../content/history/private/part2.json'
import d from '../../../content/history/private/part3.json'
import {
  questionTypes,
  type Question,
  type QuizResult,
  type Card,
  submission,
} from '../../../packages/game-rules/src/education'
import { Failure } from './errors'
export const normalize = (value: string) =>
  value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('vi')
const label = z.string().trim().min(1).max(500)
const distinct = z
  .array(label)
  .max(8)
  .refine((arr) => new Set(arr.map(normalize)).size === arr.length)
export const questionSchema = z
  .strictObject({
    id: label,
    revisionId: label,
    type: z.enum(questionTypes),
    locale: z.literal('vi'),
    prompt: label,
    interaction: z.strictObject({ options: distinct, stems: distinct }),
    chapterId: z.int().min(0).max(3),
    pool: z.enum(['practice', 'ranked']),
    topicTags: z.array(label).min(1),
    curriculumTags: z.array(label).min(1),
    difficulty: z.int().min(1).max(3),
    learningObjective: label,
    points: z.literal(1),
    timeLimitSeconds: z.int().min(15).max(180),
    assetRefs: z
      .array(
        z.union([
          z.enum(['/rung.png', '/pho.png', '/dong.png', '/truong-son.png', 'viet-nam-schematic']),
          z.string().regex(/^media:[a-zA-Z0-9]{20}$/),
        ]),
      )
      .max(1),
    publicAccessibilityText: z.string().max(400),
    sourceRefs: z.array(label.refine((id) => sources.some((r) => r.sourceId === id))).min(1),
    reviewStatus: z.enum(['SOURCE_CHECKED_BY_AGENT', 'DEMO_REVIEWED']),
    authorId: label,
    createdAt: z.iso.date(),
    updatedAt: z.iso.date(),
    publishedVersionId: label,
    rubric: z.strictObject({ answers: distinct, explanation: label }),
  })
  .refine((q) => {
    const { stems, options } = q.interaction,
      keys = q.rubric.answers
    const media = q.type === 'image' || q.type === 'map'
    if (
      !keys.length ||
      media !== Boolean(q.assetRefs.length) ||
      media !== Boolean(q.publicAccessibilityText)
    )
      return false
    if (
      q.type === 'map' &&
      !options.every((o) => ['Hà Nội', 'Hải Phòng', 'Huế', 'Đà Nẵng', 'Sài Gòn', 'Cà Mau'].includes(o))
    )
      return false
    if ((q.type === 'map') !== q.assetRefs.includes('viet-nam-schematic')) return false
    if (q.type === 'short' || q.type === 'fill')
      return !options.length && !stems.length && keys.every((v) => v.length <= 160)
    if (options.length < 2 || keys.some((k) => !options.includes(k))) return false
    if (q.type === 'match') return keys.length === options.length && stems.length === keys.length
    if (stems.length) return false
    if (q.type === 'timeline') return options.length === keys.length
    if (q.type === 'multiple') return keys.length >= 2 && keys.length < options.length
    return (
      keys.length === 1 &&
      (q.type !== 'boolean' ||
        (options.length === 2 && options.includes('Đúng') && options.includes('Sai')))
    )
  })
export type PrivateItem = z.infer<typeof questionSchema>
export const bank = z
  .array(questionSchema)
  .min(120)
  .refine(
    (arr) =>
      new Set(arr.map((r) => r.id)).size === arr.length &&
      new Set(arr.map((r) => normalize(r.prompt))).size === arr.length,
  )
  .parse([...a, ...b, ...c, ...d])
export function pool(chapter: number, ranked = false) {
  return bank.filter((q) => q.chapterId === chapter && q.pool === (ranked ? 'ranked' : 'practice'))
}
export function issue(q: PrivateItem, at: number, timed: boolean): Question {
  const { id, revisionId, type, prompt, assetRefs, publicAccessibilityText, sourceRefs } = q
  const options = q.interaction.options.map((label) => ({ id: randomUUID(), label }))
  for (let i = options.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[options[i], options[j]] = [options[j], options[i]]
  }
  return {
    id,
    revisionId,
    type,
    prompt,
    assetRefs,
    publicAccessibilityText,
    sourceRefs,
    stems: q.interaction.stems,
    options,
    attemptId: randomUUID(),
    expiresAt: timed ? at + q.timeLimitSeconds * 1000 : null,
  }
}
export function grade(
  q: Question,
  input: z.infer<typeof submission>,
  at: number,
  turn: number,
  items = bank,
): QuizResult {
  const row = items.find((r) => r.revisionId === q.revisionId)
  if (!row || input.attemptId !== q.attemptId) throw new Failure(409)
  const { answers, explanation } = row.rubric
  const v = input.response
  const missed = v === null || (q.expiresAt !== null && at >= q.expiresAt)
  let correct = false
  if (!missed) {
    if (q.type === 'fill' || q.type === 'short') {
      if (typeof v !== 'string') throw new Failure(400)
      correct = answers.some((a) => normalize(a) === normalize(v))
    } else {
      if (
        !Array.isArray(v) ||
        new Set(v).size !== v.length ||
        (!['multiple', 'match', 'timeline'].includes(q.type) && v.length !== 1) ||
        (['match', 'timeline'].includes(q.type) && v.length !== answers.length)
      )
        throw new Failure(400)
      const selected = v.map((id) => q.options.find((o) => o.id === id)?.label)
      if (selected.includes(undefined)) throw new Failure(400)
      correct =
        answers.length === selected.length &&
        answers.every((a, i) => (q.type === 'multiple' ? selected.includes(a) : selected[i] === a))
    }
  }
  const cards: Card[][] = [
    ['LOGISTICS', 'SHIELD', 'SPIRIT'],
    ['RESTORE', 'COORDINATE', 'LOGISTICS'],
    ['SHIELD', 'COORDINATE', 'RESTORE'],
  ]
  const solution =
    q.type === 'match'
      ? q.stems.map((s, i) => s + ' → ' + answers[i]).join(' • ')
      : answers.join(q.type === 'timeline' ? ' → ' : ' · ')
  return {
    id: q.id,
    attemptId: q.attemptId,
    outcome: missed ? 'missed' : correct ? 'correct' : 'wrong',
    explanation,
    solution,
    cards: correct ? cards[turn % 3] : ['BASE'],
  }
}
