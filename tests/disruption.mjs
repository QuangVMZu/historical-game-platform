import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const dir = process.env.QA_DIR || '.local/disruption'
const browser = await chromium.launch()
const ctx = await browser.newContext({
  baseURL: 'http://127.0.0.1:4173',
  viewport: { width: 1440, height: 900 },
})
const first = await ctx.newPage()
const second = await ctx.newPage()
const btn = (p, name) => p.getByRole('button', { name, exact: typeof name === 'string' })
const meta = {
  run: process.env.RUN || 'offline',
  requirements: ['FR-06', 'FR-13', 'NFR-07', 'NFR-09', 'ART-013'],
}
const result = { responses: [], errors: [], expected: 'Conflict and intentionally interrupted response' }
const shot = async (p, name) => {
  const path = 'screenshots/desktop/' + name + '.png'
  await p.screenshot({ path: dir + '/' + path, fullPage: true })
  meta[path] = {
    testCaseId: 'NET-09',
    scenario: name,
    browserDeviceViewport: 'Chromium ' + browser.version() + ' 1440x900',
  }
}
for (const p of [first, second]) {
  p.setDefaultTimeout(13000)
  p.on('pageerror', (error) => result.errors.push(error.message))
  p.on('response', (r) => {
    if (r.url().endsWith('/events')) result.responses.push(r.status())
  })
}
const money = async (p, n) =>
  p.waitForFunction(
    (v) => document.querySelector('[data-metric="Hậu cần"]')?.textContent === String(v),
    n,
  )
const reload = async (p, n) => {
  const start = performance.now()
  await btn(p, 'Tải lại phiên').click()
  await p.locator('canvas').waitFor()
  await money(p, n)
  return performance.now() - start
}
try {
  await first.goto('/guest?next=/campaigns')
  await btn(first, 'Vào với vai trò khách').click()
  await first.locator('.catalogue').waitFor()
  await first.getByLabel('Chế độ').selectOption('practice')
  await btn(first, /Giữ mạch Trường Sơn/).click()
  await first.getByLabel('Thời lượng').selectOption('short')
  await btn(first, 'Vào chương').click()
  await first.locator('canvas').waitFor()
  await second.route(
    /\/api\/v1\/sessions\/[a-zA-Z0-9]{20}$/,
    (route) => route.abort('connectionrefused'),
    { times: 1 },
  )
  await second.goto(first.url())
  await btn(second, 'Thử lại').waitFor()
  assert.equal(await second.locator('canvas').count(), 0)
  await shot(second, 'unavailable')
  await btn(second, 'Thử lại').click()
  await second.locator('canvas').waitFor()
  for (const p of [first, second]) await btn(p, /Ô 2 /).click()
  // Two tabs, same owner and revision. Force an actual conflict.
  await Promise.all(
    [first, second].map(async (p) => {
      const pending = p.waitForResponse((r) => r.url().endsWith('/events'))
      await btn(p, /Khôi phục · 60/).click()
      await pending
    }),
  )
  assert.deepEqual(result.responses.sort(), [200, 409])
  const stale = await Promise.any(
    [first, second].map(async (p) => {
      await btn(p, 'Tải lại phiên').waitFor()
      return p
    }),
  )
  await btn(stale, 'Tải lại phiên').waitFor()
  await shot(stale, 'conflict')
  result.conflictMs = await reload(stale, 60)
  await btn(stale, /Ô 2 /).click()
  await stale.route(
    '**/events',
    async (r) => {
      const response = await r.fetch()
      result.accepted = response.status()
      await r.abort('connectionreset')
    },
    { times: 1 },
  )
  await btn(stale, 'Nâng cấp · 25').click()
  await btn(stale, 'Tải lại phiên').waitFor()
  assert.equal(result.accepted, 200)
  await shot(stale, 'lost-response')
  result.restoredMs = await reload(stale, 35)
  await shot(stale, 'restored')
  await btn(stale, 'Bắt đầu chặng 1').click()
  const other = stale === first ? second : first
  await other.bringToFront()
  await stale.locator('.lesson').waitFor()
  await stale.bringToFront()
  const prompt = await stale.locator('.lesson h1').innerText()
  await stale.reload()
  assert.equal(await stale.locator('.lesson h1').innerText(), prompt)
  await shot(stale, 'background')
  assert.deepEqual(result.errors, [])
  console.log('PASS', result)
} catch (e) {
  await shot(first, 'failure-first')
  await shot(second, 'failure-second')
  throw e
} finally {
  await browser.close()
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
  fs.writeFileSync(dir + '/disruption.json', JSON.stringify(result, null, 2))
}
