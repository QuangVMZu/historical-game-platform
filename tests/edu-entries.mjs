import { chromium, firefox, webkit } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync as read, writeFileSync as write } from 'node:fs'
assert.equal(read('.qa-lab', 'utf8'), 'demo-ht-play22')
const baseURL = process.env.DEV ? 'http://127.0.0.1:8573' : 'http://127.0.0.1:8574'
const staff = JSON.parse(read('.local/accounts.json'))
const dir = process.env.QA_DIR
const records = { baseURL, start: new Date(), captures: [], actions: [], errors: [], api: [] }
const save = () => write(dir + '/entries.json', JSON.stringify(records, null, 2))
const engine = process.env.ENGINE ?? 'chromium'
const browser = await { chromium, firefox, webkit }[engine].launch()
records.engine = engine + ' ' + browser.version()
const width = Number(process.env.W || 1440),
  height = Number(process.env.H || 900)
async function profile() {
  const p = await browser.newPage({ baseURL, viewport: { width, height } })
  p.on('pageerror', (e) => records.errors.push(e.name))
  p.on('response', async (res) => {
    const route = new URL(res.url()).pathname
    if (!route.includes('/api/v1/')) return
    const req = res.request(),
      data = req.postDataJSON() ?? {}
    records.api.push({
      route,
      op: data.op || data.type || 'read',
      action: data.action?.type || data.action,
      requestId: res.headers()['x-request-id'],
      status: res.status(),
      ms: req.timing().responseStart,
    })
  })
  return p
}
async function shot(p, state) {
  const path = state + '.png'
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({
    path: dir + '/' + path,
    fullPage: true,
    mask: [p.locator('input[type=password],input[type=email]')],
  })
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  records.captures.push({
    state,
    path,
    route: new URL(p.url()).pathname,
    at: new Date(),
    viewport: Object.values(p.viewportSize()),
    overflow,
  })
  save()
  assert.ok(overflow <= 0, 'overflow ' + state + ' ' + overflow)
}
const link = (p, name) => p.getByRole('link', { name, exact: true })
const button = (p, name) => p.getByRole('button', { name, exact: true })
try {
  const roles = process.env.LOGIN_ONLY
    ? ['admin']
    : engine === 'chromium'
      ? ['admin', 'host', 'editor', 'reviewer', 'spectator']
      : ['host']
  for (const role of roles) {
    const p = await profile()
    const person = staff.find((x) => x.role === role)
    await p.goto('/')
    await link(p, 'Đăng nhập dành cho giảng viên').waitFor()
    if (role === roles[0]) await shot(p, 'home')
    await link(p, 'Đăng nhập dành cho giảng viên').click()
    await p.locator('input[type=email]').waitFor()
    if (role === roles[0]) await shot(p, 'staff')
    await p.getByLabel('Email').fill(person.email)
    await p.getByLabel('Mật khẩu').fill(person.password)
    await button(p, 'Đăng nhập').click()
    await button(p, 'Đăng xuất').waitFor()
    const teach = ['host', 'admin'].includes(role)
    const edit = ['editor', 'admin', 'reviewer'].includes(role)
    assert.equal(await link(p, 'Quản lý câu hỏi').isVisible(), edit)
    assert.equal(await link(p, 'Tạo phòng thi').isVisible(), teach)
    assert.equal(await link(p, 'Phòng đang mở').isVisible(), teach)
    assert.equal(await link(p, 'Kết quả các phòng').isVisible(), teach)
    await shot(p, 'role-' + role)
    if (edit) {
      await link(p, 'Quản lý câu hỏi').click()
      await p.getByRole('heading', { name: 'Quản lý câu hỏi', exact: true }).first().waitFor()
      await p.goto('/staff')
    }
    if (teach) {
      await link(p, 'Tạo phòng thi').click()
      await p.getByRole('heading', { name: 'Quản lý phòng thi' }).waitFor()
      await button(p, 'Tạo phòng thi').first().waitFor()
      await p.goto('/staff')
    }
    if (!teach && !edit) {
      await p.goto('/admin/defense')
      await p.getByRole('alert').waitFor()
      await p.waitForURL('**/staff')
    }
    await button(p, 'Đăng xuất').click()
    await p.locator('input[type=email]').waitFor()
    records.actions.push({ role, login: true, edit, teach, logout: true })
    await p.context().close()
  }
  if (!process.env.LOGIN_ONLY) {
    const p = await profile()
    await p.goto('/classroom?tab=join')
    await p.getByLabel('Mã phòng', { exact: true }).first().waitFor()
    await shot(p, 'join')
    await p.goto('/admin/defense')
    await p.getByRole('alert').waitFor()
    await p.waitForURL('**/staff')
    await shot(p, 'guest-no-role')
    await p.goto('/defense/tutorial')
    await button(p, 'Bắt đầu hướng dẫn').waitFor()
    await shot(p, 'tutorial')
    await button(p, 'Bắt đầu hướng dẫn').click()
    await button(p, 'Xem đợt 1').click()
    await button(p, 'Trả lời để nhận quân phí').click()
    const radio = p.locator('.dv-question input[type=radio]')
    await radio.first().waitFor({ state: 'attached' })
    assert.equal(await radio.count(), 4)
    await p.keyboard.press('a')
    assert.ok(await radio.first().isChecked())
    await p.reload()
    await p.locator('.dv-question input:checked').waitFor({ state: 'attached' })
    let first = true,
      key
    await p.route('**/api/v1/defense', async (route) => {
      const req = route.request()
      if (req.postDataJSON().action?.type !== 'ANSWER') return route.continue()
      if (first) {
        first = false
        key = req.headers()['idempotency-key']
        const r = await route.fetch()
        records.ack = { server: r.status(), requestId: r.headers()['x-request-id'] }
        await route.abort('failed')
      } else {
        records.ack.keyReused = key === req.headers()['idempotency-key']
        await route.continue()
      }
    })
    await p.keyboard.press('Enter')
    await button(p, 'Gửi lại').waitFor()
    await shot(p, 'ack-lost')
    await button(p, 'Gửi lại').click()
    await p.locator('.dv-answer').waitFor()
    assert.ok(records.ack.keyReused && records.ack.server === 200)
    await p.reload()
    await button(p, 'Câu tiếp theo').waitFor()
    await shot(p, 'ack-recovered')
    await p.context().close()
  }
  assert.deepEqual(records.errors, [])
  assert.ok(records.api.every((x) => x.status === 200))
  records.pass = true
  console.log('PASS', records.engine, records.actions.length, records.api.length, records.ack)
} finally {
  records.end = new Date()
  save()
  await browser.close()
}
