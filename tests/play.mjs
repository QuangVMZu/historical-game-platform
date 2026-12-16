import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { AxeBuilder } from '@axe-core/playwright'
const baseURL = process.env.DEV ? 'http://127.0.0.1:5173' : 'http://127.0.0.1:4173'
const dir = process.env.QA_DIR || '.local/qa'
const browser = await chromium.launch()
const results = [],
  metadata = { requirements: ['FR-01', 'FR-04'], run: process.env.RUN || 'PLAY-02' }
async function run(win) {
  const device = win ? 'desktop' : 'mobile'
  const viewport = win ? { width: 1440, height: 900 } : { width: 390, height: 844 }
  const ctx = await browser.newContext({
    baseURL,
    viewport,
    hasTouch: !win,
    isMobile: !win,
    deviceScaleFactor: win ? 1 : 2,
    reducedMotion: 'reduce',
  })
  const p = await ctx.newPage(),
    errors = []
  p.setDefaultTimeout(18000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + new URL(r.url()).pathname)
  })
  const btn = (name) => p.getByRole('button', { name, exact: typeof name === 'string' })
  const keyboard = win && !!process.env.KEYBOARD
  const click = (name) =>
    keyboard ? btn(name).press('Enter') : win ? btn(name).click() : btn(name).tap()
  const metric = (title) => p.locator('[data-metric="' + title + '"]')
  const read = (title) => metric(title).innerText()
  const shot = async (name) => {
    const file = 'screenshots/' + device + '/' + metadata.run + '-' + name + '.png'
    await p.screenshot({ path: dir + '/' + file, fullPage: true, animations: 'disabled' })
    const size = p.viewportSize()
    metadata[file] = {
      testCaseId: 'PLAY-02',
      scenario: name,
      browserDeviceViewport:
        'Chromium ' +
        browser.version() +
        ' Windows 11 ' +
        size.width +
        'x' +
        size.height +
        ' DPR ' +
        (win ? 1 : 2),
    }
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  try {
    await p.goto(win ? '/legacy' : '/practice')
    if (keyboard) await p.getByText('Bắt đầu chơi', { exact: true }).press('Enter')
    else if (win) await p.getByText('Bắt đầu chơi', { exact: true }).click()
    const canvas = p.locator('canvas')
    await canvas.waitFor()
    await p.waitForFunction(() => {
      const ctx = document.querySelector('canvas')?.getContext('2d')
      return ctx && ctx.getImageData(128, 360, 1, 1).data[0] > 150
    })
    await shot('ready')
    const axe = await new AxeBuilder({ page: p }).analyze()
    const violations = axe.violations.map((v) => [v.id, v.impact])
    results.push({ device, violations })
    console.log(device, 'axe', violations)
    if (win) {
      const box = await canvas.boundingBox()
      if (keyboard) await btn(/Ô 2 /).press('Enter')
      else await p.mouse.click(box.x + (306 * box.width) / 960, box.y + (300 * box.height) / 640)
      assert.equal(await btn(/Ô 2 /).getAttribute('aria-pressed'), 'true')
      await click('Phóng to')
      await click('Thu nhỏ')
      await btn(/Ô 1 /).press('Enter')
      await click(/Khôi phục · 60/)
      assert.equal(await read('Hậu cần'), '60')
      await click('Nâng cấp · 25')
      assert.equal(await read('Hậu cần'), '35')
      await click('Nâng cấp · 40')
      await p.getByText('Không đủ hậu cần.').waitFor()
      await shot('insufficient')
      await click('Gia cố +20')
      assert.equal(await read('Bảo vệ'), '20/40')
      await shot('upgraded')
    } else {
      await p.setViewportSize({ width: 844, height: 390 })
      await shot('landscape')
      await p.setViewportSize({ width: 320, height: 640 })
      await shot('narrow')
      await p.setViewportSize({ width: 768, height: 1024 })
      await shot('tablet')
      await p.setViewportSize(viewport)
    }
    const start = Date.now()
    for (let i = 1; i <= 6; i++) {
      const next = btn('Bắt đầu chặng ' + i)
      if (i > 1) {
        await next.or(btn('Chơi lại')).waitFor()
        if (await btn('Chơi lại').isVisible()) break
        if (win) {
          if (keyboard && i === 2) {
            await click('Đường Hồ Chí Minh')
            await click('Củng cố +15 và thưởng +10')
            await shot('sample-card')
          }
          const slot = [1, 2, 4, 5, 6, 6][i - 1]
          await click(new RegExp('Ô ' + slot + ' '))
          if ((await btn(/Khôi phục · 60/).isVisible()) && Number(await read('Hậu cần')) >= 60)
            await click(/Khôi phục · 60/)
          if ((await btn('Nâng cấp · 25').isVisible()) && Number(await read('Hậu cần')) >= 25)
            await click('Nâng cấp · 25')
        }
      }
      await click('Bắt đầu chặng ' + i)
      if (i === 1) {
        await metric('Giao hàng').getByText('1/18', { exact: true }).waitFor()
        if (win) {
          assert.notEqual(await read('Bảo vệ'), '20/40')
          await click('Tạm dừng')
          await p.getByText('Đã tạm dừng').waitFor()
          await shot('paused')
          await click('Tiếp tục')
        } else {
          assert.notEqual(await read('Độ bền'), '100/100')
        }
        await shot('running')
      }
      if (!win && i === 2) {
        await metric('Cứu nguy').getByText('2', { exact: true }).waitFor()
        await shot('rescue')
      }
    }
    await btn('Chơi lại').waitFor()
    const final = {
      device,
      keyboard,
      win,
      baseURL,
      errors,
      elapsed: Date.now() - start,
      hp: await read('Độ bền'),
      lives: await read('Cứu nguy'),
      delivered: await read('Giao hàng'),
      outcome: await p.locator('h2').innerText(),
    }
    results.push(final)
    console.log(final)
    await shot(win ? 'victory' : 'defeat')
    assert.equal(final.outcome, win ? 'Giữ vững tuyến đường' : 'Chưa hoàn thành')
    if (!win) assert.equal(final.lives, '0')
    await click('Chơi lại')
    assert.equal(await read('Hậu cần'), '120')
    assert.equal(await read('Độ bền'), '100/100')
    assert.deepEqual(errors, [])
    assert.ok(!violations.some(([, v]) => ['serious', 'critical'].includes(v)))
  } catch (e) {
    results.push({ device, errors, error: e.message })
    console.log(device, errors, e.message)
    await shot('failure')
    throw e
  } finally {
    await ctx.close()
  }
}
try {
  const settled = await Promise.allSettled([run(true), run(false)])
  for (const r of settled) if (r.status === 'rejected') throw r.reason
} finally {
  await browser.close()
  fs.mkdirSync(dir + '/test-results/e2e', { recursive: true })
  fs.writeFileSync(dir + '/test-results/e2e/' + metadata.run + '.json', JSON.stringify(results, null, 2))
  const file = dir + '/metadata.json'
  fs.writeFileSync(
    file,
    JSON.stringify(
      { ...(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : {}), ...metadata },
      null,
      2,
    ),
  )
}
