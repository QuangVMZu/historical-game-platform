import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { call, base, identity, uuid, saveRun } from './room-client.mjs'
const dir = process.env.QA_DIR || '.local/qa/staff'
const browser = await chromium.launch()
const actor = await identity(),
  admin = await identity('admin')
const name = 'Cỏ May ' + Date.now().toString().slice(-6)
const errors = [],
  actions = []
const ready = (p) => p.locator('.deskbody:not([disabled])').waitFor()
async function click(p, label) {
  await p.getByRole('button', { name: label, exact: true }).first().click()
  await ready(p)
  actions.push(label)
}
async function access(role, target) {
  const page = await browser.newPage({ baseURL: 'http://127.0.0.1:4173' })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.accept())
  const staff = JSON.parse(fs.readFileSync('.local/accounts.json')).find((s) => s.role === role)
  await page.goto('/login?next=' + encodeURIComponent(target))
  await page.getByLabel('Email').fill(staff.email)
  await page.getByLabel('Mật khẩu').fill(staff.password)
  await click(page, 'Đăng nhập')
  return page
}
const meta = { run: process.env.RUN || 'staff', requirements: ['FR-02', 'FR-09', 'FR-13'] }
async function shot(page, title) {
  const file = 'screenshots/desktop/' + title + '.png'
  await page.screenshot({
    path: dir + '/' + file,
    mask: [page.locator('.record small')],
    fullPage: true,
  })
  meta[file] = {
    scenario: title,
    browserDeviceViewport: 'Chromium ' + browser.version() + ' 1280x720',
    testCaseId: 'RC-STAFF',
  }
}
const read = async () => {
  const response = await fetch(base + '/desk', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + admin.jwt,
      'Content-Type': 'application/json',
      'Idempotency-Key': uuid(),
    },
    body: JSON.stringify({ op: 'users', term: actor.uid }),
  })
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(response.headers.get('x-request-id'), payload.requestId)
  assert.equal(payload.data.total, 1)
  const [user] = payload.data.users
  assert.deepEqual(Object.keys(user).sort(), ['name', 'revision', 'role', 'self', 'uid'])
  assert.ok(user.uid === actor.uid && user.name === name && !user.self)
  return user
}
let changed = false
try {
  const patched = await fetch(base + '/me', {
    method: 'PATCH',
    headers: {
      Authorization: 'Bearer ' + actor.jwt,
      'Idempotency-Key': uuid(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name, reduceMotion: false }),
  })
  assert.equal(patched.status, 200)
  const p = await access('admin', '/admin/users')
  await click(p, 'Làm mới')
  await click(p, 'Trang sau')
  await click(p, 'Trang trước')
  await p.getByLabel('Từ khóa').fill(name)
  await click(p, 'Tìm')
  const field = p.getByLabel('Vai trò của ' + name)
  assert.equal(await field.inputValue(), 'player')
  assert.equal(await field.locator('option[value=admin]').count(), 0)
  for (const role of ['host', 'player']) {
    await field.selectOption(role)
    const req = p.waitForResponse(
      (r) => r.url().endsWith('/desk') && r.request().postDataJSON()?.op === 'role',
    )
    await click(p, 'Cập nhật quyền')
    const saved = await req
    assert.equal(saved.status(), 200)
    changed = role === 'host'
    assert.equal((await read()).role, role)
    await ready(p)
    assert.equal(await field.inputValue(), role)
    await shot(p, 'role-' + role)
    await call(actor, '/desk', { op: 'rooms', scope: 'own' }, role === 'host' ? 200 : 403)
  }
  await p.goto('/admin/settings')
  await ready(p)
  const before = (await call(admin, '/desk', { op: 'settings' })).config
  await click(p, 'Lưu thiết lập')
  await p.getByText('Đã lưu thiết lập.').waitFor()
  const updated = (await call(admin, '/desk', { op: 'settings' })).config
  assert.deepEqual(updated, { ...before, revision: before.revision + 1 })
  const editor = await access('editor', '/admin/questions')
  await click(editor, 'Xem thêm danh mục')
  await click(editor, 'Lùi danh mục')
  await click(editor, 'Tạo bản thảo')
  await editor.locator('.manuscript').waitFor()
  await click(editor, 'Đóng')
  assert.deepEqual(errors, [])
  console.log('PASS', actions)
} finally {
  if (changed) {
    const current = await read()
    await call(admin, '/desk', {
      op: 'role',
      role: 'player',
      uid: actor.uid,
      revision: current.revision,
    })
  }
  await browser.close()
  saveRun('staff', { actions, errors })
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
}
