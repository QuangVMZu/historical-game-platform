import { z } from 'zod'
import type { Role } from './index'
export const groups = ['questions', 'cards', 'campaigns'] as const
export type Group = (typeof groups)[number]
export const stages = ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED'] as const
export type Status = (typeof stages)[number]
export const transitions = ['submit', 'approve', 'reject', 'publish', 'archive', 'delete'] as const
export type Action = (typeof transitions)[number]
const id = z.string().regex(/^[a-zA-Z0-9]{20}$/),
  revision = z.int().nonnegative()
const version = z.union([z.literal('demo-1'), id])
const search = { term: z.string().trim().max(80).default(''), page: z.int().min(0).max(9999).default(0) }
const group = z.enum(groups)
const batch = {
  group,
  format: z.enum(['JSON', 'CSV']),
  text: z.string().max(65000),
  base: version,
  id: id.optional(),
  revision,
}
const ns = z
  .string()
  .trim()
  .min(3)
  .max(100)
  .regex(/^[\p{L}\p{M}\d _.()-]+$/u)
const uid = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
export const deskInput = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('catalog'),
    version: version.optional(),
    chapter: z.int().min(0).max(2).optional(),
  }),
  z.strictObject({
    op: z.literal('library'),
    group,
    ...search,
    filter: z.enum(['ALL', ...stages]).default('ALL'),
  }),
  z.strictObject({ op: z.literal('inspect'), id }),
  z.strictObject({ op: z.literal('preview'), ...batch }),
  z.strictObject({ op: z.literal('save'), ...batch }),
  z.strictObject({
    op: z.literal('step'),
    id,
    revision,
    action: z.enum(transitions),
    reason: z.string().trim().max(200).default(''),
  }),
  z.strictObject({ op: z.literal('media'), ...search }),
  z.strictObject({
    op: z.literal('upload'),
    name: ns,
    origin: ns,
    rights: z.enum(['ORIGINAL', 'CC0', 'CC-BY-4.0']),
    mime: z.literal('image/png'),
    data: z.string().base64().max(180000),
  }),
  z.strictObject({ op: z.literal('image'), id }),
  z.strictObject({ op: z.literal('remove'), id }),
  z.strictObject({ op: z.literal('users'), ...search }),
  z.strictObject({
    op: z.literal('role'),
    uid,
    revision,
    role: z.enum(['player', 'host', 'editor', 'reviewer', 'spectator']),
  }),
  z.strictObject({ op: z.literal('audit'), ...search }),
  z.strictObject({ op: z.literal('settings') }),
  z.strictObject({
    op: z.literal('configure'),
    revision,
    announcement: z
      .string()
      .trim()
      .max(160)
      .regex(/^[^<>]*$/u),
    capacity: z.int().min(1).max(50),
  }),
  z.strictObject({
    op: z.literal('rooms'),
    ...search,
    scope: z.enum(['own', 'admin', 'member']),
    filter: z.enum(['all', 'live', 'closed']).default('all'),
  }),
  z.strictObject({
    op: z.literal('report'),
    id,
    format: z.enum(['view', 'csv', 'xlsx', 'print']),
    term: search.term,
  }),
  z.strictObject({ op: z.literal('mine'), ...search }),
])
export type DeskInput = z.infer<typeof deskInput>
export type RecordData = Record<string, string | number | string[]>
export type Draft = {
  id: string
  group: Group
  items: RecordData[]
  author: string
  reviewer?: string
  reason: string
  revision: number
  status: Status
  updated: number
  base: string
  released?: string
}
export type FileInfo = {
  id: string
  name: string
  origin: string
  rights: string
  width: number
  height: number
  size: number
  bound: boolean
}
export type Config = { announcement: string; revision: number; capacity: number }
export type ReportLine = {
  name: string
  rank: number
  score: number
  correct: number
  missed: number
  outcome: string
  seconds: number
  knowledge: number
  objectives: number
}
export type Report = {
  game?: string
  aggregate?: import('./room').Aggregate[]
  code: string
  version: string
  title: string
  chapter: number
  state: string
  players: number
  rows: ReportLine[]
  questions: { id: string; correct: number; wrong: number; missed: number }[]
  won: number
  lost: number
  stopped: number
  data?: string
}
export type RoomCard = {
  game: string
  id: string
  code: string
  state: string
  title: string
  version: string
  count: number
  updated: number
  owned: boolean
}
export type Award = {
  id: string
  room: boolean
  date: number
  total: number
  phase: string
  chapter: number
  version: string
  badges: string[]
}
export type ConsoleData = {
  page: number
  total: number
  version: string
  drafts?: Draft[]
  published?: RecordData[]
  history?: Draft[]
  draft?: Draft
  issues?: string[]
  items?: RecordData[]
  media?: FileInfo[]
  src?: string
  config?: Config
  users?: { uid: string; name: string; role: Role; revision: number; self: boolean }[]
  log?: { actor: string; operation: string; at: number; target: string }[]
  rooms?: RoomCard[]
  report?: Report
  awards?: Award[]
  catalog?: RecordData[]
  counts?: Record<string, number>
}
export const initialConfig: Config = { revision: 0, capacity: 50, announcement: '' }
export const pageSize = 8
