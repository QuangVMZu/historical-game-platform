// Run from the canonical root. Destructive CRUD is restricted to the disposable API lab.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { build } from 'esbuild'
import { seedAnBinh } from '../../scripts/an-binh-seed.mjs'

const lab = '.local/defense-api22/'
const path = 'artifacts/qa/defense-v2_2/E04/'
const project = 'demo-ht-api22'
const check = (condition, label) => {
  if (!condition) throw Error(label)
}
const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
check(readFileSync(lab + '.qa-lab', 'utf8') === project, 'lab')
const origin = 'http://127.0.0.1:8774'
const hub = await (await fetch('http://127.0.0.1:11801/emulators')).json()
for (const [name, port] of Object.entries({ auth: 11898, firestore: 11888, functions: 11802 }))
  check(hub[name].port === port && hub[name].host === '127.0.0.1', 'hub ' + name)
process.env.GCLOUD_PROJECT = project
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:11888'
const db = getFirestore(initializeApp({ projectId: project }))
const bank = read(lab + '.local/mln131/bank.json')
const { version } = bank
const proof = path + 'api-' + Date.now() + '/'
mkdirSync(proof, { recursive: true })
const run = {
  start: new Date(),
  project,
  source: read(path + 'lab-sync.json').sum,
  handler: createHash('sha256')
    .update(readFileSync(lab + 'apps/functions/lib/index.js'))
    .digest('hex'),
  records: [],
  checks: [],
  complete: false,
}
const save = () => writeFileSync(proof + 'run.json', JSON.stringify(run, null, 2))
const assert = (v, label) => {
  check(v, label)
  run.checks.push(label)
  save()
}
const {
  outputFiles: [bundled],
} = await build({
  entryPoints: ['packages/contracts/src/defense-content-editor.ts'],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
})
const { defenseCsv, defenseJson } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundled.contents).toString('base64')
)
const actors = {}
for (const role of ['host', 'admin', 'editor', 'reviewer', 'spectator', 'player']) {
  const { email, password } = read(lab + '.local/accounts.json').find((a) => a.role === role) ?? {}
  const method = role === 'player' ? 'signUp' : 'signInWithPassword'
  const r = await fetch(
    'http://127.0.0.1:11898/identitytoolkit.googleapis.com/v1/accounts:' + method + '?key=demo',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  )
  const j = await r.json()
  check(r.ok && j.idToken, role + ' auth')
  actors[role] = j.idToken
}
const at = async (p) => (await db.doc(p).get()).data()
const pointer = async () => (await at('system/defenseContent')).version
const state = async (id) => [
  await pointer(),
  id ? await at('defenseDrafts/' + id) : null,
  (await db.collection('audit').count().get()).data().count,
]
async function post(actor, action, data = {}, expected = 200, key = randomUUID(), room = false) {
  const body = room ? { type: action, ...data } : { op: 'defenseContent', action, ...data }
  const route = room ? '/api/v1/rooms/defense' : '/api/v1/desk'
  const before = expected !== 200 && !room ? await state(data.id) : undefined
  const start = performance.now()
  const res = await fetch(origin + route, {
    method: 'POST',
    headers: {
      ...(actors[actor] ? { Authorization: 'Bearer ' + actors[actor] } : {}),
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify(body),
  })
  const reply = await res.json()
  const record = {
    actor,
    route,
    method: 'POST',
    operation: action,
    id: (room ? 'DEF-class-' : 'DEF-grid-') + action,
    input: Object.keys(body),
    itemCount: data.items?.length,
    revision: data.revision,
    format: data.format,
    expected,
    status: res.status,
    schema: Object.keys(reply.data ?? reply),
    requestId: reply.requestId,
    ms: Math.round(performance.now() - start),
  }
  if (before) record.unchanged = isDeepStrictEqual(before, await state(data.id))
  run.records.push(record)
  save()
  check(
    res.status === expected &&
      reply.requestId &&
      (res.ok ? !!reply.data : !reply.data) &&
      record.unchanged !== false,
    actor + ' ' + action + ' ' + res.status + ' expected ' + expected,
  )
  return reply.data
}
let published
try {
  const original = await pointer()
  assert(original === version, 'Baseline seed active')
  const seed = { id: version }
  const { items } = await post('admin', 'read', seed)
  assert(isDeepStrictEqual(items, bank.items), '45 stored source rows match private import')
  for (const format of ['csv', 'json']) {
    const text = format === 'csv' ? defenseCsv(items) : defenseJson(items)
    const report = await post('editor', 'check', { format, text })
    assert(
      !report.errors.length && !report.missing.length && isDeepStrictEqual(report.items, bank.items),
      'Exact 45-question ' + format + ' round-trip',
    )
  }
  const oldRoom = (
    await post(
      'host',
      'CREATE',
      { title: 'Tệp nguồn', chapter: 0, capacity: 45, allowSpectators: false },
      200,
      undefined,
      true,
    )
  ).room
  const sample = items.find((i) => !i.campaign && !i.wave && !i.tier)
  const updated = items.map((i) => (i === sample ? { ...i, topic: i.topic + ' · E04' } : i))
  const input = { name: 'Kiểm tra E04 ' + Date.now(), revision: 0, profile: 'an-binh', items }
  const saved = await post('editor', 'save', input)
  const { id } = saved.draft
  const named = (revision) => ({ id, revision })
  const operations = {
    list: {},
    read: seed,
    check: { format: 'json', text: '[]' },
    save: input,
    history: named(1),
    delete: named(1),
    submit: named(1),
    approve: { ...named(1), reason: 'Kiểm thử' },
    reject: { ...named(1), reason: 'Kiểm thử' },
    publish: named(1),
    archive: named(1),
    rollback: { version, current: id },
  }
  for (const [op, body] of Object.entries(operations)) {
    for (const actor of ['none', 'host', 'player', 'spectator'])
      await post(actor, op, body, actor === 'none' ? 401 : 403)
    if (['save', 'submit', 'delete'].includes(op)) await post('reviewer', op, body, 403)
    if (['approve', 'reject', 'publish', 'archive', 'rollback'].includes(op))
      await post('editor', op, body, 403)
  }
  await post('admin', 'delete', named(1), 403)
  await post('admin', 'save', { ...input, ...named(1) }, 403)
  const key = randomUUID()
  const edit = { ...input, ...named(1), items: updated }
  const first = await post('editor', 'save', edit, 200, key)
  const replay = await post('editor', 'save', edit, 200, key)
  assert(isDeepStrictEqual(first, replay), 'Identical retry received original revision')
  await post('editor', 'save', { ...edit, name: edit.name + '!' }, 409, key)
  await post('editor', 'save', edit, 409)
  const previous = await post('reviewer', 'history', named(1))
  assert(isDeepStrictEqual(previous.items, bank.items), 'Immutable previous revision')
  const approved = (await post('reviewer', 'read', { id })).items
  assert(approved.find((i) => i.id === sample.id).revision === 2, 'Question revision increased')
  await post('editor', 'submit', named(2))
  await post('reviewer', 'reject', { ...named(3), reason: 'Kiểm tra nguồn' })
  await post('editor', 'submit', named(4))
  await post('reviewer', 'approve', { ...named(5), reason: 'Đã kiểm tra tệp thử nghiệm E04' })
  await post('reviewer', 'publish', named(6))
  published = id
  console.log('PUBLISHED', id)
  assert((await pointer()) === id, 'Teacher revision active')
  const reseed = await seedAnBinh(db)
  assert(
    !reseed.created && reseed.active === id && (await pointer()) === id,
    'Repeat bootstrap preserves teacher publication',
  )
  const fresh = (
    await post(
      'host',
      'CREATE',
      { title: 'Bản biên tập', chapter: 0, capacity: 45, allowSpectators: false },
      200,
      undefined,
      true,
    )
  ).room
  async function verifyPin(r, expected, source) {
    const view = await post('host', 'VIEW', { id: r.id }, 200, undefined, true)
    const stored = await at('defenseRooms/' + r.id + '/sealed/grid')
    assert(
      view.room.version === expected &&
        stored.version === expected &&
        stored.items.length === 15 &&
        isDeepStrictEqual(
          stored.items,
          source.filter((i) => i.campaign === 0),
        ),
      'Room snapshot ' + expected,
    )
  }
  await verifyPin(oldRoom, version, bank.items)
  await verifyPin(fresh, id, approved)
  await post('reviewer', 'archive', named(7), 409)
  await post('reviewer', 'rollback', { version, current: version }, 409)
  await post('reviewer', 'rollback', { version, current: id })
  published = undefined
  await post('reviewer', 'archive', named(7))
  await verifyPin(fresh, id, approved)
  await post(
    'host',
    'CREATE',
    { title: 'Bản lưu trữ', chapter: 0, capacity: 45, allowSpectators: false, version: id },
    409,
    undefined,
    true,
  )
  for (const r of [oldRoom, fresh])
    await post('host', 'CANCEL', { id: r.id, revision: r.revision }, 200, undefined, true)
  const short = { ...input, items: items.slice(1), name: input.name + ' · Ô trống' }
  const trash = (await post('editor', 'save', short)).draft
  const deleting = { id: trash.id, revision: 1 }
  await post('editor', 'submit', deleting, 409)
  await post('editor', 'delete', deleting)
  const tombstone = await at('defenseDrafts/' + trash.id)
  const audit = (await db.collection('audit').where('target', '==', trash.id).get()).docs.map((d) =>
    d.data(),
  )
  assert(
    tombstone.status === 'DELETED' &&
      !tombstone.items.length &&
      audit.some(
        (e) =>
          e.operation === 'defenseContent.delete' &&
          e.actor &&
          e.at &&
          e.expectedRevision === 1 &&
          e.removed.length === 44,
      ),
    'Tombstone and signed deletion metadata',
  )
  const result = await post('reviewer', 'list')
  assert(
    (await pointer()) === version &&
      result.versions.filter((v) => v.active).length === 1 &&
      !result.versions.some((v) => v.version === id) &&
      isDeepStrictEqual((await at('defenseReleases/' + version)).items, bank.items),
    'Restored seed and retained historical room records',
  )
  run.complete = true
} finally {
  if (published && (await pointer()) === published)
    await post('reviewer', 'rollback', { version, current: published })
  run.end = new Date()
  save()
  console.log(proof, run.complete, run.records.length, run.checks.length)
  await db.terminate()
}
