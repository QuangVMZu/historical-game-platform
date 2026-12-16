import { z } from 'zod'
import type { Summary } from '../../game-rules/src/education'
export const games = ['class', 'team', 'coop', 'rush', 'survival', 'tournament'] as const
export type GameMode = (typeof games)[number]
export const gameNames: Record<GameMode, string> = {
  class: 'Cá nhân',
  team: 'Thi theo đội',
  coop: 'Chung sức',
  rush: 'Đố nhanh',
  survival: 'Bền bỉ',
  tournament: 'Giải liên chương',
}
export const roomSettings = z.strictObject({
  game: z.enum(games).optional(),
  waves: z.union([z.literal(4), z.literal(5), z.literal(6)]).optional(),
  rounds: z.union([z.literal(2), z.literal(3)]).optional(),
  title: z
    .string()
    .trim()
    .normalize()
    .min(2)
    .max(60)
    .regex(/^[\p{L}\p{M}\d _.-]+$/u),
  capacity: z.int().min(1).max(50),
  chapter: z.int().min(0).max(2),
  pace: z.enum(['short', 'full']),
  difficulty: z.enum(['easy', 'standard', 'hard']),
  allowSpectators: z.boolean(),
})
export const roomDefaults: Settings = {
  title: 'Lớp học Sử Việt',
  capacity: 50,
  chapter: 0,
  pace: 'short',
  difficulty: 'standard',
  allowSpectators: true,
}
export const makeRoom = roomSettings.extend({ phrase: z.string().min(6).max(64).optional() })
export const enterRoom = z.strictObject({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{6}$/),
  phrase: z.string().max(64).optional(),
  watch: z.boolean(),
})
const revision = z.int().nonnegative()
export const roomIntent = z.union([
  z.strictObject({
    type: z.enum(['START', 'PAUSE', 'RESUME', 'END', 'ARCHIVE', 'CANCEL', 'LOCK', 'UNLOCK', 'NEXT']),
    revision,
  }),
  z.strictObject({ type: z.literal('CONFIGURE'), revision, settings: roomSettings }),
  z.strictObject({ type: z.literal('ASSIGN'), revision, pid: z.uuid(), team: z.enum(['A', 'B']) }),
  z.strictObject({ type: z.literal('KICK'), revision, pid: z.uuid() }),
  z.strictObject({ type: z.literal('READY'), ready: z.boolean() }),
  z.strictObject({ type: z.literal('LEAVE') }),
])
export type Settings = z.infer<typeof roomSettings>
export type RoomIntent = z.infer<typeof roomIntent>
export type Stage =
  | 'CREATED'
  | 'LOBBY'
  | 'COUNTDOWN'
  | 'IN_PROGRESS'
  | 'PAUSED'
  | 'FINISHED'
  | 'ARCHIVED'
  | 'CANCELLED'
export type Team = 'A' | 'B'
export type StageScore = { roomId: string; points: Record<string, number> }
export type Aggregate = { label: string; value: number; cap: number; detail: string }
export type Member = { team?: Team; id: string; name: string; ready: boolean; watch: boolean }
export type BoardRow = {
  id: string
  revision: number
  round: number
  phase: string
  score: Summary
  at: number
}
export type Room = {
  history?: StageScore[]
  next?: string
  id: string
  code: string
  settings: Settings
  state: Stage
  version: string
  locked: boolean
  protected: boolean
  revision: number
  starts: number
  ends: number
  pauseAt: number
  frozen: number
  roster: Member[]
  updated: number
}
export type RoomView = {
  aggregate?: Aggregate[]
  room: Room
  owner: boolean
  pid: string
  sessionId: string | null
  rows: BoardRow[]
  now: number
}
export const stages: Record<Stage, string> = {
  CREATED: 'Mới tạo',
  LOBBY: 'Chờ sẵn sàng',
  COUNTDOWN: 'Đếm ngược',
  IN_PROGRESS: 'Đang thi',
  PAUSED: 'Tạm dừng',
  FINISHED: 'Đã kết thúc',
  ARCHIVED: 'Đã lưu trữ',
  CANCELLED: 'Đã hủy',
}
export const expired = (r: Room, now: number) =>
  r.state === 'PAUSED' ? now - r.pauseAt >= 600000 : now >= r.ends
export function running(r: Room, now: number) {
  return (r.state === 'IN_PROGRESS' || (r.state === 'COUNTDOWN' && now >= r.starts)) && !expired(r, now)
}
