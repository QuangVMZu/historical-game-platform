import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { respond } from './quiz-helper.mjs'
const dir = process.env.QA_DIR || '.local/qa',
  run = process.env.RUN || 'live',
  meta = { run, requirements: ['FR-07', 'FR-08', 'FR-13', 'ART-001', 'ART-003', 'ART-013'] }
const browser = await chromium.launch(),
  baseURL = 'http://127.0.0.1:4173',
  errors = [],
  out = [],
  contexts = []
async function actor(label, width, height) {
  const ctx = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: width < 1000 })
  contexts.push(ctx)
  const p = await ctx.newPage()
  p.setDefaultTimeout(16000)
  p.on('pageerror', (e) => errors.push([label, e.message]))
  p.on('console', (m) => {
    if (m.type() === 'error')
      errors.push([label, m.text().replace(/\?\S+/g, '?[redacted]').slice(0, 190)])
  })
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push([label, new URL(r.url()).pathname, r.status()])
  })
  p.on('dialog', (d) => d.accept())
  const get = (name) => p.getByRole('button', { name, exact: typeof name === 'string' })
  const click = async (name) => {
    const b = get(name)
    await (width < 1000 ? b.tap() : b.click())
  }
  const snap = async (scenario) => {
    const path = 'screenshots/' + label + '/' + scenario + '.png'
    await p.screenshot({ path: dir + '/' + path, fullPage: true })
    meta[path] = {
      testCaseId: 'LIVE-05',
      scenario,
      browserDeviceViewport: 'Chromium ' + browser.version() + ' ' + width + 'x' + height + ' ' + label,
    }
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'overflow ' + label,
    )
  }
  const metric = (name) => p.locator('[data-metric="' + name + '"]').innerText()
  return { ctx, p, label, click, get, snap, metric }
}
const host = await actor('host', 1440, 900),
  viewer = await actor('projector', 1920, 1080),
  players = [
    await actor('desktop', 1366, 768),
    await actor('tablet', 768, 1024),
    await actor('mobile', 390, 844),
  ]
const all = [host, viewer, ...players]
async function sign(a, role, url) {
  const { p, click } = a
  if (role) {
    const user = JSON.parse(fs.readFileSync('.local/accounts.json')).find((r) => r.role === role)
    await p.goto('/login?next=' + encodeURIComponent(url))
    await p.getByLabel('Email').fill(user.email)
    await p.getByLabel('Mật khẩu').fill(user.password)
    await click('Đăng nhập')
  } else {
    await p.goto(url)
    await p.getByText('Dùng phiên khách').click()
    await click('Vào với vai trò khách')
  }
  await p.getByLabel('Mã phòng').waitFor()
}
async function sync(a, name) {
  const response = a.p.waitForResponse((r) => r.url().endsWith('/events'))
  await a.click(name)
  const result = await response
  assert.equal(result.status(), 200)
  await a.p.locator('fieldset:not([disabled])').waitFor()
}
try {
  await sign(host, 'host', '/rooms')
  await host.p.getByText('Mở phòng mới').click()
  await host.p.getByLabel('Độ khó').selectOption('easy')
  await host.click('Tạo phòng')
  const code = await host.p.locator('.joinbox strong').innerText()
  assert.match(code, /^[A-Z0-9]{6}$/)
  const link = await host.p.locator('.joinbox a').getAttribute('href')
  assert.equal(link, baseURL + '/rooms?code=' + code)
  await host.p.locator('.joinbox svg').waitFor()
  await host.snap('qr')
  console.log('host opened classroom')
  await Promise.all(
    [...players, viewer].map(async (a, i) => {
      await sign(a, a === viewer ? 'spectator' : null, i ? '/rooms?code=' + code : '/rooms')
      if (!i) await a.p.getByLabel('Mã phòng').fill(code)
      assert.equal(await a.p.getByLabel('Mã phòng').inputValue(), code)
      const alias = ['Nhóm Sen', 'Đồi Thông', 'Mây Trắng'][i]
      if (alias) await a.p.getByLabel('Biệt danh trong hồ sơ').fill(alias)
      await a.click('Tham gia')
      if (alias) await a.p.locator('.roster').getByText(new RegExp(alias)).waitFor()
      await a.p.locator('.roomline').waitFor()
      if (a !== viewer) {
        await a.click('Sẵn sàng')
        await a.get('Hủy sẵn sàng').waitFor()
      }
      await a.snap('lobby')
    }),
  )
  await host.p.getByText(/3 sẵn sàng · 1 người xem/).waitFor()
  await host.snap('ready')
  await host.click('Bắt đầu thi')
  await viewer.p.getByText('Đếm ngược', { exact: true }).waitFor()
  await viewer.snap('countdown')
  await Promise.all(
    players.map(async (a) => {
      await a.p.locator('canvas').waitFor()
      await a.snap('map')
      await a.click(/Ô 2 /)
      await sync(a, /Khôi phục · 60/)
      await sync(a, 'Nâng cấp · 25')
      assert.equal(await a.metric('Hậu cần'), '35')
      await sync(a, 'Bắt đầu chặng 1')
    }),
  )
  console.log('all playing')
  await host.click('Tạm dừng thi')
  await Promise.all(
    [...players, viewer].map((a) => a.p.getByText('Tạm dừng', { exact: true }).waitFor()),
  )
  await players[1].snap('global-pause')
  await host.click('Tiếp tục thi')
  await Promise.all(players.map((a) => a.p.locator('canvas').waitFor()))
  await players[0].p.reload()
  await players[0].p.locator('canvas').waitFor()
  assert.equal(await players[0].metric('Hậu cần'), '35')
  await players[0].snap('restore')
  await viewer.snap('playing')
  const a = players[1]
  await a.ctx.setOffline(true)
  await a.p.getByText('Đang kết nối lại…').waitFor()
  await a.snap('offline')
  const start = performance.now()
  await a.ctx.setOffline(false)
  await a.p.getByText('Đã kết nối', { exact: true }).waitFor()
  await a.p.locator('canvas').waitFor()
  meta.recovery = performance.now() - start
  console.log('reconnected', meta.recovery)
  assert.equal(await a.metric('Hậu cần'), '35')
  await a.snap('online')
  const ids = new Set()
  await Promise.all(
    players.map(async (a, k) => {
      for (let j = 1; j < 6; j++) {
        if (j % 2 === 1) {
          const lesson = a.p.locator('.lesson')
          await lesson.waitFor()
          if (j === 1) {
            ids.add(await lesson.locator('h1').innerText())
            await a.snap('question')
            if (!k) {
              await a.p.reload()
              await lesson.waitFor()
            }
          }
          await respond(a.p, true)
          assert.equal(await lesson.locator('.feedback>strong').innerText(), 'Đã ghi nhận')
          await lesson.locator('[data-card]').first().click()
          await a.p.locator('canvas').waitFor()
        }
        await a.click(new RegExp('Ô ' + [0, 1, 4, 5, 6, 6][j] + ' '))
        const build = a.get(/Khôi phục · 60/)
        if ((await build.isVisible()) && Number(await a.metric('Hậu cần')) >= 60)
          await sync(a, /Khôi phục · 60/)
        if ((await a.get('Nâng cấp · 25').isVisible()) && Number(await a.metric('Hậu cần')) >= 25)
          await sync(a, 'Nâng cấp · 25')
        if (
          (await a.get('Sửa đường +25').isEnabled()) &&
          Number(await a.metric('Hậu cần')) >= 15 &&
          Number((await a.metric('Độ bền')).split('/')[0]) <= 95
        )
          await sync(a, 'Sửa đường +25')
        await sync(a, 'Bắt đầu chặng ' + (j + 1))
      }
      await a.p.locator('.breakdown').waitFor()
      const score = await a.p.locator('.breakdown h2').innerText()
      assert.ok((await a.p.locator('.breakdown').innerText()).includes('3 đúng'))
      out.push({ label: a.label, score, outcome: await a.p.locator('.debrief h1').innerText() })
      await a.snap('finish')
    }),
  )
  assert.equal(ids.size, 1)
  assert.equal(new Set(out.map((r) => r.score)).size, 1)
  await viewer.p.waitForFunction(
    () =>
      document.querySelectorAll('.roster li').length === 3 &&
      [...document.querySelectorAll('.roster li small')].every((n) =>
        n.innerText.includes('Hoàn thành'),
      ),
  )
  await viewer.snap('leaderboard')
  await host.click('Kết thúc thi')
  await Promise.all(
    [viewer, ...players].map((a) => a.p.getByText('Đã kết thúc', { exact: true }).waitFor()),
  )
  await players[0].p.locator('.debrief').waitFor()
  assert.ok(!(await players[0].p.locator('.debrief').innerText()).includes('Giải thích được mở sau'))
  await host.snap('ended')
  await host.click('Lưu trữ')
  await viewer.p.getByText('Đã lưu trữ', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS', out)
} catch (e) {
  console.log('problems', errors)
  for (const a of all) if (!a.p.url().includes('/login')) await a.snap('failure').catch(() => {})
  throw e
} finally {
  await Promise.all(contexts.map((ctx) => ctx.close()))
  await browser.close()
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
  fs.writeFileSync(dir + '/journey.json', JSON.stringify({ out, errors }, null, 2))
}
