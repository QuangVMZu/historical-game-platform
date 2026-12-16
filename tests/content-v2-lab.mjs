// Only run in a copied QA lab. No server is started or pointed at the user's default Firestore.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { build } from 'esbuild'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { identity, base } from './room-client.mjs'
const projectId = 'demo-hanh-trinh'
assert.equal(fs.readFileSync('.qa-lab', 'utf8'), projectId)
assert.match(base, /^http:\/\/127\.0\.0\.1:/)
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8088'
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
const id = 'cms-check-' + Date.now()
const dir = process.env.QA_DIR ?? '../../artifacts/qa/defense-v2/P03/' + id
fs.mkdirSync(dir, { recursive: true })
console.log(dir)
const suite = '.local/' + id + '.cjs'
await build({
  stdin: {
    contents: [
      'export {createApi} from "./apps/functions/src/api"',
      'export {registry,upgradeCost} from "./packages/game-rules/src/defense"',
      'export {defenseCsv,deskDefenseInput} from "./packages/contracts/src/defense-content-editor"',
      'export {defenseDemo} from "./apps/functions/src/defense-content"',
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  packages: 'external',
  bundle: true,
  outfile: suite,
})
const { createApi, registry, upgradeCost, defenseDemo, deskDefenseInput, defenseCsv } = (
  await import('../' + suite)
).default
const hash = (path) => createHash('sha256').update(fs.readFileSync(path)).digest('hex')
const evidence = {
  id,
  started: new Date(),
  source: hash('apps/functions/src/defense-content-desk.ts'),
  httpBuild: hash('apps/functions/lib/index.js'),
  integrationBuild: hash(suite),
  clock: 'Named DB only, injected logical time. HTTP uses emulator time.',
  operations: [],
  rows: [],
  pins: [],
}
const write = (file, object) => fs.writeFileSync(dir + '/' + file, JSON.stringify(object, null, 2))
const app = initializeApp({ projectId }, id)
const db = getFirestore(app, id)
const people = Object.fromEntries(
  await Promise.all(
    ['guest', 'host', 'editor', 'reviewer', 'admin', 'spectator'].map(async (role) => [
      role,
      await identity(role),
    ]),
  ),
)
people.other = await identity()
let now = Date.now()
const handler = createApi(getAuth(app), db, () => now)
const row = (action, variant, actor, input) => ({ action, variant, actor, input })
const { version, items } = defenseDemo
const testId = 'defense-' + '1'.repeat(20)
const named = { id: testId, revision: 1 }
const save = { name: 'Lịch sử Việt Nam', items, revision: 0 }
const contract = [
  row('list', 'initial', 'editor', {}),
  row('list', 'next', 'reviewer', { after: testId }),
  row('read', 'demo', 'editor', { id: version }),
  row('read', 'draft', 'reviewer', { id: testId }),
  row('check', 'csv', 'editor', { format: 'csv', text: defenseCsv(items) }),
  row('check', 'json', 'editor', { format: 'json', text: JSON.stringify(items) }),
  row('save', 'create', 'editor', save),
  row('save', 'update', 'editor', { ...save, ...named }),
  row('submit', 'review', 'editor', named),
  row('reject', 'return', 'reviewer', { ...named, reason: 'Thiếu nguồn' }),
  row('approve', 'approve', 'reviewer', { ...named, reason: 'Soát kỹ thuật' }),
  row('publish', 'activate', 'reviewer', named),
  row('archive', 'archive', 'reviewer', named),
  row('delete', 'draft', 'editor', named),
  row('history', 'draft', 'editor', named),
  row('rollback', 'demo', 'reviewer', { current: testId, version }),
  row('rollback', 'version', 'reviewer', { current: version, version: testId }),
]
const implementation = [...new Set(deskDefenseInput.options.map((s) => s.shape.action.value))].sort()
assert.deepEqual([...new Set(contract.map((r) => r.action))].sort(), implementation)
const prefix = 'CMS-V2-'
const op = (action, variant) => prefix + action + '-' + variant
const operations = contract.map(({ action, variant, actor, input }) => ({
  id: op(action, variant),
  action,
  variant,
  method: 'POST',
  path: '/desk',
  actor,
  fields: Object.keys(input),
  contract: 'packages/contracts/src/defense-content-editor.ts#deskDefenseInput',
  handler: 'apps/functions/src/defense-content-desk.ts#defenseContent',
  implementation: 'op=defenseContent',
}))
evidence.operations = operations
write('OPERATION_INVENTORY.json', operations)
const count = async (name) => (await db.collection(name).count().get()).data().count
async function execute(
  kind,
  role,
  action,
  variant,
  data,
  expected = 200,
  scenario = 'valid',
  key = randomUUID(),
  path = '/desk',
) {
  const body = path === '/desk' ? { op: 'defenseContent', action, ...data } : { op: action, ...data }
  const headers = {
    'Content-Type': 'application/json',
    'Idempotency-Key': key,
    ...(role
      ? { Authorization: 'Bearer ' + (role === 'invalid' ? 'expired-invalid' : people[role].jwt) }
      : {}),
  }
  const own = kind === 'handler'
  const started = performance.now()
  let status, output, reply
  if (own) {
    const rs = {
      status(n) {
        this.statusCode = n
        status = n
        return this
      },
      set(h) {
        reply = h
      },
      json(x) {
        output = x
      },
    }
    const original = console.info
    try {
      console.info = () => {}
      await handler(
        {
          rawBody: Buffer.from(JSON.stringify(body)),
          method: 'POST',
          query: {},
          body,
          get: (name) => headers[name],
          path: '/api/v1' + path,
        },
        rs,
      )
      assert.equal(reply['X-Request-Id'], output.requestId)
      assert.equal(reply['Cache-Control'], 'no-store')
    } finally {
      console.info = original
    }
  } else {
    const res = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) })
    status = res.status
    output = await res.json()
    assert.equal(res.headers.get('x-request-id'), output.requestId)
    assert.equal(res.headers.get('cache-control'), 'no-store')
  }
  const entry = {
    caseId: 'CMS-' + String(evidence.rows.length + 1).padStart(3, '0'),
    operation: path === '/desk' ? op(action, variant) : 'DEF-' + action,
    scenario,
    kind,
    method: 'POST',
    path,
    at: new Date(),
    role: role || 'unauthenticated',
    expected,
    status,
    requestId: output.requestId,
    fields: Object.keys(body),
    resultKeys: Object.keys(output.data ?? output),
    ms: Math.round(performance.now() - started),
    proof: 'result.json',
    assertion: 'status, correlation, no-store, envelope',
  }
  evidence.rows.push(entry)
  if (expected === '200|409') assert.ok(status === 200 || status === 409)
  else assert.equal(status, expected, entry.caseId + ' ' + entry.operation + ' ' + scenario)
  if (status !== 200) {
    assert.equal(output.code, 'HT_' + status)
    assert.ok(!output.data)
    assert.doesNotMatch(JSON.stringify(output), /stack|author|explanation|correct|options|token/)
  }
  return output.data
}
const check = (...args) => execute('handler', ...args)
const http = (...args) => execute('http', ...args)
const run = (who, action, data = {}, expected = 200, key = randomUUID()) =>
  execute('handler', who, action, '', data, expected, 'pin', key, '/defense')
const snapshot = async (name) => {
  const ref = await db.doc('system/defenseContent').get()
  const current = ref.get('version') ?? version
  evidence.pins.push({ name, current, at: new Date(), virtual: now })
  return current
}
const draft = async (id) => (await db.doc('defenseDrafts/' + id).get()).data()
const assertStage = async (id, status, revision) => {
  const d = await draft(id)
  assert.equal(d.status, status)
  assert.equal(d.revision, revision)
  assert.equal((await db.collection('defenseDrafts/' + id + '/history').get()).size, revision)
  evidence.rows.at(-1).persistence = 'draft=' + status + ' revision=' + revision + ' history=' + revision
}
try {
  for (const role of ['editor', 'reviewer', 'admin', 'host', 'spectator'])
    await db.doc('roles/' + people[role].uid).set({ role })
  for (const { action, variant, actor, input } of contract) {
    for (const [who, status] of [
      ['', 401],
      ['invalid', 401],
      ['spectator', 403],
      ['guest', 403],
      ['host', 403],
    ])
      await http(who, action, variant, input, status, 'deny-' + (who || 'anonymous'))
    await http(actor, action, variant, { ...input, extra: true }, 400, 'unknown field')
    await db.doc('roles/' + people[actor].uid).set({ role: 'player' })
    await check(actor, action, variant, input, 403, 'revoked')
    await db.doc('roles/' + people[actor].uid).set({ role: actor })
    if (['list', 'read', 'check'].includes(action) && variant !== 'draft') {
      const out = await http(actor, action, variant, input)
      if (action === 'list') assert.ok(Array.isArray(out.versions))
      else assert.equal(out.items.length, 93)
    }
  }
  assert.equal(await count('audit'), 0)
  const firstRole = 'editor'
  for (const patch of [
    { items: [{ ...items[0], pool: 'other' }] },
    { items: [{ ...items[0], wave: 5 }] },
    { items: [{ ...items[0], correct: [0, 1] }] },
    { items: [{ ...items[0], source: '' }] },
    { items: [{ ...items[0], image: 'file:///bad' }] },
    { items: [{ ...items[0], options: ['A', ' A', 'B', 'C'] }] },
    { items: [items[0], { ...items[45], prompt: items[0].prompt.normalize('NFD') }] },
  ])
    await http(firstRole, 'save', 'create', { ...save, ...patch }, 400, 'malformed item')
  await http(firstRole, 'save', 'create', { items: [] }, 400, 'missing')
  await http(firstRole, 'read', 'draft', { id: testId }, 404, 'unknown')
  await http('editor', 'check', 'json', { format: 'json', text: 'x'.repeat(240001) }, 400, 'oversize')
  for (const [format, text] of [
    ['csv', 'sai'],
    ['json', '[{}]'],
  ]) {
    const out = await http('editor', 'check', format, { format, text }, 200, 'bad import')
    assert.ok(!out.items.length && out.errors.length)
  }
  const createKey = randomUUID()
  const limited = { ...save, items: items.slice(0, -1) }
  const { draft: d } = await check('editor', 'save', 'create', limited, 200, 'valid', createKey)
  const cid = d.id
  await assertStage(cid, 'DRAFT', 1)
  const named = (revision) => ({ id: cid, revision })
  assert.deepEqual(
    (await check('editor', 'save', 'create', limited, 200, 'lost response', createKey)).draft,
    d,
  )
  await check('editor', 'save', 'create', save, 409, 'same key different content', createKey)
  await check('editor', 'submit', 'review', named(1), 409, 'missing tier')
  await check('admin', 'save', 'update', { ...save, ...named(1) }, 403, 'wrong owner')
  await assertStage(cid, 'DRAFT', 1)
  const modified = items.map((i) =>
    i.pool === 'solo' && i.campaign === 1 && !i.wave && !i.tier
      ? { ...i, prompt: 'Phiên bản sau vòng một · ' + i.prompt }
      : i,
  )
  const update = { ...save, items: modified, ...named(1) }
  await Promise.all(
    [1, 2].map(() => check('editor', 'save', 'update', update, '200|409', 'two tabs, one winner')),
  )
  const latest = evidence.rows.slice(-2)
  assert.deepEqual(latest.map((r) => r.status).sort(), [200, 409])
  // Whichever tab wins, the only legal unordered pair is one success and one stale conflict.
  await assertStage(cid, 'DRAFT', 2)
  const list = await check('editor', 'list', 'initial', {})
  assert.ok(list.drafts.some((r) => r.id === cid))
  assert.equal((await check('editor', 'list', 'next', { after: cid })).drafts.length, 0)
  assert.equal((await check('editor', 'read', 'draft', { id: cid })).items.length, 93)
  for (const format of ['csv', 'json']) {
    const text = format === 'csv' ? defenseCsv(modified) : JSON.stringify(modified)
    const out = await check('editor', 'check', format, { format, text })
    assert.equal(out.items.length, 93)
  }
  await check('editor', 'submit', 'review', named(2))
  await assertStage(cid, 'IN_REVIEW', 3)
  const message = { reason: 'Kiểm tra tự động, dữ liệu mẫu.' }
  await check('reviewer', 'reject', 'return', { ...named(3), ...message })
  await assertStage(cid, 'DRAFT', 4)
  await check('editor', 'submit', 'review', named(4))
  await check('reviewer', 'approve', 'approve', { ...named(5), ...message })
  await assertStage(cid, 'APPROVED', 6)
  const head = await snapshot('initial')
  assert.equal(head, version)
  let state = await run('guest', 'CREATE', { mode: 'solo', campaign: 0 })
  const play = async (action) =>
    (state = await run('guest', 'DO', { run: state.id, revision: state.revision, action }))
  const next = () => play({ type: 'NEXT' })
  await next()
  for (let wave = 0; wave < 5; wave++) {
    await next()
    for (let tier = 0; tier < 3; tier++) {
      const q = state.question,
        i = items[wave * 3 + tier]
      assert.equal(q.prompt, i.prompt)
      assert.ok(!('correct' in q || 'source' in q || 'explanation' in q))
      const action = {
        type: 'ANSWER',
        question: q.id,
        option: q.options.find((o) => o.text === i.options[i.correct]).id,
      }
      const command = { run: state.id, revision: state.revision, action }
      const answerKey = randomUUID()
      state = await run('guest', 'DO', command, 200, answerKey)
      assert.equal(state.feedback.points, [80, 120, 200][tier])
      assert.equal(state.feedback.credits, [20, 30, 50][tier])
      if (!wave && !tier) {
        assert.deepEqual(await run('guest', 'DO', command, 200, answerKey), state)
        await run('guest', 'DO', command, 409)
        const dbState = (await db.doc('defenseRuns/' + state.id).get()).get('run')
        assert.equal(dbState.answers.length, 1)
        assert.equal(dbState.battle.credits, 120 + 20)
      }
      await next()
    }
    const plan = [
      'REGULAR',
      'ARMOR',
      'REGULAR',
      'MORTAR',
      'BREAKER',
      'AIR_GUARD',
      'GUERRILLA',
      'MILITIA',
      'MEDICAL',
      'ENGINEERS',
    ]
    const sites = [2, 6, 3, 5, 1, 7, 0, 4, 9, 8]
    for (let n = 0; n < 10; n++) {
      const b = state.battle,
        idx = b.units.length,
        kind = plan[idx]
      if (kind && b.credits >= registry[kind].cost) await play({ type: 'BUY', kind, site: sites[idx] })
      else {
        const unit = b.units.find(
          (u) => u.level < 3 && registry[u.kind].power && upgradeCost(u.kind, u.level) <= b.credits,
        )
        if (!unit || idx < 2) break
        await play({ type: 'UPGRADE', site: unit.site })
      }
    }
    await play({ type: 'START' })
    now = state.starts + (state.pins.rules === '2.1' ? 36 + wave * 3 : 16 + wave) * 1000
    state = await run('guest', 'READ', { run: state.id })
    assert.equal(state.battle.phase, wave === 4 ? 'WON' : 'SETTLE')
    if (wave !== 4) await next()
  }
  assert.equal(state.wins[0].release, version)
  await check('reviewer', 'publish', 'activate', named(6))
  await assertStage(cid, 'PUBLISHED', 7)
  assert.equal(await snapshot('won I, published'), cid)
  await check('reviewer', 'archive', 'archive', named(7), 409, 'current release')
  await next()
  assert.equal(state.battle.campaign, 1)
  assert.equal(state.release, version)
  const other = await run('other', 'CREATE', { mode: 'practice', campaign: 1 })
  assert.equal(other.release, cid)
  await check('reviewer', 'rollback', 'demo', { version, current: cid })
  assert.equal(await snapshot('II, restore'), version)
  await check('reviewer', 'rollback', 'version', { current: version, version: cid })
  assert.equal(await snapshot('rollback to approved'), cid)
  await check('reviewer', 'rollback', 'demo', { version, current: cid })
  await check('reviewer', 'archive', 'archive', named(7))
  await assertStage(cid, 'ARCHIVED', 8)
  await check(
    'reviewer',
    'rollback',
    'version',
    { current: version, version: cid },
    409,
    'archived release',
  )
  await next()
  await next()
  assert.equal(state.question.prompt, items[15].prompt)
  const second = (s) => run('other', 'DO', { run: s.id, revision: s.revision, action: { type: 'NEXT' } })
  const custom = await second(await second(other))
  assert.equal(custom.question.prompt, modified[15].prompt)
  evidence.transition = {
    wins: state.wins.length,
    oldVersion: state.release,
    newVersion: custom.release,
    distinct: state.question.prompt !== custom.question.prompt,
    campaign: state.battle.campaign + 1,
    previousAnswers: state.wins[0].correct,
    active: await snapshot('after archival'),
  }
  assert.equal(await count('audit'), 11)
  const snapshotV2 = await check('editor', 'history', 'draft', named(2))
  assert.ok(
    snapshotV2.items.length === modified.length &&
      snapshotV2.items.every((row, i) => row.prompt === modified[i].prompt),
  )
  const disposable = await check('editor', 'save', 'create', limited)
  const drop = { id: disposable.draft.id, revision: 1 }
  const removed = await check('editor', 'delete', 'draft', drop)
  assert.equal(removed.draft.status, 'DELETED')
  assert.equal((await draft(drop.id)).items.length, 0)
  assert.equal((await check('editor', 'history', 'draft', drop)).items.length, 92)
  await db.doc('deskLimits/' + people.editor.uid).set({ count: 90, start: now })
  await check('editor', 'save', 'create', save, 429, 'rate')
  assert.equal(await count('audit'), 13)
  assert.equal(await count('receipts'), 13)
  evidence.totals = { audit: 13, receipts: 13, history: 10 }
  evidence.completed = true
} finally {
  evidence.ended = new Date()
  write('result.json', evidence)
  const rows = evidence.rows.filter((r) => r.path === '/desk')
  const inventory = operations.map((o) => ({
    id: o.id,
    success: rows.filter((r) => r.operation === o.id && r.status === 200).length,
    negative: rows.filter((r) => r.operation === o.id && r.status !== 200).length,
  }))
  const keys = [
    'caseId',
    'operation',
    'kind',
    'role',
    'scenario',
    'method',
    'path',
    'status',
    'expected',
    'requestId',
    'ms',
    'proof',
  ]
  fs.writeFileSync(
    dir + '/API_TEST_MATRIX.csv',
    [keys.join(','), ...rows.map((r) => keys.map((k) => JSON.stringify(r[k])).join(','))].join('\n'),
  )
  write('RECONCILIATION.json', {
    methods: ['POST /desk'],
    variants: operations.length,
    actions: implementation.length,
    inventory,
    requests: rows.length,
    http: rows.filter((r) => r.kind === 'http').length,
    handler: rows.filter((r) => r.kind === 'handler').length,
    unmatched: inventory.filter((r) => !r.success || !r.negative),
  })
  await db.terminate()
  await deleteApp(app)
  if (evidence.completed) {
    assert.ok(inventory.every((r) => r.success && r.negative))
    assert.ok(
      rows.every(
        (r) => r.expected === r.status || (r.expected === '200|409' && [200, 409].includes(r.status)),
      ),
    )
    console.log('complete', rows.length, JSON.stringify(evidence.transition))
  }
}
