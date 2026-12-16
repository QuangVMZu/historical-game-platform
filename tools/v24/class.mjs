import {
  assert,
  call,
  tab,
  auth,
  run,
  shot,
  enroll,
  share,
  view,
  control,
  record,
  at,
  answer,
  podium,
  expected,
  delay,
  details,
  paint,
  exportCheck,
  all,
  save,
  frame,
  play,
  read,
  check,
} from './probe.mjs'
const plans = read('tests/fixtures/defense-play.json')
const schedule = [56, 58, 60, 62, 64]
const timeline = []
const verify = async (label, fn) => {
  try {
    await fn()
  } catch (e) {
    check(label + ' ' + e.message.split('\n')[0].slice(0, 90), false)
  }
}
await run(async () => {
  const h = await auth('host')
  const { id, people, state } = await enroll(h, 45, ['Mai Anh', 'Bảo Châu', 'An Nhiên'], {
    title: 'An Bình - Hành trình triết học',
  })
  const url = '/classroom/' + id
  const [board, project, learner] = await Promise.all([
    tab(h, url, 'host'),
    tab(h, url + '?project=1', 'project'),
    tab(people[0], url, 'learner', 390, 844),
  ])
  await board.locator('[data-room-state=LOBBY]').waitFor()
  await learner.locator('[data-room-state=LOBBY]').waitFor()
  await project.getByText('Đang chờ lớp bắt đầu').waitFor()
  assert.equal(state.room.pacing.preset, 'Presentation')
  assert.deepEqual(state.room.pacing.auto, { answers: true, ready: true, resolved: true, next: true })
  const started = await control(h, state, 'START')
  const origin = started.room.starts - 3000
  record('start', { origin, planned: 919000, starts: started.room.starts })
  const reload = async (p) => {
    p.v = await view(p, id)
  }
  const phase = async (index, c, earliest) => {
    await at(earliest + 55)
    for (let count = 0; count < 25; count++) {
      const v = await view(h, id)
      if (v.room.settings.chapter === c && v.clock.index === index) return v
      if (v.room.settings.chapter > c || (v.room.settings.chapter === c && v.clock.index > index))
        throw Error('phase missed ' + c + ' ' + index + ' observed ' + v.clock.index)
      await delay(100)
    }
    throw Error('phase timeout ' + index)
  }
  let next = started.room.starts,
    ended,
    first,
    last
  const chapters = []
  for (let c = 0; c < 3; c++) {
    const initial = await phase(0, c, next)
    assert.equal(initial.room.starts, next)
    assert.equal(initial.room.ends - next, 300000)
    assert.deepEqual(initial.room.pacing, started.room.pacing)
    assert.deepEqual(initial.room.matchIds, started.room.matchIds)
    assert.equal(initial.room.code, started.room.code)
    save('chapter-' + c, {
      start: next,
      wall: initial.now,
      expectedEnd: initial.room.ends,
      revision: initial.room.standing,
    })
    next = initial.clock.closes
    let paused = 0
    for (let wave = 0; wave < 5; wave++) {
      const waveStart = next - 2000
      for (let tier = 0; tier < 3; tier++) {
        const index = 8 * wave + tier + 1
        const v = await phase(index, c, next)
        const key = c * 15 + wave * 3 + tier
        const scheduled = v.clock.closes - next
        assert.equal(scheduled, tier === 2 ? 12000 : 9000)
        await all(people, reload)
        const live = people.filter((p) => p.v.play.status === 'PLAYING')
        assert.equal(live.length, 45)
        const submit = async (p) => {
          p.v = await call(p, answer(p))
          assert(p.v.receipt.delta.correct)
        }
        const lead = live[key % 45]
        if (key === 0) {
          await all(live.slice(0, 40), submit)
          const before = await view(h, id)
          assert.equal(before.clock.closes, v.clock.closes)
          assert.equal(before.pulse.submitted, 40)
          record('40 of 45 waits', { deadline: v.clock.closes })
        } else if (key === 1) {
          await submit(lead)
          await at(v.clock.closes - 1520)
        } else if (key % 3 === 0) await submit(lead)
        const begin = performance.now()
        const burst =
          key === 0 ? live.slice(40) : key === 1 || key % 3 === 0 ? live.filter((p) => p !== lead) : live
        await all(burst, submit)
        const rev = Math.max(...live.map((p) => p.v.receipt.standing))
        const accepted = Math.max(...live.map((p) => p.v.receipt.at))
        let got = await view(h, id)
        assert.equal(got.pulse.submitted, 45)
        assert.equal(got.clock.closes, Math.min(accepted + 2000, v.clock.closes))
        const leader = got.teacher[0].name
        const sample = {
          c,
          wave,
          tier,
          burst: burst.length,
          rev,
          accepted,
          open: next,
          scheduled,
          deadline: got.clock.closes,
          leader,
        }
        timeline.push(sample)
        if (key === 1) assert.equal(got.clock.closes, v.clock.closes)
        if (tier === 0 || key === 1) {
          const checks = [board, project].map((p) =>
            verify('paint ' + key + ' ' + p.qaRole, () => paint(p, rev, begin)),
          )
          if (key === 0)
            checks.push(
              verify('first learner', () =>
                paint(learner, rev, begin, '.dv-question-body .pace-mine', 'personal'),
              ),
            )
          await Promise.all(checks)
        }
        if (key === 0) {
          const hold = await control(h, got, 'PAUSE')
          await delay(900)
          const b = await view(people[0], id)
          assert.equal(b.clock.elapsed, hold.clock.elapsed)
          assert.equal(b.room.phase24.deadline, hold.room.phase24.deadline)
          await verify('paused', async () => {
            await board.locator('[data-room-state=PAUSED]').waitFor()
            await learner
              .getByText(/Chủ phòng đã tạm dừng/)
              .first()
              .waitFor({ timeout: 1400 })
            await shot(board, 'pause')
          })
          got = await control(h, hold, 'RESUME')
          paused = got.room.frozen
          sample.resumeDeadline = got.clock.closes
        }
        next = got.clock.closes
      }
      const v = await phase(wave * 8 + 4, c, next)
      await all(people, reload)
      for (const { w, ...cmd } of plans[c].ops.filter((op) => op.w === wave)) {
        assert.equal(w, wave)
        await all(people, async (p) => {
          p.v = await call(p, play(p, cmd))
        })
      }
      if (!c && !wave) {
        await verify('ready screen', async () => {
          await learner.locator('.battle-ready').waitFor({ timeout: 1400 })
          await shot(learner, 'placement')
        })
      }
      await all(people, async (p) => {
        p.v = await call(p, play(p, { type: 'BATTLE_READY', attemptId: p.v.play.attemptId }))
      })
      const countdown = await view(h, id)
      assert.equal(countdown.clock.index, wave * 8 + 5)
      assert.equal(countdown.clock.closes, Math.max(...people.map((p) => p.v.receipt.at)) + 2000)
      const active = await phase(wave * 8 + 6, c, countdown.clock.closes)
      const action = active.clock.closes - countdown.clock.closes
      assert(action <= (10 + wave * 2) * 1000)
      const done = active.clock.closes + 2000
      timeline.push({
        c,
        wave,
        scheduled: schedule[wave] * 1000,
        waveStart,
        placement: next,
        placementLimit: v.clock.closes,
        ready: countdown.room.phase24.opened,
        active: countdown.clock.closes,
        action,
        done,
      })
      save('timeline', timeline)
      record('action ' + c + '/' + wave, { next: done, elapsed: done - origin, now: active.now })
      if (!c && !wave) {
        await verify('45 monitor', async () => {
          await shot(board, 'monitor')
          await shot(project, 'board')
          for (let page = 0; page < 4; page++) await project.getByText('Tiếp', { exact: true }).click()
          await shot(project, 'page5')
          assert.equal(await project.locator('.ab-line strong').count(), 5)
          for (let page = 0; page < 4; page++) await project.getByText('Trước', { exact: true }).click()
        })
      }
      if (c === 1 && wave === 0) {
        await learner.context().setOffline(true)
        await delay(1350)
        const begin = performance.now()
        await learner.context().setOffline(false)
        await learner.reload()
        await learner.locator('.pace-mine').first().waitFor()
        await frame(learner)
        details.recoveries.push(Math.ceil(performance.now() - begin))
        const rejoined = await view(people[0], id)
        assert.equal(rejoined.play.attemptId, people[0].v.play.attemptId)
        await shot(learner, 'reconnect')
      }
      if (c === 2 && wave === 4) {
        await at(done - 1400)
        first = performance.now()
        last = Date.now()
      }
      next = done + (wave < 4 ? 2000 : 0)
    }
    await at(next + 45)
    ended = await view(h, id)
    assert.equal(ended.room.closedAt, next)
    const ch = {
      chapter: c + 1,
      start: initial.room.starts,
      close: next,
      active: next - initial.room.starts - paused,
      paused,
      cuts: ended.room.cuts,
      handoff: ended.room.handoff,
      won: ended.teacher.filter((x) => x.status === 'WON').length,
    }
    chapters.push(ch)
    record('settled chapter ' + (c + 1), ch)
    if (c < 2) {
      assert(ended.room.between && ended.room.handoff === next + 5000)
      await verify('break seen ' + c, async () => {
        await board
          .getByText(/Sang chương sau/)
          .first()
          .waitFor({ timeout: 1450 })
        await learner
          .getByText(/Sang chương sau/)
          .first()
          .waitFor({ timeout: 1450 })
        await shot(board, 'break-' + c)
      })
      next = ended.room.handoff + 3000
    }
  }
  const activeMs = chapters.reduce((x, y) => x + y.active, 0),
    realMs = ended.room.finalizedAt - origin
  const elapsed = activeMs + 19000 + chapters.reduce((x, y) => x + y.paused, 0)
  assert.equal(realMs, elapsed)
  assert.equal(ended.room.stopReason, 'COMPLETE')
  assert.equal(ended.results.length, 45)
  await all([board, project], async (p) => {
    const stage = await podium(p)
    details.seals.push(Math.ceil(performance.now() - first + last - ended.room.finalizedAt))
    assert.deepEqual(stage, expected(ended))
  })
  record('normal seal', {
    activeMs,
    realMs,
    elapsed,
    leaders: new Set(timeline.filter((x) => x.leader).map((x) => x.leader)).size,
  })
  await delay(2100)
  await Promise.all([
    shot(project, 'podium'),
    shot(board, 'teacher', true),
    shot(learner, 'personal-final'),
  ])
  const shared = await share(h, id)
  for (const [i, x] of ended.results.entries()) {
    assert.equal(x.rank, i + 1)
    assert.equal(
      x.score,
      x.knowledge +
        x.defense +
        Math.floor(
          (1000 * x.chapters.filter((ch) => ch.status === 'WON').reduce((n, ch) => n + ch.hp, 0) + 150) /
            300,
        ),
    )
    assert.equal(x.correct, 45)
    assert.deepEqual(shared.rows[i], { name: x.name, rank: x.rank, score: x.score })
  }
  await verify('personal rows', async () => {
    for (let i = 0; i < 45; i += 9)
      await all(people.slice(i, i + 9), async (p) => {
        const v = await view(p, id)
        assert.equal(v.play.review.length, 45)
        assert.deepEqual(v.results, [ended.results.find((x) => x.name === p.name)])
      })
  })
  await verify('replay', async () => {
    const replay = await call(people[0], { type: 'REPLAY', id })
    assert.equal(replay.frames.length, 5)
    assert.deepEqual(replay.pacing, started.room.pacing)
    assert.equal(replay.digest, ended.results.find((x) => x.name === people[0].name).digest)
  })
  await control(h, ended, 'ARCHIVE')
  await board.reload()
  assert.deepEqual(await podium(board), expected(ended))
  await exportCheck(h, ended, board, 'normal')
  record('45 individual rows, archive and exports')
})
