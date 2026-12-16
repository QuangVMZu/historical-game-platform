import assert from 'node:assert/strict'
import { probe, identity, settings, uuid } from './room-v2-client.mjs'
const { call, details, finish } = probe('class-denials')
try {
  const [host, player, observer, outsider] = await Promise.all(
    ['host', 'guest', 'spectator', 'guest'].map(identity),
  )
  const v = await call(host, { ...settings, capacity: 1 })
  const { id, code } = v.room
  const enter = { type: 'JOIN', watch: false, code }
  const own = await call(player, enter)
  await call(observer, { ...enter, watch: true })
  const roster = await call(host, { type: 'VIEW', id })
  const revision = roster.room.revision
  const controls = [
    'START',
    'NEXT',
    'PAUSE',
    'RESUME',
    'END',
    'ARCHIVE',
    'CANCEL',
    'LOCK',
    'UNLOCK',
    'KICK',
  ].map((type) => ({ type, id, revision, ...(type === 'KICK' ? { pid: own.pid } : {}) }))
  const orders = [
    { type: 'BUY', site: 0, kind: 'REGULAR' },
    { type: 'UPGRADE', site: 0 },
    { type: 'SELL', site: 0 },
    { type: 'ANSWER', prompt: 'not-current', option: null },
    { type: 'ABANDON' },
  ].map((c) => ({ ...c, id, wave: 0, revision: 1 }))
  const reads = [
    { type: 'RELEASES' },
    { type: 'LOOKUP', code },
    { type: 'MONITOR', id },
    { type: 'PULSE', id },
    { type: 'HISTORY' },
    { type: 'VIEW', id },
    { type: 'REPLAY', id },
    { type: 'EXPORT', id, format: 'csv' },
    { type: 'EXPORT', id, format: 'xlsx' },
  ]
  const intents = [
    ...controls,
    ...orders,
    ...reads,
    enter,
    settings,
    { type: 'READY', id, ready: true },
    { type: 'LEAVE', id },
  ]
  assert.equal(new Set(intents.map((c) => c.type)).size, 27)
  for (const cmd of intents) {
    await call(null, cmd, 401, 'missing')
    await call(player, { ...cmd, score: 10000 }, 400, 'untrusted-field')
    if (!reads.includes(cmd)) await call(host, cmd, 400, 'missing-key', null)
  }
  for (const field of [
    'hp',
    'unitHp',
    'enemyHp',
    'release',
    'versions',
    'combat',
    'now',
    'clock',
    'results',
    'hit',
    'recipient',
  ]) {
    await call(player, { ...orders[0], [field]: 100 }, 400, 'client-' + field)
  }
  assert.deepEqual((await call(host, { type: 'VIEW', id })).room, roster.room)
  for (const cmd of controls) {
    await call(player, cmd, 403, 'not-owner')
    await call(observer, cmd, 403, 'spectator')
    await call(host, { ...cmd, revision: 0 }, 409, 'outdated')
  }
  for (const cmd of orders) {
    await call(observer, cmd, 403, 'spectator')
    await call(player, cmd, 403, 'no-attempt')
    await call(outsider, cmd, 404, 'non-member')
  }
  await call(host, { type: 'LEAVE', id }, 403, 'host-cannot-leave')
  await call(host, { type: 'HISTORY', cursor: 'B'.repeat(20) }, 404, 'foreign-cursor')
  await call(host, { type: 'HISTORY', cursor: 'bad' }, 400, 'malformed-cursor')
  await call(outsider, { type: 'VIEW', id }, 404, 'out-of-room')
  const lock = { type: 'LOCK', id, revision },
    key = uuid()
  const locked = await call(host, lock, 200, 'first-lock', key)
  const again = await call(host, lock, 200, 'same-lock', key)
  assert.equal(locked.room.revision, again.room.revision)
  await call(host, { ...lock, type: 'UNLOCK' }, 409, 'key-conflict', key)
  const cancelled = await call(host, { type: 'CANCEL', id, revision: locked.room.revision })
  assert.equal(cancelled.room.state, 'CANCELLED')
  for (let i = 0; i < 15; i++) await call(outsider, enter, 409, 'closed-room')
  await call(outsider, enter, 429, 'join-throttle')
  details.verified = {
    intents: intents.length,
    authDenials: intents.length,
    strictPayloads: intents.length,
    roleCommands: controls.length,
    playCommands: orders.length,
  }
  finish()
} catch (e) {
  finish(e)
}
