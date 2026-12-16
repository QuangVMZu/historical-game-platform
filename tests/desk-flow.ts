import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PNG } from 'pngjs'
import type { ConsoleData, Draft, RecordData } from '../packages/contracts/src/desk'
export type Query = (who: string, input: object, expected?: number, key?: string) => Promise<ConsoleData>
export function photo() {
  const sample = new PNG({ width: 48, height: 48 })
  for (let i = 0; i < sample.data.length; i += 4) {
    sample.data[i] = Math.trunc(i / 48)
    sample.data[i + 1] = 97
    sample.data[i + 2] = 41
    sample.data[i + 3] = 255
  }
  return PNG.sync.write(sample).toString('base64')
}
export async function flow(
  query: Query,
  ids: Record<string, string>,
  cross?: (old: string, fresh: string) => Promise<void>,
  foreign?: string,
) {
  const initial = await query('guest', { op: 'catalog' })
  assert.ok(initial.catalog!.length >= 3)
  const base = initial.version
  await query('guest', { op: 'catalog', version: 'missing0000000000000' }, 404)
  await query('guest', { op: 'catalog', chapter: 3 }, 400)
  assert.ok((await query('guest', { op: 'catalog', chapter: 0 })).catalog!.every((c) => c.chapter === 0))
  await query(
    'guest',
    { op: 'preview', group: 'cards', base, text: '[]', revision: 0, format: 'JSON' },
    403,
  )
  for (const op of ['settings', 'users', 'audit', 'media']) await query('guest', { op }, 403)
  for (const group of ['cards', 'campaigns', 'questions'] as const) {
    const library = { op: 'library', group }
    await query('host', library, 403)
    await query('editor', { ...library, page: -1 }, 400)
    const original = (await query('editor', library)).published!
    assert.ok(original.length > 0)
    const source = original[0]
    const update: RecordData = { ...source }
    if (group === 'questions') {
      update.prompt = String(source.prompt) + ' (Bản lớp học)'
    }
    if (group === 'cards') update.name = 'Tiếp tế lớp học'
    if (group === 'campaigns') update.name = 'Đường qua rừng'
    const payload = { group, format: 'JSON', text: JSON.stringify([update]), base, revision: 0 }
    const preview = { ...payload, op: 'preview' }
    const before = await query('editor', preview)
    assert.deepEqual(before.issues, [])
    const bad = await query('editor', {
      ...preview,
      text: JSON.stringify([update, update, { id: 'bad' }]),
    })
    assert.ok(
      bad.issues!.some((t) => t.startsWith('Dòng 2')) && bad.issues!.some((t) => t.startsWith('Dòng 3')),
    )
    const invalid = await query('editor', { ...preview, text: '[' })
    assert.ok(invalid.issues!.length)
    await query('editor', { ...payload, text: '[]', op: 'save' }, 400)
    const csv = [
      Object.keys(update).join(','),
      Object.values(update)
        .map((v) => '"' + (Array.isArray(v) ? v.join('|') : String(v)).replaceAll('"', '""') + '"')
        .join(','),
    ].join('\r\n')
    assert.deepEqual(
      (await query('editor', { ...preview, format: 'CSV', text: csv })).items,
      before.items,
    )
    const save = { ...payload, op: 'save' }
    await query('reviewer', save, 403)
    const discard = (await query('editor', { ...save, format: 'CSV', text: csv })).draft!
    const step = (d: Draft, action: string, role = 'reviewer', code = 200, reason = '') =>
      query(role, { op: 'step', id: d.id, revision: d.revision, action, reason }, code)
    await step(discard, 'delete', 'editor')
    await query('editor', { op: 'inspect', id: discard.id }, 404)
    const key = randomUUID()
    let d = (await query('editor', save, 200, key)).draft!
    assert.equal((await query('editor', save, 200, key)).draft!.id, d.id)
    await query('editor', { ...save, text: '[]' }, 409, key)
    await step(d, 'publish', 'reviewer', 409)
    await query('admin', { ...save, id: d.id, revision: d.revision }, 403)
    d = (await query('editor', { ...save, id: d.id, revision: d.revision })).draft!
    await query('editor', { ...save, id: d.id, revision: 1 }, 409)
    d = (await step(d, 'submit', 'editor')).draft!
    await step(d, 'approve', 'editor', 403)
    await step(d, 'reject', 'reviewer', 400)
    d = (await step(d, 'reject', 'reviewer', 200, 'Kiểm tra nguồn')).draft!
    assert.equal(d.status, 'DRAFT')
    d = (await step(d, 'submit', 'editor')).draft!
    d = (await step(d, 'approve')).draft!
    const released = await step(d, 'publish')
    assert.notEqual(released.version, base)
    d = released.draft!
    try {
      const info = await query('reviewer', { op: 'inspect', id: d.id })
      assert.equal(info.history!.length, 7)
      assert.equal(info.draft!.status, 'PUBLISHED')
      const found = await query('reviewer', { ...library, term: d.id, filter: 'PUBLISHED' })
      assert.equal(found.total, 1)
      assert.equal(found.drafts![0].revision, d.revision)
      assert.equal((await query('guest', { op: 'catalog' })).version, released.version)
      await step(d, 'publish', 'reviewer', 409)
      await query('editor', save, 409)
      if (group === 'campaigns' && cross) await cross(base, released.version)
    } finally {
      const archived = await step(d, 'archive')
      assert.equal(archived.version, base)
    }
    assert.equal((await query('guest', { op: 'catalog', version: d.released })).version, d.released)
  }
  const upload = {
    op: 'upload',
    name: 'Ảnh thử',
    origin: 'Tự vẽ',
    rights: 'ORIGINAL',
    mime: 'image/png',
    data: photo(),
  }
  await query('reviewer', upload, 403)
  await query('editor', { ...upload, mime: 'text/html' }, 400)
  await query('editor', { ...upload, data: 'YWJj' }, 400)
  await query('editor', { ...upload, name: '../x' }, 400)
  const png = Buffer.from(photo(), 'base64')
  png.writeUInt32BE(769, 16)
  await query('editor', { ...upload, data: png.toString('base64') }, 400)
  const item = (await query('editor', upload)).media![0]
  assert.equal(item.width, 48)
  assert.ok((await query('reviewer', { op: 'media', term: item.id })).total)
  const image = { op: 'image', id: item.id },
    remove = { op: 'remove', id: item.id }
  assert.match((await query('reviewer', image)).src!, /^data:image\/png;base64,/)
  await query('guest', image, 403)
  await query('reviewer', remove, 403)
  const drop = randomUUID()
  await query('editor', remove, 200, drop)
  await query('editor', remove, 200, drop)
  await query('editor', image, 404)
  await query('editor', remove, 404)
  const config = (await query('admin', { op: 'settings' })).config!
  const configure = { op: 'configure', ...config, announcement: 'Lớp thử nghiệm' }
  await query('host', configure, 403)
  await query('admin', { ...configure, capacity: 0 }, 400)
  const next = (await query('admin', configure)).config!
  try {
    assert.equal((await query('guest', { op: 'catalog' })).config!.announcement, configure.announcement)
    await query('admin', configure, 409)
  } finally {
    await query('admin', { op: 'configure', ...config, revision: next.revision })
  }
  const grant = { op: 'role', uid: ids.guest, role: 'host', revision: 0 }
  await query('guest', grant, 403)
  await query('admin', { ...grant, uid: ids.admin }, 403)
  await query('admin', { ...grant, role: 'admin' }, 400)
  await query('admin', { ...grant, uid: 'missing-test' }, 404)
  await query('admin', grant)
  const user = await query('admin', { op: 'users', term: ids.guest })
  assert.equal(user.users![0].role, 'host')
  await query('admin', grant, 409)
  await query('guest', { op: 'rooms', scope: 'own' })
  if (foreign) await query('guest', { op: 'report', id: foreign, format: 'xlsx' }, 404)
  await query('admin', { ...grant, revision: 1, role: 'player' })
  await query('guest', { op: 'rooms', scope: 'own' }, 403)
  await query('guest', { op: 'rooms', scope: 'admin' }, 403)
  await query('guest', { op: 'rooms', scope: 'member' })
  assert.ok((await query('admin', { op: 'audit', term: 'role host' })).total)
  await query('admin', { op: 'rooms', scope: 'admin', filter: 'closed' })
  await query('guest', { op: 'mine' })
  await query('host', { op: 'report', id: '00000000000000000000', format: 'view' }, 404)
  await query('guest', { op: 'report', id: '00000000000000000000', format: 'view' }, 403)
}
