import { call, identity, saveRun, requests, uuid } from './room-client.mjs'
import assert from 'node:assert/strict'
const guest = await identity()
const id = '00000000000000000000'
const batch = { group: 'questions', revision: 0, base: 'demo-1', format: 'JSON', text: '[]' }
const ops = [
  { op: 'catalog' },
  { op: 'library', group: 'cards' },
  { op: 'inspect', id },
  { op: 'preview', ...batch },
  { op: 'save', ...batch },
  ...['submit', 'delete', 'approve', 'reject', 'publish', 'archive'].map((action) => ({
    op: 'step',
    id,
    revision: 0,
    action,
  })),
  { op: 'users' },
  { op: 'role', uid: guest.uid, role: 'host', revision: 0 },
  { op: 'settings' },
  { op: 'configure', revision: 0, announcement: '', capacity: 50 },
  { op: 'audit' },
  { op: 'media' },
  { op: 'image', id },
  { op: 'remove', id },
  { op: 'upload', mime: 'image/png', data: 'YWJj', origin: 'Local', name: 'PNG', rights: 'ORIGINAL' },
  { op: 'rooms', scope: 'admin' },
  { op: 'mine' },
  { op: 'report', format: 'xlsx', id },
]
try {
  for (const o of ops) {
    const name = o.op + '-' + (o.action ?? 'default')
    await call(null, '/desk', o, 401, uuid(), name + '-unauthenticated')
    await call(guest, '/desk', { ...o, extra: true }, 400, uuid(), name + '-strict')
    if (!['mine', 'catalog'].includes(o.op)) await call(guest, '/desk', o, 403, uuid(), name + '-rbac')
  }
  for (const o of [
    { op: 'mine', term: 'a'.repeat(81) },
    { op: 'mine', page: 10000 },
    { op: 'rooms', scope: 'member', page: -1 },
    { op: 'catalog', version: '1' },
    { op: 'media', page: 1.5 },
    { op: 'audit', term: 'a'.repeat(240001) },
    { op: 'report', id, format: 'unknown' },
  ])
    await call(guest, '/desk', o, 400, uuid(), o.op + '-limits')
  await call(guest, '/desk', { op: 'catalog' }, 400, null, 'missing-key')
  const read = await call(guest, '/desk', { op: 'mine', page: 9999 }, 200, uuid(), 'last-page')
  assert.equal(read.page, 9999)
  assert.deepEqual(read.awards, [])
  console.log('PASS', requests.length, 'desk boundary checks')
} finally {
  saveRun('desk-limits', { variants: ops.length })
}
