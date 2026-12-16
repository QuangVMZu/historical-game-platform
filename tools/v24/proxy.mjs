import {
  assert,
  room,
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
  play,
  podium,
  expected,
  delay,
  details,
} from './probe.mjs'
import { execFileSync } from 'node:child_process'
const admin = (op) =>
  execFileSync(process.execPath, ['scripts/v23/cli.mjs', op, '--profile', 'hybrid-local'], {
    timeout: 100000,
    stdio: 'pipe',
  })
await run(async () => {
  const host = await auth('host')
  let pace = {
    base: {
      actions: [11, 12, 14, 16, 18],
      questions: [9, 9, 12],
      placement: 10,
      countdown: 2,
      recap: 2,
      preview: 2,
      speed: 1.5,
    },
  }
  if (!process.argv.includes('--presets')) {
    const setup = await tab(host, '/classroom?tab=create', 'host')
    const estimate = setup.locator('[data-play="900000"][data-estimate="919000"]')
    await estimate.waitFor()
    await shot(setup, 'setup', true)
    for (const [label, ms] of [
      ['Tiêu chuẩn', 1965000],
      ['Nhanh', 1275000],
      ['Thuyết trình', 900000],
    ]) {
      await setup.getByRole('button', { name: new RegExp(label) }).click()
      await setup.locator('[data-play="' + ms + '"]').waitFor()
    }
    await setup.locator('.pace-choices button').last().click()
    await setup.getByLabel('Tốc độ').selectOption('1.5')
    await setup.getByLabel('Đợt 1', { exact: true }).fill('11')
    await shot(setup, 'custom', true)
    await setup.getByText('Mở phòng thi', { exact: true }).click()
    await setup.locator('[data-room-state="LOBBY"]').waitFor()
    const id = new URL(setup.url()).pathname.split('/').at(-1)
    const initial = await view(host, id)
    pace = initial.room.pacing
    assert.equal(pace.preset, 'Custom')
    assert.equal(pace.actionsMs[0], 7333)
    await setup.reload()
    await setup.locator('[data-room-state="LOBBY"]').waitFor()
    await shot(setup, 'lobby', true)
    const { people, state } = await enroll(host, 1, ['Ánh Nguyệt'], {}, initial)
    const p = people[0]
    const sync = await call(p, { id }, 200, '/student/sync')
    assert.equal(sync.standing, state.room.standing)
    const ses = await call(p, { code: state.room.code }, 200, '/student/session')
    assert.equal(ses.room, id)
    await call(p, { type: 'PROJECT', id }, 403, '/student/command')
    await call(p, { type: 'VIEW', id }, 200, '/student/command')
    const screen = await tab(host, '/classroom/' + id + '?project=1', 'project')
    await screen.getByText('Đang chờ lớp bắt đầu').waitFor()
    const v = await control(host, state, 'START')
    await at(v.room.starts + 2130)
    p.v = await view(p, id)
    const done = await call(p, answer(p), 200, '/student/command')
    assert.equal(done.mine.provisional, 80)
    const paused = await control(host, done, 'PAUSE')
    await screen.locator('.ab-line strong').waitFor()
    assert.equal((await share(host, id)).rows[0].score, 80)
    record('cookie routing, session, sync, answer, projected score', { pace })
    await screen.goto('about:blank')
    await setup.goto('about:blank')
    await delay(500)
    admin('suspend-api')
    try {
      await delay(1250)
    } finally {
      admin('resume-api')
    }
    const restored = await view(p, id)
    assert.deepEqual(restored.room.pacing, pace)
    assert.equal(restored.mine.scoreReachedAt, done.mine.scoreReachedAt)
    assert.equal(restored.clock.elapsed, paused.clock.elapsed)
    await screen.goto(new URL('/classroom/' + id + '?project=1', details.origin).href)
    await setup.goto(new URL('/classroom/' + id, details.origin).href)
    await setup.locator('[data-room-state="PAUSED"]').waitFor()
    const unpaused = await control(host, restored, 'RESUME')
    p.v = await view(p, id)
    assert.equal(unpaused.room.state, 'IN_PROGRESS')
    const abandoned = await call(p, play(p, { type: 'ABANDON' }))
    const end = await control(host, abandoned, 'END')
    assert.deepEqual(await podium(screen), expected(end))
    await delay(2100)
    await shot(screen, 'single')
    const me = await view(p, id)
    assert.equal(me.results[0].score, 80)
    const replay = await call(p, { type: 'REPLAY', id })
    assert.equal(replay.score, 80)
    assert.deepEqual(replay.pacing, pace)
    record('restart paused, resume, abandon, END, replay')
  }
  await call(host, room({ timing: { preset: 'Fast', base: pace.base } }), 400)
  for (const bad of [{ speed: 0 }, { actions: [] }, { recap: 181 }, { placement: 0 }])
    await call(host, room({ timing: { preset: 'Custom', base: { ...pace.base, ...bad } } }), 400)
  for (const preset of ['Standard', 'Fast']) {
    const v = await call(host, room({ linked: false, timing: { preset } }))
    const r = (await view(host, v.room.id)).room
    assert.equal(r.pacing.preset, preset)
    const cancelled = await control(host, v, 'CANCEL')
    assert(!cancelled.results)
  }
  record('preset round-trip, rejected overrides, cancellation', { n: details.steps.length })
})
