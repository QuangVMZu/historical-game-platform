import { chromium } from 'playwright'
import { call, identity, settings, saveRun } from './room-client.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const dir = process.env.QA_DIR || '.local/qa/routes',
  baseURL = 'http://127.0.0.1:4173'
const meta = {
  run: process.env.RUN || 'routes',
  requirements: ['FR-01', 'FR-02', 'FR-07', 'FR-08', 'FR-13', 'NFR-09'],
}
const browser = await chromium.launch()
const result = { actions: [], routes: [], errors: [], responses: [] }
const sign = async (role) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 } })
  page.on('dialog', (d) => d.accept())
  page.on('pageerror', (e) => result.errors.push(e.message))
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/'))
      result.responses.push({
        status: r.status(),
        path: new URL(r.url()).pathname,
        requestId: r.headers()['x-request-id'],
      })
  })
  if (role === 'guest') {
    await page.goto('/guest?next=/rooms')
    await click(page, 'Vào với vai trò khách')
  } else {
    const a = JSON.parse(fs.readFileSync('.local/accounts.json')).find((t) => t.role === role)
    await page.goto('/login?next=/rooms')
    await page.getByLabel('Email').fill(a.email)
    await page.getByLabel('Mật khẩu').fill(a.password)
    await click(page, 'Đăng nhập')
  }
  await page.getByLabel('Mã phòng').waitFor()
  return page
}
const button = (p, name) => p.getByRole('button', { name, exact: typeof name === 'string' })
async function click(p, name) {
  await button(p, name).first().click()
  result.actions.push(String(name))
}
async function visit(p, path, selector) {
  await p.goto(path)
  await p.locator(selector).first().waitFor()
  result.routes.push({ path, final: new URL(p.url()).pathname, at: new Date() })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
}
async function shot(p, name) {
  const path = 'screenshots/desktop/' + name + '.png'
  await p.screenshot({ path: dir + '/' + path, fullPage: true })
  meta[path] = {
    testCaseId: 'RC-ROUTES',
    scenario: name,
    browserDeviceViewport: 'Chromium ' + browser.version() + ' 1440x900',
  }
}
const host = await identity('host')
const { room } = await call(host, '/rooms', { ...settings, title: 'Kiểm tra đường dẫn' })
const { id, code } = room
let h, p, v
try {
  h = await sign('host')
  await visit(h, '/host/rooms/' + id, '.roomline')
  await h.getByText('Cấu hình phòng', { exact: true }).click()
  await h.getByLabel('Tên phòng').fill('Lớp học bên sông')
  await click(h, 'Lưu cấu hình')
  await h.getByText('Lớp học bên sông', { exact: true }).first().waitFor()
  await click(h, 'Khóa phòng')
  await button(h, 'Mở khóa').waitFor()
  await shot(h, 'locked')
  p = await sign('guest')
  for (const path of [
    '/join',
    '/join/' + code.toLowerCase(),
    '/room/' + code,
    '/room/' + code + '/team',
  ]) {
    await visit(p, path, 'input[name=watch]')
    if (path !== '/join') assert.equal(await p.getByLabel('Mã phòng').inputValue(), code)
  }
  await click(p, 'Tham gia')
  await p.getByText(/Không thể mở phòng/).waitFor()
  await shot(p, 'locked-join')
  await click(h, 'Mở khóa')
  await button(h, 'Khóa phòng').waitFor()
  await click(p, 'Tham gia')
  await p.locator('.roomline').waitFor()
  await p.reload()
  await click(p, 'Sẵn sàng')
  await click(p, 'Hủy sẵn sàng')
  await button(p, 'Sẵn sàng').waitFor()
  await click(p, 'Rời phòng')
  await p.getByLabel('Mã phòng').waitFor()
  v = await sign('spectator')
  await visit(v, '/spectate/' + code, 'input[name=watch]')
  assert.ok(await v.getByLabel('Vào xem').isChecked())
  await click(v, 'Tham gia')
  await click(v, 'Toàn màn hình')
  await v.waitForFunction(() => !!document.fullscreenElement)
  await shot(v, 'projecting')
  await click(v, 'Toàn màn hình')
  await v.waitForFunction(() => !document.fullscreenElement)
  await click(v, 'Rời phòng')
  await v.getByLabel('Mã phòng').waitFor()
  await visit(p, '/join/' + code, 'input[name=watch]')
  await click(p, 'Tham gia')
  await p.locator('.roomline').waitFor()
  await click(h, /Mời ra /)
  await h.getByText(/Chờ người đầu tiên/).waitFor()
  await click(h, 'Hủy phòng')
  await h.getByRole('link', { name: 'Xem báo cáo' }).waitFor()
  assert.equal((await call(host, '/rooms/' + id)).room.state, 'CANCELLED')
  await h.getByRole('link', { name: 'Xem báo cáo' }).click()
  await h.locator('.deskbody:not([disabled])').waitFor()
  await shot(h, 'cancelled-report')
  await visit(p, '/results/aaaaaaaaaaaaaaaaaaaa', '[role=alert]')
  assert.equal(new URL(p.url()).pathname, '/play/aaaaaaaaaaaaaaaaaaaa')
  await shot(p, 'unknown-result')
  await visit(p, '/join/VNR202', 'input[name=watch]')
  assert.equal(await p.getByLabel('Mã phòng').inputValue(), 'VNR202')
  await shot(p, 'vnr202')
  assert.ok(result.responses.some((r) => r.status === 409 || r.status === 403))
  assert.ok(result.responses.some((r) => r.status === 404))
  assert.ok(result.responses.every((r) => r.status < 500))
  assert.deepEqual(result.errors, [])
  console.log(
    'PASS aliases, configuration, lock, ready, leave, fullscreen, kick, cancel, report, private result',
  )
} catch (e) {
  for (const [a, page] of Object.entries({ h, p, v }))
    if (page) await shot(page, 'failure-' + a).catch(() => {})
  throw e
} finally {
  await browser.close()
  saveRun('route-proof', result)
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
}
