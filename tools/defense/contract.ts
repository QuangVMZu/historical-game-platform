import { z } from 'zod'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { routes } from '../../packages/contracts/src'
import { defenseRequest, playAction } from '../../packages/contracts/src/defense'
import { classroomIntent } from '../../packages/contracts/src/defense-room'
import { deskDefenseInput } from '../../packages/contracts/src/defense-content-editor'
const dir = 'docs/defense-v2/qa/'
fs.mkdirSync(dir, { recursive: true })
const schema = (v: z.ZodType) => {
  const result = z.toJSONSchema(v, { unrepresentable: 'any' })
  delete result.$schema
  return result
}
const file = 'docs/api/openapi.yaml'
const api = JSON.parse(fs.readFileSync(file, 'utf8'))
for (const [id, validator, description] of [
  [14, defenseRequest, 'Solo run, practice or tutorial. Requires owner and a key.'],
  [
    15,
    classroomIntent,
    'Versioned classroom. Every operation requires a valid identity and membership or admission policy.',
  ],
] as const) {
  const endpoint = structuredClone(api.paths['/sessions'].post)
  endpoint.operationId = routes[id].id
  endpoint.description = description
  endpoint.requestBody.content['application/json'].schema = schema(validator)
  endpoint.responses[200].content['application/json'].schema.properties.data = {
    oneOf: [{ type: 'object' }, { type: 'array', items: { type: 'object' } }],
  }
  api.paths[routes[id].path] = { post: endpoint }
}
const desk = api.paths['/desk'].post
const variants = desk.requestBody.content['application/json'].schema.oneOf
desk.requestBody.content['application/json'].schema.oneOf = variants.filter(
  (v: { title?: string }) => v.title !== 'DefenseContent',
)
desk.requestBody.content['application/json'].schema.oneOf.push({
  ...schema(deskDefenseInput),
  title: 'DefenseContent',
})
const response = desk.responses[200].content['application/json'].schema.properties
if (!response.data.anyOf)
  response.data = {
    anyOf: [
      response.data,
      {
        type: 'object',
        description:
          'DefenseContent response according to DeskResult. Unpublished grids require authorized staff.',
      },
    ],
  }
fs.writeFileSync(file, JSON.stringify(api, null, 2) + '\n')
const old = fs
  .readFileSync('docs/qa/API_TEST_MATRIX.csv', 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((l) => l.split(',')[0])
const list = old.map((id) => ({
  id,
  source: 'V1',
  surface: routes.find((r) => r.id === id)?.path ?? 'SDK or V1 variant',
}))
for (const i of [14, 15]) list.push({ id: routes[i].id, source: 'V2', surface: routes[i].path })
const collect = (v: z.ZodDiscriminatedUnion, tag: string, key: string, path: string) => {
  for (const option of v.options) {
    const prop = (option as z.ZodObject).shape[key] as z.ZodLiteral | z.ZodEnum
    for (const name of 'options' in prop ? prop.options : [prop.value]) {
      if (name === 'DO') continue
      for (const suffix of name === 'EXPORT'
        ? ['-csv', '-xlsx']
        : name === 'check'
          ? ['-csv', '-json']
          : ['']) {
        list.push({ id: 'DEF-' + tag + '-' + name + suffix, source: 'V2', surface: path })
      }
    }
  }
}
collect(defenseRequest, 'solo', 'op', '/defense')
collect(playAction, 'solo', 'type', '/defense')
collect(classroomIntent, 'room', 'type', '/rooms/defense')
collect(deskDefenseInput, 'grid', 'action', '/desk')
for (const r of routes) assert.equal(r.id, api.paths[r.path][r.method.toLowerCase()].operationId)
assert.equal(new Set(list.map((i) => i.id)).size, list.length)
fs.writeFileSync(dir + 'OPERATION_INVENTORY.json', JSON.stringify({ routes, list }, null, 2))
const draft = dir + 'API_TEST_MATRIX.csv'
if (!fs.existsSync(draft))
  fs.writeFileSync(
    draft,
    'operationId,source,surface,status,evidence\n' +
      list.map((o) => [o.id, o.source, o.surface, 'NOT_RUN', ''].join(',')).join('\n') +
      '\n',
  )
console.log(
  routes.length,
  list.length,
  list.slice(old.length).map((o) => o.id),
)
