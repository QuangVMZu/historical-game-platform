import {
  assert,
  auth,
  enroll,
  view,
  call,
  share,
  control,
  at,
  all,
  play,
  answer,
  record,
  details,
  paint,
  run,
  tab,
  shot,
  podium,
  expected,
  save,
  frame,
  randomUUID,
} from './probe.mjs'
const long = 'ĐặngNguyễnThịHồngPhượngA'
assert.equal([...long].length, 24)
await run(async () => {
  const h = await auth('host')
  const { people, state, id } = await enroll(
    h,
    50,
    [long, 'Đặng Nguyễn Hồng Phượng', 'Đặng Nguyễn Hồng Phụng'],
    { linked: false, title: 'Chương một - Lớp 50' },
  )
  const project = await tab(h, '/classroom/' + id + '?project=1', 'project', 1366, 768, true)
  const teacher = await tab(h, '/classroom/' + id, 'host')
  await project.getByText('Đang chờ lớp bắt đầu').waitFor()
  const v = await control(h, state, 'START')
  await at(v.room.starts + 2080)
  await all(people, async (p) => {
    p.v = await view(p, id)
  })
  const before = await share(h, id)
  assert.equal(before.rows.length, 50)
  assert(before.rows.every((x, i) => x.score === 0 && x.rank === i + 1))
  const begin = performance.now()
  const key = randomUUID(),
    cmd = answer(people[0])
  const doubled = await Promise.all([
    call(people[0], cmd, 200, undefined, key),
    call(people[0], cmd, 200, undefined, key),
  ])
  assert.deepEqual(doubled[0].receipt, doubled[1].receipt)
  await call(people[0], cmd, 409)
  const named = await all(people.slice(1, 8), (p) => call(p, answer(p)))
  assert(named.every((v) => v.receipt.delta.points === 80 && v.mine.provisional === 240))
  const checks = await all(people.slice(8), (p) => call(p, answer(p, 'skip')))
  assert(checks.every((v) => v.mine.provisional === 0))
  const live = await view(h, id)
  assert.equal(live.teacher.length, 50)
  assert.equal(live.teacher[0].name, long)
  await all([project, teacher], (p) => paint(p, live.room.standing, begin))
  const ties = live.teacher.slice(8)
  assert.equal(new Set(ties.map((x) => x.scoreReachedAt)).size, 1)
  assert.deepEqual(
    ties.map((x) => x.id),
    ties.map((x) => x.id).sort(),
  )
  assert.deepEqual(
    ties.map((x) => x.rank),
    Array.from({ length: 42 }, (_, i) => i + 9),
  )
  const sealed = await control(h, live, 'END')
  const expectedOrder = expected(sealed)
  assert.deepEqual(await podium(project), expectedOrder)
  assert.equal(await project.locator('.ab-awards').getAttribute('data-skip'), 'true')
  await shot(project, 'long')
  await project.setViewportSize({ width: 1920, height: 1080 })
  await shot(project, 'long-large')
  const projection = await share(h, id)
  assert.equal(projection.rows.length, 50)
  save('ranks', projection)
  await project.getByText('Xem toàn bộ bảng xếp hạng').click()
  for (let i = 0; i < 4; i++) await project.getByText('Tiếp', { exact: true }).click()
  await project.getByText('50', { exact: true }).waitFor()
  await shot(project, 'last')
  record('50 seats, 42 simultaneous zeros, duplicate tab, 1x3, 24 characters, reduced motion', {
    winners: expectedOrder,
    board: details.board,
  })
  await call(people[0], play(people[0], { type: 'ABANDON' }), 409)
  await control(h, sealed, 'ARCHIVE')
  const two = await enroll(h, 2, ['Học viên A', 'Học viên B'], { linked: false })
  const active = await control(h, two.state, 'START')
  await project.goto(details.origin + '/classroom/' + two.id + '?project=1')
  await at(active.room.starts + 2050)
  const pair = two.people
  await all(pair, async (p) => {
    p.v = await view(p, two.id)
  })
  const c = answer(pair[0])
  const [end, receipt] = await Promise.all([control(h, pair[0].v, 'END'), call(pair[0], c, [200, 409])])
  assert.equal(
    end.results.reduce((a, x) => x.score + a, 0),
    receipt ? 240 : 0,
  )
  assert.deepEqual(await podium(project), expected(end))
  await shot(project, 'two')
  await frame(project)
  assert.equal(await project.locator('.ab-winner').count(), 2)
  record('actual END race, two places', { accepted: !!receipt, scores: end.results.map((x) => x.score) })
})
