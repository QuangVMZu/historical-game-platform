import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { staff, digest, snapshot } from './room-edu-dashboard.mjs'
import fs from 'node:fs'
import path from 'node:path'
const dir = path.resolve(process.argv[2]),
  meta = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'))
const id = meta.roomId ?? meta.id
assert.match(id, /^[a-zA-Z0-9]{20}$/)
const baseURL = process.env.ROOM_ORIGIN ?? 'http://127.0.0.1:4173'
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/)
const browser = await chromium.launch()
const result = {
  id,
  at: new Date().toISOString(),
  origin: baseURL,
  engine: browser.version(),
  files: {},
  status: 'RUNNING',
}
try {
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(13000)
  await staff(page, 'host', '/classroom/' + id)
  const rows = page.locator('.class-scroll tbody tr')
  await rows.first().waitFor()
  const count = await rows.count()
  assert.equal(count, meta.students ?? meta.final.length)
  const label = page.locator('.class-report-id')
  result.header = await label.innerText()
  assert.ok(result.header.includes(id))
  const cells = () =>
    page
      .locator('.class-scroll tbody tr:visible')
      .evaluateAll((items) => items.map((r) => Array.from(r.cells, (c) => c.innerText)))
  const live = await cells()
  assert.equal(live.length, count)
  assert.ok(live.every((r) => r.length === 19))
  if (meta.final) assert.deepEqual(live, meta.final)
  const filter = page.getByRole('searchbox')
  await filter.fill(live[0][1])
  assert.equal((await cells()).length, 1)
  for (const format of ['csv', 'xlsx']) {
    const pending = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Tải ' + format.toUpperCase(), exact: true }).click()
    const file = await pending
    const target = path.join(dir, 'browser.' + format)
    await file.saveAs(target)
    result.files[format] = digest(fs.readFileSync(target))
  }
  await page.emulateMedia({ media: 'print' })
  const printed = await cells()
  assert.deepEqual(printed, live)
  await page.evaluate(() => document.fonts.ready)
  await snapshot(page, dir, 'print-' + count, 'Toàn bộ bảng sau khi lọc còn một tên trên màn hình')
  const pdf = await page.pdf({
    path: path.join(dir, 'browser.pdf'),
    format: 'A4',
    landscape: true,
    printBackground: true,
    preferCSSPageSize: true,
  })
  result.files.pdf = digest(pdf)
  result.rows = printed
  if (count === 3) {
    await page.emulateMedia({ media: 'screen' })
    await page.goto('/classroom?tab=results')
    const history = page.locator('a[href="/classroom/' + id + '"]')
    await history.waitFor({ state: 'visible' })
    await history.scrollIntoViewIfNeeded()
    await snapshot(page, dir, 'history-3', 'Chủ phòng mở lại danh sách kết quả từ lịch sử')
    await history.click()
    await rows.first().waitFor()
    assert.deepEqual(await cells(), live)
    result.historyVerified = true
  }
  result.status = 'PASS'
} catch (e) {
  result.status = 'FAIL'
  result.error = e.name
  throw e
} finally {
  fs.writeFileSync(path.join(dir, 'print.json'), JSON.stringify(result, null, 2))
  await browser.close()
}
