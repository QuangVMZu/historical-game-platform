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
  podium,
  expected,
  delay,
  details,
  paint,
  exportCheck,
  randomUUID,
  all,
  save,
  frame,
} from './probe.mjs'
const names = ['An Bình', 'Minh Quang', 'Ngọc Anh', 'Hải Yến']
const muted = {
  preset: 'Presentation',
  auto: { ready: false, answers: false, resolved: false, next: false },
}
await run(async () => {
  const h = await auth('host'),
    guest = await auth(),
    other = await auth('admin'),
    removed = await auth('guest', 'removed')
  const initial = await call(h, room({ timing: muted, capacity: 4, title: 'Triết học - Buổi ôn tập' }))
  const { id, code } = initial.room
  const joined = await call(removed, { type: 'JOIN', code, watch: false, nickname: 'Rời sớm' })
  await call(h, { id, type: 'KICK', pid: joined.pid, revision: joined.room.revision })
  await call(removed, { type: 'VIEW', id }, 403)
  await call(removed, { id }, 403, '/student/sync')
  const spectator = await call(guest, { type: 'JOIN', code, watch: true })
  assert(!spectator.results && !spectator.teacher && !spectator.mine)
  const { people, state } = await enroll(h, 4, names, {}, initial)
  const side = await call(other, room({ title: 'Lớp kiểm tra khác' }))
  for (const actor of [people[0], guest, other, removed]) {
    for (const type of ['PROJECT', 'MONITOR', 'EXPORT', 'END', 'NEXT', 'HOLD', 'PAUSE', 'RESUME']) {
      const args =
        type === 'EXPORT'
          ? { format: 'csv' }
          : ['MONITOR', 'PROJECT'].includes(type)
            ? {}
            : { revision: state.room.revision }
      await call(actor, { type, id, ...args }, 403)
    }
  }
  await call(h, { type: 'PROJECT', id: side.room.id }, 403)
  await control(other, side, 'CANCEL')
  await call(guest, { type: 'REPLAY', id }, 403)
  await call(people[0], { type: 'PROJECT', id }, 403, '/student/command')
  const url = '/classroom/' + id
  const [board, project, learner, watch] = await Promise.all([
    tab(h, url, 'host'),
    tab(h, url + '?project=1', 'project', 1920, 1080),
    tab(people[3], url, 'learner', 390, 844),
    tab(guest, url, 'spectator'),
  ])
  await board.getByText('Mở màn hình trình chiếu', { exact: false }).waitFor()
  await project.getByText('Đang chờ lớp bắt đầu').waitFor()
  await watch.locator('[data-room-state="LOBBY"]').waitFor()
  const blocked = await tab(guest, url + '?project=1', 'spectator')
  await blocked.getByText(/Cần quyền chủ phòng/).waitFor()
  assert.equal(await blocked.locator('.ab-line, .ab-winner, [data-monitor]').count(), 0)
  await blocked.close()
  record('spectator directly opened projection route and was denied')
  const v = await control(h, state, 'START')
  const t = v.room.starts + 2000
  const actions = []
  async function submit(i, m, delta) {
    const p = people[i]
    await at(t + delta - 200)
    p.v = await view(p, id)
    const cmd = answer(p, m),
      key = randomUUID()
    await at(t + delta)
    const begin = performance.now()
    const got = await call(p, cmd, 200, undefined, key)
    actions.push({
      name: p.name,
      at: got.receipt.at - t,
      requested: delta,
      points: got.receipt.delta.points,
      rank: got.mine.rank,
      revision: got.receipt.standing,
    })
    if (i === 3 && delta === 3000) {
      const retry = await call(p, cmd, 200, undefined, key)
      assert.deepEqual(retry.receipt, got.receipt)
    }
    if (m === 'yes') {
      const r = got.receipt.standing
      await Promise.all([
        paint(board, r, begin),
        paint(project, r, begin),
        ...(delta === 14000
          ? [paint(learner, r, begin, '.dv-question-body .pace-mine', 'personal')]
          : []),
      ])
    }
    return got
  }
  await submit(0, 'wrong', 900)
  await submit(3, 'yes', 3000)
  await submit(1, 'yes', 6000)
  await submit(2, 'yes', 8000)
  await at(t + 9070)
  const before = await share(h, id)
  assert.deepEqual(
    before.rows.map((r) => r.name),
    [names[3], names[1], names[2], names[0]],
  )
  save('before', before)
  const thisRank = await view(people[3], id)
  assert.equal(thisRank.mine.rank, 1)
  await Promise.all([shot(board, 'before', true), shot(project, 'live'), shot(learner, 'mine1')])
  await submit(0, 'skip', 10400)
  await submit(1, 'wrong', 11200)
  await submit(3, 'wrong', 11900)
  assert.equal((await view(people[2], id)).mine.rank, 3)
  const evidence = await submit(2, 'yes', 14000)
  const overtaken = await view(people[3], id)
  assert.equal(overtaken.mine.rank, 2)
  assert.equal(overtaken.mine.scoreReachedAt, thisRank.mine.scoreReachedAt)
  assert.equal(evidence.mine.rank, 1)
  assert.equal(await learner.locator('.dv-question-body .pace-mine').getAttribute('data-rank'), '2')
  const after = await share(h, id)
  save('after', after)
  await delay(390)
  await Promise.all([shot(board, 'after', true), shot(project, 'overtake'), shot(learner, 'mine2')])
  const search = board.getByLabel('Tìm biệt danh')
  await search.fill('Minh')
  assert.equal(await board.locator('[data-mon-row]').first().getAttribute('data-rank'), '3')
  await shot(board, 'filter', true)
  await search.fill('')
  await board.getByLabel('Sắp xếp học viên').selectOption('name')
  await board.getByLabel('Sắp xếp học viên').selectOption('rank')
  await project.getByText('Ẩn bảng').click()
  assert.equal(await project.locator('.ab-line').count(), 0)
  await project.getByText('Hiện bảng').click()
  await at(t + 18100)
  await board.getByText('Dừng trận', { exact: true }).click()
  await shot(board, 'confirm')
  record('overtake', { actions, ownBefore: thisRank.mine.rank, ownAfter: overtaken.mine.rank })
  const received = board.waitForRequest(
    (q) => q.url().endsWith('/rooms/defense') && q.postDataJSON()?.type === 'END',
  )
  const begin = performance.now()
  await board.getByText('Chốt kết quả', { exact: true }).click()
  const request = await received
  const result = (await (await request.response()).json()).data
  assert.equal(result.clock.index, 3)
  assert.deepEqual(
    result.results.map((x) => [x.name, x.score, x.rank]),
    [
      [names[2], 200, 1],
      [names[3], 80, 2],
      [names[1], 80, 3],
      [names[0], 0, 4],
    ],
  )
  await all([board, project], async (p) => {
    assert.deepEqual(await podium(p), expected(result))
    details.seals.push(Math.ceil(performance.now() - begin))
  })
  await board.getByText('Bỏ qua hiệu ứng').click()
  const duplicate = await call(
    h,
    request.postDataJSON(),
    200,
    undefined,
    request.headers()['idempotency-key'],
  )
  assert.deepEqual(duplicate.receipt, result.receipt)
  assert.deepEqual((await call(h, request.postDataJSON())).results, result.results)
  assert.deepEqual((await share(h, id)).rows, after.rows)
  for (const p of people) {
    const mine = await view(p, id)
    assert.deepEqual(mine.results, [result.results.find((x) => x.name === p.name)])
    assert(!mine.teacher)
  }
  const finalWatch = await view(guest, id)
  assert(!finalWatch.mine && !finalWatch.results && !finalWatch.teacher)
  const history = await call(people[0], { type: 'HISTORY' })
  assert.equal(history.rooms.find((x) => x.id === id).roster.length, 1)
  const pulse = await call(guest, { type: 'PULSE', id })
  assert.deepEqual(Object.keys(pulse).sort(), ['now', 'revision', 'submitted', 'total'])
  const zero = await tab(people[0], url, 'learner', 390, 844)
  await zero.locator('.pace-final[data-rank="4"][data-score="0"]').waitFor()
  await delay(2050)
  assert(!(await zero.locator('body').innerText()).includes(names[2]))
  assert(!(await watch.locator('body').innerText()).includes(names[2]))
  await Promise.all([
    shot(zero, 'zero'),
    shot(project, 'awards'),
    shot(board, 'teacher-final', true),
    shot(watch, 'watch'),
  ])
  await control(h, result, 'ARCHIVE')
  await board.reload()
  assert.deepEqual(await podium(board), expected(result))
  const archive = await view(h, id)
  assert.deepEqual(archive.results, result.results)
  await exportCheck(h, archive, board, 'early')
  await board.getByText('Xem lại vinh danh').click()
  assert.deepEqual(await podium(board), expected(result))
  await project.reload()
  assert.deepEqual(await podium(project), expected(result))
  await call(h, {}, 200, '/api/v1/auth/logout')
  await project.locator('.ab-winner').first().waitFor({ state: 'detached' })
  await frame(project)
  assert(!(await project.locator('body').innerText()).includes(names[2]))
  record('archive, duplicate END, private zero, revoke')
})
