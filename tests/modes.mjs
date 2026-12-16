import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { respond } from './quiz-helper.mjs'
import AxeBuilder from '@axe-core/playwright'
const mode = process.env.MODE || 'team',
  count = mode === 'team' || mode === 'coop' ? 2 : 1
const dir = process.env.QA_DIR || '.local/qa',
  run = process.env.RUN || 'live',
  meta = {
    run,
    requirements: ['FR-10', 'FR-12', 'FR-07', 'FR-08', 'FR-13', 'ART-001', 'ART-003', 'ART-013'],
  }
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
    await p.screenshot({
      path: dir + '/' + path,
      fullPage: true,
      mask: [p.locator('.released-note')],
      maskColor: '#766b57',
    })
    meta[path] = {
      testCaseId: 'PLAY-07-' + mode,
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
    ...(count === 2 ? [await actor('mobile', 390, 844)] : []),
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
  await host.p.getByLabel('Thể thức').selectOption(mode)
  if (mode === 'survival') await host.p.getByLabel('Giới hạn chặng').selectOption('4')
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
      await sign(
        a,
        a === viewer ? 'spectator' : null,
        i ? (mode === 'team' && i === 1 ? '/room/' + code + '/team' : '/rooms?code=' + code) : '/rooms',
      )
      if (!i) await a.p.getByLabel('Mã phòng').fill(code)
      assert.equal(await a.p.getByLabel('Mã phòng').inputValue(), code)
      const alias = a === viewer ? null : ['Nhóm Sen', 'Đồi Thông'][i]
      if (alias) await a.p.getByLabel('Biệt danh trong hồ sơ').fill(alias)
      await a.click('Tham gia')
      if (alias) await a.p.locator('.roster li').getByText(new RegExp(alias)).waitFor()
      await a.p.locator('.roomline').waitFor()
      if (a !== viewer) {
        await a.click('Sẵn sàng')
        await a.get('Hủy sẵn sàng').waitFor()
      }
      await a.snap('lobby')
    }),
  )
  const ready = host.p.getByText(new RegExp(count + ' sẵn sàng · 1 người xem'))
  await ready.waitFor()
  if (mode === 'team') {
    for (const a of players) {
      const alias = a.label === 'mobile' ? 'Đồi Thông' : 'Nhóm Sen'
      await host.click(new RegExp('Chuyển đội ' + alias))
      await a.click('Sẵn sàng')
      await ready.waitFor()
    }
  }
  const audit = async (a) => {
    const findings = (await new AxeBuilder({ page: a.p }).analyze()).violations.map((v) => [
      v.id,
      v.impact,
      v.nodes.map((n) => n.target),
    ])
    out.push({ audit: a.label, findings })
    assert.ok(!findings.some((v) => ['critical', 'serious'].includes(v[1])), JSON.stringify(findings))
  }
  await host.snap('ready')
  await audit(host)
  for (let round = 1; round <= (mode === 'tournament' ? 2 : 1); round++) {
    await host.click('Bắt đầu thi')
    await viewer.p.getByText('Đếm ngược', { exact: true }).waitFor()
    await viewer.snap('countdown' + round)
    const questions = []
    await Promise.all(
      players.map(async (a, k) => {
        const p = a.p
        if (mode === 'rush') {
          await p.locator('[data-question]').waitFor()
          await a.snap('timed')
          for (let i = 0; i < 3; i++) {
            await p.locator('[data-question] h1').waitFor()
            await respond(p, true, true)
          }
          await p.getByText('Hoàn thành đố nhanh').waitFor()
          assert.match(await p.locator('.debrief').innerText(), /10.000 \/ 10.000/)
        } else {
          const cap = mode === 'survival' ? 4 : 6
          for (let j = 0; j < cap; j++) {
            if ((mode === 'survival' ? [1, 2, 3] : [1, 3, 5]).includes(j)) {
              await p.locator('[data-question] h1').waitFor()
              questions[k] ??= []
              questions[k].push(await p.locator('[data-question] h1').innerText())
              if (j === 1) await a.snap('question' + round)
              await respond(p, true)
              await p.locator('[data-card]').first().click()
            }
            await p.locator('canvas').waitFor()
            if (!j) await a.snap('map' + round)
            await a.click(
              new RegExp('Ô ' + (round === 2 ? [1, 2, 3, 4, 5, 6] : [2, 1, 4, 5, 6, 6])[j] + ' '),
            )
            const buying = round === 2 && j % 2 === 1 ? /Bảo vệ · 45/ : /Khôi phục · 60/
            const build = a.get(buying)
            if ((await build.isVisible()) && Number(await a.metric('Hậu cần')) >= 60)
              await sync(a, buying)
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

          await p.locator('.breakdown').waitFor()
          assert.match(await p.locator('.breakdown').innerText(), /3 đúng/)
          assert.match(await p.locator('.debrief h1').innerText(), /Hoàn thành/)
        }
        out.push({
          label: a.label,
          round,
          score: await p
            .locator(mode === 'rush' ? '.debrief h2' : '.breakdown h2')
            .first()
            .innerText(),
          outcome: await p.locator('.debrief h1').innerText(),
        })
        await a.snap('finish' + round)
      }),
    )
    if (questions.length) {
      assert.equal(new Set(questions[0]).size, 3)
      if (count === 2) assert.deepEqual(questions[0], questions[1])
    }
    await viewer.p.waitForFunction(
      (n) =>
        document.querySelectorAll('.roster li').length === n &&
        [...document.querySelectorAll('.roster li')].every((e) => e.innerText.includes('Hoàn thành')),
      count,
    )
    await viewer.snap('goal' + round)
    await host.click('Kết thúc thi')
    for (const a of all) await a.p.getByText('Đã kết thúc', { exact: true }).waitFor()
    const board = await host.p.locator('.teamline').allInnerTexts()
    if (mode === 'team') {
      assert.equal(board.length, 2)
      assert.ok(board.every((value) => value.startsWith('#1 · ')))
    }
    if (mode === 'coop') assert.match(board[0], /12 \/ 10/)
    if (mode === 'tournament') assert.equal(board.length, 1)
    out.push({ round, board })
    await host.snap('results' + round)
    const player = players[0]
    await player.click('Xem bản ghi')
    await player.p.locator('.recording').waitFor()
    if (mode !== 'rush') {
      await player.p.locator('.recording canvas').waitFor()
      await player.click('Phát')
      await player.p.waitForFunction(() => document.querySelector('.recording input').value > 10)
      await player.click('Dừng phát')
      await player.p.getByLabel('Tốc độ phát').selectOption('4')
      await player.p.getByRole('slider').press('ArrowRight')
      await player.snap('seek' + round)
    }
    await player.click('Đến cuối')
    await player.p.getByText(/Kết quả đã đối chiếu/).waitFor()
    await player.snap('verified' + round)
    await audit(player)
    await player.click('Đóng bản ghi')
    if (mode === 'tournament' && round === 1) {
      await host.click('Tạo vòng tiếp theo')
      await Promise.all(all.map((a) => a.p.getByText('Vào vòng tiếp theo').click()))
      await host.get('Bắt đầu thi').waitFor()
      await host.snap('advance')
    }
  }
  await host.click('Lưu trữ')
  await viewer.p.getByText('Đã lưu trữ', { exact: true }).waitFor()
  await host.p.getByText('Xem báo cáo').click()
  await host.p.locator('.paperreport').waitFor()
  await host.snap('report')
  assert.deepEqual(errors, [])
  console.log('PASS', mode, out)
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
