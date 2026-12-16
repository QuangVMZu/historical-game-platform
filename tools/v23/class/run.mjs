import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { probe, delay, key } from './probe.mjs'
import { browsers } from './browser.mjs'
import { bank, release, auditLedger, read } from './oracle.mjs'

const suite = process.argv[2],
  profile = process.argv[3] ?? 'hybrid-local'
assert.ok(['L10', 'L40', 'L45', 'L50', 'L2R', 'LNET'].includes(suite))
const q = probe(suite, profile)
const { call, details, record, fail } = q
const items = bank(),
  plans = read('tests/fixtures/defense-play.json')
const waves = [0, 153000, 309000, 468000, 630000]
const duration = 795000
const view = (p, id) => call(p, { type: 'VIEW', id })
const cond = (type, id, revision) => ({ type, id, revision })
const action = (p, cmd) => ({
  ...cmd,
  id: p.v.room.id,
  revision: p.v.play.revision,
  wave: p.v.play.battle.wave,
})
const join = (r) => ({ type: 'JOIN', code: r.code, watch: false })
const timeAt = (r, ms) => delay(Math.max(0, r.starts + r.frozen + ms - Date.now() + 180))
const batch = async (arr, step, task) => {
  const values = []
  for (let i = 0; i < arr.length; i += step)
    values.push(...(await Promise.all(arr.slice(i, i + step).map((p, j) => task(p, i + j)))))
  return values
}
const guard = async (name, fn) => {
  try {
    return await fn()
  } catch (e) {
    fail(name, e)
    record()
  }
}
let ui
const stops = new Set()
async function enter(n, role = 'host', label = '', kick = false) {
  const [host, viewer] = await Promise.all([q.identity(role), q.identity('spectator', 'viewer' + label)])
  const initial = await call(host, {
    type: 'CREATE',
    title: 'An Bình ' + suite + ' ' + label + ' thử nghiệm',
    version: release,
    chapter: 0,
    linked: suite === 'L45',
    allowSpectators: true,
    capacity: n,
  })
  const r = initial.room,
    { id, code } = r
  const attempts = await batch(Array(n + 1).fill(0), 6, async (_, i) => {
    const p = await q.identity('guest', label + 'L' + (i + 1))
    p.nickname =
      i === 0 ? 'Học viên Ánh 01' : i === 1 ? '=SUM Lớp 02' : 'An Bình ' + String(i + 1).padStart(2, '0')
    return p
  })
  const enroll = async (p, expect = 200) => {
    p.v = await call(
      p,
      { ...join(r), nickname: p.nickname },
      { expect, label: 'JOIN-' + (typeof expect === 'number' ? 'lobby' : 'race') },
    )
    return p
  }
  const people = attempts.slice(0, n - 1)
  await batch(people, 4, (p) => enroll(p))
  if (kick) {
    const outsider = await q.identity('guest', label + 'removed')
    await call(
      outsider,
      { ...join(r), nickname: '  HỌC   viên Ánh  01 ' },
      { expect: 409, label: 'duplicate-NFC' },
    )
    outsider.nickname = 'Ghế thử xóa'
    await enroll(outsider)
    await call(host, { ...cond('KICK', id, outsider.v.room.revision), pid: outsider.v.pid })
    await call(
      outsider,
      { ...join(r), nickname: outsider.nickname },
      { expect: 403, label: 'removed-return' },
    )
    await call(outsider, { type: 'VIEW', id }, { expect: 404, label: 'removed-view' })
    await q.request(outsider, '/student/sync', { id }, { expect: [403, 404], label: 'removed-sync' })
  }
  const race = await Promise.all(attempts.slice(-2).map((p) => enroll(p, [200, 409])))
  assert.equal(race.filter((p) => p.v).length, 1)
  people.push(race.find((p) => p.v))
  const overflow = race.find((p) => !p.v)
  await enroll(overflow, 409)
  assert.equal((await call(people[0], join(r))).pid, people[0].v.pid)
  const projection = await call(viewer, { ...join(r), watch: true })
  assert.ok(!projection.teacher && !projection.mine)
  await batch(people, 4, async (p) => {
    p.v = await call(p, { type: 'READY', id, ready: true })
  })
  const state = await view(host, id)
  assert.equal(state.teacher.length, n)
  assert.equal(state.room.roster.filter((p) => p.ready).length, n)
  assert.equal(state.room.roster.filter((p) => p.watch).length, 1)
  assert.equal(new Set(people.map((p) => p.v.pid)).size, n)
  for (const p of people) {
    p.ordinal = state.room.roster.findIndex((m) => p.v.pid === m.id) + 1
    assert.equal(state.room.roster[p.ordinal - 1].name, p.nickname)
  }
  const room = { host, viewer, people, overflow, state, id, code }
  details.steps.push({
    name: 'lobby',
    id,
    code,
    players: n,
    host: role,
    viewer: 1,
    applicants: n + 1,
    race: 2,
    lastSeatWinners: 1,
    removed: kick,
    rejoin: true,
  })
  record()
  return room
}
async function open(room) {
  const { host, viewer, people, state } = room
  const [board, projector, student] = await Promise.all([
    ui.open(host, state.room, 1912, 901),
    ui.open(viewer, state.room),
    ui.open(people[0], state.room),
  ])
  await ui.monitor(board, people.length)
  await projector.locator('[data-room-state=LOBBY]').waitFor()
  assert.equal(await projector.locator('[data-monitor]').count(), 0)
  await student.locator('[data-room-state=LOBBY]').waitFor()
  const shutdown = q.heartbeat(people.slice(1), room.id)
  stops.add(shutdown)
  Object.assign(room, { board, projector, student, shutdown })
}
async function command(room, type, retry = false) {
  const op = cond(type, room.id, room.state.room.revision)
  const k = key()
  room.state = await call(room.host, op, { key: k })
  if (retry) {
    const repeated = await call(room.host, op, { key: k, label: 'retry-' + type })
    assert.deepEqual(repeated.receipt, room.state.receipt)
    await call(room.host, op, { expect: 409, label: 'stale-' + type })
  }
}
async function refresh(p) {
  const state = await view(p, p.v.room.id)
  assert.equal(state.pid, p.v.pid)
  assert.equal(state.mine.correct + state.mine.wrong, state.mine.submitted)
  assert.equal(state.mine.resolved + state.mine.pending + state.mine.unissued, state.mine.totalSlots)
  assert.equal(
    state.mine.submitted + state.mine.skipped + state.mine.expired + state.mine.unanswered,
    state.mine.resolved,
  )
  p.v = state
}
function answer(p, item, mode) {
  const prompt = p.v.play.question
  assert.ok(
    prompt.prompt === item.prompt &&
      prompt.tier === item.tier &&
      prompt.required === item.correctIndices.length,
  )
  assert.ok(prompt.options.every((o, i) => o.text === item.options[i]))
  const ids = item.correctIndices.map((i) => prompt.options[i].id).reverse()
  if (mode === 'wrong') ids[0] = prompt.options.find((o) => !ids.includes(o.id)).id
  return action(p, {
    type: 'ANSWER',
    prompt: prompt.id,
    option: mode === 'skip' ? null : ids.length === 1 ? ids[0] : ids,
  })
}
async function issue(p, cmd, opts) {
  const result = await call(p, cmd, opts)
  assert.equal(result.play.revision, cmd.revision + 1)
  assert.equal(result.receipt.revision, result.play.revision)
  p.v = result
}
async function signoff(room, { print = true } = {}) {
  q.setStage('results')
  const { host, viewer, id, code, people } = room
  const final = await view(host, id)
  const { room: r, teacher, results: rows } = final
  assert.equal(rows.length, people.length)
  assert.equal(teacher.length, rows.length)
  assert.equal(r.state, 'FINISHED')
  assert.ok(isDeepStrictEqual((await view(viewer, id)).results, rows))
  await call(host, cond('END', id, r.revision), { expect: 409, label: 'repeat-finalize' })
  room.state = final
  await command(room, 'ARCHIVE')
  assert.ok(isDeepStrictEqual(rows, room.state.results))
  assert.equal(room.state.room.resultRevision, r.resultRevision)
  const recent = await call(host, { type: 'HISTORY' })
  assert.ok(recent.rooms.some((x) => x.id === id && x.resultRevision === r.resultRevision))
  const replays = new Map()
  await batch(people, 4, async (p) => {
    const replay = await call(p, { type: 'REPLAY', id })
    const result = rows.find((x) => x.id === p.v.pid)
    assert.equal(replay.digest, result.digest)
    assert.equal(replay.score, result.score)
    if (result.status === 'WON') assert.equal(replay.frames.length, 5)
    replays.set(result.id, { digest: replay.digest, score: replay.score, frames: replay.frames.length })
  })
  const name = print ? '' : '-' + code
  q.write('final' + name, {
    id,
    code,
    version: r.version,
    resultRevision: r.resultRevision,
    teacher,
    rows,
  })
  const ledger = await guard('ledger' + name, () => auditLedger(q.conf, final, replays))
  if (ledger) {
    q.write('ledger' + name, ledger)
    const { verified, ...audit } = ledger
    details.steps.push({
      name: 'ledger',
      id,
      ...audit,
      ranked: rows.filter((x) => x.rank).length,
      top: rows.filter((x) => x.rank === 1).length,
    })
  }
  for (const format of ['csv', 'xlsx']) {
    const data = await call(host, { type: 'EXPORT', id, format })
    fs.writeFileSync(
      path.join(q.folder, 'class' + name + '.' + format),
      Buffer.from(data.file, 'base64'),
    )
  }
  if (print) await guard('print', () => ui.print(room.board, final))
  record()
  return rows
}
async function questions(room, live, c, wave) {
  const { people, id, host, viewer, board, student } = room
  const abandon = people.at(-2),
    loser = people.at(-1)
  let expired
  for (let tier = 0; tier < 3; tier++) {
    const slot = wave * 3 + tier
    const at = waves[wave] + 5000 + tier * 25000
    q.setStage('question-' + (c + 1) + '-' + (slot + 1))
    await timeAt(room.state.room, at)
    await Promise.all(live.map(refresh))
    const item = items.find((i) => i.campaign === c && i.wave === wave && i.tier === tier)
    assert.ok(live.every((p) => p.v.clock.index === wave * 8 + 1 + tier))
    if (!c && !slot) {
      room.state = await view(host, id)
      await command(room, 'PAUSE')
      const frozen = room.state.clock.elapsed
      await board.locator('[data-room-state=PAUSED]').waitFor()
      await board.reload({ waitUntil: 'domcontentloaded' })
      await board.locator('[data-room-state=PAUSED]').waitFor()
      await ui.monitor(board, people.length)
      await guard('pause', () => ui.capture(board, 'pause', 'Giảng viên tải lại khi cả lớp tạm dừng'))
      await call(loser, answer(loser, item), { expect: 409, label: 'paused-answer' })
      assert.equal((await view(host, id)).clock.elapsed, frozen)
      await command(room, 'RESUME')
      assert.ok(room.state.room.frozen >= 1)
      await board.locator('[data-room-state=IN_PROGRESS]').waitFor()
      await guard('question', async () => {
        await student.locator('.dv-question').waitFor()
        await ui.capture(student, 'single', 'Người học thấy câu hỏi đơn chọn')
      })
    }
    if (!c && slot === 1) {
      expired = answer(loser, item, 'skip')
      await issue(abandon, action(abandon, { type: 'ABANDON' }))
      live = live.filter((p) => p !== abandon)
    }
    if (!c && slot === 2) await call(loser, expired, { expect: 409, label: 'deadline-expired' })
    const participants = live.filter((p) => !(!c && slot === 1 && p === loser))
    const burst = slot === 0
    const measured = participants.filter((p) => p !== loser || c || slot === 0)
    const start = Date.now()
    await Promise.all(
      participants.map(async (p, i) => {
        if (!burst) await delay((i * 3500) / participants.length)
        const mode =
          !c && slot > 0 && p === loser ? 'skip' : slot === 14 && p === people[2] ? 'wrong' : 'correct'
        const cmd = answer(p, item, mode)
        p.sent = Date.now()
        if (p === people[0] && !burst) {
          const output = await guard('browser-answer', () => ui.answer(student, item))
          if (output) p.v = output
          else {
            await refresh(p)
            if (!p.v.play.feedback) await issue(p, cmd)
          }
        } else if (suite === 'L45' && slot === 0 && i === 1) {
          p.late = { cmd, key: key() }
          await issue(p, cmd, { key: p.late.key })
          p.late.receipt = p.v.receipt
        } else await issue(p, cmd)
        const good = mode === 'correct'
        assert.equal(p.v.play.feedback.correct, good)
        assert.equal(p.v.play.feedback.points, good ? [80, 120, 200][tier] : 0)
        assert.equal(p.v.play.feedback.credits, good ? [20, 30, 50][tier] : 0)
      }),
    )
    const end = Date.now()
    if (burst)
      details.bursts.push({
        chapter: c,
        start,
        participants: participants.length,
        dispatchMs: Math.max(...participants.map((p) => p.sent)) - start,
        elapsedMs: end - start,
      })
    const monitor = await call(host, { type: 'MONITOR', id })
    for (const p of participants) {
      const row = monitor.teacher.find((x) => x.id === p.v.pid)
      for (const k of [
        'revision',
        'submitted',
        'correct',
        'wrong',
        'expired',
        'skipped',
        'pending',
        'unanswered',
        'unissued',
        'knowledge',
        'defense',
        'provisional',
      ])
        assert.equal(row[k], p.v.mine[k], k)
    }
    assert.equal(monitor.pulse.submitted, measured.length)
    assert.equal((await call(viewer, { type: 'PULSE', id })).submitted, measured.length)
    if (suite === 'L45' && slot === 1) {
      const p = people[1],
        { cmd, key, receipt } = p.late
      const after = await call(p, cmd, { key, label: 'delayed-retry' })
      assert.deepEqual(after.receipt, receipt)
      assert.equal(after.mine.submitted, p.v.mine.submitted)
      assert.equal(after.mine.knowledge, p.v.mine.knowledge)
      details.steps.push({
        name: 'delayed-retry',
        chapter: c,
        original: receipt.revision,
        current: after.mine.revision,
        submitted: after.mine.submitted,
      })
    }
    const painted = await guard('board-changes', () => ui.changes(board, measured))
    details.steps.push({
      name: 'question',
      chapter: c,
      wave,
      tier,
      elapsed: end - room.state.room.starts - room.state.room.frozen,
      submissions: measured.length,
      slots: participants.length,
      required: item.correctIndices.length,
      painted,
    })
    if (!c && !slot) {
      await guard('dashboard', () => ui.capture(board, 'dashboard', 'Bảng lớp sau đợt nộp đồng thời'))
      await guard('projector', () =>
        ui.capture(room.projector, 'public', 'Máy chiếu công khai không hiển thị bảng riêng'),
      )
    }
    record()
    if (suite === 'L10') {
      await guard('recover', async () => {
        await ui.disconnect(student)
        await ui.reconnect(student, people[0])
      })
      room.state = await view(host, id)
      await command(room, 'END')
      return []
    }
  }
  return live
}
async function load(n) {
  const linked = n === 45,
    smoke = n === 10
  details.mix = {
    learners: n,
    browserLearners: 1,
    protocolOnly: n - 1,
    browserHost: 1,
    browserViewer: 1,
    extraApplicant: 1,
    note: 'First learner also uses protocol for admission, initial synchronized answer each chapter, unit orders and state checks.',
  }
  const room = await enter(n)
  await open(room)
  const { people, id, host, code, student, board } = room
  const { matchIds } = room.state.room
  await delay(1200)
  const connected = await q.sync(host, id)
  assert.equal(new Set(connected.online).size, n)
  await ui.capture(board, 'lobby', 'Phòng đủ ' + n + ' chỗ, tất cả đã sẵn sàng')
  for (let c = 0; c < (linked ? 3 : 1); c++) {
    await command(room, c ? 'NEXT' : 'START', c > 0)
    const chapter = room.state.room
    assert.equal(chapter.code, code)
    assert.equal(chapter.settings.chapter, c)
    assert.equal(chapter.ends - chapter.starts, duration)
    assert.deepEqual(chapter.matchIds, matchIds)
    assert.equal(chapter.roster.filter((m) => !m.watch).length, n)
    await call(
      room.overflow,
      { ...join(chapter), nickname: room.overflow.nickname },
      { expect: 409, label: 'late-applicant' },
    )
    const winners = c ? people : people.slice(0, -2)
    let live = people
    for (let wave = 0; wave < 5; wave++) {
      live = await questions(room, live, c, wave)
      if (smoke) break
      const offset = waves[wave],
        r = room.state.room
      q.setStage('place-' + c + '-' + wave)
      await timeAt(r, offset + 80000)
      await Promise.all(live.map(refresh))
      for (const { w, ...cmd } of plans[c].ops.filter((op) => op.w === wave)) {
        assert.equal(w, wave)
        await Promise.all(
          winners.map(async (p, i) => {
            await delay((i * 1600) / winners.length)
            await issue(p, action(p, cmd))
          }),
        )
      }
      q.setStage('active-' + c + '-' + wave)
      await timeAt(r, offset + 113000)
      await Promise.all(live.map(refresh))
      assert.ok(winners.every((p) => p.v.play.battle.phase === 'ACTIVE'))
      await guard('animation', () => ui.fps(student))
      await guard('recovery', async () => {
        await ui.disconnect(student)
        if (!c && !wave) await ui.capture(student, 'offline', 'Mất kết nối trong đợt phòng thủ')
        await delay(800)
        await ui.reconnect(student, people[0])
        if (!c && !wave) await ui.capture(student, 'restored', 'Đồng bộ lại tiến độ trận đang diễn ra')
      })
      const settle = offset + 113000 + [36000, 39000, 42000, 45000, 48000][wave]
      await timeAt(r, settle)
      await Promise.all(live.map(refresh))
      for (const p of winners) {
        const s = p.v.play.settlements[wave]
        assert.equal(s.total, s.prevented + s.leaked)
        assert.equal(s.defense, Math.floor((400 * s.prevented + s.total) / (2 * s.total)))
      }
      live = live.filter((p) => p.v.play.status === 'PLAYING')
      details.steps.push({
        name: 'settle',
        chapter: c,
        wave,
        settlements: winners.length,
        at: Date.now(),
      })
      record()
      console.log(suite, 'chapter', c + 1, 'wave', wave + 1, 'checked')
    }
    if (smoke) break
    await timeAt(room.state.room, duration)
    room.state = await view(host, id)
    const done = room.state.room
    assert.equal(done.state, 'FINISHED')
    assert.equal(done.closedAt - done.starts - done.frozen, duration)
    assert.equal(room.state.teacher.filter((m) => m.status === 'WON').length, winners.length)
    details.steps.push({
      name: 'closed',
      chapter: c,
      starts: done.starts,
      closed: done.closedAt,
      frozen: done.frozen,
      winners: winners.length,
    })
    if (linked && c < 2) {
      assert.ok(done.between && !room.state.results)
      assert.equal((await view(people[0], id)).play.review, undefined)
      await call(host, { type: 'EXPORT', id, format: 'csv' }, { expect: 409, label: 'early-export' })
      await guard('intermission', async () => {
        await board.locator('[data-room-state=FINISHED]').waitFor()
        await ui.capture(
          board,
          'transition-' + (c + 1),
          'Chờ chuyển chương, giữ nguyên mã phòng và danh sách',
        )
      })
    }
  }
  await room.shutdown()
  stops.delete(room.shutdown)
  const rows = await signoff(room)
  if (!smoke) {
    assert.equal(rows.filter((r) => r.rank === 1).length, n - 3)
    assert.equal(rows.find((r) => r.id === people.at(-1).v.pid).status, 'LOST')
    assert.equal(rows.find((r) => r.id === people.at(-2).v.pid).status, 'ABANDONED')
    assert.equal((await view(people[0], id)).play.review.length, linked ? 45 : 15)
    assert.equal(details.steps.filter((s) => s.name === 'question').length, linked ? 45 : 15)
  }
}

let failure
try {
  await q.connect()
  ui = await browsers(q)
  if (suite === 'L2R' || suite === 'LNET') {
    const { faults } = await import('./faults.mjs')
    await faults({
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
      action,
      answer,
      items,
      guard,
    })
  } else await load(Number(suite.slice(1)))
} catch (e) {
  failure = e
} finally {
  await Promise.allSettled([...stops].map((f) => f()))
  if (ui) await guard('browser-close', () => ui.close())
  await q.finish(failure)
}
