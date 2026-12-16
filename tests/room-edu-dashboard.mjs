import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'

export const digest = (b) => createHash('sha256').update(b).digest('hex')
export async function staff(page, role = 'host', route = '/classroom') {
  const account = JSON.parse(fs.readFileSync('.local/accounts.json', 'utf8')).find(
    (a) => a.role === role,
  )
  assert.ok(account)
  await page.goto('/login?next=' + encodeURIComponent(route))
  await page.getByLabel('Email').fill(account.email)
  await page.getByLabel('Mật khẩu').fill(account.password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.waitForURL((url) => url.pathname === route.split('?')[0])
}

export async function snapshot(page, dir, id, description) {
  const base = path.join(dir, 'screenshots')
  fs.mkdirSync(base, { recursive: true })
  const filename = id + '.png'
  const route = new URL(page.url()).pathname
  assert.ok(route.startsWith('/classroom') || route === '/staff')
  assert.equal(
    await page
      .locator('input[type=password]:visible')
      .evaluateAll((els) => els.filter((e) => e.value).length),
    0,
  )
  const size = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    dpr: devicePixelRatio,
    contentWidth: document.documentElement.scrollWidth,
  }))
  const bytes = await page.screenshot({ path: path.join(base, filename), timeout: 9000 })
  const engine = page.context().browser()
  const entry = {
    id,
    at: new Date().toISOString(),
    description,
    route,
    ...size,
    browser: engine.browserType().name() + ' ' + engine.version(),
    path: 'screenshots/' + filename,
    sha256: digest(bytes),
    status: 'CAPTURED',
    build: digest(fs.readFileSync('apps/web/dist/index.html')),
  }
  fs.appendFileSync(path.join(dir, 'class-ui.ndjson'), JSON.stringify(entry) + '\n')
  assert.ok(size.contentWidth <= size.width + 1, 'page overflow: ' + id)
  return entry
}
export async function onState({ room, phase, dir }) {
  const browser = await chromium.launch()
  const n = room.settings.capacity,
    start = Date.now(),
    baseURL = process.env.ROOM_ORIGIN || 'http://127.0.0.1:4173'
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/)
  const p = await browser.newPage({
    viewport: { width: phase === 'live' ? 1912 : 1440, height: phase === 'live' ? 901 : 900 },
    baseURL,
  })
  p.setDefaultTimeout(9000)
  const issues = []
  p.on('pageerror', (e) => issues.push(e.name))
  try {
    await staff(p, 'host', '/classroom/' + room.id)
    const terminal = phase === 'finished'
    const cells = p.locator(terminal ? '.class-scroll tbody tr' : '[data-mon-row]')
    await cells.nth(n - 1).waitFor({ state: 'attached' })
    if (phase === 'live')
      await p
        .locator('[data-submitted]:not([data-submitted="0"])')
        .first()
        .waitFor({ state: 'attached' })
    const label = 'host-' + n + '-' + phase
    await snapshot(p, dir, label, 'Theo dõi ' + n + ' người · ' + phase)
    if (phase === 'live') {
      await p
        .getByRole('button', { name: /^Xem chi tiết/ })
        .first()
        .click()
      await p.locator('.edu-detail[open]').waitFor()
      await snapshot(p, dir, label + '-detail', 'Chi tiết tiến độ theo từng đợt')
      await p.getByRole('button', { name: 'Đóng chi tiết' }).click()
      await p.setViewportSize({ width: 390, height: 844 })
      await snapshot(p, dir, label + '-mobile', 'Theo dõi trên màn hình hẹp')
    }
    if (terminal) assert.equal(await cells.count(), n)
    assert.equal(issues.length, 0)
  } finally {
    fs.appendFileSync(
      path.join(dir, 'class-hooks.ndjson'),
      JSON.stringify({ phase, n, start, elapsed: Date.now() - start, errors: issues }) + '\n',
    )
    await browser.close()
  }
}
