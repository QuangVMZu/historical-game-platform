// Independent permission probes. Do not publish, write a role, change a setting or export a private library.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getAuth } from 'firebase-admin/auth'
import { setTimeout as wait } from 'node:timers/promises'
import { project } from '../packages/contracts/src/index.ts'
import { base, identity, uuid } from './room-client.mjs'
assert.equal(fs.readFileSync('.qa-lab', 'utf8'), project)
assert.ok(['demo-ht-api21', 'demo-ht-api22'].includes(project))
const out = process.env.QA_DIR
assert.ok(out)
Object.assign(process.env, {
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8088',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
})
const app = initializeApp({ projectId: project })
const db = getFirestore(app)
const actors = { none: null },
  roles = ['guest', 'host', 'editor', 'reviewer', 'admin', 'spectator']
for (const role of roles) actors[role] = await identity(role)
const rows = [],
  pending = []
async function attempt(actor, ids, name, body, expected, assertion) {
  const now = performance.now(),
    key = uuid(),
    user = actors[actor]
  const res = await fetch(base + '/desk', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
      ...(user ? { Authorization: 'Bearer ' + user.jwt } : {}),
    },
    body: JSON.stringify(body),
  })
  const { data, requestId, code } = await res.json()
  const ms = performance.now() - now
  const row = {
    caseId: 'ROLE-' + name + '-' + actor,
    actor,
    ids,
    fields: Object.keys(body),
    requestId,
    ms,
    expected,
    status: res.status,
    method: 'POST',
    path: '/desk',
    action: body.action ?? body.op,
    variant: body.format ?? body.scope,
  }
  rows.push(row)
  assert.equal(res.status, expected, row.caseId)
  assert.ok(requestId && requestId === res.headers.get('x-request-id'))
  assert.equal(res.headers.get('cache-control'), 'no-store')
  if (expected === 200) {
    assert.ok(data)
    assertion(data)
    row.assertion = 'Mã HTTP, requestId, no-store, cấu trúc kết quả cho đúng vai trò'
  } else {
    assert.equal(code, 'HT_' + expected)
    assert.equal(data, undefined)
    row.assertion = 'Không trả dữ liệu'
    if (user) {
      const id = createHash('sha256')
        .update(JSON.stringify([user.uid, '/desk', key]))
        .digest('hex')
      pending.push({ row, ref: db.doc('receipts/' + id) })
    }
  }
}
const all = roles,
  write = ['editor', 'admin'],
  approve = ['reviewer', 'admin'],
  staff = ['editor', 'reviewer', 'admin'],
  manage = ['admin'],
  host = ['host', 'admin']
const cases = []
const check = (id, allowed, body, assertion) => cases.push({ id, allowed, body, assertion })
const named = 'X'.repeat(20),
  gridId = 'defense-' + 'a'.repeat(20)
for (const group of ['cards', 'campaigns', 'questions']) {
  const prefix = 'API-CMS-' + group + '-'
  const known = (await db.collection('drafts').where('group', '==', group).limit(1).get()).docs[0]
  assert.ok(known, 'Run integration first')
  const named = known.id
  check(prefix + 'list', staff, { op: 'library', group }, (d) => assert.ok(d.published.length > 0))
  check(prefix + 'read', staff, { op: 'inspect', id: named }, (d) => assert.equal(d.draft.group, group))
  for (const format of ['CSV', 'JSON']) {
    const batch = { group, format, text: '[]', base: 'demo-1', revision: 0 }
    check(prefix + 'preview-' + format.toLowerCase(), staff, { ...batch, op: 'preview' })
    check(prefix + 'import-' + format.toLowerCase(), write, { ...batch, op: 'save' })
  }
  check(prefix + 'edit', write, {
    op: 'save',
    id: named,
    group,
    format: 'JSON',
    text: '[]',
    base: 'demo-1',
    revision: 1,
  })
  for (const action of ['submit', 'approve', 'reject', 'publish', 'archive', 'delete']) {
    check(
      prefix + (action === 'submit' ? 'review' : action),
      ['submit', 'delete'].includes(action) ? write : approve,
      { op: 'step', id: named, revision: 1, action },
    )
  }
}
for (const op of ['users', 'audit', 'settings'])
  check('API-ADMIN-' + op, manage, { op }, (d) =>
    assert.ok(Array.isArray(d[op]) || d.config || Number.isInteger(d.total)),
  )
check('API-ADMIN-roles', manage, { op: 'role', uid: 'synthetic-absent', revision: 0, role: 'host' })
check('API-ADMIN-configure', manage, { op: 'configure', revision: 0, capacity: 50, announcement: '' })
check('API-STORAGE-metadata', staff, { op: 'media' }, (d) => assert.ok(Array.isArray(d.media)))
check('API-STORAGE-upload', write, {
  op: 'upload',
  mime: 'image/png',
  data: 'YWJj',
  origin: 'Local',
  name: 'PNG',
  rights: 'ORIGINAL',
})
check('API-STORAGE-delete', write, { op: 'remove', id: named })
check('API-STORAGE-read', staff, { op: 'image', id: named })
check('API-RANK-achievements', all, { op: 'mine' }, (d) => assert.ok(Array.isArray(d.awards)))
check('API-CAT-list', all, { op: 'catalog' }, (d) => assert.ok(d.catalog.length >= 3))
for (const scope of ['member', 'own', 'admin'])
  check(
    'API-REPORT-' + (scope === 'admin' ? 'system' : scope),
    scope === 'admin' ? manage : scope === 'own' ? host : all,
    { op: 'rooms', scope },
    (d) => assert.ok(Array.isArray(d.rooms)),
  )
for (const format of ['view', 'csv', 'xlsx', 'print'])
  check('API-REPORT-' + (format === 'view' ? 'room' : format), host, { op: 'report', id: named, format })
const op = 'defenseContent',
  demo = 'defense-demo-1'
check('DEF-grid-list', staff, { op, action: 'list' }, (d) => assert.ok(d.versions.some((v) => v.active)))
check('DEF-grid-read', staff, { op, action: 'read', id: demo }, (d) => assert.equal(d.items.length, 93))
for (const format of ['csv', 'json'])
  check('DEF-grid-check-' + format, staff, { op, action: 'check', format, text: 'bad' }, (d) =>
    assert.ok(d.errors.length),
  )
check('DEF-grid-save', write, { op, action: 'save', name: 'Thử quyền', items: [], revision: 0 })
for (const action of ['submit', 'approve', 'reject', 'publish', 'archive'])
  check('DEF-grid-' + action, action === 'submit' ? write : approve, {
    op,
    action,
    id: gridId,
    revision: 1,
    ...(['approve', 'reject'].includes(action) ? { reason: 'Kiểm tra quyền' } : {}),
  })
check('DEF-grid-rollback', approve, { op, action: 'rollback', version: demo, current: gridId })
const counts = () =>
  Promise.all(
    ['drafts', 'defenseDrafts', 'media', 'audit', 'releases', 'defenseReleases', 'system'].map(
      async (col) => [col, (await db.collection(col).count().get()).data().count],
    ),
  )
const result = { rows }
try {
  result.before = Object.fromEntries(await counts())
  for (const { id, allowed, body, assertion } of cases) {
    for (const role of Object.keys(actors)) {
      if (allowed.includes(role) && !assertion) continue
      const expected = role === 'none' ? 401 : allowed.includes(role) ? 200 : 403
      await attempt(role, [id], id, body, expected, assertion)
    }
  }
  const stale = await identity()
  actors.revoked = stale
  await wait(1200)
  await getAuth(app).revokeRefreshTokens(stale.uid)
  await attempt('revoked', ['API-CAT-list'], 'revoked-token', { op: 'catalog' }, 401)
  for (let i = 0; i < pending.length; i += 80) {
    const part = pending.slice(i, i + 80)
    const docs = await db.getAll(...part.map((p) => p.ref))
    docs.forEach((d, j) => {
      assert.equal(d.exists, false)
      part[j].row.assertion += ' · không tạo receipt'
    })
  }
  result.after = Object.fromEntries(await counts())
  assert.deepEqual(result.after, result.before)
  result.checkedReceipts = pending.length
  result.status = 'PASS'
  console.log('PASS', rows.length, 'desk checks;', pending.length, 'absent receipts')
} finally {
  fs.writeFileSync(out + '/roles.json', JSON.stringify(result, null, 2))
  await db.terminate()
  await deleteApp(app)
}
