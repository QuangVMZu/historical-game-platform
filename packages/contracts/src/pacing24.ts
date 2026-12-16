import { z } from 'zod'
import { durations, type Battle } from '../../game-rules/src/defense'

const seconds = z.int().min(1).max(180)
const speed = z.union([z.literal(1), z.literal(1.5), z.literal(2)])
export const automation = z.strictObject({
  answers: z.boolean(),
  ready: z.boolean(),
  resolved: z.boolean(),
  next: z.boolean(),
})
export const baseTiming = z.strictObject({
  preview: seconds,
  questions: z.tuple([seconds, seconds, seconds]),
  placement: seconds,
  countdown: seconds,
  actions: z.tuple([seconds, seconds, seconds, seconds, seconds]),
  recap: seconds,
  speed,
})
export const paceChoice = z.discriminatedUnion('preset', [
  z.strictObject({ preset: z.enum(['Standard', 'Fast', 'Presentation']), auto: automation.optional() }),
  z.strictObject({ preset: z.literal('Custom'), base: baseTiming, auto: automation.optional() }),
])
export type PaceChoice = z.infer<typeof paceChoice>
export type BaseTiming = z.infer<typeof baseTiming>
export type Auto = z.infer<typeof automation>
export const modeName = {
  Standard: 'Tiêu chuẩn',
  Fast: 'Nhanh',
  Presentation: 'Thuyết trình',
  Custom: 'Tùy chỉnh',
}
function fixed(b: BaseTiming) {
  Object.freeze(b.questions)
  Object.freeze(b.actions)
  return Object.freeze(b)
}
export const presets = Object.freeze({
  Standard: fixed({
    preview: 5,
    questions: [15, 15, 17],
    placement: 30,
    countdown: 3,
    actions: [36, 39, 42, 45, 48],
    recap: 4,
    speed: 1,
  }),
  Fast: fixed({
    preview: 3,
    questions: [10, 10, 12],
    placement: 15,
    countdown: 2,
    actions: [25, 28, 30, 32, 35],
    recap: 3,
    speed: 1,
  }),
  Presentation: fixed({
    preview: 2,
    questions: [9, 9, 12],
    placement: 10,
    countdown: 2,
    actions: [10, 12, 14, 16, 18],
    recap: 2,
    speed: 1,
  }),
})
export function resolvePace(choice: PaceChoice = { preset: 'Presentation' }) {
  const { preset, auto } = choice,
    on = preset === 'Presentation'
  const base = baseTiming.parse(choice.preset === 'Custom' ? choice.base : presets[choice.preset])
  const actionsMs = base.actions.map((x) => Math.round((x * 1000) / base.speed))
  return {
    version: '2.4' as const,
    preset,
    base,
    actionsMs,
    auto: auto ? { ...auto } : { answers: on, ready: on, resolved: on, next: on },
  }
}
export type Pacing = ReturnType<typeof resolvePace>
export type Cut = { index: number; end: number; cause: 'answers' | 'ready' | 'resolved' }
export type Moment = {
  index: number
  start: number
  end: number
  phase: Battle['phase']
  wave: number
  tier: number
}
export function timeline(p: Pacing, cuts: Cut[] = []) {
  const windows: Moment[] = []
  const base = p.base
  let start = 0
  const step = (wave: number, phase: Moment['phase'], ms: number, tier = -1) => {
    const index = windows.length,
      end = cuts.find((x) => x.index === index)?.end ?? start + ms
    windows.push({ index, start, end, phase, wave, tier })
    start = end
  }
  p.actionsMs.forEach((action, wave) => {
    step(wave, 'PREVIEW', base.preview * 1000)
    base.questions.forEach((s, i) => step(wave, 'QUESTION', s * 1000, i))
    step(wave, 'PREPARE', base.placement * 1000)
    step(wave, 'COUNTDOWN', base.countdown * 1000)
    step(wave, 'ACTIVE', action)
    step(wave, 'SETTLE', base.recap * 1000)
  })
  return { windows, duration: start }
}
export function estimate(p: Pacing, linked: boolean) {
  const n = linked ? 3 : 1,
    play = timeline(p).duration * n
  return { play, withStarts: play + n * 3000 + (linked && p.auto.next ? 10000 : 0) }
}
// Use the original unshortened duration as divisor, even if all simulations finish early.
export const toTick = (p: Pacing, wave: number, ms: number) =>
  Math.min(durations[wave], Math.floor((Math.max(0, ms) * durations[wave]) / p.actionsMs[wave]))
export const toTime = (p: Pacing, wave: number, tick: number) =>
  Math.ceil((tick * p.actionsMs[wave]) / durations[wave])
export type SharedRow = { rank: number; name: string; score: number }
export type Projection24 = {
  revision: number
  title: string
  chapter: number
  phase: string
  paused: boolean
  final: boolean
  cancelled: boolean
  early: boolean
  rows: SharedRow[]
}
export function newer(
  previous: { revision: number; standing?: number; resultRevision?: number },
  next: { revision: number; standing?: number; resultRevision?: number },
) {
  return (
    (!previous.resultRevision || !!next.resultRevision) &&
    next.revision >= previous.revision &&
    (next.standing ?? 0) >= (previous.standing ?? 0)
  )
}
