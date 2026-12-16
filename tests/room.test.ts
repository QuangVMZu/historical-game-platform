import { afterAll, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { project, type Role } from '../packages/contracts/src'
import { roomDefaults, running } from '../packages/contracts/src/room'
import { rooms, fresh, join, control, syncClock } from '../apps/functions/src/room-service'
import { pushRoom, reconcile } from '../apps/functions/src/projection'
import { sessions } from '../apps/functions/src/session'
import type { Save } from '../packages/game-rules/src/campaign'
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8088'
process.env.FIREBASE_DATABASE_EMULATOR_HOST = '127.0.0.1:9000'
const app = initializeApp({ projectId: project }, 'room-tests')
const db = getFirestore(app)
afterAll(async () => {
  await db.terminate()
  await deleteApp(app)
})
const id = () => randomUUID()
function lobby() {
  const p = fresh(id(), 'QVTT01', 'host', 200, { ...roomDefaults, capacity: 1 }, 'guarded')
  join(p, 'p', false, 'guarded', 'Lam')
  join(p, 'q', true, 'guarded', 'Lữ khách')
  return p
}
it('keeps spectators separate, rejects illegal prerequisites, protects roster and resets readiness', () => {
  const p = lobby(),
    r = p.room
  const host = (
    type: 'LOCK' | 'UNLOCK' | 'START' | 'PAUSE' | 'RESUME' | 'ARCHIVE' | 'CANCEL' | 'END',
    role: Role = 'host',
  ) => control(p, 'host', role, { type, revision: 1 }, 400)
  expect(() => join(p, 'x', false, 'bad', 'X')).toThrow()
  expect(() => join(p, 'x', false, 'guarded', 'X')).toThrow()
  join(p, 'p', false, 'guarded', 'Duplicate')
  expect(r.roster).toHaveLength(2)
  for (const role of ['editor', 'reviewer', 'player', 'spectator'] as const)
    expect(() => host('LOCK', role)).toThrow()
  for (const action of ['UNLOCK', 'START', 'PAUSE', 'RESUME', 'END', 'ARCHIVE'] as const)
    expect(() => host(action)).toThrow()
  const configure = (allowSpectators = true) =>
    control(
      p,
      'host',
      'admin',
      { type: 'CONFIGURE', settings: { ...roomDefaults, allowSpectators }, revision: 1 },
      400,
    )
  const ready = { type: 'READY' as const, ready: true }
  expect(() => control(p, 'q', 'player', ready, 400)).toThrow()
  expect(() => control(p, 'x', 'player', ready, 400)).toThrow()
  expect(() => configure(false)).toThrow()
  control(p, 'q', 'player', { type: 'LEAVE' }, 400)
  control(p, 'p', 'player', ready, 400)
  configure(false)
  expect(r.roster[0].ready).toBe(false)
  expect(() => join(p, 'q', true, 'guarded', 'Qa')).toThrow()
  host('LOCK', 'admin')
  expect(() => configure()).toThrow()
  host('UNLOCK')
  control(p, 'p', 'player', ready, 400)
  host('START')
  expect(r.ends - r.starts).toBe(360000)
  expect(() => control(p, 'p', 'player', { type: 'LEAVE' }, 400)).toThrow()
  expect(running(r, r.starts - 1)).toBe(false)
  expect(running(r, r.starts)).toBe(true)
  host('CANCEL')
  host('ARCHIVE')
  expect(r.state).toBe('ARCHIVED')
  expect(() => host('CANCEL')).toThrow()
})
it('locks kicked accounts and enforces wall clock, lobby and pause timeout inclusive boundaries', () => {
  const p = lobby(),
    r = p.room
  const kick = (pid: string) => control(p, 'host', 'host', { type: 'KICK', pid, revision: 1 }, 222)
  expect(() => kick('host')).toThrow()
  kick(r.roster[0].id)
  expect(() => join(p, 'p', false, 'guarded', 'Lam')).toThrow()
  syncClock(r, r.ends)
  expect(r.state).toBe('CANCELLED')
  for (const state of ['PAUSED', 'IN_PROGRESS'] as const) {
    const copy = { ...r, state, pauseAt: 5000 }
    const until = state === 'PAUSED' ? 605000 : r.ends
    syncClock(copy, until - 1)
    expect(copy.state).toBe(state)
    syncClock(copy, until)
    expect(copy.state).toBe('FINISHED')
  }
})
it('applies durable commands with one common clock, retries lost projection, masks answers until end, locks final scores', async () => {
  let now = Date.now()
  const clock = () => now,
    owner = id(),
    a = id(),
    b = id(),
    observer = id()
  const request = (who: string, path: string, body?: object, key: string | undefined = id()) =>
    rooms(
      db,
      who,
      who === owner ? 'host' : who === observer ? 'spectator' : 'player',
      path,
      body,
      key,
      clock,
    )
  const key = id()
  await expect(request(a, '/rooms', roomDefaults)).rejects.toMatchObject({ status: 403 })
  await expect(request(owner, '/rooms', roomDefaults, '')).rejects.toMatchObject({ status: 400 })
  await expect(request(owner, '/rooms', {})).rejects.toMatchObject({ status: 400 })
  const create = await request(owner, '/rooms', roomDefaults, key)
  expect(await request(owner, '/rooms', roomDefaults, key)).toEqual(create)
  await expect(request(owner, '/rooms', { ...roomDefaults, chapter: 1 }, key)).rejects.toMatchObject({
    status: 409,
  })
  const path = '/rooms/' + create.room.id,
    cmd = path + '/commands'
  const enter = (who: string, watch = false) =>
    request(who, '/rooms/join', { code: create.room.code, watch })
  await expect(request(a, path)).rejects.toMatchObject({ status: 404 })
  await expect(request(a, '/rooms/join', { code: '000000', watch: false })).rejects.toMatchObject({
    status: 404,
  })
  await expect(enter(observer)).rejects.toMatchObject({ status: 403 })
  await enter(observer, true)
  const rekey = id()
  const participant = await request(a, '/rooms/join', { code: create.room.code, watch: false }, rekey)
  expect((await request(a, '/rooms/join', { code: create.room.code, watch: false }, rekey)).pid).toBe(
    participant.pid,
  )
  expect((await enter(a)).pid).toBe(participant.pid)
  await enter(b)
  const leaveKey = id()
  await request(observer, cmd, { type: 'LEAVE' }, leaveKey)
  expect((await request(observer, cmd, { type: 'LEAVE' }, leaveKey)).pid).toBe('left')
  const ready = { type: 'READY', ready: true }
  await Promise.all([request(a, cmd, ready), request(b, cmd, ready)])
  const change = async (type: string) =>
    request(owner, cmd, { type, revision: (await request(owner, path)).room.revision })
  const r = (await change('START')).room
  const first = await request(a, path),
    second = await request(b, path)
  const uri = '/sessions/' + first.sessionId
  const event = (revision: number, data: object, session = uri, who = a) =>
    sessions(db, who, 'POST', session + '/events', { revision, ...data }, id(), clock) as Promise<Save>
  const read = () => sessions(db, a, 'GET', uri, null, undefined, clock) as Promise<Save>
  const start = { command: { type: 'START_SEGMENT' } }
  await expect(event(0, start)).rejects.toMatchObject({ status: 409 })
  now = r.starts
  await expect(event(0, { command: { type: 'PAUSE' } })).rejects.toMatchObject({ status: 403 })
  await event(0, start)
  await event(0, { command: { type: 'ABANDON' } }, '/sessions/' + second.sessionId, b)
  now += 3000
  await change('PAUSE')
  await expect(event(1, { checkpoint: true })).rejects.toMatchObject({ status: 409 })
  now += 56000
  expect((await change('RESUME')).room.frozen).toBe(56000)
  expect((await event(1, { checkpoint: true })).state.tick).toBe(30)
  now += 7000
  const q = (await event(2, { checkpoint: true })).learning!.current!
  expect(q.attemptId).toBe((await read()).learning!.current!.attemptId)
  await event(3, { submit: { attemptId: q.attemptId, response: null } })
  expect((await read()).learning!.history[0].solution).toBe('Đã ghi nhận')
  const orig = process.env.FIREBASE_DATABASE_EMULATOR_HOST
  try {
    process.env.FIREBASE_DATABASE_EMULATOR_HOST = ''
    await event(4, { select: { attemptId: q.attemptId, card: 'BASE' } })
  } finally {
    process.env.FIREBASE_DATABASE_EMULATOR_HOST = orig
  }
  const v = await request(owner, path)
  expect(v.rows).toHaveLength(2)
  const rt = await fetch(
    'http://127.0.0.1:9000/rooms/' +
      r.id +
      '/liveProgress/' +
      participant.pid +
      '.json?ns=' +
      project +
      '-default-rtdb',
    { headers: { Authorization: 'Bearer owner' } },
  )
  expect((await rt.json()).revision).toBe(5)
  const end = await change('END')
  expect(end.rows.every((row) => row.phase === 'ABANDONED')).toBe(true)
  expect((await read()).learning!.history[0].solution).not.toBe('Đã ghi nhận')
  await change('ARCHIVE')
  expect((await db.doc('results/' + first.sessionId).get()).get('revision')).toBe(6)
  expect((await db.doc('results/' + second.sessionId).get()).get('revision')).toBe(1)
  expect((await db.doc('campaignProgress/' + a).get()).exists).toBe(false)
}, 20000)
it('persists leave and cancellation without a match, supports full duration and disconnect expiry', async () => {
  let now = Date.now()
  const user = id(),
    host = id(),
    run = (who: string, path: string, data?: object) =>
      rooms(db, who, who === host ? 'admin' : 'player', path, data, id(), () => now)
  for (const cancel of [true, false]) {
    const { room } = await run(host, '/rooms', { ...roomDefaults, pace: 'full' })
    const path = '/rooms/' + room.id,
      cmd = path + '/commands'
    const join = () => run(user, '/rooms/join', { code: room.code, watch: false })
    await join()
    expect((await run(user, cmd, { type: 'LEAVE' })).pid).toBe('left')
    await expect(run(user, path)).rejects.toMatchObject({ status: 404 })
    await join()
    const ready = await run(user, cmd, { type: 'READY', ready: true })
    const changed = await run(host, cmd, {
      type: cancel ? 'CANCEL' : 'START',
      revision: ready.room.revision,
    })
    if (cancel) {
      expect(changed.room.state).toBe('CANCELLED')
      continue
    }
    expect(changed.room.ends - changed.room.starts).toBe(1200000)
    now = changed.room.ends
    expect((await run(host, path)).room.state).toBe('FINISHED')
  }
})
it('bounds conditional write retries and reports failed realtime reads', async () => {
  const p = lobby()
  const fetcher = vi.spyOn(globalThis, 'fetch')
  try {
    fetcher.mockResolvedValueOnce(new Response('', { status: 503 }))
    await expect(reconcile(p.room.id, [])).rejects.toThrow('Cannot read progress')
    fetcher.mockResolvedValueOnce(new Response('', { status: 503 }))
    await expect(pushRoom(p)).rejects.toThrow('Projection read')
    for (const status of [500, 412]) {
      for (let i = 0; i < (status === 500 ? 1 : 8); i++) {
        fetcher.mockResolvedValueOnce(new Response('null', { headers: { etag: 'test' } }))
        fetcher.mockResolvedValueOnce(new Response('', { status }))
      }
      await expect(pushRoom(p)).rejects.toThrow('deferred')
    }
  } finally {
    fetcher.mockRestore()
  }
})
