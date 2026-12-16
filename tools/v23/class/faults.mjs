import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { delay, key } from './probe.mjs'
import { sha } from './oracle.mjs'

async function concurrent({
  q,
  ui,
  enter,
  open,
  refresh,
  issue,
  command,
  signoff,
  view,
  timeAt,
  answer,
  items,
}) {
  const { call, details } = q
  details.mix = {
    hosts: ['host', 'admin'],
    learners: 10,
    protocolOnly: 8,
    browserLearners: 2,
    viewerSessions: 2,
    note: 'One shared spectator identity, two sign-ins. Commands via HTTP and live UI per room.',
  }
  const [a, b] = await Promise.all([enter(5, 'host', 'A', true), enter(5, 'admin', 'B', true)])
  const pair = [a, b]
  assert.notEqual(a.id, b.id)
  assert.notEqual(a.code, b.code)
  assert.equal(a.people[0].nickname, b.people[0].nickname)
  assert.notEqual(a.people[0].v.pid, b.people[0].v.pid)
  await Promise.all(pair.map(open))
  await delay(1300)
  for (const [own, foreign] of [
    [a, b],
    [b, a],
  ]) {
    const seen = await q.sync(own.host, own.id)
    assert.deepEqual(new Set(seen.online), new Set(own.people.map((p) => p.v.pid)))
    assert.ok(!foreign.people.some((p) => seen.online.includes(p.v.pid)))
    for (const other of [foreign.host, foreign.people[0]]) {
      for (const op of [{ type: 'VIEW' }, { type: 'MONITOR' }, { type: 'EXPORT', format: 'csv' }])
        await call(other, { ...op, id: own.id }, { expect: 404, label: 'cross-room-' + op.type })
      await q.request(other, '/student/sync', { id: own.id }, { expect: 404, label: 'cross-room-sync' })
    }
    const invite = await own.board.locator('.class-invite').getAttribute('href')
    assert.equal(new URL(invite, q.conf.origin).origin, q.conf.origin)
    assert.ok(invite.includes(own.code) && !invite.includes(foreign.code))
  }
  await Promise.all(pair.map((r) => command(r, 'START')))
  await Promise.all(pair.map((r) => timeAt(r.state.room, 5000)))
  await Promise.all(pair.flatMap((r) => r.people.map(refresh)))
  a.state = await view(a.host, a.id)
  await command(a, 'PAUSE')
  await ui.disconnect(a.board)
  const first = items.find((i) => !i.campaign && !i.wave && !i.tier)
  await Promise.all(b.people.map((p) => issue(p, answer(p, first, 'wrong'))))
  assert.ok((await view(b.host, b.id)).teacher.every((s) => s.wrong === 1))
  const held = await view(a.host, a.id)
  assert.equal(held.clock.elapsed, a.state.clock.elapsed)
  assert.ok(held.teacher.every((s) => s.submitted === 0))
  const start = Date.now()
  await a.board.context().setOffline(false)
  await a.board.reload({ waitUntil: 'domcontentloaded' })
  await a.board.locator('[data-room-state=PAUSED]').waitFor()
  await ui.monitor(a.board, 5)
  ui.impaired.delete(a.board)
  details.hostRecoveryMs = Date.now() - start
  await command(a, 'RESUME')
  await Promise.all(a.people.map((p) => issue(p, answer(p, first, 'correct'))))
  await a.board.locator('[data-submitted="1"]').nth(4).waitFor({ state: 'attached' })
  await ui.capture(a.board, 'room-a', 'Phòng A sau khi chủ phòng nối lại')
  await ui.capture(b.board, 'room-b', 'Phòng B vẫn nộp được khi A tạm dừng')
  for (const r of pair) {
    r.state = await view(r.host, r.id)
    await command(r, 'END')
    await r.shutdown()
  }
  for (const r of pair) {
    const rows = await signoff(r, { print: false })
    assert.ok(
      rows.every(
        (s) =>
          s.score === null && s.rank === null && s.unissued === 14 && s.knowledge === (r === a ? 80 : 0),
      ),
    )
    const x = r === a ? b : a
    await call(
      x.host,
      { type: 'EXPORT', id: r.id, format: 'xlsx' },
      { expect: 404, label: 'cross-room-archived' },
    )
  }
  details.isolation = {
    ready: 10,
    seats: 10,
    overlapping: true,
    pausedOnlyA: true,
    identicalNicknames: true,
    roomAKnowledge: 80,
    roomBKnowledge: 0,
    activeHostRejoined: true,
    removed: 2,
    foreignPresence: 0,
  }
}

// Mutate only the freshly generated guest's one short-lived test session.
// Derive its owner from the room created by this very run, not a user-supplied ID.
async function expire(q, room, actor) {
  const { profile, firestore, projectId } = q.conf
  assert.ok(
    (profile === 'test' && firestore === 8088) || (profile === 'hybrid-local' && firestore === 12288),
  )
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:' + firestore
  const { initializeApp, deleteApp } = await import('firebase-admin/app')
  const { getFirestore } = await import('firebase-admin/firestore')
  assert.ok(!process.env.GOOGLE_APPLICATION_CREDENTIALS)
  const app = initializeApp({ projectId }, 'expire' + room.id)
  try {
    const db = getFirestore(app)
    const sessions = (await db.doc('defenseRooms/' + room.id).get()).get('sessions')
    const uid = Object.keys(sessions).find((k) => sessions[k] === actor.v.pid)
    assert.ok(uid && actor.role === 'guest')
    const records = await db.collection('browserSessions23').where('uid', '==', uid).get()
    const targets = records.docs.filter(
      (d) => d.get('kind') === 'session' && d.get('guest') && d.get('profile') === profile,
    )
    assert.equal(targets.length, 1)
    await targets[0].ref.update({ expiresAt: 0 })
  } finally {
    await deleteApp(app)
  }
}

async function restart(q, ui, room, label) {
  const execute = (verb) =>
    promisify(execFile)(process.execPath, ['scripts/v23/cli.mjs', verb, '--profile', q.conf.profile], {
      windowsHide: true,
      timeout: 60000,
    })
  const pages = [room.board, room.projector, room.student]
  pages.forEach((p) => ui.impaired.add(p))
  const start = Date.now()
  q.setStage('restart')
  let outage, restoredAt
  try {
    await execute('suspend-api')
    const spa = await fetch(q.conf.origin + '/', { redirect: 'error' })
    assert.equal(sha(await spa.text()), q.details.servedIndex)
    outage = (
      await fetch(q.conf.origin + '/api/v1/health', {
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      })
    ).status
    assert.ok([502, 503, 504].includes(outage))
    await room.student.locator('[data-sync-state=reconnecting]').first().waitFor({ state: 'attached' })
    await ui.capture(room.student, label + '-down', 'Mất API, giao diện vẫn mở')
  } finally {
    await execute('resume-api')
    restoredAt = Date.now()
    q.setStage('resume')
  }
  await room.student
    .locator('[data-sync-state=online]')
    .first()
    .waitFor({ state: 'attached', timeout: 14000 })
  pages.forEach((p) => ui.impaired.delete(p))
  const online = Date.now()
  const health = await fetch(q.conf.origin + '/api/v1/health', { redirect: 'error' })
  assert.equal(health.headers.get('x-build-id'), q.details.buildId)
  await ui.capture(room.student, label + '-up', 'API đã trở lại, tiếp tục cùng ghế')
  q.details.steps.push({
    name: label,
    outage,
    durationMs: online - start,
    recoveryMs: online - restoredAt,
    spaAvailable: true,
  })
  q.record()
}

async function network({
  q,
  ui,
  enter,
  open,
  refresh,
  issue,
  command,
  signoff,
  view,
  timeAt,
  answer,
  items,
}) {
  const { call, details } = q
  details.mix = { host: 1, viewer: 1, learner: 1, secondTab: 1, protocolChecks: true }
  const r = await enter(1)
  await open(r)
  const {
    student,
    id,
    host,
    people: [p],
  } = r
  await command(r, 'START')
  await timeAt(r.state.room, 5000)
  await refresh(p)
  const item = items.find((i) => !i.campaign && !i.wave && !i.tier)
  const cmd = answer(p, item)
  // Keep a real, committed response in the test driver and discard it at the browser boundary.
  let dropped,
    attempts = 0,
    ackKey,
    ackBody
  const jitter = [250, 700, 100, 460]
  const delays = []
  await student.route('**/student/sync', async (route) => {
    if (jitter.length) {
      const ms = jitter.shift(),
        at = Date.now()
      await delay(ms)
      delays.push({ requested: ms, actual: Date.now() - at })
    }
    await route.continue()
  })
  await student.route('**/api/v1/rooms/defense', async (route) => {
    const request = route.request()
    if (request.postDataJSON().type === 'ANSWER') {
      attempts++
      if (attempts === 1) {
        ackKey = request.headers()['idempotency-key']
        ackBody = request.postDataJSON()
        const response = await route.fetch({ maxRedirects: 0 })
        dropped = (await response.json()).data
        await route.abort('failed')
        return
      }
    }
    await route.continue()
  })
  await student.locator('.dv-question h2').waitFor()
  await student.locator('.dv-choices label').nth(item.correctIndices[0]).click()
  const start = Date.now()
  await student.locator('.dv-question .primary').click()
  await student
    .waitForResponse((res) => res.url().endsWith('/student/sync'), { timeout: 9000 })
    .catch(() => {})
  assert.ok(ackKey && dropped?.receipt)
  assert.equal(dropped.mine.submitted, 1)
  assert.equal(ackBody.prompt, cmd.prompt)
  const duplicate = await call(p, ackBody, { key: ackKey, label: 'lost-ack-retry' })
  assert.deepEqual(duplicate.receipt, dropped.receipt)
  await call(p, ackBody, { expect: 409, label: 'second-key-duplicate' })
  await call(p, { ...ackBody, option: null }, { key: ackKey, expect: 409, label: 'conflicting-payload' })
  await refresh(p)
  assert.equal(p.v.mine.submitted, 1)
  assert.equal(p.v.mine.knowledge, 80)
  const second = await student.context().newPage()
  await second.goto('/classroom/' + id, { waitUntil: 'domcontentloaded' })
  await second.locator('.dv-answer[data-ok=true]').waitFor({ timeout: 9000 })
  await second.close()
  details.steps.push({
    name: 'ack-loss',
    elapsedMs: Date.now() - start,
    attempts,
    receiptMatched: true,
    secondTab: true,
    submitted: 1,
  })
  r.state = await view(host, id)
  await command(r, 'PAUSE')
  await student.unroute('**/api/v1/rooms/defense')
  await delay(3200)
  assert.equal(delays.length, 4)
  await student.unroute('**/student/sync')
  const before = await q.sync(host, id)
  assert.ok(before.online.includes(p.v.pid))
  const at = Date.now()
  await ui.disconnect(student)
  await delay(before.ttl + 500)
  assert.ok(!(await q.sync(host, id)).online.includes(p.v.pid))
  const offline = Date.now() - at
  await ui.reconnect(student, p)
  assert.ok((await q.sync(host, id)).online.includes(p.v.pid))
  assert.equal((await view(host, id)).clock.elapsed, r.state.clock.elapsed)
  details.steps.push({ name: 'jitter-disconnect', delays, ttl: before.ttl, expired: true, offline })
  await command(r, 'RESUME')
  await timeAt(r.state.room, 30000)
  await refresh(p)
  const old = await view(p, id)
  const stale = answer(
    p,
    items.find((i) => !i.campaign && !i.wave && i.tier === 1),
  )
  await issue(p, stale)
  await delay(500)
  assert.ok(old.play.revision < p.v.play.revision)
  await call(p, { ...stale, option: null }, { expect: 409, label: 'reordered-stale' })
  const after = await call(p, ackBody, { key: ackKey, label: 'delayed-retry' })
  assert.deepEqual(after.receipt, dropped.receipt)
  assert.equal(after.mine.submitted, 2)
  await timeAt(r.state.room, 80000)
  await refresh(p)
  await issue(p, { type: 'BUY', site: 2, kind: 'REGULAR', wave: 0, id, revision: p.v.play.revision })
  await timeAt(r.state.room, 114000)
  await refresh(p)
  const position = p.v.play.battle.tick
  await restart(q, ui, r, 'during-wave')
  await refresh(p)
  assert.ok(p.v.play.battle.tick > position)
  assert.equal(p.v.mine.submitted, 2)
  assert.equal(p.v.mine.expired, 1)
  await timeAt(r.state.room, 158000)
  r.state = await view(host, id)
  await command(r, 'PAUSE')
  const held = r.state.clock.elapsed
  await restart(q, ui, r, 'before-seal')
  r.state = await view(host, id)
  assert.equal(r.state.clock.elapsed, held)
  await command(r, 'END')
  await r.shutdown()
  const rows = await signoff(r)
  assert.equal(rows[0].unanswered, 1)
  assert.equal(rows[0].knowledge, 200)
  await student.close()
  await expire(q, r, p)
  await call(p, { type: 'VIEW', id }, { expect: 401, label: 'expired-session' })
  await q.request(p, '/api/v1/auth/guest', {}, { kind: 'auth', label: 'resume-proof' })
  const late = await view(p, id)
  assert.equal(late.pid, p.v.pid)
  assert.deepEqual(late.results, rows)
  const again = await call(p, ackBody, { key: ackKey, label: 'post-archive-retry' })
  assert.deepEqual(again.receipt, dropped.receipt)
  details.steps.push({
    name: 'late-result',
    archived: true,
    expiredDenied: true,
    recoveredSeat: true,
    receiptStable: true,
  })
}

export const faults = (args) => (args.q.details.suite === 'L2R' ? concurrent(args) : network(args))
