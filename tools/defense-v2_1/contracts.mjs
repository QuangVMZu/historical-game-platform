// Enrich the active contract in place without touching inherited evidence or changing inputs.
import assert from 'node:assert/strict'
import fs from 'node:fs'
const file = 'docs/api/openapi.yaml'
const spec = JSON.parse(fs.readFileSync(file, 'utf8'))
const num = { type: 'integer', minimum: 0 }
const text = { type: 'string', minLength: 1 }
const receipt = {
  id: text,
  source: text,
  recipient: text,
  site: { type: 'integer', minimum: -1 },
  target: num,
  visual: text,
  launchTick: num,
  resolveTick: num,
  outcome: { enum: ['PENDING', 'HIT', 'EXPIRED', 'ABSORBED', 'RECOVERED', 'REGROUPED', 'LEAKED'] },
  pool: { enum: ['unitHp', 'enemyHp', 'armor', 'stamina', 'credits', 'baseHp'] },
  before: num,
  after: num,
}
const combat = {
  attempt: text,
  generation: num,
  regrouped: { type: 'integer' },
  received: num,
  disabled: num,
  healed: num,
  ledger: num,
  events: { type: 'array', items: { $ref: '#/components/schemas/CombatEvent' } },
}
const unit = { kind: text, site: num, level: { type: 'integer', minimum: 1, maximum: 3 }, stamina: num }
Object.assign(spec.components.schemas, {
  CombatEvent: {
    type: 'object',
    readOnly: true,
    description:
      'Ordered simulation receipt. HIT uses the resolved delta. A pending entry does not authorize any loss. Site -1 denotes the base.',
    required: Object.keys(receipt),
    properties: {
      ...receipt,
      group: text,
      token: {
        type: 'object',
        description: 'Public moving actor snapshot with an instanceId, never a credential.',
      },
    },
  },
  DefenseBattle: {
    type: 'object',
    readOnly: true,
    description:
      'Partial read contract for Battle. Legacy 2.0 omits combat and per-unit health. Timing uses 100 ms ticks. A 2.1 campaign has 2100 active ticks.',
    required: ['hp', 'wave', 'phase', 'tick', 'units', 'tokens'],
    properties: {
      hp: { ...num, maximum: 100, description: 'Base integrity' },
      wave: num,
      phase: text,
      tick: num,
      units: {
        type: 'array',
        items: {
          type: 'object',
          required: Object.keys(unit),
          properties: {
            ...unit,
            instanceId: text,
            unitHp: num,
            unitMaxHp: num,
            disabled: { type: 'boolean' },
          },
        },
      },
      tokens: {
        type: 'array',
        items: { type: 'object', properties: { instanceId: text, hp: num, maxHp: num, family: text } },
      },
      combat: { type: 'object', properties: combat, required: Object.keys(combat) },
    },
  },
})
for (const path of ['/defense', '/rooms/defense']) {
  const route = spec.paths[path].post
  assert.ok(route.requestBody.content['application/json'].schema)
  route.description =
    path === '/defense'
      ? 'Owner snapshot, tutorial, practice, rank and replay. Idempotency key required. The server pins combat, timing, rules and balance. Direct client HP, hit or outcome submissions are invalid.'
      : 'Classroom operations enforce identity, role and membership. Timing is pinned at creation (795000 ms in 2.1, 675000 ms in 2.0). Pauses and start delay are separate.'
  const schema = route.responses[200].content['application/json'].schema.properties.data
  schema.oneOf[0].properties = {
    battle: { $ref: '#/components/schemas/DefenseBattle' },
    boards: { type: 'array', items: { $ref: '#/components/schemas/DefenseBattle' } },
  }
}
fs.writeFileSync(file, JSON.stringify(spec, null, 2) + '\n')
console.log('Updated read schemas only. Paths', Object.keys(spec.paths).length)
