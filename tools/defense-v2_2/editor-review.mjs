import { chromium } from 'playwright'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const lab = '.local/defense-api22/'
if (readFileSync(lab + '.qa-lab', 'utf8') !== 'demo-ht-api22') throw Error('Disposable lab only')
const origin = 'http://127.0.0.1:8774'
const proof = 'artifacts/qa/defense-v2_2/E04/review-' + Date.now() + '/'
mkdirSync(proof, { recursive: true })
const sha = (x) => createHash('sha256').update(x).digest('hex')
const accounts = JSON.parse(readFileSync(lab + '.local/accounts.json', 'utf8'))
const initial = 'mln131-an-binh-ch5-r1'
const title = 'E04 · Bản đối chiếu ' + Date.now()
const browser = await chromium.launch()
const viewport = { width: 1400, height: 900 }
const report = {
  start: new Date(),
  version: browser.version(),
  viewport,
  phase: 'E04',
  origin,
  build: sha(readFileSync(lab + 'apps/web/dist/index.html')),
  requests: [],
  checks: [],
  screens: [],
  errors: [],
}
const save = () => writeFileSync(proof + 'run.json', JSON.stringify(report, null, 2))
const check = (ok, what) => {
  if (!ok) throw Error(what)
  report.checks.push(what)
  save()
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const shot = async (page, name) => {
  const file = name + '.png'
  if (await page.locator('.de-modal:visible,input[type=password]:visible').count())
    throw Error('Private form in view')
  const png = await page.screenshot({ path: proof + file })
  report.screens.push({ file, at: new Date(), route: new URL(page.url()).pathname, sha256: sha(png) })
  save()
}
const rest = (p) => p.locator('.de-work:not([disabled])').waitFor()
async function sign(role) {
  const a = accounts.find((a) => a.role === role)
  const p = await browser.newPage({ viewport, locale: 'vi-VN' })
  p.setDefaultTimeout(11000)
  p.on('dialog', (d) => d.accept())
  p.on('pageerror', (e) => report.errors.push(e.name))
  p.on('response', (r) => {
    if (r.url().endsWith('/desk') || r.url().endsWith('/rooms/defense')) {
      const data = r.request().postDataJSON()
      report.requests.push({
        role,
        action: data.action ?? data.type,
        status: r.status(),
        id: r.headers()['x-request-id'],
      })
      save()
    }
  })
  await p.goto(origin + '/staff')
  await p.locator('input[name=email]').fill(a.email)
  await p.locator('input[name=password]').fill(a.password)
  await p.locator('form button.cta').click()
  if (role === 'host') {
    await p.locator('a[href="/classroom?tab=create"]').click()
  } else {
    await p.locator('a[href="/admin/defense"]').click()
    await button(p, 'Danh sách câu hỏi').waitFor()
    await rest(p)
  }
  return p
}
async function submit(p, action, name) {
  const response = p.waitForResponse(
    (r) => r.url().endsWith('/desk') && r.request().postDataJSON()?.action === action,
  )
  await button(p, name).click()
  const r = await response
  check(r.ok(), action)
  await rest(p)
  return (await r.json()).data.draft
}
let reviewer, host, active
async function rollback() {
  await reviewer.getByLabel('Bản đối chiếu').selectOption(initial)
  await rest(reviewer)
  await submit(reviewer, 'rollback', 'Khôi phục bản đã chọn')
  active = false
}
try {
  const editor = await sign('editor')
  await button(editor, 'Tạo bản sao để sửa').click()
  await editor.getByLabel('Tên phiên bản').fill(title)
  await editor
    .locator('input[type=file]')
    .setInputFiles({ name: 'test.json', mimeType: 'application/json', buffer: Buffer.from('[]') })
  await editor.locator('.de-main [role=alert]').waitFor()
  await editor.locator('.de-main [role=alert]').scrollIntoViewIfNeeded()
  await shot(editor, 'reject-invalid')
  const draft = await submit(editor, 'save', 'Lưu bản nháp')
  await submit(editor, 'submit', 'Gửi duyệt')
  reviewer = await sign('reviewer')
  const row = reviewer.locator('aside button').filter({ hasText: title })
  await row.click()
  await rest(reviewer)
  await reviewer.locator('.de-main textarea').fill('Phiên kiểm tra giao diện E04 trên bản sao tạm.')
  await submit(reviewer, 'approve', 'Phê duyệt')
  await submit(reviewer, 'publish', 'Phát hành')
  active = true
  await reviewer.getByText(/Đang áp dụng/).waitFor()
  await shot(reviewer, 'published')
  host = await sign('host')
  await host.locator('.class-release').waitFor()
  check(
    (await host.locator('select[name=version]').inputValue()) === draft.id,
    'New room selects the published revision',
  )
  await host.locator('input[name=title]').fill('Phòng kiểm tra E04')
  await button(host, 'Mở phòng thi').click()
  await button(host, 'Hủy phòng').waitFor()
  await rollback()
  await reviewer.getByText('Đã khôi phục phiên bản cho lượt mới.').waitFor()
  await reviewer.evaluate(() => scrollTo(0, 0))
  await shot(reviewer, 'rolled-back')
  await host.reload()
  await button(host, 'Hủy phòng').waitFor()
  await host.getByText(draft.id, { exact: true }).waitFor()
  check(true, 'Existing room still pinned after rollback and refresh')
  await shot(host, 'pinned')
  await button(host, 'Hủy phòng').click()
  await row.click()
  await rest(reviewer)
  await submit(reviewer, 'archive', 'Lưu trữ')
  check(
    !report.errors.length && report.requests.every((r) => r.status === 200),
    'No page errors or rejected API calls',
  )
  report.complete = true
} catch (e) {
  report.failure = {
    name: e.name,
    line: e.stack
      ?.split('\n')
      .find((s) => s.includes('editor-review.mjs'))
      ?.match(/:\d+:\d+/)?.[0],
  }
  process.exitCode = 1
} finally {
  if (active) await rollback()
  if (host && (await button(host, 'Hủy phòng').isVisible())) await button(host, 'Hủy phòng').click()
  report.end = new Date()
  save()
  await browser.close()
  console.log(proof, report.checks, report.failure)
}
