import { identity, call, settings, saveRun, requests } from './room-client.mjs'
import assert from 'node:assert/strict'
import os from 'node:os'
const count = 50
const details = {
  count,
  host: 1,
  spectators: 1,
  cpu: os.cpus()[0].model,
  ram: os.totalmem(),
  platform: os.version(),
  node: process.version,
  started: new Date().toISOString(),
}
const batch = async (arr, n, work) => {
  const results = []
  for (let i = 0; i < arr.length; i += n)
    results.push(...(await Promise.all(arr.slice(i, i + n).map(work))))
  return results
}
try {
  const host = await identity('host'),
    watch = await identity('spectator'),
    users = await batch(Array(count).fill('guest'), 8, identity)
  assert.equal(new Set(users.map((p) => p.uid)).size, count)
  let v = await call(host, '/rooms', settings)
  const { id, code } = v.room,
    path = '/rooms/' + id
  const joined = await batch(users, 4, (u) => call(u, '/rooms/join', { code, watch: false }))
  assert.equal(new Set(joined.map((j) => j.pid)).size, count)
  await call(watch, '/rooms/join', { code, watch: true })
  console.log('joined', count)
  await batch(users, 4, (u) => call(u, path + '/commands', { type: 'READY', ready: true }))
  v = await call(host, path)
  assert.equal(v.room.roster.filter((r) => r.ready).length, count)
  const manage = async (type) =>
    (v = await call(host, path + '/commands', { type, revision: v.room.revision }))
  await manage('START')
  await new Promise((r) => setTimeout(r, Math.max(0, v.room.starts - Date.now() + 100)))
  v = await call(host, path)
  const views = await batch(users, 6, (u) => call(u, path))
  const players = users.map((user, i) => ({
    user,
    endpoint: '/sessions/' + views[i].sessionId + '/events',
    revision: 0,
  }))
  const all = async (input) =>
    batch(players, 6, async (p) => {
      const data = await call(
        p.user,
        p.endpoint,
        { revision: p.revision, ...input },
        200,
        undefined,
        input.command?.type || 'SYNC',
      )
      assert.equal(data.revision, ++p.revision)
      return data
    })
  const placed = await all({ command: { type: 'PLACE_SUPPORT', slot: 1, kind: 'LOGISTICS' } })
  assert.equal(placed.filter((s) => s.state.supplies === 90).length, count)
  await all({ command: { type: 'START_SEGMENT' } })
  await manage('PAUSE')
  await manage('RESUME')
  await new Promise((r) => setTimeout(r, 10200))
  const issued = await all({ checkpoint: true })
  assert.equal(new Set(issued.map((s) => s.learning.current.id)).size, 1)
  await batch(players, 6, async (p) => {
    const i = players.indexOf(p),
      q = issued[i].learning.current
    const graded = await call(p.user, p.endpoint, {
      revision: p.revision++,
      submit: { attemptId: q.attemptId, response: null },
    })
    assert.equal(graded.learning.history[0].outcome, 'missed')
    assert.equal(graded.learning.history[0].solution, 'Đã ghi nhận')
    const save = await call(p.user, p.endpoint, {
      revision: p.revision++,
      select: { attemptId: q.attemptId, card: 'BASE' },
    })
    assert.equal(save.state.supplies, issued[i].state.supplies + 5)
  })
  const live = await call(watch, path)
  assert.equal(live.rows.filter((r) => r.revision === 5 && r.round === 1).length, count)
  await manage('END')
  const final = await call(watch, path)
  assert.equal(final.rows.filter((r) => r.phase === 'ABANDONED' && r.revision === 6).length, count)
  details.outcome = 'PASS'
  details.verified = { joined: count, progress: live.rows.length, hostEnded: final.rows.length }
} finally {
  const times = requests.map((t) => t.elapsed).sort((a, b) => a - b)
  Object.assign(details, {
    finished: new Date().toISOString(),
    requests: times.length,
    p50: times[Math.ceil(0.5 * times.length) - 1],
    p95: times[Math.ceil(0.95 * times.length) - 1],
    unexpected5xx: requests.filter((r) => r.status >= 500).length,
  })
  console.log(details)
  saveRun('load', details)
}
