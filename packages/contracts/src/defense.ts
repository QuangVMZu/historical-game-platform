import { z } from 'zod'
import {
  kinds,
  type Battle,
  type Score,
  type Victory,
  type RecordWave,
  type versions,
  type legacyVersions,
} from '../../game-rules/src/defense'
import type { DefensePrompt, Feedback } from './defense-content'
const id = z.string().regex(/^[a-zA-Z0-9]{20}$/)
const site = z.int().min(0).max(9)
export const mode = z.enum(['solo', 'tutorial', 'practice'])
export const playAction = z.discriminatedUnion('type', [
  z.strictObject({ type: z.enum(['NEXT', 'START', 'PAUSE', 'RESUME', 'RETRY', 'ABANDON']) }),
  z.strictObject({
    type: z.literal('ANSWER'),
    question: z.string().length(24),
    option: z.union([z.string().length(24), z.array(z.string().length(24)).min(2).max(3)]).nullable(),
  }),
  z.strictObject({ type: z.literal('BUY'), kind: z.enum(kinds), site }),
  z.strictObject({ type: z.enum(['UPGRADE', 'SELL']), site }),
])
export const defenseRequest = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('HOME'), after: id.optional() }),
  z.strictObject({ op: z.literal('RANK'), run: id }),
  z.strictObject({ op: z.literal('REPLAY'), attempt: id }),
  z.strictObject({ op: z.literal('READ'), run: id }),
  z.strictObject({ op: z.literal('CREATE'), mode, campaign: z.int().min(0).max(2) }),
  z.strictObject({ op: z.literal('DO'), run: id, revision: z.int().nonnegative(), action: playAction }),
])
export type Intent = z.infer<typeof defenseRequest>
export type Action = z.infer<typeof playAction>
export type Mode = z.infer<typeof mode>
export type Mark = {
  wave: number
  tier: number
  correct: boolean
  skipped: boolean
  points: number
  credits: number
}
export type Run = {
  id: string
  attempt: string
  mode: Mode
  release: string
  pins: typeof versions | typeof legacyVersions
  revision: number
  battle: Battle
  answers: Mark[]
  waves: RecordWave[]
  wins: Victory[]
  score: Score | null
  question: DefensePrompt | null
  feedback: (Feedback & Mark) | null
  paused: boolean
  starts: number
  at: number
  closed: boolean
}
export type HistoryRow = {
  run: string
  attempt: string
  campaign: number
  mode: Mode
  hp: number
  wave: number
  phase: string
  at: number
  release: string
  total: number | null
  correct: number
}
export type HomeData = {
  solo: Run | null
  practice: Run | null
  tutorial: Run | null
  after?: string
  history: HistoryRow[]
}
export type Ranking = { id: string; name: string; score: Score; rank: number }
export type ReplayData = {
  record: HistoryRow
  boards: Battle[]
  waves: RecordWave[]
  digest: string
  answers: Mark[]
}
