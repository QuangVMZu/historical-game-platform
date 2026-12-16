import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, signInAnonymously } from 'firebase/auth'
import {
  getDatabase,
  ref,
  connectDatabaseEmulator,
  onValue,
  forceWebSockets,
  goOffline,
  goOnline,
  onDisconnect,
  set,
  get,
} from 'firebase/database'

process.env.ROOM_PROXY = 'preview'
process.env.QA_DIR ??= 'artifacts/qa/defense-v2_2/E08'
const { probe, windows, duration, group, identity, stats, uuid, delay, base } =
  await import('./room-v2-client.mjs')
const { emulators } = JSON.parse(fs.readFileSync('firebase.json', 'utf8'))
const projectId = process.env.GCLOUD_PROJECT ?? 'demo-hanh-trinh'
assert.match(projectId, /^demo-[a-z0-9-]+$/)
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/)
const n = Number(process.argv[2])
const linked = n === 45
assert.ok([40, 45, 50].includes(n))
const bank = JSON.parse(fs.readFileSync('.local/mln131/bank.json', 'utf8'))
const plans = JSON.parse(fs.readFileSync('tests/fixtures/defense-play.json', 'utf8'))
assert.equal(bank.items.length, 45)
const { folder, details, record, call, finish, requests } = probe('class-edu-' + n, 'E08')
Object.assign(details, {
  students: n,
  hosts: 1,
  projectors: 1,
  linked,
  projectId,
  movement: '1x',
  scheduledMs: (linked ? 3 : 1) * duration,
  budgetMs: (linked ? 3 : 1) * (duration + 600000 + 120000),
  physicalDevices: 0,
  people: 0,
  independentBrowsers: 0,
  SDK: 'One Auth and RTDB instance per student plus projector. Teacher via authenticated HTTP.',
  method:
    'Timed POST from fetch through proxy queue and JSON decode. RTDB and teacher from send until matching committed revision. Independent browser hooks reported separately. Pre-dispatch batch delays in batches.json.',
  hooks: [],
  lateReads: [],
  matches: [],
  steps: [],
  offline: [],
  multis: [],
  issued: [],
})
const clients = [],
  arrivals = new Map(),
  emitted = new Map(),
  teacherLatencies = [],
  recovery = []
let failure, unsubscribe, observerError
forceWebSockets()
async function sdk() {
  const app = initializeApp(
    {
      projectId,
      apiKey: 'local-emulator',
      databaseURL: 'https://' + projectId + '-default-rtdb.firebaseio.com',
    },
    uuid(),
  )
  const auth = getAuth(app)
  connectAuthEmulator(auth, 'http://127.0.0.1:' + emulators.auth.port, { disableWarnings: true })
  const db = getDatabase(app)
  connectDatabaseEmulator(db, '127.0.0.1', emulators.database.port)
  clients.push({ app, db, auth })
  const { user } = await signInAnonymously(auth)
  return { db, actor: { uid: user.uid, jwt: await user.getIdToken(), role: 'guest' } }
}
async function present(p) {
  await onDisconnect(p.presence).remove()
  await set(p.presence, true)
}
const seat = (i) =>
  i === 0
    ? 'Nguyễn Thị Hồng Ánh 01'
    : i === 1
      ? '=SUM Lớp 02'
      : 'An Bình ' + String(i + 1).padStart(2, '0')
const callbacks = []
try {
  const host = await identity('host')
  const observer = await sdk()
  const candidates = await group(Array(n + 1).fill(null), 6, async (_, i) => ({
    ...(await sdk()),
    nickname: seat(i),
  }))
  const people = candidates.slice(0, n - 1)
  const independent = new Set([...candidates.map((p) => p.actor.uid), observer.actor.uid, host.uid])
  assert.equal(independent.size, n + 3)
  details.uniqueIdentitiesIncludingOverflow = independent.size
  let state = await call(host, {
    type: 'CREATE',
    version: bank.version,
    capacity: n,
    chapter: 0,
    linked,
    title: 'Triết học An Bình ' + n,
    allowSpectators: true,
  })
  const { id, code, matchIds } = state.room
  details.roomId = id
  details.code = code
  details.versions = state.room.versions
  assert.equal(details.versions.rules, '2.1')
  if (linked) assert.equal(new Set(matchIds).size, 3)
  const view = { type: 'VIEW', id },
    watch = { type: 'MONITOR', id },
    pulse = { type: 'PULSE', id }
  const join = { type: 'JOIN', code, watch: false }
  const inspect = async (phase) => {
    if (!process.env.CLASS_HOOK) return
    try {
      const mod = await import(pathToFileURL(path.resolve(process.env.CLASS_HOOK)).href)
      await mod.onState({ host, room: state.room, phase, dir: folder, student: people[0].actor })
      details.hooks.push({ phase, status: 'DONE' })
    } catch (e) {
      details.hooks.push({ phase, status: 'ERROR', type: e.name })
    }
    record()
  }
  const enroll = async (p, expected = 200) => {
    p.v = await call(
      p.actor,
      { ...join, nickname: p.nickname },
      expected,
      'join-' + (expected === 200 ? 'normal' : 'race'),
    )
    return p
  }
  await group(people, 6, (p) => enroll(p))
  const raceStart = performance.now()
  const racers = await Promise.all(candidates.slice(n - 1).map((p) => enroll(p, [200, 409])))
  assert.equal(racers.filter((p) => p.v).length, 1)
  const winner = racers.find((p) => p.v),
    overflow = racers.find((p) => !p.v)
  details.race = { occupiedBefore: n - 1, attempts: 2, winners: 1, ms: performance.now() - raceStart }
  people.push(winner)
  assert.equal(new Set(people.map((p) => p.v.pid)).size, n)
  assert.equal((await call(winner.actor, join)).pid, winner.v.pid)
  const projector = await call(observer.actor, { ...join, watch: true })
  assert.equal(projector.teacher, undefined)
  const root = 'rooms/v2_' + id + '/'
  await group(people, 8, async (p) => {
    p.presence = ref(p.db, root + 'presence/' + p.v.pid + '/' + uuid())
    await present(p)
  })
  const presence = ref(observer.db, root + 'presence')
  assert.equal((await get(presence)).size, n)
  const listener = ref(observer.db, root + 'liveProgress')
  unsubscribe = onValue(
    listener,
    (s) => {
      const mark = performance.now()
      s.forEach((d) => {
        const row = d.val(),
          key = row.id + '/' + row.revision
        if (Object.keys(row).some((k) => !['id', 'revision', 'wave', 'hp', 'status'].includes(k)))
          observerError = 'Unexpected public field'
        if (!arrivals.has(key)) arrivals.set(key, mark)
      })
    },
    (e) => {
      observerError = e.code
    },
  )
  await group(people, 6, (p) => call(p.actor, { type: 'READY', id, ready: true }))
  state = await call(host, view)
  assert.equal(state.room.roster.filter((m) => m.ready).length, n)
  assert.equal(state.teacher.length, n)
  assert.equal(state.room.roster.filter((m) => m.watch).length, 1)
  await inspect('lobby')
  const update = async (p, label) => {
    const stamp = performance.now(),
      pid = p.v.pid
    p.v = await call(p.actor, view, 200, label)
    if (label === 'restore') recovery.push(performance.now() - stamp)
    assert.equal(pid, p.v.pid)
    const m = p.v.mine
    assert.equal(m.resolved + m.pending + m.unissued, linked ? 45 : 15)
    assert.equal(m.submitted, m.correct + m.wrong)
    assert.equal(m.resolved, m.submitted + m.expired + m.skipped + m.unanswered)
    assert.equal(p.v.teacher, undefined)
    if (!p.v.results) assert.equal(p.v.play.review, undefined)
    return p.v
  }
  const action = (p, cmd) => ({ ...cmd, id, revision: p.v.play.revision, wave: p.v.play.battle.wave })
  const issue = async (p, cmd) => {
    const input = action(p, cmd)
    const start = performance.now()
    p.v = await call(p.actor, input)
    assert.equal(p.v.play.revision, input.revision + 1)
    emitted.set(p.v.pid + '/' + p.v.play.revision, start)
  }
  const checkTeacher = async (players) => {
    const dashboard = await call(host, watch)
    const now = performance.now()
    assert.equal(dashboard.teacher.length, n)
    for (const p of players) {
      const row = dashboard.teacher.find((r) => r.id === p.v.pid)
      const key = row.id + '/' + row.revision
      assert.equal(row.revision, p.v.play.revision)
      for (const field of [
        'submitted',
        'correct',
        'wrong',
        'pending',
        'skipped',
        'expired',
        'unanswered',
        'unissued',
        'provisional',
        'knowledge',
        'defense',
        'hp',
        'status',
      ])
        assert.equal(row[field], p.v.mine[field], field)
      if (emitted.has(key)) teacherLatencies.push(now - emitted.get(key))
    }
    const aggregate = await call(observer.actor, pulse)
    assert.equal(aggregate.submitted, dashboard.pulse.submitted)
    assert.equal(aggregate.total, n)
    assert.deepEqual(Object.keys(aggregate).sort(), ['now', 'revision', 'submitted', 'total'])
  }
  const operate = async (type) => {
    const command = { type, id, revision: state.room.revision },
      key = uuid()
    state = await call(host, command, 200, type, key)
    if (type === 'NEXT') {
      assert.equal(
        (await call(host, command, 200, 'retry-NEXT', key)).room.revision,
        state.room.revision,
      )
      await call(host, command, 409, 'stale-NEXT')
    }
  }
  const wait = async (offset) =>
    delay(Math.max(0, state.room.starts + state.room.frozen + offset - Date.now() + 170))
  const abandon = people.at(-2),
    loser = people.at(-1),
    mobile = people[2]
  for (let c = 0; c < (linked ? 3 : 1); c++) {
    await operate(c ? 'NEXT' : 'START')
    const chapter = state.room
    assert.equal(chapter.code, code)
    assert.equal(chapter.settings.chapter, c)
    assert.equal(chapter.ends - chapter.starts, duration)
    assert.deepEqual(chapter.matchIds, matchIds)
    assert.equal(chapter.roster.filter((m) => !m.watch).length, n)
    const itemLog = { chapter: c + 1, id: matchIds?.[c] ?? id, starts: chapter.starts }
    details.matches.push(itemLog)
    await call(overflow.actor, { ...join, nickname: overflow.nickname }, 409, 'late-join')
    let live = [...people]
    const winners = c === 0 ? people.slice(0, -2) : people
    let late
    for (let wave = 0; wave < 5; wave++) {
      const [preview, q0, q1, q2, prep, countdown, active, settle] = windows.filter(
        (w) => w.wave === wave,
      )
      await wait(preview.start)
      state = await call(host, view, 200, 'host-clock')
      if (state.clock.index !== wave * 8) {
        assert.ok(state.clock.elapsed >= preview.end)
        details.lateReads.push({ c, wave, phase: 'PREVIEW', elapsed: state.clock.elapsed })
      }
      await group(live, 8, (p) => update(p, 'preview'))
      for (const step of [q0, q1, q2]) {
        const tier = step.tier,
          slot = 3 * wave + tier
        await wait(step.start)
        const elapsed = Date.now() - state.room.starts - state.room.frozen
        if (elapsed >= step.end) {
          // Do not submit the following slot on behalf of a late respondent.
          details.lateReads.push({ c, wave, phase: 'QUESTION', tier, elapsed })
          record()
          continue
        }
        await group(live, 8, (p) => update(p, 'issue'))
        const item = bank.items.find((i) => i.campaign === c && i.wave === wave && i.tier === tier)
        if (item.correctIndices.length > 1) details.multis.push(item.stt)
        details.issued.push(item.stt)
        if (!c && !slot) {
          late = action(loser, { type: 'ANSWER', prompt: loser.v.play.question.id, option: null })
          await operate('PAUSE')
          const frozen = await call(observer.actor, view)
          await delay(800)
          assert.equal((await call(host, view)).clock.elapsed, frozen.clock.elapsed)
          await operate('RESUME')
          assert.ok(state.room.frozen >= 800)
          await issue(abandon, { type: 'ABANDON' })
          live = live.filter((p) => p !== abandon)
        }
        if (!c && slot === 1) await call(loser.actor, late, 409, 'expired-submission')
        const submitters = live.filter((p) => !(!c && !slot && p === loser))
        await group(submitters, 8, async (p) => {
          const q = p.v.play.question
          assert.equal(q.tier, tier)
          assert.equal(q.required, item.correctIndices.length)
          assert.ok(q.prompt === item.prompt && q.options.every((o, i) => o.text === item.options[i]))
          const skip = !c && p === loser
          const good = p !== mobile || slot !== 14
          const ids = item.correctIndices.map((i) => q.options[i].id).reverse()
          if (!good) ids[0] = q.options.find((o) => !ids.includes(o.id)).id
          const option = skip ? null : ids.length === 1 ? ids[0] : ids
          await issue(p, { type: 'ANSWER', prompt: q.id, option })
          assert.equal(p.v.play.feedback.correct, good && !skip)
          assert.equal(p.v.play.feedback.credits, good && !skip ? [20, 30, 50][tier] : 0)
          assert.equal(p.v.play.feedback.points, good && !skip ? [80, 120, 200][tier] : 0)
        })
        await checkTeacher(submitters)
        if (!c && !slot) callbacks.push(inspect('live'))
        details.steps.push({
          c,
          wave,
          tier,
          responded: submitters.length,
          elapsed: Date.now() - state.room.starts - state.room.frozen,
        })
        record()
      }
      await wait(prep.start)
      await group(live, 8, (p) => update(p, 'prepare'))
      for (const { w, ...cmd } of plans[c].ops.filter((op) => op.w === wave)) {
        assert.equal(w, wave)
        await group(winners, 8, (p) => issue(p, cmd))
      }
      const at = Date.now()
      const saved = mobile.v.play
      goOffline(mobile.db)
      await delay(1400)
      const offline = await get(presence)
      assert.equal(offline.hasChild(mobile.v.pid), false)
      const start = Date.now()
      goOnline(mobile.db)
      await present(mobile)
      assert.equal((await get(presence)).hasChild(mobile.v.pid), true)
      details.offline.push({ c, wave, offlineMs: start - at, presenceRecoveryMs: Date.now() - start })
      await group(winners, 8, (p) => update(p, 'restore'))
      assert.ok(JSON.stringify(saved) === JSON.stringify(mobile.v.play))
      await wait(countdown.start)
      await update(mobile, 'countdown')
      if (mobile.v.play.battle.phase !== 'COUNTDOWN') {
        assert.ok(mobile.v.clock.elapsed >= countdown.end)
        details.lateReads.push({ c, wave, phase: 'COUNTDOWN', elapsed: mobile.v.clock.elapsed })
      }
      await wait(active.start)
      await group(live, 8, (p) => update(p, 'active'))
      assert.ok(winners.every((p) => p.v.play.battle.phase === 'ACTIVE'))
      await wait(settle.start)
      await group(live, 8, (p) => update(p, 'settle'))
      for (const p of winners) {
        const done = p.v.play.settlements[wave]
        assert.ok(done && done.total === done.prevented + done.leaked)
        assert.equal(done.defense, Math.round((200 * done.prevented) / done.total))
      }
      live = live.filter((p) => p.v.play.status === 'PLAYING')
      record()
    }
    await wait(duration)
    state = await call(host, view, 200, 'complete')
    assert.equal(state.room.state, 'FINISHED')
    assert.equal(state.room.closedAt - state.room.frozen - state.room.starts, duration)
    assert.equal(state.teacher.length, n)
    const between = linked && c < 2
    assert.equal(!!state.room.between, between)
    if (between) {
      assert.equal(state.results, undefined)
      assert.equal((await update(people[0], 'intermission')).play.review, undefined)
      await call(host, { type: 'EXPORT', id, format: 'csv' }, 409, 'blocked-early-export')
      if (c === 0) await inspect('between-1')
    }
    Object.assign(itemLog, {
      closedAt: state.room.closedAt,
      pauseMs: state.room.frozen,
      won: state.teacher.filter((r) => r.status === 'WON').length,
      lost: state.teacher.filter((r) => r.status === 'LOST').length,
      abandoned: state.teacher.filter((r) => r.status === 'ABANDONED').length,
    })
    assert.equal(itemLog.won, winners.length)
    record()
  }
  assert.equal(new Set(details.issued).size, linked ? 45 : 15)
  if (linked) assert.equal(new Set(details.multis).size, 7)
  const rows = state.results
  assert.equal(rows.length, n)
  assert.equal(rows.filter((r) => r.rank === 1).length, n - 3)
  assert.equal(rows.find((r) => r.id === loser.v.pid).status, 'LOST')
  assert.equal(rows.find((r) => r.id === abandon.v.pid).status, 'ABANDONED')
  const last = await update(people[0], 'final-review')
  assert.equal(last.play.review.length, linked ? 45 : 15)
  const playback = await call(people[0].actor, { type: 'REPLAY', id })
  assert.equal(playback.frames.length, 5)
  const completed = await call(observer.actor, view)
  assert.deepEqual(completed.results, rows)
  assert.equal(completed.teacher, undefined)
  const projection = (await get(listener)).val()
  assert.equal(Object.keys(projection).length, n)
  assert.ok(rows.every((r) => projection[r.id].revision === r.revision))
  const history = await call(host, { type: 'HISTORY' })
  assert.ok(history.rooms.some((r) => r.id === id && r.resultRevision === state.room.resultRevision))
  await call(host, { type: 'END', id, revision: state.room.revision }, 409, 'repeat-finalization')
  for (const format of ['xlsx', 'csv']) {
    const report = await call(host, { type: 'EXPORT', id, format })
    fs.writeFileSync(path.join(folder, 'class.' + format), Buffer.from(report.file, 'base64'))
  }
  fs.writeFileSync(
    path.join(folder, 'final.json'),
    JSON.stringify(
      {
        id,
        code,
        version: state.room.version,
        matchIds,
        resultRevision: state.room.resultRevision,
        teacher: state.teacher,
        rows,
      },
      null,
      2,
    ),
  )
  await Promise.all(callbacks)
  await inspect('finished')
  await operate('ARCHIVE')
  assert.deepEqual(state.results, rows)
  details.confirmed = {
    members: n,
    winners: n - 2,
    defeats: 1,
    abandoned: 1,
    revision: state.room.resultRevision,
    reviewCount: last.play.review.length,
  }
  record()
  const { verifyLedger } = await import('./room-edu-ledger.mjs')
  details.reconciliation = await verifyLedger(folder)
  assert.equal(observerError, undefined)
} catch (e) {
  failure = e
} finally {
  unsubscribe?.()
  const observed = [...emitted].map(([key, start]) => ({
    key,
    ms: arrivals.has(key) ? arrivals.get(key) - start : null,
  }))
  fs.writeFileSync(
    path.join(folder, 'propagation.json'),
    JSON.stringify({ observed, teacherLatencies, recovery }),
  )
  details.projection = stats(observed.filter((s) => s.ms !== null).map((s) => s.ms))
  details.missing = observed.filter((s) => s.ms === null).length
  details.dashboard = stats(teacherLatencies)
  details.restore = stats(recovery)
  try {
    assert.equal(details.missing, 0)
    assert.ok(details.projection.n && details.projection.p95 <= 2000, 'RTDB p95')
    assert.ok(details.dashboard.n && details.dashboard.p95 <= 2000, 'Dashboard p95')
    assert.ok(details.restore.n && details.restore.p95 <= 5000, 'Restore p95')
    assert.ok(stats(requests.map((r) => r.elapsed)).p95 <= 500, 'HTTP p95')
    assert.ok(!requests.some((r) => !r.status || r.status >= 500))
  } catch (e) {
    failure ??= e
  }
  finish(failure)
  await Promise.allSettled(
    clients.map(async ({ db, auth, app }) => {
      goOffline(db)
      await auth.signOut()
      await deleteApp(app)
    }),
  )
}
