import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const dir = process.env.QA_DIR || '.local/qa/maps',
  run = process.env.RUN || 'maps'
const browser = await chromium.launch(),
  meta = { requirements: ['FR-03', 'FR-04', 'FR-06', 'NFR-08'], run },
  records = []
const names = ['Giữ mạch Trường Sơn', 'Bảo vệ Hà Nội', 'Tổng tiến công']
const issues = []
try {
  for (const [i, name] of names.entries()) {
    const ctx = await browser.newContext({
      baseURL: 'http://127.0.0.1:4173',
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
      hasTouch: true,
    })
    const p = await ctx.newPage(),
      btn = (name) => p.getByRole('button', { name })
    p.on('pageerror', (e) => issues.push(e.message))
    p.on('console', (m) => {
      if (m.type() === 'error') issues.push(m.text().slice(0, 150))
    })
    await p.goto('/guest?next=/campaigns')
    await btn('Vào với vai trò khách').click()
    await p.getByLabel('Chế độ').selectOption('practice')
    await btn(new RegExp(name)).click()
    await btn('Vào chương').click()
    await p.locator('canvas').waitFor()
    await p.waitForFunction(
      () => document.querySelector('canvas')?.getContext('2d').getImageData(128, 360, 1, 1).data[1] > 65,
    )
    await btn('Âm thanh').click()
    assert.equal(await btn('Âm thanh').getAttribute('aria-pressed'), 'true')
    await btn('Âm thanh').click()
    if (await btn('Bỏ qua').isVisible()) await btn('Bỏ qua').click()
    await btn('Phóng to').click()
    await btn('Thu nhỏ').click()
    for (const [device, width, height] of [
      ['desktop', 1440, 900],
      ['tablet', 768, 1024],
      ['mobile', 390, 844],
      ['narrow', 320, 640],
      ['landscape', 844, 390],
    ]) {
      await p.setViewportSize({ width, height })
      await btn(/Ô 2 /).tap()
      assert.equal(await btn(/Ô 2 /).getAttribute('aria-pressed'), 'true')
      await p.evaluate(() => scrollTo(0, 0))
      const path = 'screenshots/' + device + '/' + run + '-' + i + '.png'
      await p.screenshot({ path: dir + '/' + path, fullPage: true, animations: 'disabled' })
      meta[path] = {
        testCaseId: 'STORY-03',
        scenario: name + ' · HUD',
        browserDeviceViewport:
          'Chromium ' + browser.version() + ' ' + device + ' ' + width + 'x' + height + ' DPR 1',
      }
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      const { violations } = await new AxeBuilder({ page: p }).analyze()
      const bad = violations
        .filter((v) => ['critical', 'serious'].includes(v.impact))
        .map((v) => [v.id, v.nodes.map((n) => n.target)])
      if (overflow > 0 || bad.length) issues.push({ i, device, overflow, bad })
      records.push({ i, device, overflow, violations })
      console.log(
        name,
        device,
        overflow,
        violations.map((v) => v.id),
      )
    }
    await ctx.close()
  }
  assert.deepEqual(issues, [])
} finally {
  await browser.close()
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
  fs.writeFileSync(dir + '/' + run + '.json', JSON.stringify({ issues, records }, null, 2))
}
