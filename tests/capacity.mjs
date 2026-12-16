process.env.ROOM_PROXY = 'preview'
const { identity, call, settings, saveRun, requests, base } = await import('./room-client.mjs')
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, signInWithEmailAndPassword } from 'firebase/auth'
import {
  goOffline,
  getDatabase,
  connectDatabaseEmulator,
  onValue,
  ref,
  forceWebSockets,
} from 'firebase/database'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import os from 'node:os'
import fs from 'node:fs'

const details = {
  base,
  cpu: os.cpus()[0].model,
  ram: os.totalmem(),
  platform: os.version(),
  node: process.version,
  started: new Date().toISOString(),
  runs: [],
}
const stats = (nums) => {
  const v = nums.slice().sort((a, b) => a - b)
  return {
    n: v.length,
    p50: v[Math.ceil(v.length * 0.5) - 1],
    p95: v[Math.ceil(v.length * 0.95) - 1],
    max: v.at(-1),
  }
}
async function group(list, n, work) {
  const results = []
  for (let i = 0; i < list.length; i += n) {
    const settled = await Promise.allSettled(list.slice(i, i + n).map(work))
    const bad = settled.find((t) => t.status === 'rejected')
    if (bad) throw bad.reason
    results.push(...settled.map((r) => r.value))
  }
  return results
}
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
async function run(count, host, observer) {
  const start = requests.length
  const result = { count, host: 1, spectator: 1, started: new Date().toISOString() }
  details.runs.push(result)
  const reconnect = [],
    latencies = [],
    seen = new Map(),
    sent = new Map()
  let unsubscribe, observerError
  try {
    const users = await group(Array(count).fill('guest'), 10, identity)
    assert.equal(new Set(users.map((u) => u.uid)).size, count)
    let v = await call(host, '/rooms', { ...settings, capacity: count })
    const { id, code } = v.room,
      path = '/rooms/' + id
    const joined = await group(users, 8, (u) =>
      call(u, '/rooms/join', { code, watch: false }, 200, undefined, 'join'),
    )
    assert.equal(new Set(joined.map((j) => j.pid)).size, count)
    await call(observer, '/rooms/join', { code, watch: true })
    await group(users, 8, (u) =>
      call(u, path + '/commands', { type: 'READY', ready: true }, 200, undefined, 'ready'),
    )
    v = await call(host, path)
    assert.equal(v.room.roster.filter((r) => r.ready).length, count)
    unsubscribe = onValue(
      ref(db, 'rooms/' + id + '/liveProgress'),
      (snap) => {
        const at = performance.now()
        snap.forEach((child) => {
          const row = child.val(),
            key = row.id + '/' + row.revision
          if (!seen.has(key)) seen.set(key, at)
        })
      },
      (e) => {
        observerError = e.code
      },
    )
    const manage = async (type) =>
      (v = await call(
        host,
        path + '/commands',
        { type, revision: v.room.revision },
        200,
        undefined,
        type,
      ))
    await manage('START')
    await delay(Math.max(0, v.room.starts - Date.now()))
    v = await call(host, path)
    const views = await group(users, 10, (u) => call(u, path))
    const players = users.map((u, i) => ({
      u,
      pid: joined[i].pid,
      session: '/sessions/' + views[i].sessionId,
      revision: 0,
    }))
    assert.equal(new Set(players.map((p) => p.session)).size, count)
    const emit = async (p, data, label) => {
      const key = p.pid + '/' + (p.revision + 1)
      sent.set(key, performance.now())
      p.view = await call(
        p.u,
        p.session + '/events',
        { revision: p.revision, ...data },
        200,
        undefined,
        label || data.command.type,
      )
      assert.equal(p.view.revision, ++p.revision)
    }
    const command = (p, type, fields = {}) => emit(p, { command: { type, ...fields } })
    const all = (work) => group(players, count, work)
    for (let round = 0; round < 6; round++) {
      const slot = [0, 1, 3, 4, 5, 5][round]
      await group(players, 10, async (p) => {
        if (!round || (!p.view.state.stations[slot] && p.view.state.supplies >= 60))
          await command(p, 'PLACE_SUPPORT', { kind: 'RECOVERY', slot })
        if (p.view.state.stations[slot]?.level === 1 && p.view.state.supplies >= 25)
          await command(p, 'UPGRADE_SUPPORT', { slot })
        if (p.view.state.hp + 25 <= p.view.state.config.hp && p.view.state.supplies >= 15)
          await command(p, 'REPAIR')
      })
      await all((p) => command(p, 'START_SEGMENT'))
      if (!round) {
        await manage('PAUSE')
        const frozen = await group(players, 10, (p) => call(p.u, p.session))
        await manage('RESUME')
        assert.equal(frozen.length, count)
      }
      // No clock injection. All participants wait for 100 genuine simulation ticks.
      await delay(10000)
      await all((p) => emit(p, { checkpoint: true }, round === 5 ? 'finish' : 'checkpoint'))
      assert.ok(players.every((p) => p.view.state.round === round + 1))
      if (round % 2 === 0) {
        assert.equal(new Set(players.map((p) => p.view.learning.current.id)).size, 1)
        if (!round)
          await all(async (p) => {
            const then = performance.now()
            const latest = await call(p.u, p.session, undefined, 200, undefined, 'reconnect')
            assert.equal(latest.learning.current.attemptId, p.view.learning.current.attemptId)
            assert.equal(latest.revision, p.revision)
            assert.equal(latest.state.supplies, p.view.state.supplies)
            reconnect.push(performance.now() - then)
          })
        await all(async (p) => {
          const { attemptId } = p.view.learning.current
          const before = p.view.state.supplies
          await emit(p, { submit: { attemptId, response: null } }, 'answer')
          assert.equal(p.view.learning.history.at(-1).outcome, 'missed')
          assert.equal(p.view.learning.history.at(-1).solution, 'Đã ghi nhận')
          await emit(p, { select: { attemptId, card: 'BASE' } }, 'card')
          assert.equal(p.view.state.supplies, before + 5)
        })
      }
      console.log(count, round + 1, players[0].view.state.phase, requests.length - start, seen.size)
    }
    const final = await call(observer, path)
    assert.equal(final.rows.length, count)
    for (const p of players) {
      const row = final.rows.find((r) => r.id === p.pid)
      assert.equal(row.revision, p.revision)
      assert.equal(row.phase, 'WON')
      assert.equal(row.score.total, p.view.learning.score.total)
    }
    await manage('END')
    const report = (await call(host, '/desk', { op: 'report', id, format: 'view' })).report
    assert.equal(report.rows.length, count)
    assert.equal(report.stopped, 0)
    assert.deepEqual(report.rows.map((r) => r.score).sort(), final.rows.map((r) => r.score.total).sort())
    const until = Date.now() + 5000
    while (!observerError && [...sent.keys()].some((key) => !seen.has(key)) && Date.now() < until)
      await delay(25)
    assert.ok(!observerError, observerError)
    result.missed = [...sent.keys()].filter((k) => !seen.has(k)).length
    for (const [key, t] of sent) if (seen.has(key)) latencies.push(seen.get(key) - t)
    result.verified = {
      won: count,
      report: report.rows.length,
      accepted: sent.size,
      questions: count * 3,
      score: report.rows[0].score,
    }
    assert.equal(result.missed, 0)
    await manage('ARCHIVE')
    result.integrity = 'PASS'
  } finally {
    unsubscribe?.()
    const rows = requests.slice(start)
    Object.assign(result, {
      finished: new Date().toISOString(),
      http: stats(rows.map((r) => r.elapsed)),
      projection: stats(latencies),
      restore: stats(reconnect),
      unexpected5xx: rows.filter((r) => r.status >= 500).length,
      byAction: Object.fromEntries(
        [...new Set(rows.map((r) => r.caseId))].map((name) => [
          name,
          stats(rows.filter((r) => r.caseId === name).map((r) => r.elapsed)),
        ]),
      ),
    })
    console.log(JSON.stringify(result))
    saveRun('capacity', details)
  }
}
try {
  const account = JSON.parse(fs.readFileSync('.local/accounts.json')).find((a) => a.role === 'spectator')
  const { user } = await signInWithEmailAndPassword(auth, account.email, account.password)
  const host = await identity('host')
  for (const n of process.env.LOAD_ONE ? [Number(process.env.LOAD_ONE)] : [10, 25, 50])
    await run(n, host, { role: 'spectator', jwt: await user.getIdToken() })
  for (const r of details.runs) {
    assert.ok(r.http.p95 <= 500)
    assert.ok(r.projection.p95 <= 2000)
    assert.ok(r.restore.p95 <= 5000)
    assert.equal(r.unexpected5xx, 0)
  }
  details.completed = new Date().toISOString()
  saveRun('capacity', details)
  console.log(
    'PASS',
    details.runs.map((r) => r.count),
    'integrity and latency',
  )
} finally {
  goOffline(db)
  await auth.signOut()
  await deleteApp(app)
}
