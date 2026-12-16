import {
  assert,
  auth,
  enroll,
  view,
  call,
  control,
  at,
  all,
  play,
  record,
  run,
  tab,
  shot,
  podium,
  expected,
  delay,
  frame,
  answer,
} from './probe.mjs'
const timing = {
  preset: 'Custom',
  base: {
    preview: 1,
    questions: [3, 1, 1],
    placement: 4,
    countdown: 1,
    recap: 1,
    actions: [1, 1, 1, 1, 1],
    speed: 2,
  },
  auto: { answers: true, ready: true, resolved: false, next: true },
}
await run(async () => {
  const host = await auth('host')
  const { people, state, id } = await enroll(host, 2, ['Học viên Đông', 'Học viên Tây'], {
    timing,
    title: 'Đồng hồ liên chương',
  })
  const url = '/classroom/' + id
  const teacher = await tab(host, url, 'host')
  const screens = await all(people, (p) => tab(p, url, 'learner', 1366, 768))
  await all(screens, (p) => p.locator('[data-room-state=LOBBY]').waitFor())
  const v = await control(host, state, 'START')
  const t = v.room.starts
  await at(t + 1140)
  await all(people, async (p) => {
    p.v = await view(p, id)
  })
  await call(
    people[0],
    play(people[0], { type: 'BATTLE_READY', attemptId: people[0].v.play.attemptId }),
    409,
  )
  await all(people, async (p) => {
    p.v = await call(p, answer(p))
  })
  const after = await view(host, id)
  assert(after.clock.closes < t + 4000)
  await all(screens, async (p) => {
    await p.locator('.dv-question-body .pace-mine[data-score="80"]').waitFor()
    await frame(p)
  })
  record('two browsers accepted and shortened', {
    deadline: after.clock.closes,
    saved: t + 4000 - after.clock.closes,
  })
  const place = after.clock.closes + 2000
  await at(place + 90)
  await all(screens, async (p) => {
    await p.getByText('Sẵn sàng giao tranh', { exact: true }).click()
  })
  await all(screens, async (p) => p.locator('.battle-ready').waitFor({ state: 'detached' }))
  const confirmed = await view(host, id)
  assert.equal(confirmed.room.cuts[1].cause, 'ready')
  assert.equal(confirmed.room.cuts[1].index, 4)
  const stored = confirmed.room.ends
  record('both ready then countdown', {
    index: confirmed.clock.index,
    at: confirmed.now,
    closed: stored,
  })
  await at(stored + 100)
  const done = await view(host, id)
  assert.equal(done.room.handoff, stored + 5000)
  const breakState = await control(host, done, 'PAUSE')
  await delay(750)
  const resumed = await control(host, breakState, 'RESUME')
  assert.equal(resumed.room.handoff, stored + 5000 + resumed.room.frozen)
  const held = await control(host, resumed, 'HOLD')
  await call(host, { type: 'HOLD', id, revision: held.room.revision }, 409)
  await at(resumed.room.handoff + 400)
  const waiting = await view(host, id)
  assert(waiting.room.between && !waiting.room.handoff && waiting.room.settings.chapter === 0)
  await shot(teacher, 'held')
  let release, captured
  const heldReply = new Promise((resolve) => {
    release = resolve
  })
  const inFlight = new Promise((resolve) => {
    captured = resolve
  })
  const path = '**/api/v1/rooms/defense'
  await teacher.route(
    path,
    async (route) => {
      if (route.request().postDataJSON()?.type !== 'MONITOR') return route.continue()
      const response = await route.fetch()
      captured((await response.json()).data.room.standing)
      await heldReply
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  const staleRevision = await Promise.race([inFlight, delay(3500).then(() => -1)])
  assert(staleRevision >= 0)
  const waitingForNext = teacher.waitForResponse(
    (response) =>
      response.url().endsWith('/rooms/defense') && response.request().postDataJSON()?.type === 'NEXT',
  )
  await teacher.getByText('Sang chương 2', { exact: true }).click()
  const next = (await (await waitingForNext).json()).data
  release()
  await delay(200)
  assert.equal(await teacher.locator('[data-room-chapter]').getAttribute('data-room-chapter'), '1')
  assert(next.room.standing > staleRevision)
  const awakened = screens[0].waitForResponse(
    (response) =>
      response.url().endsWith('/rooms/defense') && response.request().postDataJSON()?.type === 'VIEW',
  )
  await screens[0].evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  const current = (await (await awakened).json()).data
  assert.equal(current.room.settings.chapter, 1)
  record('delayed genuine MONITOR response ignored after teacher NEXT and visibilitychange event', {
    staleRevision,
    revision: current.room.standing,
  })
  await call(host, { type: 'NEXT', id, revision: waiting.room.revision }, 409)
  assert.equal(next.room.settings.chapter, 1)
  assert.equal(next.room.frozen, 0)
  await all(screens, async (p) =>
    p.locator('[data-room-chapter="1"][data-room-state="COUNTDOWN"]').waitFor(),
  )
  await at(next.room.starts + 1350)
  const [a, b] = await all(people, (p) => view(p, id))
  assert.equal(a.clock.closes, b.clock.closes)
  assert.equal(a.room.settings.chapter, 1)
  assert.equal(a.mine.provisional, 80)
  assert.equal(a.clock.index, 1)
  assert.equal(a.clock.closes, next.room.starts + 4000)
  await call(people[0], answer(people[0]), 409)
  const end = await control(host, b, 'END')
  assert.equal(end.results[0].score, 80)
  assert.deepEqual(await podium(teacher), expected(end))
  record(
    'pause and hold survived original deadline, Next once, stale answer rejected, full window agreed',
    {
      next: next.room.starts,
      deadline: a.clock.closes,
      original: done.room.handoff,
      resumed: resumed.room.handoff,
      held: waiting.now,
    },
  )
})
