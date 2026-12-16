import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { safe } from '../../scripts/online/audit.mjs'
import { fixture, room, base, view, manage, answer } from './fixture.mjs'
import { Staff } from '../../apps/online/store.mjs'

test('Windows API, sealed standings, privacy and RAM lifecycle', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { d, call, auth } = f
  assert.deepEqual(d.estimate(d.resolvePace(), true), { play: 900000, withStarts: 919000 })
  assert.deepEqual(
    d
      .ordered(
        [5, 2, 3].map((n) => ({
          id: String(n),
          scoreReachedAt: n,
          knowledge: 0,
          defense: 0,
          hp: 10,
          provisional: 0,
        })),
      )
      .rows.map((x) => x.id),
    ['2', '3', '5'],
  )
  for (const x of [
    '.env',
    '.git/data',
    'a.sqlite',
    'accounts.json',
    'api/key.js',
    'assets/leak.js.map',
    '../escape.js',
  ])
    assert.throws(() => safe(x, Buffer.from('x'), true))
  assert.throws(() => safe('assets/app.js', Buffer.from('AB_PRIVATE_CANARY_' + '0123456789'), true))
  const host = await auth('host'),
    guest = await auth()
  await call(guest, room, 403)
  await call(guest, room, 403, base, randomUUID(), { 'x-an-binh-origin': '' })
  await call(host, room, 403, base, randomUUID(), { origin: 'https://outside.invalid' })
  await call(host, undefined, 404, '/metrics')
  const staff = new Staff(f.dir)
  await staff.backup(join(f.dir, 'backup.sqlite'))
  const {
    room: { id, code },
  } = await call(host, room)
  await call(guest, { type: 'JOIN', code, watch: false, nickname: 'QA Alpha' })
  const other = await auth()
  await call(other, { type: 'JOIN', code, watch: false, nickname: 'QA Alpha' }, 409)
  await call(other, view(id), 404)
  for (const type of ['MONITOR', 'PROJECT', 'EXPORT'])
    await call(guest, { type, id, ...(type === 'EXPORT' ? { format: 'csv' } : {}) }, 403)
  await call(guest, { type: 'READY', ready: true, id })
  const started = await call(host, manage(await call(host, view(id)), 'START'))
  const qtime = started.room.starts + started.room.pacing.base.preview * 1000
  await sleep(Math.max(0, qtime - Date.now() + 150))
  const player = await call(guest, view(id))
  assert.equal(player.room.roster.length, 1)
  assert(!player.teacher)
  const cmd = answer(player),
    key = randomUUID()
  const ack = await call(guest, cmd, 200, base, key)
  assert.deepEqual((await call(guest, cmd, 200, base, key)).receipt, ack.receipt)
  const pulse = await call(guest, { type: 'PULSE', id })
  assert.deepEqual(Object.keys(pulse).sort(), ['now', 'revision', 'submitted', 'total'])
  const end = manage(await call(host, view(id)), 'END')
  const done = await call(host, end)
  assert(done.results[0].score > 0)
  assert.deepEqual((await call(host, end)).results, done.results)
  const board = await call(host, { type: 'PROJECT', id })
  assert.deepEqual(Object.keys(board.rows[0]).sort(), ['name', 'rank', 'score'])
  for (const format of ['csv', 'xlsx'])
    assert((await call(host, { type: 'EXPORT', id, format })).file.length > 30)
  assert.equal(f.server.state().unexported, 0)
  await call(host, manage(done, 'ARCHIVE'))
  assert.equal(f.server.state().rooms, 0)
  await call(host, view(id), 404)
  await call(host, room)
  await f.restart()
  await call(host, view(id), 401)
  const fresh = await auth('host')
  assert.deepEqual(await call(fresh, { type: 'HISTORY' }), { rooms: [] })
  await call(fresh, {}, 200, '/api/v1/auth/logout')
  await call(fresh, room, 401)
  const revoked = await auth('host')
  await staff.change('disable', f.credentials.email)
  await call(revoked, room, 401)
  staff.close()
  for (const file of readdirSync(f.dir)) assert(!readFileSync(join(f.dir, file)).includes('QA Alpha'))
})
