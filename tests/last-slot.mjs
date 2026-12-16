import { call, identity, settings, uuid, saveRun } from './room-client.mjs'
import assert from 'node:assert/strict'
const evidence = { rounds: [] }
try {
  const [host, a, b] = await Promise.all(['host', 'guest', 'guest'].map(identity))
  for (let round = 0; round < 3; round++) {
    const { room } = await call(host, '/rooms', { ...settings, capacity: 1 })
    const path = '/rooms/' + room.id
    const body = { code: room.code, watch: false },
      keys = [uuid(), uuid()]
    const group = [a, b]
    const joined = await Promise.all(
      group.map((who, i) => call(who, '/rooms/join', body, [200, 409], keys[i], 'last slot')),
    )
    assert.equal(joined.filter(Boolean).length, 1)
    const i = joined.findIndex(Boolean),
      player = group[i],
      seat = joined[i]
    const v = await call(host, path)
    assert.equal(v.room.roster.length, 1)
    assert.equal(seat.pid, v.room.roster[0].id)
    await call(group[1 - i], path, null, 404)
    assert.equal((await call(player, '/rooms/join', body, 200, keys[i])).pid, seat.pid)
    await call(player, '/rooms/join', { ...body, watch: true }, 409, keys[i])
    const cmd = path + '/commands',
      lock = { type: 'LOCK', revision: v.room.revision }
    const pair = await Promise.all(
      [1, 2].map(() => call(host, cmd, lock, [200, 409], uuid(), 'same revision')),
    )
    assert.equal(pair.filter(Boolean).length, 1)
    const latest = await call(host, path)
    assert.equal(latest.room.revision, v.room.revision + 1)
    assert.equal(latest.room.locked, true)
    const leaveKey = uuid()
    for (let j = 0; j < 2; j++)
      assert.equal((await call(player, cmd, { type: 'LEAVE' }, 200, leaveKey)).pid, 'left')
    await call(player, '/rooms/join', body, 404, keys[i])
    const empty = await call(host, path)
    assert.equal(empty.room.roster.length, 0)
    await call(host, cmd, { type: 'CANCEL', revision: empty.room.revision })
    evidence.rounds.push({
      round,
      admitted: joined.filter(Boolean).length,
      lock: pair.filter(Boolean).length,
      afterLeave: empty.room.roster.length,
    })
  }
  console.log('PASS', evidence)
} finally {
  saveRun('race', evidence)
}
