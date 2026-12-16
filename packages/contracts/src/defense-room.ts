import { paceChoice, timeline, type Pacing, type Cut } from './pacing24'
import { z } from 'zod'
import { enterRoom, makeRoom, type Room } from './room'
import {
  durations,
  legacyDurations,
  legacyVersions,
  tickMs,
  type Battle,
  type RecordWave,
} from '../../game-rules/src/defense'
import type { DefensePrompt, Feedback } from './defense-content'

const id = z.string().regex(/^[a-zA-Z0-9]{20}$/),
  revision = z.int().nonnegative()
const action = { id, revision, wave: z.int().min(0).max(4) }
const site = z.int().min(0).max(11)
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/)
const option = z.string().regex(/^[\w-]{24}$/)
export const roomNickname = z
  .string()
  .max(120)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)
  .transform((s) => s.normalize('NFC').trim().replace(/\s+/gu, ' '))
  .refine((s) => {
    const chars = [...s]
    return (
      chars.length >= 2 &&
      chars.length <= 24 &&
      /[\p{L}\p{N}]/u.test(s) &&
      !/[\u115F\u1160\u2800\u3164\uFFA0]/u.test(s)
    )
  })
export const classroomIntent = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('HISTORY'), cursor: id.optional() }),
  z.strictObject({ type: z.literal('RELEASES') }),
  makeRoom
    .pick({ title: true, chapter: true, capacity: true, allowSpectators: true, phrase: true })
    .extend({
      type: z.literal('CREATE'),
      timing: paceChoice.optional(),
      linked: z.boolean().optional(),
      locked: z.boolean().optional(),
      code: code.optional(),
      version: z
        .string()
        .regex(/^[a-zA-Z0-9_-]{1,120}$/)
        .optional(),
    }),
  enterRoom.extend({ type: z.literal('JOIN'), nickname: roomNickname.optional() }),
  z.strictObject({ type: z.literal('LOOKUP'), code }),
  z.strictObject({ type: z.literal('MONITOR'), id, known: z.record(z.uuid(), revision).optional() }),
  z.strictObject({ type: z.literal('PROJECT'), id }),
  z.strictObject({ type: z.literal('HOLD'), id, revision }),
  z.strictObject({ type: z.literal('BATTLE_READY'), ...action, attemptId: z.string().max(90) }),
  z.strictObject({ type: z.literal('PULSE'), id }),
  z.strictObject({ type: z.literal('NEXT'), id, revision }),
  z.strictObject({ type: z.literal('VIEW'), id }),
  z.strictObject({ type: z.literal('REPLAY'), id }),
  z.strictObject({ type: z.literal('LEAVE'), id }),
  z.strictObject({ type: z.literal('EXPORT'), id, format: z.enum(['csv', 'xlsx']) }),
  z.strictObject({ type: z.literal('READY'), id, ready: z.boolean() }),
  z.strictObject({
    type: z.enum(['START', 'PAUSE', 'RESUME', 'END', 'ARCHIVE', 'CANCEL', 'LOCK', 'UNLOCK']),
    id,
    revision,
  }),
  z.strictObject({ type: z.literal('KICK'), id, revision, pid: z.uuid() }),
  z.strictObject({
    type: z.literal('ANSWER'),
    ...action,
    prompt: z.string().min(1).max(180),
    option: z.union([option, z.array(option).min(2).max(3)]).nullable(),
  }),
  z.strictObject({
    type: z.literal('BUY'),
    ...action,
    site,
    kind: z.enum([
      'MILITIA',
      'REGULAR',
      'GUERRILLA',
      'ARMOR',
      'MORTAR',
      'AIR_GUARD',
      'BREAKER',
      'LOGISTICS',
      'MEDICAL',
      'ENGINEERS',
    ]),
  }),
  z.strictObject({ type: z.enum(['SELL', 'UPGRADE']), ...action, site }),
  z.strictObject({ type: z.literal('ABANDON'), ...action }),
])
export type ClassroomIntent = z.infer<typeof classroomIntent>
export type PlayIntent = Extract<ClassroomIntent, { wave: number }>
// The combat reducer owns the active ticks. Every viewer and the server derive the
// same half-open classroom windows from the immutable version pinned at creation.
function schedule(ticks: readonly number[]) {
  let start = 0
  const steps: { phase: Battle['phase']; wave: number; tier: number; start: number; end: number }[] = []
  for (const [wave, active] of ticks.entries()) {
    const step = (phase: Battle['phase'], seconds: number, tier = -1) => {
      const end = start + seconds * 1000
      steps.push({ phase, wave, tier, start, end })
      start = end
    }
    step('PREVIEW', 5)
    for (let tier = 0; tier < 3; tier++) step('QUESTION', 25, tier)
    step('PREPARE', 30)
    step('COUNTDOWN', 3)
    step('ACTIVE', (active * tickMs) / 1000)
    step('SETTLE', 4)
  }
  return { windows: steps, duration: start }
}
export const currentSchool = schedule(durations),
  legacySchool = schedule(legacyDurations),
  pauseLimit = 600000
export const { windows, duration } = currentSchool
export function schoolSchedule(r: Classroom) {
  if (r.pacing) return timeline(r.pacing, r.cuts)
  return r.versions.rules === legacyVersions.rules ? legacySchool : currentSchool
}
export type Clock = { elapsed: number; index: number; closes: number }
export type Pinned = {
  schema: string
  rules: string
  maps: string
  economy: string
  scoring: string
  art: string
  content: string
  combat?: string
  timing?: string
  balance?: string
}
export type Classroom = Room & {
  pacing?: Pacing
  cuts?: Cut[]
  standing?: number
  handoff?: number
  held?: boolean
  stopReason?: 'END' | 'COMPLETE'
  phase24?: { index: number; opened: number; deadline: number; cause: string; chapter: number }
  versions: Pinned
  pauseLog: { offset: number; ms: number }[]
  closedAt?: number
  linked?: boolean
  matchIds?: string[]
  between?: boolean
  resultRevision?: number
  eventStarts?: number
  finalizedAt?: number
}
export type ClassLookup = Pick<
  Classroom['settings'],
  'title' | 'chapter' | 'capacity' | 'allowSpectators'
> &
  Pick<Classroom, 'pacing' | 'version' | 'protected' | 'locked' | 'state'> & {
    occupied: number
    linked: boolean
  }
export type ClassPulse = { submitted: number; total: number; now: number; revision: number }
export function schoolClock(r: Classroom, now: number): Clock {
  const { duration, windows } = schoolSchedule(r)
  const elapsed = r.starts
    ? Math.min(duration, Math.max(-3000, (r.closedAt ?? (r.pauseAt || now)) - r.starts - r.frozen))
    : -3000
  const index =
    elapsed < 0 ? -1 : elapsed >= duration ? windows.length : windows.findIndex((w) => w.end > elapsed)
  return {
    elapsed,
    index,
    closes: r.starts + r.frozen + (windows[index]?.end ?? (index < 0 ? 0 : duration)),
  }
}
export type ClassState = 'PLAYING' | 'LOST' | 'WON' | 'ABANDONED'
export const statuses = {
  PLAYING: 'Đang thi',
  LOST: 'Thất bại',
  WON: 'Hoàn thành',
  ABANDONED: 'Đã dừng',
}
export type LiveClassRow = { id: string; revision: number; status: ClassState; wave: number; hp: number }
export type Counts = {
  correct: number
  wrong: number
  skipped: number
  expired: number
  unanswered: number
  unissued: number
}
export type ClassWave = Counts & { wave: number; knowledge: number; defense: number }
export type ClassSplit = Counts & {
  chapter: number
  status: ClassState
  hp: number
  knowledge: number
  defense: number
  waves: ClassWave[]
}
export type TeacherRow = LiveClassRow &
  Counts & {
    name: string
    knowledge: number
    defense: number
    pending: number
    submitted: number
    resolved: number
    totalSlots: number
    rank?: number
    scoreReachedAt?: number
    battleReady?: boolean
    provisional: number
    lastSync: number
    chapters: ClassSplit[]
  }
export type ClassResult = LiveClassRow &
  Counts & {
    name: string
    rank: number | null
    score: number | null
    knowledge: number
    defense: number
    prevented: number
    leaked: number
    digest: string
    scoreReachedAt?: number
    subtotal?: number
    chapters?: Omit<ClassSplit, 'waves'>[]
  }
export type Delta = { correct: boolean; points: number; credits: number }
export type ClassReview = { prompt: string; choice: string; outcome: string } & Feedback
export type PlayView = {
  settlements?: {
    wave: number
    prevented: number
    leaked: number
    total: number
    hp: number
    tick: number
    defense: number
    combat?: RecordWave['combat']
  }[]
  battleReady?: boolean
  attemptId: string
  battle: Battle
  revision: number
  status: ClassState
  question?: DefensePrompt
  feedback?: Delta
  review?: ClassReview[]
}
export type ClassView = {
  room: Classroom
  now: number
  clock: Clock
  size?: number
  pid: string
  owner: boolean
  play?: PlayView
  results?: ClassResult[]
  progress?: LiveClassRow[]
  teacher?: TeacherRow[]
  pulse?: ClassPulse
  mine?: TeacherRow
  receipt?: {
    type: string
    revision: number
    delta?: Delta
    attemptId?: string
    chapter?: number
    wave?: number
    tier?: number
    at?: number
    standing?: number
  }
}
export type ClassReplay = {
  pacing?: Pacing
  cuts?: Cut[]
  rank?: number
  frames: Battle[]
  limits?: number[]
  digest: string
  score: number | null
}
export type ClassIndex = { rooms: Classroom[]; cursor?: string }
export type ClassVersions = { version: string; name: string; active: boolean }[]
export const liveRoomPath = (id: string) => 'v2_' + id
