import { assert, auth, run, tab, record, view, control, save } from './probe.mjs'
import { cfg, ip } from '../../scripts/v23/config.mjs'
import { probe, control as status } from '../../scripts/v23/runner.mjs'
import { Firestore } from 'firebase-admin/firestore'
import { createHash } from 'node:crypto'
const c = cfg('local'),
  state = await status(c)
assert.equal(process.argv[2], 'local')
assert.equal(state?.state, 'READY')
assert.equal(state.projectId, 'demo-ht-local23')
await probe(c, state.buildId)
const db = new Firestore({ projectId: c.projectId, host: ip + ':' + c.firestorePort, ssl: false })
function stable(x) {
  if (!x || typeof x !== 'object') return x
  if (Array.isArray(x)) return x.map(stable)
  return Object.fromEntries(
    Object.keys(x)
      .sort()
      .map((k) => [k, stable(x[k])]),
  )
}
const counts = {}
try {
  for (const n of ['defenseRooms', 'rooms', 'roles']) {
    const rows = (await db.collection(n).get()).docs
    if (n === 'defenseRooms')
      assert(
        rows.every(
          (d) =>
            ['FINISHED', 'ARCHIVED', 'CANCELLED'].includes(d.get('room.state')) &&
            !d.get('room.between'),
        ),
      )
    const all = rows.map((d) => [d.id, stable(d.data())])
    counts[n] = { n: rows.length, hash: createHash('sha256').update(JSON.stringify(all)).digest('hex') }
  }
  save('baseline', {
    profile: c.profile,
    project: c.projectId,
    origin: c.origin,
    build: state.buildId,
    counts,
  })
} finally {
  await db.terminate()
}
if (process.argv[3] === 'create')
  await run(async () => {
    const h = await auth('host')
    const form = await tab(h, '/classroom?tab=create', 'host')
    await form.locator('[data-play="900000"][data-estimate="919000"]').waitFor()
    await form.locator('input[name=title]').fill('QA V24 - Phòng dùng một lần')
    await form.getByText('Mở phòng thi', { exact: true }).click()
    await form.locator('[data-room-state=LOBBY]').waitFor()
    const id = new URL(form.url()).pathname.split('/').at(-1)
    const room = await view(h, id)
    assert(
      room.owner &&
        room.room.linked &&
        room.room.pacing.preset === 'Presentation' &&
        room.room.settings.capacity === 45,
    )
    assert.equal(room.room.settings.title, 'QA V24 - Phòng dùng một lần')
    const cancelled = await control(h, room, 'CANCEL')
    assert(!cancelled.results && cancelled.room.state === 'CANCELLED')
    record('local host browser created Presentation 45, cancelled before start')
  })
