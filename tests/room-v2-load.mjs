import fs from 'node:fs'
import assert from 'node:assert/strict'
import { initializeApp, deleteApp } from 'firebase/app'
import {
  connectAuthEmulator,
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
} from 'firebase/auth'
import {
  goOffline,
  goOnline,
  onDisconnect,
  set,
  getDatabase,
  connectDatabaseEmulator,
  onValue,
  ref,
  forceWebSockets,
  get,
} from 'firebase/database'
process.env.ROOM_PROXY = 'preview'
const {
  identity,
  probe,
  group,
  grid,
  correct,
  delay,
  plan,
  settings,
  stats,
  windows,
  duration,
  pauseLimit,
} = await import('./room-v2-client.mjs')
const n = Number(process.argv[2] ?? 10)
assert.ok([10, 25, 50].includes(n))
assert.equal(grid.length, 15)
const { details, record, call, finish, requests, folder } = probe('class-load-' + n, 'C08')
Object.assign(details, {
  players: n,
  hosts: 1,
  observers: 1,
  scenario: 'T12/J12',
  targetMs: duration,
  budgetMs: duration + pauseLimit + 120000,
  browserCount: 0,
  SDK: { sessions: 2, listeners: 1, auth: 'host, observer and N separate accounts' },
  client: 'HTTP plus separate authenticated RTDB SDK player and observer',
  method:
    'Nearest rank, HTTP includes proxy queue through JSON decode. RTDB from before player command until first observed matching revision. Restore read starts after the offline interval.',
})
const app = initializeApp({
  projectId: 'demo-hanh-trinh',
  apiKey: 'local-emulator',
  databaseURL: 'https://demo-hanh-trinh-default-rtdb.firebaseio.com',
})
const auth = getAuth(app)
connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
forceWebSockets()
const db = getDatabase(app)
connectDatabaseEmulator(db, '127.0.0.1', 9000)
const playerApp = initializeApp(app.options, 'reconnect')
const authPlayer = getAuth(playerApp)
connectAuthEmulator(authPlayer, 'http://127.0.0.1:9099', { disableWarnings: true })
const playerDB = getDatabase(playerApp)
connectDatabaseEmulator(playerDB, '127.0.0.1', 9000)
const recovered = [],
  observed = new Map(),
  emitted = new Map()
let unsubscribe, observerError, failure
try {
  const account = JSON.parse(fs.readFileSync('.local/accounts.json')).find((a) => a.role === 'spectator')
  const { user } = await signInWithEmailAndPassword(auth, account.email, account.password)
  const viewer = { role: 'spectator', uid: user.uid, jwt: await user.getIdToken() },
    host = await identity('host')
  const people = await group(Array(n - 1).fill('guest'), 10, identity)
  const { user: mobile } = await signInAnonymously(authPlayer)
  people.splice(n - 3, 0, { uid: mobile.uid, jwt: await mobile.getIdToken(), role: 'guest' })
  assert.equal(new Set([user.uid, host.uid, ...people.map((p) => p.uid)]).size, n + 2)
  let room = await call(host, { ...settings, capacity: n })
  details.versions = room.room.versions
  assert.equal(details.versions.rules, '2.1')
  const { id, code } = room.room
  const join = { type: 'JOIN', watch: false, code },
    view = { type: 'VIEW', id }
  const members = await group(people, 8, async (actor) => ({ actor, v: await call(actor, join) }))
  assert.equal(new Set(members.map((p) => p.v.pid)).size, n)
  const watcher = await call(viewer, { ...join, watch: true })
  assert.equal(watcher.play, undefined)
  const presencePath = 'rooms/v2_' + id + '/presence/' + members[n - 3].v.pid + '/' + crypto.randomUUID()
  const presence = ref(playerDB, presencePath)
  const connected = async () => {
    await onDisconnect(presence).remove()
    await set(presence, true)
    assert.equal((await get(ref(db, presencePath))).val(), true)
  }
  await connected()
  details.offline = []
  const listener = ref(db, 'rooms/v2_' + id + '/liveProgress')
  unsubscribe = onValue(
    listener,
    (s) => {
      const at = performance.now()
      s.forEach((x) => {
        const row = x.val(),
          key = row.id + '/' + row.revision
        if (Object.keys(row).some((k) => !['id', 'revision', 'wave', 'status', 'hp'].includes(k)))
          observerError = 'Unexpected projection field'
        if (!observed.has(key)) observed.set(key, at)
      })
    },
    (err) => {
      observerError = err.code
    },
  )
  await group(members, 8, (p) => call(p.actor, { type: 'READY', id, ready: true }))
  room = await call(host, view)
  assert.equal(room.room.roster.filter((r) => r.ready).length, n)
  const manage = async (type) => (room = await call(host, { type, id, revision: room.room.revision }))
  const update = async (p, label) => {
    const from = performance.now()
    p.v = await call(p.actor, view, 200, label)
    if (label === 'restore') recovered.push(performance.now() - from)
  }
  const emit = async (p, cmd) => {
    const { revision, battle } = p.v.play
    const stamp = performance.now()
    p.v = await call(p.actor, { ...cmd, id, revision, wave: battle.wave })
    assert.equal(p.v.play.revision, revision + 1)
    emitted.set(p.v.pid + '/' + p.v.play.revision, stamp)
  }
  const waitFor = async (offset) =>
    delay(Math.max(0, room.room.starts + room.room.frozen + offset - Date.now() + 220))
  await manage('START')
  assert.equal(room.room.ends - room.room.starts, duration)
  const losing = members.at(-1),
    stopping = members.at(-2)
  const winners = members.slice(0, n - 2)
  details.matchStarted = room.room.starts
  details.lateSettlementViews = []
  details.metrics = []
  let live = members,
    offline
  for (let wave = 0; wave < 5; wave++) {
    const [preview, ...stages] = windows.filter((s) => s.wave === wave)
    const [, , , prepare, countdown, activeStep, settle] = stages
    await waitFor(preview.start)
    room = await call(host, view, 200, 'host-clock')
    assert.equal(room.clock.index, 8 * wave)
    await group(live, 10, (p) => update(p, 'preview'))
    for (let tier = 0; tier < 3; tier++) {
      await waitFor(stages[tier].start)
      const active = live.filter((p) => !(tier === 1 && wave === 0 && p === stopping))
      await group(active, 10, (p) => update(p, 'issue'))
      assert.equal(new Set(active.map((p) => p.v.play.question.prompt)).size, 1)
      if (wave === 0 && tier === 0) {
        const old = losing.v.play
        losing.late = {
          type: 'ANSWER',
          id,
          wave,
          revision: old.revision,
          prompt: old.question.id,
          option: null,
        }
        await manage('PAUSE')
        const paused = await call(viewer, view)
        await delay(600)
        assert.equal((await call(host, view)).clock.elapsed, paused.clock.elapsed)
        await manage('RESUME')
        assert.ok(room.room.frozen >= 600)
        await emit(stopping, { type: 'ABANDON' })
        live = live.filter((p) => p !== stopping)
      }
      if (wave === 0 && tier === 1) {
        await call(losing.actor, losing.late, 409, 'late')
        assert.equal(losing.v.play.question.tier, 1)
      }
      await group(
        live.filter((p) => !(p === losing && !wave && !tier)),
        10,
        async (p) => {
          const q = p.v.play.question
          assert.equal(q.tier, tier)
          await emit(p, { type: 'ANSWER', prompt: q.id, option: p === losing ? null : correct(q) })
          assert.equal(p.v.play.feedback.correct, p !== losing)
        },
      )
      details.stage = { wave: wave + 1, question: tier + 1 }
      record()
      if (wave === 4 && tier === 1) {
        await waitFor(675000)
        const boundary = await call(viewer, view, 200, 'V2.0-boundary')
        assert.equal(boundary.clock.index, 34)
        assert.equal(boundary.room.state, 'IN_PROGRESS')
        assert.equal(boundary.results, undefined)
        details.boundary = boundary.clock
      }
    }
    await waitFor(prepare.start)
    await group(live, 10, (p) => update(p, 'prepare'))
    for (const [kind, site] of plan[wave]) {
      await group(winners, 10, (p) => emit(p, { type: 'BUY', kind, site }))
    }
    const last = winners.at(-1)
    offline = Date.now()
    const saved = last.v.play
    goOffline(playerDB)
    await delay(1600)
    assert.equal((await get(ref(db, presencePath))).exists(), false)
    const end = Date.now()
    goOnline(playerDB)
    await connected()
    details.offline.push({ disconnected: end - offline, SDKReconnected: Date.now() - end })
    await group(winners, 10, (p) => update(p, 'restore'))
    assert.deepEqual(last.v.play, saved)
    await waitFor(countdown.start)
    await group(live, 10, (p) => update(p, 'countdown'))
    await waitFor(activeStep.start)
    await group(live, 10, (p) => update(p, 'active'))
    assert.ok(winners.every((p) => p.v.play.battle.phase === 'ACTIVE'))
    assert.ok(
      winners.every((p) =>
        p.v.play.battle.units.every((u) => u.instanceId && u.unitHp > 0 && u.unitHp <= u.unitMaxHp),
      ),
    )
    if (!wave) {
      await waitFor(activeStep.start + 17000)
      await manage('PAUSE')
      await update(last, 'combat-pause')
      const paused = last.v.play.battle
      assert.ok(paused.tick >= 170)
      await delay(700)
      await update(last, 'combat-resume')
      assert.deepEqual(last.v.play.battle, paused)
      await manage('RESUME')
      details.combatPause = { tick: paused.tick, frozenMs: room.room.frozen }
    }
    await waitFor(settle.start)
    await group(live, 10, (p) => update(p, 'settle'))
    const samples = []
    for (const p of winners) {
      const observation = p.v.play
      const row = observation.settlements[wave]
      assert.equal(row.wave, wave)
      const deadline = (activeStep.end - activeStep.start) / 100
      assert.ok(row.tick > 0 && row.tick <= deadline)
      assert.ok(row.combat.received > 0)
      assert.ok(row.combat.health.every((hp) => Number.isInteger(hp) && hp >= 0))
      samples.push({ tick: row.tick, deadline, early: row.tick < deadline, hp: row.hp, ...row.combat })
      assert.equal(row.prevented + row.leaked, row.total)
      assert.equal(row.defense, Math.floor((400 * row.prevented + row.total) / (2 * row.total)))
      if (observation.battle.phase !== 'SETTLE') {
        details.lateSettlementViews.push({
          wave: wave + 1,
          phase: observation.battle.phase,
          elapsed: p.v.clock.elapsed,
        })
        assert.ok(p.v.clock.elapsed >= settle.end)
      }
    }
    if (losing.v.play.status === 'LOST') live = winners
    details.metrics.push({ wave: wave + 1, samples })
    record()
  }
  await waitFor(duration)
  const finalStart = performance.now()
  room = await call(host, view, 200, 'complete')
  assert.equal(room.room.state, 'FINISHED')
  assert.ok(room.results.length === n)
  assert.equal(room.results.filter((r) => r.status === 'WON').length, n - 2)
  assert.equal(room.results.find((r) => r.id === losing.v.pid).status, 'LOST')
  assert.equal(room.results.find((r) => r.id === stopping.v.pid).status, 'ABANDONED')
  const projection = (await get(listener)).val()
  assert.equal(Object.keys(projection).length, n)
  const terminal = []
  for (const r of room.results) {
    assert.equal(projection[r.id].revision, r.revision)
    assert.equal(projection[r.id].status, r.status)
    const key = r.id + '/' + r.revision
    const arrived = observed.get(key)
    terminal.push({
      key,
      status: r.status,
      observed: arrived !== undefined,
      alreadyObserved: arrived !== undefined && arrived < finalStart,
      msAfterFinalizationRequest:
        arrived === undefined || arrived < finalStart ? null : arrived - finalStart,
    })
    assert.equal(r.correct + r.wrong + r.skipped + r.expired + r.unanswered + r.unissued, 15)
    if (r.status === 'WON') {
      assert.equal(r.correct, 15)
      assert.equal(r.knowledge, 2000)
      assert.equal(r.score, 3 * (r.knowledge + r.defense) + 10 * r.hp)
      assert.equal(r.rank, 1)
    } else {
      assert.equal(r.rank, null)
      assert.equal(r.score, null)
    }
  }
  details.terminal = {
    expected: n,
    received: terminal.filter((x) => x.observed).length,
    updates: terminal,
  }
  assert.equal(details.terminal.received, n)
  const last = winners.at(-1)
  const playback = await call(last.actor, { type: 'REPLAY', id })
  assert.equal(playback.digest, room.results.find((r) => r.id === last.v.pid).digest)
  assert.deepEqual(
    playback.limits,
    details.metrics.map((m) => m.samples.at(-1).tick),
  )
  details.replay = {
    digest: playback.digest,
    ticks: playback.limits,
    bytes: Buffer.byteLength(JSON.stringify(playback)),
  }
  const bytes = await call(host, { type: 'EXPORT', format: 'csv', id })
  fs.writeFileSync(folder + '/class.csv', Buffer.from(bytes.file, 'base64'))
  const lines = Buffer.from(bytes.file, 'base64').toString().split('\r\n')
  assert.equal(lines.length, n + 3)
  assert.ok(room.results.every((r) => lines.some((l) => l.includes(r.digest))))
  const projected = await call(viewer, view)
  assert.deepEqual(projected.results, room.results)
  await manage('ARCHIVE')
  details.frozenMs = room.room.frozen
  details.matchClock = room.clock.elapsed
  assert.equal(details.matchClock, duration)
  assert.equal(room.room.closedAt - room.room.starts - room.room.frozen, duration)
  details.verified = {
    members: n,
    winners: n - 2,
    lost: 1,
    abandoned: 1,
    score: room.results[0].score,
    successfulPlayerSlots: (n - 2) * 15,
    report: lines.length - 3,
  }
  assert.equal(observerError, undefined)
} catch (e) {
  failure = e
} finally {
  unsubscribe?.()
  const samples = Array.from(emitted, ([key, stamp]) => ({
    key,
    ms: observed.has(key) ? observed.get(key) - stamp : null,
  }))
  fs.writeFileSync(folder + '/propagation.json', JSON.stringify(samples))
  details.missing = samples.filter((x) => x.ms === null).length
  details.projection = stats(samples.filter((x) => x.ms !== null).map((x) => x.ms))
  details.restore = stats(recovered)
  try {
    assert.equal(details.missing, 0)
    assert.ok(details.projection.n > 0 && details.projection.p95 <= 2000, 'p95 RTDB > 2000 ms')
    assert.ok(details.restore.n > 0 && details.restore.p95 <= 5000, 'p95 restore > 5000 ms')
    assert.ok(stats(requests.map((x) => x.elapsed)).p95 <= 500, 'p95 HTTP > 500 ms')
    assert.ok(!requests.some((r) => !r.status || r.status >= 500))
  } catch (e) {
    failure ??= e
  }
  finish(failure)
  goOffline(db)
  goOffline(playerDB)
  await authPlayer.signOut()
  await deleteApp(playerApp)
  await auth.signOut()
  await deleteApp(app)
}
