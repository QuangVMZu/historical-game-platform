import fs from 'node:fs'
import { z } from 'zod'
import { deskInput } from '../../packages/contracts/src/desk.ts'
import { routes } from '../../packages/contracts/src/index.ts'
import {
  makeRoom,
  enterRoom,
  roomIntent,
  roomSettings,
  stages,
} from '../../packages/contracts/src/room.ts'
const file = 'docs/api/openapi.yaml'
const api = JSON.parse(fs.readFileSync(file))
const shape = (s) => {
  const o = z.toJSONSchema(s)
  delete o.$schema
  return o
}
const number = z.int().nonnegative(),
  word = z.string(),
  bool = z.boolean(),
  id = z.string().regex(/^[A-Za-z0-9]{20}$/)
const score = z.object({
  K: z.number(),
  M: z.number(),
  R: z.number(),
  T: z.number(),
  A: z.number(),
  total: number.max(10000),
  completed: bool,
  correct: number,
  wrong: number,
  missed: number,
  ticks: number,
  achievements: z.array(word),
  chapters: z.array(z.record(word, z.unknown())),
})
const view = z.strictObject({
  aggregate: z
    .array(z.strictObject({ label: word, value: number, cap: number, detail: word }))
    .optional(),
  owner: bool,
  pid: word,
  sessionId: id.nullable(),
  now: number,
  rows: z.array(
    z.strictObject({ id: word, revision: number, score, round: number, at: number, phase: word }),
  ),
  room: z.strictObject({
    id,
    code: word,
    settings: roomSettings,
    state: z.enum(Object.keys(stages)),
    version: word,
    locked: bool,
    protected: bool,
    revision: number,
    starts: number,
    ends: number,
    pauseAt: number,
    frozen: number,
    updated: number,
    next: id.optional(),
    history: z
      .array(z.strictObject({ roomId: id, points: z.record(word, number) }))
      .max(2)
      .optional(),
    roster: z.array(
      z.strictObject({
        team: z.enum(['A', 'B']).optional(),
        id: word,
        name: word,
        watch: bool,
        ready: bool,
      }),
    ),
  }),
})
api.components.schemas = { ...api.components.schemas, RoomView: shape(view) }
for (const [i, req, access] of [
  [8, makeRoom, 'Host or admin'],
  [9, enterRoom, 'Authenticated. Spectator role must watch.'],
  [10, null, 'Current member or owner'],
  [11, roomIntent, 'Member ready/leave or owner host/admin command plus current revision'],
]) {
  const { method, path, id } = routes[i],
    verb = method.toLowerCase()
  const origin = path.includes('{id}') ? (req ? '/sessions/{id}/events' : '/sessions/{id}') : '/sessions'
  const op = structuredClone(api.paths[origin][verb])
  op.operationId = id
  op.description = access
  if (req) op.requestBody.content['application/json'].schema = shape(req)
  op.responses['200'].content['application/json'].schema.properties.data = {
    $ref: '#/components/schemas/RoomView',
  }
  api.paths[path] = { [verb]: op }
}
const desk = structuredClone(api.paths['/rooms'].post)
desk.operationId = routes[12].id
desk.description =
  'Authenticated. Catalog, awards and membership for self, rooms and exports for verified owner or administrator, editorial role for content, administrator only for accounts and settings. Commands require Idempotency-Key.'
desk.requestBody.content['application/json'].schema = shape(deskInput)
const result = desk.responses[200].content['application/json'].schema.properties
const collection = { type: 'array', items: { type: 'object' } }
result.data = {
  type: 'object',
  required: ['version', 'page', 'total'],
  additionalProperties: false,
  properties: {
    version: { type: 'string' },
    page: { type: 'integer' },
    total: { type: 'integer' },
    issues: { type: 'array', items: { type: 'string' } },
    src: { type: 'string' },
    ...Object.fromEntries(
      [
        'catalog',
        'awards',
        'users',
        'log',
        'rooms',
        'drafts',
        'history',
        'items',
        'published',
        'media',
      ].map((k) => [k, collection]),
    ),
    ...Object.fromEntries(['draft', 'config', 'counts', 'report'].map((k) => [k, { type: 'object' }])),
  },
}
api.paths['/desk'] = { post: desk }
const replay = structuredClone(api.paths['/sessions/{id}'].get)
replay.operationId = routes[13].id
replay.description =
  'Owner only after terminal state and room closure. Returns validated playback steps without quiz submissions. Unsupported or incomplete recordings return 409.'
replay.responses[200].content['application/json'].schema.properties.data = shape(
  z.object({
    rules: word,
    version: word,
    seed: number,
    preset: z.record(word, z.unknown()),
    solo: bool,
    waves: number.optional(),
    stock: number,
    goal: number,
    rush: bool,
    score,
    events: z
      .array(
        z.strictObject({
          ticks: number,
          command: z.record(word, z.unknown()).optional(),
          card: word.optional(),
          outcome: z.enum(['correct', 'wrong', 'missed']).optional(),
          end: z.literal(true).optional(),
          time: number.optional(),
        }),
      )
      .max(4095),
  }),
)
api.paths[routes[13].path] = { get: replay }
const create = api.paths['/sessions'].post.requestBody.content['application/json'].schema
if (create.properties) create.properties.template = shape(z.string().min(1).max(48))
fs.writeFileSync(file, JSON.stringify(api, null, 2) + '\n')
