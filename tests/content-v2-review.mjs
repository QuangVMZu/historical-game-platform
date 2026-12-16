import { chromium } from 'playwright'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
assert.ok(fs.existsSync('.qa-lab'), 'Chỉ chạy trong bản sao lab.')
const dev = process.env.CMS_DEV === '1'
const root = dev ? 'http://127.0.0.1:5173' : 'http://127.0.0.1:4173'
const hash = (path) => createHash('sha256').update(fs.readFileSync(path)).digest('hex')
const build = dev ? hash('apps/web/src/DefenseQuestion.css') : hash('apps/web/dist/index.html')
const dir = process.env.QA_DIR ?? '../../artifacts/qa/defense-v2/P03/cms-review-' + Date.now()
console.log(dir)
fs.mkdirSync(dir, { recursive: true })
const browser = await chromium.launch()
const evidence = {
  root,
  started: new Date(),
  build,
  server: hash('apps/functions/lib/index.js'),
  captures: [],
  errors: [],
}
const btn = (p, name) => p.getByRole('button', { name, exact: true })
const newPage = async (width = 1440, height = 960) => {
  const p = await browser.newPage({ baseURL: root, viewport: { width, height }, deviceScaleFactor: 1 })
  p.setDefaultTimeout(18000)
  p.on('pageerror', (e) => evidence.errors.push(e.message))
  p.on('dialog', (d) => d.accept())
  return p
}
const shot = async (p, id, expected, selector) => {
  const target = p.locator(selector).first()
  await target.waitFor()
  await p.evaluate(() => document.fonts.ready)
  await target.scrollIntoViewIfNeeded()
  const report = await target.evaluate((el) => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    rect: el.getBoundingClientRect().toJSON(),
    color: getComputedStyle(el).color,
    size: getComputedStyle(el).fontSize,
  }))
  const path = id + '.png'
  await p.screenshot({
    path: dir + '/' + path,
    maskColor: '#665e42',
    mask: [p.locator('input[type=password],input[type=email]')],
  })
  evidence.captures.push({
    id,
    expected,
    path,
    build,
    at: new Date(),
    test: id.startsWith('CMS') ? 'J07' : 'J06',
    visual: id.startsWith('CMS') ? 'VIS-07' : 'VIS-04',
    fixture: 'defense-demo-1',
    state: 'CAPTURED',
    reviewer: 'pending',
    browser: 'Chromium ' + browser.version(),
    viewport: p.viewportSize(),
    dpr: 1,
    route: new URL(p.url()).pathname.replace(/\/play\/.*/, '/play/:id'),
    sha256: hash(dir + '/' + path),
    observed: report,
  })
  assert.equal(report.overflow, 0, id)
  return report
}
try {
  const staff = await newPage()
  const admin = JSON.parse(fs.readFileSync('.local/accounts.json')).find((u) => u.role === 'editor')
  await staff.goto('/admin/defense')
  await staff.getByLabel('Email').fill(admin.email)
  await staff.getByLabel('Mật khẩu').fill(admin.password)
  await btn(staff, 'Đăng nhập').click()
  await btn(staff, 'Tạo lưới trống').click()
  await shot(staff, 'CMS-empty', 'Lưới trống báo các câu còn thiếu', '[data-empty=true]')
  const box = staff.locator('input[type=file]')
  await box.setInputFiles({ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('bad') })
  await shot(staff, 'CMS-invalid', 'Nêu rõ lỗi tiêu đề', '[role=alert]')
  const items = JSON.parse(fs.readFileSync('content/defense/demo.json'))
  const sources = JSON.parse(fs.readFileSync('content/defense/sources.json'))
  for (const i of items) i.source = sources.find((s) => s.sourceId === i.source).url
  await box.setInputFiles({
    name: 'x.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(items)),
  })
  await shot(
    staff,
    'CMS-valid',
    'Dữ liệu hợp lệ, yêu cầu xác nhận thay lưới',
    'button:has-text("Áp dụng tệp")',
  )
  await btn(staff, 'Áp dụng tệp').click()
  await staff.getByText('15/15 ô', { exact: true }).waitFor()
  await staff.setViewportSize({ width: 375, height: 812 })
  await shot(staff, 'CMS-mobile', 'Lưới xếp dọc ở 375 px', '.de-grid button')
  await staff.setViewportSize({ width: 1440, height: 960 })
  await staff.context().setOffline(true)
  await btn(staff, 'Tải lại').click()
  await shot(staff, 'CMS-offline', 'Thông báo mất kết nối', '[role=alert]')
  await staff.context().setOffline(false)
  await btn(staff, 'Tải lại').click()
  await staff.locator('.de-work:not([disabled])').waitFor()
  assert.equal(await staff.locator('[role=alert]').count(), 0)
  const player = await newPage(1366, 768)
  await player.goto('/defense')
  await btn(player, 'Vào với vai trò khách').click()
  await btn(player, 'Bắt đầu chiến dịch').first().click()
  await btn(player, 'Xem đợt 1').click()
  await btn(player, 'Trả lời để nhận quân phí').click()
  await btn(player, 'Bỏ qua').click()
  const skip = await shot(player, 'QUIZ-skip', 'Đọc rõ xác nhận bỏ qua', '.dv-question footer span')
  assert.equal(skip.color, 'rgb(19, 57, 48)')
  await btn(player, 'Quay lại').click()
  await player.keyboard.press('1')
  await player.route(
    '**/api/v1/defense',
    async (route) => {
      await route.fetch()
      await new Promise((resolve) => setTimeout(resolve, 2000))
      await route.abort()
    },
    { times: 1 },
  )
  await btn(player, 'Xác nhận').click()
  const pending = await shot(
    player,
    'QUIZ-pending',
    'Chữ trạng thái rõ trong thời gian chờ',
    '.dv-question footer [role=status]',
  )
  assert.equal(pending.color, 'rgb(19, 57, 48)')
  await shot(
    player,
    'QUIZ-error',
    'Mất phản hồi, hiển thị lỗi và lựa chọn thử lại',
    '.dv-question [role=alert]',
  )
  await btn(player, 'Gửi lại').click()
  await shot(player, 'QUIZ-retry', 'Kết quả được khôi phục sau khi mất phản hồi', '.dv-answer')
  assert.deepEqual(evidence.errors, [])
  evidence.completed = true
} finally {
  evidence.ended = new Date()
  fs.writeFileSync(dir + '/result.json', JSON.stringify(evidence, null, 2))
  await browser.close()
}
