import { test, expect } from 'vitest'
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { bank, issue, pool, grade, questionSchema } from '../apps/functions/src/questions'
import {
  questionTypes,
  reward,
  cardSchema,
  submission,
  points,
  chapterScore,
  summarize,
  standings,
  type QuizResult,
} from '../packages/game-rules/src/education'
import { begin } from '../packages/game-rules/src/campaign'
import { duration, advance, act } from '../packages/game-rules/src/simulation'
import sources from '../content/history/sources.json'
const dir = (process.env.QA_DIR || '.local/qa') + '/content'
test('validates private items, references, assets, pool separation and a fair ranked schedule', () => {
  const paths = readdirSync('apps/web/dist/assets').filter((p) => p.endsWith('.js'))
  const bundles = paths.map((p) => readFileSync('apps/web/dist/assets/' + p, 'utf8')).join('')
  const report = bank.map((q) => {
    const eligible = questionSchema.parse(q)
    for (const asset of eligible.assetRefs)
      if (asset !== 'viet-nam-schematic') expect(existsSync('apps/web/public' + asset)).toBe(true)
    expect(bundles.includes(eligible.rubric.explanation)).toBe(false)
    if (q.pool === 'ranked') expect(bundles.includes(q.prompt)).toBe(false)
    return {
      id: q.id,
      revision: q.revisionId,
      topic: q.topicTags,
      chapter: q.chapterId,
      pool: q.pool,
      type: q.type,
      sourceRefs: q.sourceRefs,
      status: q.reviewStatus,
      eligible: true,
    }
  })
  expect(bank).toHaveLength(120)
  expect(new Set(bank.map((r) => r.revisionId)).size).toBe(120)
  expect(new Set(bank.flatMap((r) => r.sourceRefs))).toEqual(new Set(sources.map((s) => s.sourceId)))
  for (const chapter of [0, 1, 2]) {
    expect(pool(chapter)).toHaveLength(15)
    expect(pool(chapter, true)).toHaveLength(15)
    expect(pool(chapter, true).map((q) => [q.type, q.points, q.difficulty, q.timeLimitSeconds])).toEqual(
      pool(0, true).map((q) => [q.type, q.points, q.difficulty, q.timeLimitSeconds]),
    )
    expect(new Set([...pool(chapter), ...pool(chapter, true)].map((q) => q.type))).toEqual(
      new Set(questionTypes),
    )
  }
  expect(pool(3)).toHaveLength(30)
  expect(pool(3, true)).toHaveLength(0)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    dir + '/coverage.json',
    JSON.stringify({ report, files: paths, generated: new Date(), teacherApproved: false }, null, 2),
  )
})
test('schema rejects ambiguous interactions, unsourced facts, unsupported media and empty rubrics', () => {
  const q = bank[0]
  for (const item of [
    { sourceRefs: ['missing'] },
    { id: '' },
    { interaction: { options: ['x', 'x'], stems: [] } },
    { assetRefs: ['/rung.png'] },
    { type: 'image' },
    { type: 'map', assetRefs: ['/rung.png'], publicAccessibilityText: 'map' },
    { rubric: { answers: [], explanation: 'x' } },
    { interaction: { options: ['x', 'y'], stems: [] } },
    { interaction: { ...q.interaction, stems: ['x'] } },
    { type: 'match' },
    { type: 'multiple' },
    { type: 'boolean' },
    { type: 'timeline' },
  ])
    expect(questionSchema.safeParse({ ...q, ...item }).success).toBe(false)
  for (const response of ['', ' '.repeat(4), 'x'.repeat(161), [], {}, new Array(9).fill('a')])
    expect(submission.safeParse({ attemptId: crypto.randomUUID(), response }).success).toBe(false)
})
test.each(questionTypes)(
  'grades %s deterministically and rejects wrong shape or expired inputs',
  (type) => {
    for (const row of bank.filter((x) => x.type === type)) {
      const q = issue(row, 100, true),
        { answers } = row.rubric
      expect(JSON.stringify(q)).not.toMatch(/rubric|explanation|solution|correct/i)
      const text = ['short', 'fill'].includes(type)
      const opts = answers.map((v) => q.options.find((o) => o.label === v)?.id ?? '')
      const good = text
        ? '  ' + answers[0].normalize('NFD').toUpperCase().replaceAll(' ', '   ') + ' '
        : opts
      const wrong = text
        ? 'không phù hợp'
        : type === 'multiple'
          ? opts.slice(1)
          : ['timeline', 'match'].includes(type)
            ? opts.slice().reverse()
            : [q.options.find((o) => o.id !== opts[0])!.id]
      const check = (response: string | string[] | null, at = 60099) =>
        grade(q, { attemptId: q.attemptId, response }, at, 0)
      expect(check(good).outcome).toBe('correct')
      expect(check(wrong).outcome).toBe('wrong')
      expect(check(null).outcome).toBe('missed')
      expect(check(good, 60100).outcome).toBe('missed')
      expect(() => check(text ? ['bad'] : 'bad')).toThrow()
      expect(() => grade(q, { attemptId: 'other', response: null }, 0, 0)).toThrow()
      if (!text) {
        expect(() => check(['a', 'a'])).toThrow()
        expect(() => check(opts.map(() => crypto.randomUUID()))).toThrow()
      }
      if (['match', 'timeline'].includes(type)) expect(() => check(opts.slice(1))).toThrow()
      if (type === 'single') expect(() => check(q.options.map((o) => o.id))).toThrow()
    }
  },
)
const base = begin({ chapter: 0, difficulty: 'standard', mode: 'campaign', pace: 'full' }, 2)
test('bounded card benefits and expiration', () => {
  const s = { ...base, hp: 51, shield: 38, morale: 95, supplies: 995 }
  const effects = cardSchema.options.map((k) => reward(s, k))
  expect(effects.map((x) => x.supplies)).toEqual([999, 995, 995, 995, 995, 999])
  expect(effects[1].shield).toBe(40)
  expect(effects[2].morale).toBe(100)
  expect(effects[3].hp).toBe(61)
  expect(reward(base, 'CREDIT').supplies).toBe(130)
  expect(s.hp).toBe(51)
  expect(duration(effects[4])).toBe(452)
  expect(duration(advance(act(effects[4], { type: 'START_SEGMENT' }), 452))).toBe(500)
  for (const phase of ['LOST', 'RUNNING'] as const)
    expect(() => reward({ ...s, phase }, 'RESTORE')).toThrow()
})
test('fixed point scoring, time boundaries, penalties, missing future credits and sports ties', () => {
  const all = (v: number) => ({ K: v, M: v, R: v, T: v, A: v })
  expect(points({ K: 85, M: 90, R: 70, T: 80, A: 60 })).toBe(8250)
  expect(points(all(0))).toBe(0)
  expect(points(all(100))).toBe(10000)
  expect(points(all(1 / 3))).toBe(33)
  for (const bad of [-1, 101, Number.MAX_VALUE, Infinity, NaN]) expect(() => points(all(bad))).toThrow()
  const won = { ...base, phase: 'WON' as const, delivered: 18, tick: 2800 }
  const h = Array.from({ length: 3 }, () => ({
    outcome: 'correct' as const,
    id: 'a',
    attemptId: 'b',
    explanation: 'ok',
    solution: 'yes',
    cards: [],
  }))
  expect(() => chapterScore(base, [], 0)).toThrow()
  expect(() => chapterScore({ ...won, config: { ...base.config, deadline: 2800 } }, [], 0)).toThrow()
  expect(() => summarize([], 0)).toThrow()
  const first = chapterScore(won, h, 0)
  expect(first.T).toBe(100)
  expect(chapterScore({ ...won, tick: 3600 }, [], 0).T).toBe(0)
  const fail = chapterScore(
    { ...won, phase: 'LOST' },
    [{ ...h[0], outcome: 'wrong' }] as QuizResult[],
    0,
  )
  expect(fail).toMatchObject({ M: 0, A: 0, T: 0, wrong: 1, missed: 2 })
  const partial = summarize([first])
  expect(partial.total).toBe(3333)
  expect(partial.missed).toBe(6)
  const complete = summarize([first, { ...first, chapter: 1 }, { ...first, chapter: 2 }])
  expect(complete.total).toBe(10000)
  expect(complete.achievements.length).toBe(3)
  expect(summarize([first], 1).completed).toBe(true)
  const sorted = standings(
    [
      complete,
      complete,
      { ...complete, ticks: 8500 },
      partial,
      { ...complete, K: 99 },
      { ...complete, M: 98 },
      { ...complete, completed: false },
    ].map((score, i) => ({ score, id: ['z', 'a', 'c', 'q', 'd', 'e', 'f'][i] })),
  )
  expect(sorted.map((r) => r.id)).toEqual(['a', 'z', 'c', 'f', 'e', 'd', 'q'])
  expect(sorted.map((r) => r.rank)).toEqual([1, 1, 3, 4, 5, 6, 7])
})
