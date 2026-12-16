import { call, identity, settings, uuid, saveRun, requests } from './room-client.mjs'
import assert from 'node:assert/strict'
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing'
import { project } from '../packages/contracts/src/index.ts'
const env = await initializeTestEnvironment({
  projectId: project,
  database: { host: '127.0.0.1', port: 9000 },
})
const db = (t) =>
  env.authenticatedContext(t.uid).database('http://127.0.0.1:9000?ns=demo-hanh-trinh-default-rtdb')
const details = {}
try {
  const [host, a, b, c, spy, watch] = await Promise.all(
    ['host', 'guest', 'guest', 'guest', 'guest', 'spectator'].map(identity),
  )
  const create = '/rooms',
    join = '/rooms/join'
  const phrase = uuid()
  const data = { ...settings, capacity: 2, phrase }
  await call(a, create, data, 403)
  await call(host, create, { ...data, capacity: 51 }, 400)
  await call(host, create, data, 400, '')
  const key = uuid()
  let v = await call(host, create, data, 200, key)
  assert.deepEqual(await call(host, create, data, 200, key), v)
  await call(host, create, { ...data, title: 'Thay đổi' }, 409, key)
  const id = v.room.id,
    path = '/rooms/' + id,
    cmd = path + '/commands'
  const act = async (type, extra = {}, status = 200, actor = host) => {
    const data = await call(
      actor,
      cmd,
      { type, revision: v.room.revision, ...extra },
      status,
      uuid(),
      type,
    )
    if (data && actor === host) v = data
    return data
  }
  const refresh = async () => (v = await call(host, path))
  const entry = { code: v.room.code.toLowerCase(), phrase, watch: false }
  for (const [url, payload] of [
    [create, data],
    [join, entry],
    [path, null],
    [cmd, { type: 'READY', ready: true }],
  ]) {
    await call(null, url, payload, 401)
    await call({ jwt: 'invalid' }, url, payload, 401)
    await call(host, url + '?bad=1', payload, 400)
  }
  await call(spy, path, null, 404)
  await call(spy, cmd, { type: 'READY', ready: true }, 404)
  await call(a, join, { ...entry, code: 'ABC' }, 400)
  await call(a, join, { ...entry, code: '000000' }, 404)
  await call(a, join, { ...entry, phrase: 'bad' }, 403)
  await act('START', {}, 409)
  await act('CONFIGURE', { settings: { ...settings, capacity: 2 } })
  await act('LOCK')
  await call(b, join, entry, 409)
  await act('UNLOCK')
  await call(watch, join, entry, 403)
  const player = await call(a, join, entry)
  assert.equal((await call(a, join, entry)).pid, player.pid)
  const second = await call(b, join, entry)
  await call(c, join, entry, 409)
  const observer = await call(watch, join, { ...entry, watch: true })
  await call(watch, cmd, { type: 'READY', ready: true }, 403)
  await refresh()
  const room = 'rooms/' + id,
    publicState = room + '/snapshot/state',
    presence = room + '/presence/' + player.pid + '/' + uuid()
  const client = db(a),
    outside = db(spy)
  assert.equal((await client.ref(publicState).get()).val().code, v.room.code)
  const sdk = []
  details.sdk = sdk
  async function trace(op, actor, path, expected, action, proof) {
    const t = performance.now()
    const result = expected === 'deny' ? await assertFails(action()) : await action()
    if (expected === 'deny') assert.match(String(result.code ?? result.message), /permission/i)
    sdk.push({
      requestId: 'SDK-' + uuid(),
      op,
      actor,
      path,
      expected,
      actual: expected === 'deny' ? (result.code ?? 'PERMISSION_DENIED') : 'allow',
      ms: performance.now() - t,
      assertion: proof,
    })
  }
  const statePath = 'rooms/{room}/snapshot/state',
    presencePath = 'rooms/{room}/presence/{pid}/{tab}'
  await trace(
    'subscribe',
    'outside',
    statePath,
    'deny',
    () => outside.ref(publicState).get(),
    'Không xem được phòng khác',
  )
  const channel = client.ref(publicState),
    delivered = []
  function onState(snap) {
    delivered.push(snap.val()?.revision)
  }
  await trace(
    'subscribe',
    'member',
    statePath,
    'allow',
    async () => {
      channel.on('value', onState)
      await channel.once('value')
      assert.equal(delivered.at(-1), v.room.revision)
    },
    'Nhận đúng revision bằng listener value',
  )
  const held = delivered.length
  channel.off('value', onState)
  await assertFails(client.ref(room + '/snapshot/access').get())
  await assertFails(client.ref(publicState).set({ revision: 100 }))
  await assertFails(client.ref(room + '/liveProgress/' + player.pid).set({ score: 10000 }))
  await trace(
    'presence',
    'outside',
    presencePath,
    'deny',
    () => outside.ref(presence).set(true),
    'Không giả mạo trạng thái thành viên',
  )
  await trace(
    'disconnect',
    'outside',
    presencePath,
    'deny',
    () => outside.ref(presence).onDisconnect().remove(),
    'Không hẹn xóa kết nối thành viên khác',
  )
  await assertFails(client.ref(presence).set('fake'))
  await trace(
    'presence',
    'member',
    presencePath,
    'allow',
    () => client.ref(presence).set(true),
    'Bên xem đọc được true',
  )
  await trace(
    'disconnect',
    'member',
    presencePath,
    'allow',
    () => client.ref(presence).onDisconnect().remove(),
    'Đăng ký và kiểm biến mất khi ngoại tuyến',
  )
  assert.equal((await db(watch).ref(presence).get()).val(), true)
  client.goOffline()
  const watcher = db(watch)
  const deadline = Date.now() + 5000
  while ((await watcher.ref(presence).get()).exists() && Date.now() < deadline)
    await new Promise((r) => setTimeout(r, 25))
  assert.equal((await watcher.ref(presence).get()).exists(), false)
  client.goOnline()
  await client.ref(presence).remove()
  details.rules = {
    denied: 6,
    member: true,
    watcher: observer.pid !== player.pid,
    presence: true,
    disconnectRemoved: true,
  }
  await act('START', {}, 403, a)
  await act('KICK', { pid: second.pid })
  await trace(
    'dispose',
    'member',
    statePath,
    'allow',
    async () => {
      const current = await channel.get()
      assert.equal(current.val().revision, v.room.revision)
      assert.equal(delivered.length, held)
    },
    'Sau off, đọc mới thấy revision thay đổi nhưng listener cũ im lặng',
  )
  await assertFails(db(b).ref(publicState).get())
  await call(b, join, entry, 403)
  const another = await call(c, join, entry)
  assert.ok(another.pid)
  await call(c, cmd, { type: 'LEAVE' })
  await call(a, cmd, { type: 'READY', ready: true })
  await refresh()
  await call(a, cmd, { type: 'READY', ready: true, score: 99999 }, 400)
  await act('START', { revision: 0 }, 409)
  await act('START')
  await call(spy, join, entry, 409)
  let p = await call(a, path)
  const event = '/sessions/' + p.sessionId + '/events'
  const start = { command: { type: 'START_SEGMENT' }, revision: 0 }
  await call(a, event, start, 409)
  await call(watch, event, start, 404)
  await new Promise((r) => setTimeout(r, Math.max(0, v.room.starts - Date.now() + 80)))
  await refresh()
  assert.equal(v.room.state, 'IN_PROGRESS')
  await call(a, event, { ...start, score: 200 }, 400)
  await call(a, event, start)
  await call(a, event, { revision: 1, command: { type: 'PAUSE' } }, 403)
  const actions = await Promise.all(
    [1, 2].map(() => call(a, event, { revision: 1, checkpoint: true }, [200, 409])),
  )
  assert.equal(actions.filter(Boolean).length, 1)
  await act('PAUSE')
  await call(a, event, { revision: 2, checkpoint: true }, 409)
  await new Promise((r) => setTimeout(r, 500))
  await act('RESUME')
  p = await call(a, event, { revision: 2, checkpoint: true })
  assert.ok(v.room.frozen >= 500)
  assert.equal((await call(a, path)).sessionId, p.id)
  await act('END')
  assert.equal(v.rows.length, 1)
  assert.equal(v.rows[0].phase, 'ABANDONED')
  await call(a, event, { revision: 3, checkpoint: true }, 409)
  await act('ARCHIVE')
  const extra = await call(host, create, settings)
  await call(host, '/rooms/' + extra.room.id + '/commands', { revision: 1, type: 'CANCEL' })
  for (let i = 0; i < 11; i++) await call(spy, join, { ...entry, code: '000000' }, 404)
  await call(spy, join, entry, 429)
  details.outcome = 'PASS'
  console.log('PASS', requests.length, 'REST, RTDB, ACL, race, lifecycle, reconnect')
} finally {
  saveRun('rooms', details)
  await env.cleanup()
}
