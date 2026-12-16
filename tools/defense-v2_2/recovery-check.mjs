// Child process of firebase-tools emulators:exec, never a standalone writer.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { seedAnBinh } from '../../scripts/an-binh-seed.mjs'
import { backupAudit } from './recovery-audit.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const project = 'demo-ht-rehearse22'
const id = process.env.REHEARSAL_ID
const stage = process.argv[2]
const first = stage === 'publish'
const verify = (test, label) => {
  if (!test) throw Error(label)
}
verify(/^\d{13}$/.test(id) && ['publish', 'restart'].includes(stage), 'Invalid rehearsal parameters')
verify(resolve('.') === resolve(root, '.local/rehearse22', id), 'Invalid rehearsal directory')
const evidence = (name) => resolve(root, 'artifacts/qa/defense-v2_2/E08/recovery-' + id, name + '.json')
const read = (f) => JSON.parse(readFileSync(f, 'utf8'))
const summary = read(evidence('run'))
const hash = (x) => createHash('sha256').update(x).digest('hex')
function stable(x) {
  if (Array.isArray(x)) return x.map(stable)
  if (!x || typeof x !== 'object') return x
  return Object.fromEntries(
    Object.keys(x)
      .sort()
      .map((k) => [k, stable(x[k])]),
  )
}
const digest = (x) => hash(JSON.stringify(stable(x)))
verify(
  summary.project === project && summary.id === id && summary.api === hash(readFileSync('api.cjs')),
  'Wrong project or bundle',
)
verify(!existsSync(evidence(stage)), 'Rehearsal evidence already exists')
const report = {
  stage,
  phase: 'E08',
  project,
  probePid: process.pid,
  start: new Date(),
  checks: [],
  logins: [],
  operations: [],
  complete: false,
}
const save = () => writeFileSync(evidence(stage), JSON.stringify(report, null, 2) + '\n')
function check(value, label) {
  report.checks.push({ label, ok: !!value })
  save()
  verify(value, label)
}
const env = process.env
check(
  env.GCLOUD_PROJECT === project &&
    env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:12088' &&
    env.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:12098' &&
    env.FIREBASE_EMULATOR_HUB === '127.0.0.1:12001' &&
    !env.FIREBASE_DATABASE_EMULATOR_HOST &&
    !env.FIREBASE_STORAGE_EMULATOR_HOST,
  'Scoped loopback endpoints',
)
const hub = await (await fetch('http://127.0.0.1:12001/emulators')).json()
check(
  hub.auth?.port === 12098 &&
    hub.firestore?.port === 12088 &&
    !hub.functions &&
    !hub.database &&
    !hub.storage &&
    Object.values(hub).every((v) => v.host === '127.0.0.1'),
  'Only local Auth and Firestore with hub/logging',
)
report.services = Object.fromEntries(
  Object.entries(hub).map(([k, s]) => [k, { host: s.host, port: s.port, pid: s.pid }]),
)
const app = initializeApp({ projectId: project })
const auth = getAuth(app)
const db = getFirestore(app)
const { createApi } = createRequire(import.meta.url)(resolve('api.cjs'))
const api = createApi(auth, db)
const tokens = {}
const credentials = read('operator/accounts.json')
const bank = read(resolve(root, '.local/mln131/bank.json'))
const get = async (path) => (await db.doc(path).get()).data()
const many = async (path) => (await db.collection(path).get()).docs
const head = async () => (await get('system/defenseContent')).version
const desk = async (actor, action, payload = {}) => {
  const key = randomUUID()
  const body = { op: 'defenseContent', action, ...payload }
  const headers = { Authorization: 'Bearer ' + tokens[actor], 'Idempotency-Key': key }
  const req = {
    rawBody: Buffer.from(JSON.stringify(body)),
    method: 'POST',
    path: '/api/v1/desk',
    query: {},
    body,
    get: (k) => headers[k],
  }
  const res = {
    set() {},
    status(n) {
      this.statusCode = n
      return this
    },
    json(obj) {
      this.result = obj
    },
  }
  const then = performance.now()
  await api(req, res)
  report.operations.push({
    actor,
    action,
    route: req.path,
    mode: 'in-process createApi',
    status: res.statusCode,
    expected: 200,
    requestId: res.result.requestId,
    ms: Math.round(performance.now() - then),
  })
  check(res.statusCode === 200 && !!res.result.data && !!res.result.requestId, 'Desk ' + action)
  return res.result.data
}
async function sealed() {
  const rooms = await many('defenseRooms')
  const pins = []
  for (const room of rooms) {
    const stored = await get(room.ref.path + '/sealed/grid')
    const release = await get('defenseReleases/' + stored.version)
    const chapter = room.get('room.settings.chapter')
    const rows = release.items.filter((i) => i.campaign === chapter)
    check(
      stored.version === room.get('room.version') &&
        stored.items.length === 15 &&
        isDeepStrictEqual(stored.items, rows),
      'Old room retains 15 exact rows of its selected release',
    )
    pins.push({ id: room.id, version: stored.version, rows: stored.items })
  }
  check(
    pins.length === 2 &&
      pins.some((p) => p.version === bank.version) &&
      new Set(pins.map((p) => p.version)).size === 2,
    'Both historical versions present',
  )
  return digest(pins.sort((a, b) => a.id.localeCompare(b.id)))
}
async function audit() {
  const { rows } = backupAudit('original')
  const actual = await many('audit')
  const map = new Map(actual.map((doc) => [doc.id, doc.data()]))
  const matched = rows.filter(
    ({ id, row }) => map.has(id) && Object.entries(row).every(([k, v]) => map.get(id)[k] === v),
  )
  report.baselineAudit = {
    found: matched.length,
    expected: rows.length,
    fieldsEach: 7,
    totalAfterImport: actual.length,
  }
  check(
    rows.length === 12 && matched.length === rows.length && actual.length === (first ? 12 : 16),
    'All original audit IDs, actor, operation, target, timestamp, previous, expected revision and outcome retained',
  )
}
async function allAuditDigest() {
  const entries = await many('audit')
  check(entries.length === 16, 'Twelve original and four new audit rows')
  return digest(Object.fromEntries(entries.map((d) => [d.id, d.data()])))
}
try {
  for (const role of ['admin', 'editor', 'reviewer', 'host', 'spectator']) {
    const user = credentials.find((a) => a.role === role)
    const response = await fetch(
      'http://127.0.0.1:12098/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, password: user.password, returnSecureToken: true }),
      },
    )
    const result = await response.json()
    const token = result.idToken
    const verified = token && (await auth.verifyIdToken(token, true))
    const correctRole = (await get('roles/' + user.uid))?.role === role
    report.logins.push({
      role,
      status: response.status,
      uidMatch: verified?.uid === user.uid,
      roleMatch: correctRole,
    })
    check(
      response.ok && verified?.uid === user.uid && correctRole,
      'Login, server token check and role for ' + role,
    )
    tokens[role] = token
  }
  check((await many('roles')).length === 5, 'Exactly five role records')
  const source = await get('defenseReleases/' + bank.version)
  check(
    source.digest === bank.digest &&
      !source.archived &&
      source.items.length === 45 &&
      isDeepStrictEqual(source.items, bank.items),
    'Restored 45 immutable items exactly match the pinned source',
  )
  report.bankDigest = source.digest
  await audit()
  report.pins = await sealed()
  const active = await head()
  const before = first ? null : read(evidence('publish'))
  report.importedVersion = active
  if (first) {
    check(active === bank.version, 'Initial snapshot points to original release')
    const { items } = await desk('editor', 'read', { id: bank.version })
    const revision = items.map((i, n) => (n === 0 ? { ...i, topic: i.topic + ' · E08' } : i))
    const draft = (
      await desk('editor', 'save', {
        name: 'Diễn tập phục hồi E08',
        profile: 'an-binh',
        items: revision,
        revision: 0,
      })
    ).draft
    await desk('editor', 'submit', { id: draft.id, revision: 1 })
    await desk('reviewer', 'approve', {
      id: draft.id,
      revision: 2,
      reason: 'Bản thử E08 trên bản sao cục bộ',
    })
    await desk('reviewer', 'publish', { id: draft.id, revision: 3 })
    report.teacherVersion = draft.id
    check(
      draft.id !== bank.version && (await head()) === draft.id,
      'Teacher revision active before export',
    )
    const released = await get('defenseReleases/' + draft.id)
    check(isDeepStrictEqual(released.items, revision), 'Only test topic metadata changed')
    report.teacherDigest = digest(released)
  } else {
    check(
      before.complete && before.teacherVersion === active && active !== bank.version,
      'New process imported teacher head',
    )
    const repeated = await seedAnBinh(db)
    check(
      repeated.created === false && repeated.active === active && (await head()) === active,
      'Trusted bootstrap preserves published teacher revision',
    )
    report.teacherVersion = active
    report.teacherDigest = digest(await get('defenseReleases/' + active))
    const restored = await desk('reviewer', 'read', { id: active })
    const versions = (await desk('admin', 'list')).versions.filter((v) => v.active)
    check(
      before.teacherDigest === report.teacherDigest &&
        restored.draft.status === 'PUBLISHED' &&
        restored.draft.revision === 4 &&
        restored.items[0].topic === bank.items[0].topic + ' · E08' &&
        versions.length === 1 &&
        versions[0].version === active,
      'Complete teacher revision and single active pointer survived',
    )
  }
  report.allAudit = digest(await allAuditDigest())
  check((await sealed()) === report.pins, 'Room snapshots still pinned after publication or reseed')
  if (!first)
    check(
      before.pins === report.pins && before.allAudit === report.allAudit,
      'Byte-equivalent canonical old-room and all-audit data across restart',
    )
  check(
    isDeepStrictEqual(source, await get('defenseReleases/' + bank.version)),
    'Seed release unchanged at exit',
  )
  report.complete = true
} finally {
  report.end = new Date()
  save()
  await db.terminate()
  await deleteApp(app)
}
