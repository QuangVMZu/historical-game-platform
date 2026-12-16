import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'

assert.equal(fs.readFileSync('.qa-lab', 'utf8').trim(), 'demo-hanh-trinh')
const dir = process.env.QA_DIR ?? '../../artifacts/qa/defense-v2/P03/cms-layout-' + Date.now()
fs.mkdirSync(dir, { recursive: true })
const hash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const baseURL = 'http://127.0.0.1:4173'
const { email, password } = JSON.parse(fs.readFileSync('.local/accounts.json')).find(
  (a) => a.role === 'editor',
)
const browser = await chromium.launch()
const result = {
  id: 'Q-04',
  start: new Date().toISOString(),
  baseURL,
  browser: browser.version(),
  web: hash('apps/web/dist/index.html'),
  css: hash('apps/web/src/DefenseEditor.css'),
  captures: [],
  errors: [],
  status: 'FAIL',
}
try {
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => result.errors.push(e.message))
  const press = (name) => page.getByRole('button', { name, exact: true }).click()
  await page.goto('/admin/defense')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Mật khẩu').fill(password)
  await press('Đăng nhập')
  await page.locator('.de-work:not([disabled])').waitFor()
  await press('Tạo bản sao để sửa')
  await press('Chơi đơn · Chiến dịch 1 · Đợt 1 · Dễ')
  await page.getByLabel('Ảnh minh họa có sẵn').selectOption('/rung.png')
  const field = page.getByLabel('Mô tả ảnh bằng tiếng Việt')
  for (const [width, height] of [
    [1440, 960],
    [375, 812],
  ]) {
    await page.setViewportSize({ width, height })
    await field.fill('Minh họa rừng xanh trong trò chơi')
    await field.scrollIntoViewIfNeeded()
    await page.evaluate(() => document.fonts.ready)
    const state = await field.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return {
        top: rect.top,
        bottom: rect.bottom,
        overflow: document.documentElement.scrollWidth - innerWidth,
        uncovered: [rect.top + 5, rect.bottom - 5].every((y) =>
          [rect.left + 5, rect.right - 5].every((x) => document.elementFromPoint(x, y) === el),
        ),
      }
    })
    const file = width + '.png'
    await page.screenshot({
      path: dir + '/' + file,
      maskColor: '#6a705e',
      mask: [
        page.locator(
          '.de-modal form .de-answer input[type=radio],.de-modal form label:has-text("Lời giải") textarea,.de-modal form label:has-text("Nguồn") textarea',
        ),
      ],
    })
    result.captures.push({ width, height, file, hash: hash(dir + '/' + file), ...state })
    assert.equal(state.overflow, 0)
    assert.equal(state.uncovered, true)
    assert.ok(state.bottom <= height && state.top >= 0)
  }
  assert.deepEqual(result.errors, [])
  result.status = 'PASS'
} finally {
  result.end = new Date().toISOString()
  fs.writeFileSync(dir + '/result.json', JSON.stringify(result, null, 2))
  console.log(dir, result.status)
  await browser.close()
}
