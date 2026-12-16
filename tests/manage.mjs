import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { photo } from './desk-flow.ts'
import { identity, call, settings } from './room-client.mjs'
const dir = process.env.QA_DIR || '.local/qa/manage'
const meta = {
  run: process.env.RUN || 'manage',
  requirements: [
    ...(process.env.CUSTOM ? ['FR-12', 'ART-013'] : []),
    'FR-08',
    'FR-09',
    'FR-11',
    'FR-13',
    'ART-011',
  ],
}
const evidence = { checks: [], errors: [], violations: [], reports: [] }
const browser = await chromium.launch()
const urls = 'http://127.0.0.1:4173',
  contexts = []
const btn = (p, name) => p.getByRole('button', { name, exact: true })
const ready = async (p) => p.locator('.deskbody:not([disabled])').waitFor()
async function sign(role, path, w = 1440, h = 900) {
  const context = await browser.newContext({
    baseURL: urls,
    viewport: { width: w, height: h },
    hasTouch: w < 900,
  })
  const p = await context.newPage()
  contexts.push(p)
  p.on('dialog', (d) => d.accept())
  p.on('pageerror', (e) => evidence.errors.push(e.message))
  p.on('console', (e) => {
    if (e.type() === 'error') evidence.errors.push(e.text().slice(0, 120))
  })
  p.on('response', (r) => {
    if (r.status() >= 400) evidence.errors.push(r.status() + ' ' + new URL(r.url()).pathname)
  })
  const a = JSON.parse(fs.readFileSync('.local/accounts.json')).find((r) => r.role === role)
  p.setDefaultTimeout(9500)
  await p.goto(path)
  await p.getByLabel('Email').fill(a.email)
  await p.getByLabel('Mật khẩu').fill(a.password)
  await btn(p, 'Đăng nhập').click()
  await ready(p)
  return p
}
async function shot(p, label, scan = true) {
  const { width, height } = p.viewportSize()
  const file =
    'screenshots/' +
    (width < 500 ? 'mobile' : width < 1000 ? 'tablet' : 'desktop') +
    '/' +
    label +
    '.png'
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({
    path: dir + '/' + file,
    fullPage: true,
    maskColor: '#777263',
    mask: [
      p.locator('.revision p:has(b):visible'),
      p.locator(
        'label:has-text("Đáp án") textarea:visible,label:has-text("Giải thích") textarea:visible',
      ),
      p.locator('input[type=password]'),
      p.locator('input[type=email]'),
      p.locator('form.record small,article.record p'),
    ],
  })
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  meta[file] = {
    scenario: label,
    testCaseId: 'OPS-06',
    browserDeviceViewport: 'Chromium ' + browser.version() + ' ' + width + 'x' + height,
  }
  if (scan) {
    assert.ok(overflow <= 0, 'overflow ' + label + ' ' + overflow)
    const issues = (await new AxeBuilder({ page: p }).analyze()).violations.map((v) => ({
      impact: v.impact,
      id: v.id,
      nodes: v.nodes.map((n) => n.target),
    }))
    evidence.violations.push({ label, issues })
    console.log(
      'checked',
      label,
      issues.map((i) => i.id),
    )
  }
}
const load = async (p, url) => {
  await p.goto(url)
  await ready(p)
}
const click = async (p, label) => {
  await btn(p, label).first().click()
  await ready(p)
}
const see = async (p, t) => p.getByText(t, { exact: true }).first().waitFor()
const search = async (p, t) => {
  await p.getByLabel('Từ khóa').fill(t)
  await click(p, 'Tìm')
}
const find = async (p, name) => {
  const row = p.locator('.record').filter({ hasText: name }).first()
  await btn(row, 'Mở hồ sơ').click()
  await p.locator('.manuscript').waitFor()
  await ready(p)
}
fs.mkdirSync(dir + '/exports', { recursive: true })
const mark = Date.now(),
  title = 'Nhịp cầu ' + mark
let reviewer,
  editor,
  published = false
try {
  editor = await sign('editor', '/admin/questions')
  evidence.libraryExports = []
  for (const group of ['campaigns', 'cards', 'questions']) {
    await load(editor, '/admin/' + group)
    for (const type of ['JSON', 'CSV']) {
      const t = performance.now(),
        requestId = 'PW-' + crypto.randomUUID()
      const pending = editor.waitForEvent('download')
      await click(editor, 'Xuất ' + type)
      const item = await pending
      const bytes = fs.readFileSync(await item.path())
      // Private content stays inside the editor browser's temporary directory.
      await item.delete()
      const text = bytes.toString('utf8').replace(/^\uFEFF/, '')
      const rows = type === 'JSON' ? JSON.parse(text) : text.trim().split(/\r?\n/).slice(1)
      assert.ok(rows.length > 0)
      if (type === 'JSON') assert.ok(rows.every((row) => typeof row.id === 'string'))
      else assert.ok(text.split(/\r?\n/)[0].includes('id'))
      evidence.libraryExports.push({
        group,
        type,
        requestId,
        ms: performance.now() - t,
        bytes: bytes.length,
        rows: rows.length,
        time: new Date(),
      })
    }
  }
  await shot(editor, 'questions')
  await click(editor, 'Nhập JSON hoặc CSV')
  await editor.getByLabel('Dữ liệu nhập').fill('[{"id":"invalid"}]')
  await click(editor, 'Kiểm tra và xem trước')
  await editor.getByText(/Dòng 1 ·/).waitFor()
  await shot(editor, 'bad-row')
  await click(editor, 'Đóng')
  await click(editor, 'Soạn từ bản này')
  await editor
    .getByRole('textbox', { name: 'Câu hỏi', exact: true })
    .fill('Kiểm tra quy trình · ' + mark + '?')
  await click(editor, 'Kiểm tra và xem trước')
  await see(editor, 'Đã kiểm tra 1 dòng.')
  await shot(editor, 'preview')
  await click(editor, 'Lưu bản nháp')
  await see(editor, 'Đã lưu bản nháp.')
  await click(editor, 'Xóa bản nháp')
  await load(editor, '/admin/campaigns')
  await click(editor, 'Soạn từ bản này')
  await editor.getByLabel('Tên hiển thị').fill(title)
  if (process.env.CUSTOM) {
    await editor.getByLabel('Tỉ lệ mục tiêu').fill('85')
    await editor.getByLabel('Hậu cần đầu lượt').fill('145')
    await editor.getByLabel('Bộ thẻ').selectOption('care')
    await editor.getByLabel('Kho câu theo chương').selectOption('1')
  }
  await click(editor, 'Kiểm tra và xem trước')
  await see(editor, 'Đã kiểm tra 1 dòng.')
  await shot(editor, 'map-preview')
  await click(editor, 'Lưu bản nháp')
  await see(editor, 'Đã lưu bản nháp.')
  await click(editor, 'Gửi duyệt')
  await see(editor, 'Đã ghi nhận · Gửi duyệt')
  reviewer = await sign('reviewer', '/admin/campaigns', 768, 1024)
  await find(reviewer, title)
  await reviewer.getByLabel('Ghi chú thẩm định').fill('Bổ sung đối chiếu nguồn.')
  await shot(reviewer, 'review')
  await click(reviewer, 'Trả lại')
  await see(reviewer, 'Đã ghi nhận · Trả lại')
  await editor.reload()
  await ready(editor)
  await find(editor, title)
  await editor.getByLabel('Tên hiển thị').fill(title + ' A')
  await click(editor, 'Kiểm tra và xem trước')
  await see(editor, 'Đã kiểm tra 1 dòng.')
  await click(editor, 'Lưu bản nháp')
  await see(editor, 'Đã lưu bản nháp.')
  await click(editor, 'Gửi duyệt')
  await see(editor, 'Đã ghi nhận · Gửi duyệt')
  await reviewer.reload()
  await ready(reviewer)
  await find(reviewer, title)
  await click(reviewer, 'Phê duyệt')
  await see(reviewer, 'Đã ghi nhận · Phê duyệt')
  await click(reviewer, 'Phát hành')
  await see(reviewer, 'Đã ghi nhận · Phát hành')
  published = true
  await shot(reviewer, 'published')
  if (process.env.CUSTOM) {
    const { respond } = await import('./quiz-helper.mjs')
    const playerContext = await browser.newContext({
      baseURL: urls,
      viewport: { width: 1440, height: 900 },
    })
    const learner = await playerContext.newPage()
    contexts.push(learner)
    learner.on('pageerror', (e) => evidence.errors.push(e.message))
    learner.on('response', (r) => {
      if (r.status() >= 400) evidence.errors.push(new URL(r.url()).pathname + ' ' + r.status())
    })
    learner.setDefaultTimeout(18000)
    await learner.goto('/guest?next=/campaigns')
    const press = async (name) =>
      learner.getByRole('button', { name, exact: typeof name === 'string' }).click()
    await press('Vào với vai trò khách')
    await learner.getByLabel('Độ khó').selectOption('easy')
    await learner.getByLabel('Thời lượng').selectOption('short')
    await press('Chiến dịch tùy chọn')
    await learner.getByLabel('Bản đã phát hành').selectOption({ label: title + ' A' })
    await shot(learner, 'custom')
    await press('Chơi bản tùy chọn')
    const metric = (n) => learner.locator('[data-metric="' + n + '"]').innerText()
    await learner.locator('canvas').waitFor()
    assert.equal(await metric('Hậu cần'), '145')
    assert.match(await metric('Giao hàng'), /\/16$/)
    await shot(learner, 'custom-map')
    for (let j = 0; j < 6; j++) {
      if (j % 2 === 1) {
        await learner.locator('.lesson').waitFor()
        await respond(learner, true)
        assert.deepEqual(
          await learner.locator('[data-card]').evaluateAll((els) => els.map((e) => e.dataset.card)),
          ['RESTORE', 'SHIELD', 'SPIRIT'],
        )
        await learner.locator('[data-card]').first().click()
      }
      await learner.locator('canvas').waitFor()
      await press(new RegExp('Ô ' + [2, 1, 4, 5, 6, 6][j] + ' '))
      const purchase = async (name) => {
        const res = learner.waitForResponse((r) => r.url().endsWith('/events'))
        await press(name)
        assert.equal((await res).status(), 200)
        await learner.locator('fieldset:not([disabled])').waitFor()
      }
      if (j !== 5 && Number(await metric('Hậu cần')) >= 60) await purchase(/Khôi phục · 60/)
      if ((await btn(learner, 'Nâng cấp · 25').isVisible()) && Number(await metric('Hậu cần')) >= 25)
        await purchase('Nâng cấp · 25')
      await purchase('Bắt đầu chặng ' + (j + 1))
    }
    await learner.getByText('Hoàn thành chương', { exact: true }).waitFor()
    await press('Xem bản ghi')
    await press('Đến cuối')
    await learner.getByText(/Kết quả đã đối chiếu/).waitFor()
    await shot(learner, 'custom-replay')
    evidence.checks.push('custom stock, goal, card set, gameplay and replay')
  }
  await click(reviewer, 'Lưu trữ phiên bản')
  await see(reviewer, 'Đã ghi nhận · Lưu trữ phiên bản')
  published = false
  evidence.checks.push('review rejection, revision, publication, archive')
  await load(editor, '/admin/cards')
  await click(editor, 'Soạn từ bản này')
  await shot(editor, 'cards')
  await load(editor, '/admin/media')
  await editor.getByLabel('Tên ảnh').fill(title)
  await editor.getByLabel('Tác giả và nguồn').fill('Thử nghiệm cục bộ')
  await editor
    .locator('input[type=file]')
    .setInputFiles({ name: 'mau.png', mimeType: 'image/png', buffer: Buffer.from(photo(), 'base64') })
  await click(editor, 'Tải ảnh lên')
  await see(editor, title)
  const image = editor.locator('.record').filter({ hasText: title })
  await btn(image, 'Xem ảnh').click()
  await editor.getByRole('img').waitFor()
  await shot(editor, 'media')
  await btn(image, 'Xóa ảnh').click()
  await image.waitFor({ state: 'detached' })
  evidence.checks.push('PNG stored and removed')
  const admin = await sign('admin', '/admin/users', 390, 844)
  await shot(admin, 'accounts')
  await search(admin, 'demo-host')
  await admin.locator('form.record').first().waitFor()
  for (const [path, name] of [
    ['settings', 'configuration'],
    ['audit', 'audit'],
    ['reports', 'classes'],
  ]) {
    await load(admin, '/admin/' + path)
    await shot(admin, name)
  }
  const user = await identity('host')
  const list = await call(user, '/desk', { op: 'rooms', scope: 'own', filter: 'closed' })
  const chosen = list.rooms.find((r) => r.count > 0)
  assert.ok(chosen)
  const host = await sign('host', '/host')
  await shot(host, 'host')
  const empty = await call(user, '/rooms', settings)
  await call(user, '/rooms/' + empty.room.id + '/commands', { type: 'CANCEL', revision: 1 })
  await load(host, '/host/report/' + empty.room.id)
  await see(host, 'Không có kết quả phù hợp.')
  await shot(host, 'empty')
  const id = process.env.QA_ROOM || chosen.id
  const source = await call(user, '/desk', { op: 'report', id, format: 'view' })
  await load(host, '/host/report/' + id)
  assert.equal(
    await host.locator('table').first().locator('tbody tr').count(),
    source.report.rows.length,
  )
  await shot(host, 'report')
  evidence.reportRequests = []
  for (const format of ['csv', 'xlsx', 'print']) {
    const t = performance.now()
    const query = host.waitForResponse(
      (r) => r.url().endsWith('/api/v1/desk') && r.request().postDataJSON().format === format,
    )
    const promise = format === 'print' ? null : host.waitForEvent('download')
    await btn(host, format === 'print' ? 'In hoặc lưu PDF' : format.toUpperCase()).click()
    const response = await query
    const result = await response.json()
    assert.equal(response.status(), 200)
    assert.equal(result.requestId, response.headers()['x-request-id'])
    const report = result.data.report
    if (promise) {
      const file = dir + '/exports/report.' + format
      await (await promise).saveAs(file)
      assert.equal(fs.readFileSync(file).toString('base64'), report.data)
      delete report.data
    }
    assert.deepEqual(report, source.report)
    evidence.reportRequests.push({
      requestId: result.requestId,
      format,
      actor: 'host',
      expected: 200,
      status: response.status(),
      method: 'POST',
      path: '/desk',
      ms: performance.now() - t,
      assertion: 'Bảng HTTP trùng dữ liệu nguồn, số dòng = ' + report.rows.length,
    })
    await ready(host)
  }
  await host.emulateMedia({ media: 'print' })
  await host.pdf({
    path: dir + '/exports/report.pdf',
    preferCSSPageSize: true,
    tagged: true,
    printBackground: true,
  })
  await host.emulateMedia({ media: 'screen' })
  evidence.reports.push(source.report)
  await load(admin, '/host/report/' + id)
  await shot(admin, 'report-narrow')
  await load(host, '/achievements')
  await shot(host, 'awards')
  await load(host, '/leaderboard')
  await shot(host, 'membership')
  assert.deepEqual(evidence.errors, [])
  assert.equal(
    evidence.violations
      .flatMap((s) => s.issues)
      .filter((i) => ['serious', 'critical'].includes(i.impact)).length,
    0,
  )
  evidence.outcome = 'PASS'
  console.log('PASS management')
} catch (e) {
  for (const [i, p] of contexts.entries())
    if (!p.url().includes('/login')) await shot(p, 'failure' + i, false).catch(() => {})
  if (published) await click(reviewer, 'Lưu trữ phiên bản').catch(() => {})
  throw e
} finally {
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
  fs.writeFileSync(dir + '/management.json', JSON.stringify(evidence, null, 2))
  await browser.close()
}
