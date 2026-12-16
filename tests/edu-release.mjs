// Smoke on an isolated local preview. Only end the newly created test event.
import fs from 'node:fs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { digest } from './room-edu-dashboard.mjs'
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
const out = process.env.QA_DIR
const { items, version } = read('.local/mln131/bank.json')
assert.equal(fs.readFileSync('.qa-lab', 'utf8'), 'demo-ht-play22')
const previous = read(
  '../../artifacts/qa/defense-v2_2/E08/room-edu-45-2026-12-15T10-59-46-626Z-5e93d/run.json',
)
assert.equal(previous.projectId, 'demo-ht-play22')
const baseURL = 'http://127.0.0.1:8574'
const engine = await chromium.launch()
const log = {
  phase: 'E09',
  start: new Date(),
  browser: 'chromium ' + engine.version(),
  baseURL,
  build: digest(fs.readFileSync('apps/web/dist/index.html')),
  captures: [],
  responses: [],
  errors: [],
  status: 'FAIL',
}
async function open(role, width, height) {
  const p = await engine.newPage({ baseURL, viewport: { width, height } })
  p.setDefaultTimeout(24000)
  p.on('pageerror', (e) => log.errors.push([role, e.name]))
  p.on('response', (res) => {
    if (!res.url().endsWith('/rooms/defense')) return
    log.responses.push({
      role,
      op: res.request().postDataJSON().type,
      status: res.status(),
      at: new Date(),
      id: res.headers()['x-request-id'],
    })
  })
  return p
}
const button = (p, name) => p.getByRole('button', { name, exact: true })
async function send(p, name, type) {
  const res = p.waitForResponse(
    (r) => r.url().endsWith('/rooms/defense') && r.request().postDataJSON()?.type === type,
  )
  await button(p, name).click()
  const r = await res
  assert.equal(r.status(), 200, type)
  return (await r.json()).data
}
async function shot(p, state) {
  await p.evaluate(() => document.fonts.ready)
  const path = state + '.png'
  await p.screenshot({
    path: out + '/' + path,
    mask: [p.locator('input[type=password],input[type=email]')],
  })
  const route = new URL(p.url()).pathname
  const viewport = Object.values(p.viewportSize())
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  log.captures.push({ state, path, route, viewport, at: new Date(), overflow })
  assert.ok(overflow <= 1)
}
const host = await open('host', 1440, 900)
let room
try {
  await host.goto('/classroom?tab=create')
  const user = read('.local/accounts.json').find((a) => a.role === 'host')
  await host.locator('input[name=email]').fill(user.email)
  await host.locator('input[name=password]').fill(user.password)
  await host.locator('form button.cta').click()
  await host.locator('a[href="/classroom?tab=create"]').click()
  const interrupted =
    process.env.CLOSE_C2 && read('../../artifacts/qa/defense-v2_2/E09/room-C2/release-ui.json')
  if (interrupted?.status === 'FAIL' && interrupted.roomId) {
    await host.goto('/classroom/' + interrupted.roomId)
    await host.getByText('An Bình kiểm tra bàn giao', { exact: true }).first().waitFor()
    const end = button(host, 'Dừng trận')
    if (await end.isVisible()) {
      host.once('dialog', (d) => d.accept())
      await send(host, 'Dừng trận', 'END')
    }
    await host.goto('/classroom?tab=create')
  }
  const choose = host.getByLabel('Bản phát hành đã duyệt')
  await host.waitForFunction(
    (v) => [...document.querySelectorAll('select')].some((s) => s.value === v),
    version,
  )
  assert.equal(await choose.inputValue(), version)
  await host.getByLabel('Phạm vi thi').selectOption('all')
  assert.equal(await host.getByLabel('Số người chơi').inputValue(), '45')
  await host.getByLabel('Tên phòng', { exact: true }).fill('An Bình kiểm tra bàn giao')
  await shot(host, 'new-linked')
  const created = await send(host, 'Mở phòng thi', 'CREATE')
  room = created.room
  log.roomId = room.id
  assert.ok(room.linked && room.settings.capacity === 45 && room.version === version)
  assert.equal(room.versions.timing, '210-795')
  const link = await host.locator('.class-invite').getAttribute('href')
  assert.ok(link.endsWith('?code=' + room.code))
  const learner = await open('guest', 1366, 768)
  await learner.goto(link)
  await learner.getByLabel('Biệt danh', { exact: true }).fill('Mây An Bình')
  await send(learner, 'Tham gia', 'JOIN')
  await send(learner, 'Sẵn sàng', 'READY')
  const opened = await send(host, 'Bắt đầu trận', 'START')
  assert.equal(opened.room.ends - opened.room.starts, 795000)
  const first = items.find((i) => i.stt === 1)
  await learner.waitForFunction(
    (t) => document.querySelector('.dv-question h2')?.textContent === t,
    first.prompt,
  )
  assert.deepEqual(await learner.locator('.dv-question label span').allTextContents(), first.options)
  await shot(learner, 'an-binh')
  await learner.locator('.dv-choices label').nth(first.correctIndices[0]).click()
  const receipt = await send(learner, 'Xác nhận', 'ANSWER')
  assert.equal(receipt.play.feedback.points, 80)
  assert.equal(receipt.play.review, undefined)
  await host
    .locator('[data-mon-row]')
    .filter({ hasText: 'Mây An Bình' })
    .locator('td[data-title="Điểm tạm tính"]')
    .filter({ hasText: /^80$/ })
    .waitFor()
  await send(host, 'Tạm dừng', 'PAUSE')
  await host
    .locator('[data-mon-row]')
    .locator('td[data-title="Điểm tạm tính"]')
    .filter({ hasText: /^80$/ })
    .waitFor()
  await shot(host, 'pause')
  await send(host, 'Tiếp tục', 'RESUME')
  assert.ok(host.url().endsWith('/classroom/' + room.id))
  host.once('dialog', (d) => d.accept())
  const closed = await send(host, 'Dừng trận', 'END')
  assert.equal(closed.results.length, 1)
  await learner.getByText('Xem lại câu hỏi', { exact: true }).waitFor()
  await shot(learner, 'permitted')
  await host.goto('/classroom/' + previous.roomId)
  await host.getByText(/Tổng HP của các chương đã tham gia/).waitFor()
  const rows = host.locator('table').filter({ hasText: 'Tổng HP của các chương' }).locator('tbody tr')
  assert.equal(await rows.count(), 45)
  log.rows = 45
  await shot(host, 'verified-results')
  await host.reload()
  await rows.nth(44).waitFor({ state: 'attached' })
  assert.deepEqual(log.errors, [])
  assert.ok(log.responses.every((r) => r.status === 200))
  log.status = 'PASS'
} catch (e) {
  await shot(host, 'interrupted').catch(() => {})
  console.error(e.name, e.message.split('\n')[0].slice(0, 110), log.responses.at(-1))
  process.exitCode = 1
} finally {
  await engine.close()
  log.end = new Date()
  fs.writeFileSync(out + '/release-ui.json', JSON.stringify(log, null, 2))
  console.log(log.status, log.captures.length, log.responses.length)
}
