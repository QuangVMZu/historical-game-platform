import { chromium } from 'playwright'
import { snapshot, staff, digest } from './room-edu-dashboard.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
const baseURL = process.env.ROOM_ORIGIN || 'http://127.0.0.1:4173'
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/)
const folder = path.join(process.env.QA_DIR || 'artifacts/qa/defense-v2_2/E08', 'class-ui-' + Date.now())
fs.mkdirSync(folder, { recursive: true })
const bank = JSON.parse(fs.readFileSync('.local/mln131/bank.json'))
const labels = ['Mây Đầu Hạ', 'Hồng Ánh An Bình 02', 'Ánh Dương', 'Màn chiếu']
const meta = {
  phase: 'E08',
  scenario: 'E08-J2',
  status: 'RUNNING',
  start: new Date().toISOString(),
  command: 'node tests/room-edu-ui.mjs',
  baseURL,
  build: digest(fs.readFileSync('apps/web/dist/index.html')),
  browser: '',
  clients: [],
  samples: [],
  warnings: [],
  browserErrors: [],
  timing: '1×',
  physical: 0,
}
const mark = (step) => {
  meta.step = step
  fs.writeFileSync(path.join(folder, 'run.json'), JSON.stringify(meta, null, 2))
  console.log(new Date().toISOString(), step)
}
const events = []
const browser = await chromium.launch()
meta.browser = browser.version()
const click = (p, name) => p.getByRole('button', { name, exact: true }).click({ timeout: 9000 })
async function agent(actor, width, height) {
  const opts = { baseURL, viewport: { width, height }, hasTouch: width < 800 }
  const p = await browser.newPage(opts)
  p.setDefaultTimeout(12000)
  meta.clients.push({ actor, width, height })
  p.on('pageerror', (e) => meta.browserErrors.push({ actor, error: e.name }))
  p.on('console', (m) => {
    if (m.type() === 'error')
      meta.warnings.push({
        actor,
        kind: m.type(),
        http: m.text().match(/\b[45]\d\d\b/)?.[0] || 'transport',
      })
  })
  p.on('response', (r) => {
    if (!r.url().endsWith('/rooms/defense')) return
    const request = r.request(),
      cmd = request.postDataJSON()
    events.push({
      actor,
      at: new Date().toISOString(),
      sentAt: request.timing().startTime,
      operation: cmd.type,
      fields: Object.keys(cmd),
      id: r.headers()['x-request-id'],
      status: r.status(),
      waitMs: request.timing().responseStart,
    })
  })
  return p
}
const shot = (p, name, description) => snapshot(p, folder, name, description)
const receive = (p, op) =>
  p.waitForResponse((r) => r.url().endsWith('/rooms/defense') && r.request().postDataJSON()?.type === op)
async function sendButton(p, name, op, status = 200) {
  const promise = receive(p, op)
  await click(p, name)
  const r = await promise
  assert.equal(r.status(), status)
  return (await r.json()).data
}
async function enter(p, nickname, expected = 200) {
  await p.getByLabel('Biệt danh', { exact: true }).fill(nickname)
  return sendButton(p, 'Tham gia', 'JOIN', expected)
}
async function answer(p, item, correct = true) {
  await p.waitForFunction(
    (t) => document.querySelector('.dv-question h2')?.textContent === t,
    item.prompt,
    { timeout: 65000 },
  )
  const opts = p.locator('.dv-choices label')
  assert.equal(await opts.count(), 4)
  assert.ok((await opts.locator('span').allTextContents()).every((o, i) => o === item.options[i]))
  const multi = item.correctIndices.length > 1
  if (multi) assert.equal(await p.getByRole('checkbox').count(), 4)
  const selection = correct
    ? [...item.correctIndices].reverse()
    : [item.options.findIndex((_, i) => !item.correctIndices.includes(i))]
  for (const id of selection) await opts.nth(id).click()
  const v = await sendButton(p, 'Xác nhận', 'ANSWER')
  assert.equal(v.play.feedback.correct, correct)
  assert.equal(v.play.feedback.points, correct ? [80, 120, 200][item.tier] : 0)
  assert.equal(v.play.review, undefined)
  await p.locator('.dv-answer').waitFor()
  assert.equal(await p.locator('[data-key=true]').count(), 0)
  return v
}
async function purchase(p, kind, site) {
  await p.locator('[data-kind="' + kind + '"]').click()
  await click(p, 'Danh sách vị trí')
  await p
    .locator('.df-pads')
    .getByText('Vị trí ' + (site + 1) + ' · Trống', { exact: true })
    .click()
  const order = receive(p, 'BUY')
  await p.locator('.df-buy').click()
  assert.equal((await order).status(), 200)
  await p.locator('.df-detail').getByText(/Cấp 1/).waitFor()
}
const plan = [
  [
    ['ARMOR', 3],
    ['REGULAR', 6],
    ['MILITIA', 2],
  ],
  [
    ['ARMOR', 5],
    ['GUERRILLA', 7],
  ],
  [
    ['REGULAR', 0],
    ['AIR_GUARD', 4],
  ],
  [
    ['AIR_GUARD', 1],
    ['BREAKER', 9],
  ],
  [['ARMOR', 8]],
]
const stage = (p, name) => p.locator('.df-stage[data-phase="' + name + '"]').waitFor({ timeout: 76000 })
const latency = []
let h
try {
  mark('login')
  h = await agent('host', 1440, 900)
  await staff(h)
  await h.getByLabel('Bản phát hành đã duyệt').selectOption(bank.version)
  await h.getByLabel('Tên phòng', { exact: true }).fill('Chương I An Bình')
  await h.getByLabel('Số người chơi').fill('45')
  await shot(h, 'host-create', 'Tạo phòng một chương, 45 chỗ')
  const v = await sendButton(h, 'Mở phòng thi', 'CREATE')
  const { id, code } = v.room
  meta.roomId = id
  assert.equal(v.room.settings.capacity, 45)
  assert.equal(v.room.version, bank.version)
  assert.equal(v.room.versions.timing, '210-795')
  const link = await h.locator('.class-invite').getAttribute('href')
  assert.ok(link.endsWith('?code=' + code))
  mark('invite')
  await shot(h, 'host-invite', 'Lời mời chỉ trên máy hiện tại')
  const [user, tablet, mobile, screen] = await Promise.all([
    agent('player1', 1366, 768),
    agent('player2', 768, 1024),
    agent('player3', 390, 844),
    agent('projector', 1920, 1080),
  ])
  await Promise.all(
    [user, tablet, mobile, screen].map((p, i) => p.goto(link + (i === 3 ? '&watch=1' : ''))),
  )
  await user.getByLabel('Biệt danh', { exact: true }).waitFor()
  assert.equal(await user.getByLabel('Mã phòng').inputValue(), code)
  await shot(user, 'guest-entry', 'Biệt danh và mã mời')
  await enter(user, labels[0])
  await enter(tablet, 'Mây  Đầu Hạ', 409)
  await tablet.getByRole('alert').waitFor()
  await shot(tablet, 'duplicate', 'Từ chối trùng biệt danh sau khi chuẩn hóa khoảng trắng')
  await enter(tablet, labels[1])
  await enter(mobile, labels[2])
  await enter(screen, labels[3])
  await h.locator('[data-mon-row]').nth(3).waitFor()
  for (const p of [user, tablet, mobile]) await sendButton(p, 'Sẵn sàng', 'READY')
  await h.getByRole('button', { name: 'Bắt đầu trận' }).and(h.locator(':enabled')).waitFor()
  await shot(h, 'ready', 'Ba học viên sẵn sàng và một máy chiếu')
  await shot(mobile, 'phone-ready', 'Trạng thái sẵn sàng dọc')
  const opened = await sendButton(h, 'Bắt đầu trận', 'START')
  assert.equal(opened.room.ends - opened.room.starts, 795000)
  meta.starts = opened.room.starts
  mark('started')
  await stage(user, 'PREVIEW')
  await click(screen, 'Chế độ máy chiếu')
  await h.reload()
  await h.locator('[data-monitor]').waitFor()
  await sendButton(h, 'Tạm dừng', 'PAUSE')
  await user
    .getByText(/Chủ phòng đã tạm dừng/)
    .first()
    .waitFor()
  await shot(h, 'paused', 'Chủ phòng đồng bộ sau khi tải lại, tạm dừng cả lớp')
  const resumed = await sendButton(h, 'Tiếp tục', 'RESUME')
  meta.pause = resumed.room.frozen
  assert.ok(meta.pause > 0)
  for (let w = 0; w < 5; w++) {
    for (let tier = 0; tier < 3; tier++) {
      const item = bank.items.find((q) => q.campaign === 0 && q.wave === w && q.tier === tier)
      mark('question-' + (w + 1) + '-' + (tier + 1))
      const start = Date.now()
      const result = await answer(user, item)
      const grade = events.findLast((x) => x.actor === 'player1' && x.operation === 'ANSWER')
      await h.locator('[data-mon-row="1"][data-submitted="' + (w * 3 + tier + 1) + '"]').waitFor()
      latency.push(Date.now() - grade.sentAt)
      meta.samples.push({
        stt: item.stt,
        wave: w + 1,
        tier: tier + 1,
        questionStart: start,
        revision: result.play.revision,
        provisional: result.mine?.provisional,
      })
      if (!w && !tier) {
        await answer(tablet, item, false)
        await answer(mobile, item)
        await screen
          .getByText(/3\/3 đã nộp/)
          .first()
          .waitFor()
        assert.equal(await screen.locator('.dv-answer,[data-monitor]').count(), 0)
        await shot(screen, 'projector', 'Màn chiếu 1920 × 1080, chỉ hiển thị số nộp')
        await tablet.context().setOffline(true)
        await wait(1500)
        await tablet.context().setOffline(false)
        await tablet.reload()
        await tablet.locator('.dv-answer[data-ok="false"]').waitFor()
        await shot(tablet, 'rejoined', 'Tải lại sau mất kết nối, bài đã nộp giữ nguyên')
        await shot(h, 'live', 'Tiến độ và kết quả riêng tư từng học viên')
      }
      if (!w && tier === 1) {
        await tablet.waitForFunction(
          (t) => document.querySelector('.dv-question h2')?.textContent === t,
          item.prompt,
        )
        await click(tablet, 'Bỏ qua')
        await sendButton(tablet, 'Xác nhận bỏ qua', 'ANSWER')
        await shot(mobile, 'phone-open', 'Câu hỏi chưa trả lời trên điện thoại')
      }
      if (!w && tier === 2) {
        await mobile.locator('.dv-question .urgent').waitFor({ timeout: 30000 })
        await shot(mobile, 'expiring', 'Đồng hồ gần hết giờ')
      }
    }
    mark('prepare-' + (w + 1))
    await stage(user, 'PREPARE')
    if (!w) {
      await stage(mobile, 'PREPARE')
      await click(mobile, 'Rời bản đồ')
      mobile.once('dialog', (d) => d.accept())
      await sendButton(mobile, 'Bỏ cuộc', 'ABANDON')
      await mobile
        .getByText(/Bạn có thể theo dõi/)
        .first()
        .waitFor()
      await shot(mobile, 'abandoned', 'Dừng sớm và xem tiếp')
    }
    for (const [kind, site] of plan[w]) await purchase(user, kind, site)
    await stage(user, 'ACTIVE')
    mark('active-' + (w + 1))
    await wait(4000)
    if (w === 0 || w === 4) await shot(user, 'map-' + (w + 1), 'Phòng thủ trong lớp ở đợt ' + (w + 1))
    await stage(user, 'SETTLE')
  }

  mark('results')
  await h.locator('.class-report').waitFor({ timeout: 28000 })
  await user.locator('.class-review').waitFor()
  const rows = h.locator('.class-scroll tbody tr')
  assert.equal(await rows.count(), 3)
  const own = user.locator('.class-scroll tbody tr[data-own=true]')
  assert.equal(await own.count(), 1)
  assert.equal(await own.locator('td').first().innerText(), '1')
  assert.equal(await user.locator('.class-review details').count(), 15)
  const final = await h.evaluate(() =>
    Array.from(document.querySelectorAll('.class-scroll tbody tr'), (r) =>
      Array.from(r.cells, (c) => c.textContent),
    ),
  )
  meta.final = final
  assert.equal(
    Number(final[0][3]),
    3 * (Number(final[0][4]) + Number(final[0][5])) + 10 * Number(final[0][6]),
  )
  assert.equal(Number(final[0][8]), 15)
  assert.ok(final.some((r) => r[0] === '—' && r[2] === 'Thất bại'))
  assert.ok(final.some((r) => r[0] === '—' && r[2] === 'Đã dừng'))
  await shot(h, 'host-final', 'Xếp hạng chỉ trong phòng')
  await shot(user, 'player-final', 'Hạng của tôi và danh sách đồng đội')
  await shot(screen, 'screen-final', 'Kết quả trên màn chiếu')
  const filter = h.getByRole('searchbox')
  await filter.fill(labels[1])
  assert.equal(await h.locator('tr[data-match=true]').count(), 1)
  await h.emulateMedia({ media: 'print' })
  assert.equal(await h.locator('.class-scroll tbody tr:visible').count(), 3)
  await shot(h, 'print', 'Biểu mẫu in bỏ lọc')
  await h.emulateMedia({ media: 'screen' })
  await filter.fill('')
  for (const format of ['csv', 'xlsx']) {
    const promise = h.waitForEvent('download')
    await click(h, 'Tải ' + format.toUpperCase())
    const file = await promise
    await file.saveAs(path.join(folder, 'room.' + format))
  }
  await h.goto('/classroom?tab=results')
  await h.locator('a[href="/classroom/' + id + '"]').click()
  await h.locator('.class-report').waitFor()
  const restored = await h.evaluate(() =>
    Array.from(document.querySelectorAll('.class-scroll tbody tr'), (r) =>
      Array.from(r.cells, (c) => c.textContent),
    ),
  )
  assert.deepEqual(final, restored)
  await h.reload()
  await h.locator('.class-report').waitFor()
  assert.equal(meta.browserErrors.length, 0)
  assert.ok(!events.some((e) => e.status >= 500))
  const sorted = latency.sort((a, b) => a - b)
  meta.monitor = {
    n: sorted.length,
    latencyMs: sorted,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    description:
      'Từ lúc gửi lựa chọn đến khi hàng của người chơi được cập nhật ở trình duyệt chủ phòng.',
  }
  meta.status = 'PASS'
  mark('complete')
} catch (e) {
  meta.status = 'FAIL'
  process.exitCode = 1
  meta.error = {
    name: e.name,
    stack: e.stack
      ?.split('\n')
      .filter((x) => x.includes('room-edu-ui.mjs'))
      .slice(-5),
  }
  if (h && h.url().includes('/classroom'))
    await shot(h, 'host-end', 'Màn hình chủ phòng khi kiểm thử dừng').catch(() => {})
  console.log('Failure at', meta.step, meta.error)
} finally {
  await browser.close()
  fs.writeFileSync(
    path.join(folder, 'http.ndjson'),
    events.map((e) => JSON.stringify(e)).join('\n') + '\n',
  )
  meta.end = new Date().toISOString()
  meta.exitCode = process.exitCode || 0
  meta.requests = events.length
  mark(meta.step)
}
