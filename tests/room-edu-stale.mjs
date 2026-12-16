import { chromium } from 'playwright'
import { snapshot, staff, digest } from './room-edu-dashboard.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
const baseURL = process.env.ROOM_ORIGIN || 'http://127.0.0.1:4173'
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/)
const folder = path.join(process.env.QA_DIR || 'artifacts/qa/defense-v2_2/E08', 'stale-' + Date.now())
fs.mkdirSync(folder, { recursive: true })
const bank = JSON.parse(fs.readFileSync('.local/mln131/bank.json'))
const meta = {
  phase: 'E08',
  scenario: 'E08-stale',
  status: 'RUNNING',
  start: new Date().toISOString(),
  command: 'node tests/room-edu-stale.mjs',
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
let host, room
try {
  host = await agent('host', 1440, 900)
  await staff(host)
  await host.getByLabel('Bản phát hành đã duyệt').selectOption(bank.version)
  await host.getByLabel('Tên phòng', { exact: true }).fill('Theo dõi An Bình')
  await host.getByLabel('Phạm vi thi').selectOption('all')
  await shot(host, 'host-create-linked', 'Phạm vi 45 câu và 45 chỗ trước khi mở phòng')
  const created = await sendButton(host, 'Mở phòng thi', 'CREATE')
  room = created.room
  meta.roomId = room.id
  assert.ok(room.linked)
  assert.equal(room.settings.capacity, 45)
  const clean = host.locator('[data-monitor][data-stale="false"]')
  await clean.waitFor()
  await shot(host, 'host-empty', 'Sảnh phòng liên kết rỗng, không cho bắt đầu')
  mark('disconnect')
  await host.context().setOffline(true)
  await wait(5400)
  await host.locator('[data-monitor][data-stale="true"]').waitFor()
  await shot(host, 'host-stale', 'Thông báo theo dõi chậm khi ngắt mạng ở trình duyệt')
  mark('reconnect')
  await host.context().setOffline(false)
  await click(host, 'Đồng bộ lại')
  await clean.waitFor()
  await shot(host, 'host-recovered', 'Đã khôi phục sau Đồng bộ lại')
  host.once('dialog', (dialog) => dialog.accept())
  const closed = await sendButton(host, 'Hủy phòng', 'CANCEL')
  assert.equal(closed.room.state, 'CANCELLED')
  await host.getByText(/Phòng đã hủy trước khi tính điểm/).waitFor()
  await shot(host, 'host-cancelled', 'Hủy trước khi tính điểm, không có bảng xếp hạng')
  assert.equal(await host.locator('.class-report').count(), 0)
  assert.equal(meta.browserErrors.length, 0)
  meta.status = 'PASS'
} catch (e) {
  meta.status = 'FAIL'
  process.exitCode = 1
  meta.error = { name: e.name, line: e.stack?.split('\n').find((s) => s.includes('room-edu-stale.mjs')) }
  console.log(meta.error)
  if (room && host?.url().endsWith(room.id)) {
    await host.context().setOffline(false)
    await shot(host, 'stale-failure', 'Khi dừng kiểm thử').catch(() => {})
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
