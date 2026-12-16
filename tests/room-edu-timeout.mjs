import { chromium } from 'playwright'
import { snapshot, staff, digest } from './room-edu-dashboard.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
const baseURL = process.env.ROOM_ORIGIN || 'http://127.0.0.1:4173'
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/)
const folder = path.join(process.env.QA_DIR || 'artifacts/qa/defense-v2_2/E08', 'timeout-' + Date.now())
fs.mkdirSync(folder, { recursive: true })
const bank = JSON.parse(fs.readFileSync('.local/mln131/bank.json'))
const meta = {
  phase: 'E08',
  scenario: 'E08-timeout',
  status: 'RUNNING',
  start: new Date().toISOString(),
  command: 'node tests/room-edu-timeout.mjs',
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
let host, room
try {
  mark('start')
  host = await agent('host', 1440, 900)
  await staff(host)
  await host.getByLabel('Bản phát hành đã duyệt').selectOption(bank.version)
  await host.getByLabel('Tên phòng', { exact: true }).fill('An Bình hết giờ')
  const created = await sendButton(host, 'Mở phòng thi', 'CREATE')
  room = created.room
  meta.roomId = room.id
  const student = await agent('student', 320, 568)
  await student.goto('/classroom?code=' + room.code)
  await enter(student, 'Gió Tháng Mười')
  await sendButton(student, 'Sẵn sàng', 'READY')
  await host.getByRole('button', { name: 'Bắt đầu trận' }).and(host.locator(':enabled')).waitFor()
  const initial = await sendButton(host, 'Bắt đầu trận', 'START')
  meta.starts = initial.room.starts
  mark('no-submission')
  const stem = student.locator('.dv-question h2')
  await stem.waitFor({ timeout: 18000 })
  const before = await stem.textContent()
  await student.locator('.dv-question .urgent').waitFor({ timeout: 30000 })
  await shot(student, 'timeout-urgent', 'Còn 5 giây ở câu đầu, học viên không thao tác')
  await student.waitForFunction(
    (text) => {
      const h = document.querySelector('.dv-question h2')
      return h && h.textContent !== text
    },
    before,
    { timeout: 14000 },
  )
  await shot(student, 'timeout-next', 'Quá hạn tự chuyển sang câu Vừa trên màn 320 × 568')
  await host.locator('[data-mon-row="1"] button').first().click()
  await host
    .locator('.edu-detail[open]')
    .getByText(/Hết giờ 1/)
    .first()
    .waitFor()
  await shot(host, 'timeout-detail', 'Hết giờ 1, sai 0, bỏ qua 0 và chưa nộp')
  await click(host, 'Đóng chi tiết')
  const final = await host.evaluate(() => {
    const r = document.querySelector('[data-mon-row="1"]')
    return {
      submitted: Number(r.dataset.submitted),
      wrong: Number(r.querySelector('[data-title="Sai"]').textContent),
    }
  })
  assert.equal(final.submitted, 0)
  assert.equal(final.wrong, 0)
  await shot(host, 'timeout-roster', 'Cột Bỏ / Giờ trên bảng theo dõi')
  meta.result = final
  assert.equal(events.filter((e) => e.operation === 'ANSWER').length, 0)
  mark('end-early')
  host.once('dialog', (dialog) => dialog.accept())
  const closed = await sendButton(host, 'Dừng trận', 'END')
  const result = closed.results[0]
  meta.final = {
    expired: result.expired,
    wrong: result.wrong,
    skipped: result.skipped,
    unanswered: result.unanswered,
    unissued: result.unissued,
  }
  assert.deepEqual(meta.final, { expired: 1, wrong: 0, skipped: 0, unanswered: 1, unissued: 13 })
  await host.locator('.class-scroll tbody tr').first().waitFor()
  await host.emulateMedia({ media: 'print' })
  await shot(host, 'timeout-final', 'Bản kết quả sau hai câu phân biệt hết giờ và chưa trả lời khi dừng')
  assert.equal(meta.browserErrors.length, 0)
  meta.status = 'PASS'
} catch (e) {
  meta.status = 'FAIL'
  process.exitCode = 1
  meta.error = {
    name: e.name,
    line: e.stack?.split('\n').find((s) => s.includes('room-edu-timeout.mjs')),
  }
  console.log(meta.error)
  if (room && host?.url().endsWith(room.id)) {
    await shot(host, 'timeout-failure', 'Khi dừng kiểm thử').catch(() => {})
    const stop = host.getByRole('button', { name: /^(Dừng trận|Hủy phòng)$/ })
    if (await stop.count()) {
      host.once('dialog', (dialog) => dialog.accept())
      await stop.click()
      await host
        .locator('.class-report')
        .waitFor({ timeout: 6000 })
        .catch(() => {})
    }
  }
} finally {
  await browser.close()
  fs.writeFileSync(
    path.join(folder, 'http.ndjson'),
    events.map((e) => JSON.stringify(e)).join('\n') + '\n',
  )
  meta.end = new Date().toISOString()
  meta.exitCode = process.exitCode || 0
  meta.requests = events.length
  mark(meta.status)
}
