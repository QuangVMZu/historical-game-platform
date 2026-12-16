import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { readLoopbackQR } from './read-qr.mjs'

const button = (p, name) => p.getByRole('button', { name, exact: true })
const waitFor = (p, op) =>
  p.waitForResponse((r) => r.url().endsWith('/rooms/defense') && r.request().postDataJSON()?.type === op)
async function send(p, label, op, status = 200) {
  const [res] = await Promise.all([waitFor(p, op), button(p, label).click()])
  assert.equal(res.status(), status)
  assert(res.headers()['cache-control'].includes('no-store'))
  return (await res.json()).data
}
async function create(h, ctx, capacity, phrase, linked = false) {
  await h.goto('/classroom?tab=create')
  if (!h.authenticated) {
    await ctx.login(h, h.account || 'host')
    h.authenticated = true
  }
  await button(h, 'Mở phòng thi').waitFor()
  const seats = h.locator('[name=capacity]')
  assert.equal(await seats.inputValue(), '45')
  await seats.fill(String(capacity))
  if (linked) await h.getByLabel('Phạm vi thi').selectOption('all')
  if (phrase) {
    await h.locator('summary').click()
    await h.locator('[name=phrase]').fill(phrase)
  }
  if (capacity === 45 && !phrase) await ctx.shot(h, 'create', 'Tạo lớp 45 chỗ với bản đã duyệt')
  const { room } = await send(h, 'Mở phòng thi', 'CREATE')
  const link = await h.locator('.class-invite').getAttribute('href')
  assert.equal(link, ctx.baseURL + '/classroom?code=' + room.code)
  const qr = await h.locator('.class-qr').screenshot()
  const decoded = readLoopbackQR(qr)
  assert.equal(decoded, link)
  assert.equal(room.settings.capacity, capacity)
  assert.equal(!!room.linked, linked)
  return { room, link: decoded }
}
async function enter(p, link, alias, phrase = '', code = '') {
  await p.goto(code ? '/classroom?tab=join' : link)
  const field = p.locator('input[name=code]')
  await field.waitFor()
  if (code) await field.fill(code)
  else assert.equal(await field.inputValue(), new URL(link).searchParams.get('code'))
  await p.locator('form .class-duration').waitFor()
  await p.locator('input[name=nickname]').fill(alias)
  if (phrase) await p.locator('[name=phrase]').fill(phrase)
  else assert(!(await p.locator('[name=phrase]').count()))
}
async function outage(ctx, p) {
  const run = (cmd) =>
    promisify(execFile)(process.execPath, ['scripts/v23/cli.mjs', cmd, '--profile', ctx.target], {
      windowsHide: true,
      timeout: 35000,
    })
  ctx.step('suspend-api')
  try {
    await run('suspend-api')
    await p.locator('[data-sync-state=reconnecting]').waitFor()
    await ctx.shot(p, 'api-down', 'Mất kết nối máy chủ, giữ nguyên màn hình phòng')
    const offline = await ctx.page('spa')
    await offline.goto('/staff')
    await offline.getByRole('alert').waitFor()
    await ctx.shot(offline, 'api-stopped', 'Giao diện vẫn tải được khi dịch vụ tạm dừng')
    await offline.context().close()
  } finally {
    ctx.step('resume-api')
    await run('resume-api')
  }
  const at = Date.now()
  await p.locator('[data-sync-state=online]').waitFor()
  ctx.record.recoveryMs = Date.now() - at
  await ctx.shot(p, 'api-back', 'Kết nối lại sau khi khởi động riêng API')
}
export async function classroomJourney(ctx) {
  const { step, record, journey, page, shot, name } = ctx
  const disruption = journey === 'J06'
  const host = await page('host', 1440, 900)
  const guest = await page('guest', 390, 844)
  const viewer = await page('viewer', 1912, 901)
  step('create-' + journey)
  const { link, room } = await create(host, ctx, 45, '', true)
  record.qrDecoded = true
  await shot(host, 'invite', 'Mã QR tạo từ địa chỉ cục bộ, không có quyền quản lý')
  step('join-invite')
  await enter(guest, link, 'Mây Bình')
  await shot(guest, 'join', 'Mở liên kết giải mã từ QR trên khung dọc')
  const joined = await send(guest, 'Tham gia', 'JOIN')
  assert.equal(joined.room.id, room.id)
  const seat = guest.url()
  await button(guest, 'Sẵn sàng').waitFor()
  await guest.reload()
  await button(guest, 'Sẵn sàng').waitFor()
  const seatURL = guest.url()
  const second = await guest.context().newPage()
  await second.goto(seatURL)
  await button(second, 'Sẵn sàng').waitFor()
  await second.close()
  if (name === 'chromium') {
    const dup = await page('duplicate', 768, 1024)
    await enter(dup, link, 'mây  bình')
    await send(dup, 'Tham gia', 'JOIN', 409)
    await dup.getByRole('alert').waitFor()
    await shot(dup, 'duplicate', 'Trùng biệt danh sau chuẩn hóa Unicode, khoảng trắng và chữ hoa')
    await dup.context().close()
  }
  await enter(viewer, link + '&watch=1', 'Màn chiếu')
  const watch = await send(viewer, 'Tham gia', 'JOIN')
  assert(!watch.owner && !watch.teacher && !watch.play)
  assert.equal(watch.room.roster.filter((x) => !x.watch).length, 1)
  await host.locator('[data-mon-row]').nth(1).waitFor()
  await send(guest, 'Sẵn sàng', 'READY')
  await button(host, 'Bắt đầu trận').and(host.locator(':enabled')).waitFor()
  await shot(host, 'ready', 'Một học viên sẵn sàng và một người xem')
  await guest.context().setOffline(true)
  await guest.locator('[data-sync-state=reconnecting]').waitFor()
  await shot(guest, 'offline', 'Người học mất kết nối trong phòng chờ')
  const recover = Date.now()
  await guest.context().setOffline(false)
  await guest.locator('[data-sync-state=online]').waitFor()
  record.onlineMs = Date.now() - recover
  await button(guest, 'Hủy sẵn sàng').waitFor()
  if (disruption) await outage(ctx, guest)
  step('start')
  await send(host, 'Bắt đầu trận', 'START')
  await button(host, 'Tạm dừng').waitFor()
  await send(host, 'Tạm dừng', 'PAUSE')
  await host.reload()
  await button(host, 'Tiếp tục').waitFor()
  await guest
    .getByText(/tạm dừng/i)
    .first()
    .waitFor()
  await shot(host, 'pause', 'Chủ phòng tải lại trong khi tạm dừng')
  await send(host, 'Tiếp tục', 'RESUME')
  await guest.locator('.dv-question[open]').waitFor({ timeout: 24000 })
  await guest.locator('.dv-choices label').first().click()
  await shot(guest, 'single', 'Chọn một phương án trên màn hình dọc')
  step('answer')
  if (disruption) {
    let key
    await guest.route('**/api/v1/rooms/defense', async (route) => {
      if (route.request().postDataJSON().type !== 'ANSWER') return route.continue()
      const id = route.request().headers()['idempotency-key']
      if (!key) {
        key = id
        const result = await route.fetch()
        record.committed = result.status()
        return route.abort('failed')
      }
      record.sameKey = key === id
      await route.continue()
    })
    await button(guest, 'Xác nhận').click()
    await button(guest, 'Gửi lại').waitFor()
    await shot(guest, 'lost-ack', 'Phản hồi lần đầu bị ngắt sau khi máy chủ nhận bài')
    await send(guest, 'Gửi lại', 'ANSWER')
    assert(record.sameKey && record.committed === 200)
  } else {
    const receipt = await send(guest, 'Xác nhận', 'ANSWER')
    assert.equal(receipt.mine.submitted, 1)
    assert(!receipt.play.review)
  }
  await host.locator('[data-mon-row][data-submitted="1"]').waitFor()
  await shot(host, 'private', 'Bảng giảng viên riêng tư sau một lượt nộp')
  await button(viewer, 'Chế độ máy chiếu').click()
  await viewer
    .getByText(/1\/1 đã nộp/)
    .first()
    .waitFor()
  assert(!(await viewer.locator('.dv-answer,[data-monitor],.dv-question').count()))
  await shot(viewer, 'projector', 'Chỉ số đã nộp trên màn chiếu, không hiện đáp án')
  await guest.setViewportSize({ width: 844, height: 390 })
  await guest.reload()
  await guest.locator('.dv-answer').waitFor()
  assert.equal(guest.url(), seatURL)
  await shot(guest, 'restored', 'Tải lại ở chiều ngang vẫn giữ phản hồi đã nộp')
  step('stop-early')
  host.once('dialog', (d) => d.accept())
  const final = await send(host, 'Dừng trận', 'END')
  const line = final.results[0]
  assert.equal(final.results.length, 1)
  assert.equal(line.id, joined.pid)
  assert.equal(line.correct + line.wrong, 1)
  assert.equal(line.rank, null)
  assert.equal(line.score, null)
  for (const p of [host, viewer, guest]) await p.locator('.class-report').waitFor()
  assert(!(await viewer.locator('.class-review,.class-report .class-actions').count()))
  await shot(host, 'result', 'Điểm chưa hoàn thành, không có hạng chính thức')
  const row = host.locator('.class-scroll tbody tr')
  assert.equal(await row.count(), 1)
  const cells = await row.locator('td,th').allTextContents()
  assert.equal(cells[0], '—')
  assert.equal(cells[1], line.name)
  assert.equal(Number(cells[8]) + Number(cells[9]), 1)
  if (name === 'chromium') {
    await host.emulateMedia({ media: 'print' })
    await shot(host, 'print', 'Phiếu in cho chủ phòng')
    await host.emulateMedia({ media: 'screen' })
  }
  for (const kind of ['CSV', 'XLSX']) {
    const [download] = await Promise.all([
      host.waitForEvent('download'),
      button(host, 'Tải ' + kind).click(),
    ])
    const stream = await download.createReadStream()
    const bytes = Buffer.concat(await stream.toArray())
    await download.delete()
    if (kind === 'CSV') assert(bytes.toString().includes(line.name))
    else assert.equal(bytes.subarray(0, 2).toString(), 'PK')
    record[kind] = bytes.length
  }
  await send(host, 'Lưu trữ phòng', 'ARCHIVE')
  await host.goto('/classroom?tab=results')
  await host.locator('a[href="/classroom/' + room.id + '"]').click()
  await host.locator('.class-report').waitFor()
  assert.deepEqual(await row.locator('td,th').allTextContents(), cells)
  await shot(host, 'reopened', 'Mở lại kết quả sau lưu trữ')
  record.archiveConsistent = true
}

export async function roomRace(ctx) {
  const { page, shot, step, record } = ctx
  const first = await page('host'),
    second = await page('admin')
  second.account = 'admin'
  const phrase = randomBytes(12).toString('hex')
  step('two-rooms')
  const a = await create(first, ctx, 1, phrase),
    b = await create(second, ctx, 1, '')
  assert.notEqual(a.room.code, b.room.code)
  const p = await page('a1'),
    q = await page('a2'),
    r = await page('b1')
  const alias = 'Hà Nội'
  await enter(r, b.link, alias, '', b.room.code)
  await send(r, 'Tham gia', 'JOIN')
  await send(r, 'Sẵn sàng', 'READY')
  await send(first, 'Khóa phòng', 'LOCK')
  await enter(p, a.link, alias, phrase, a.room.code)
  await send(p, 'Tham gia', 'JOIN', 409)
  await p.getByRole('alert').filter({ hasText: /khóa/ }).waitFor()
  await shot(p, 'locked', 'Phòng khóa từ chối thành viên mới')
  await send(first, 'Mở khóa', 'UNLOCK')
  await enter(q, a.link, 'Sen', phrase)
  await send(q, 'Tham gia', 'JOIN')
  await first.locator('[data-mon-row]').first().waitFor()
  first.once('dialog', (d) => d.accept())
  await send(first, 'Mời Sen ra', 'KICK')
  await q
    .getByText(/mất quyền|mời ra/)
    .first()
    .waitFor()
  await shot(q, 'removed', 'Thu hồi màn hình của thành viên đã bị mời ra')
  const next = await page('a3')
  await enter(next, a.link, alias, phrase)
  await enter(p, a.link, alias, phrase)
  step('last-seat')
  const race = async (x) => {
    const [response] = await Promise.all([waitFor(x, 'JOIN'), button(x, 'Tham gia').click()])
    return response.status()
  }
  const results = await Promise.all([race(p), race(next)])
  record.race = results
  assert.deepEqual([...results].sort(), [200, 409])
  const [winner, loser] = results[0] === 200 ? [p, next] : [next, p]
  await loser
    .getByRole('alert')
    .filter({ hasText: /đủ chỗ/ })
    .waitFor()
  await shot(loser, 'full', 'Một trong hai người giành được chỗ cuối cùng')
  await button(winner, 'Sẵn sàng').waitFor()
  const rejoin = winner.url()
  await winner.reload()
  await send(winner, 'Sẵn sàng', 'READY')
  assert.equal(winner.url(), rejoin)
  for (const h of [first, second]) {
    await button(h, 'Bắt đầu trận').and(h.locator(':enabled')).waitFor()
    assert.equal(await h.locator('[data-mon-row]').count(), 1)
    assert((await h.locator('[data-mon-row]').textContent()).includes(alias))
  }
  await first.context().setOffline(true)
  await first.locator('[data-sync-state=reconnecting]').waitFor()
  await send(second, 'Bắt đầu trận', 'START')
  await first.context().setOffline(false)
  await first.locator('[data-sync-state=online]').waitFor()
  await send(first, 'Bắt đầu trận', 'START')
  await button(first, 'Tạm dừng').waitFor()
  await send(first, 'Tạm dừng', 'PAUSE')
  await second.locator('[data-room-state=IN_PROGRESS]').waitFor()
  await shot(first, 'room-a', 'Phòng thứ nhất dừng, chỉ có một học viên')
  await shot(second, 'room-b', 'Phòng thứ hai vẫn chạy với cùng biệt danh ở hồ sơ khác')
  const ids = []
  for (const h of [first, second]) {
    h.once('dialog', (d) => d.accept())
    const result = await send(h, 'Dừng trận', 'END')
    assert.equal(result.results.length, 1)
    ids.push(result.results[0].id)
    await send(h, 'Lưu trữ phòng', 'ARCHIVE')
  }
  assert.notEqual(...ids)
}
