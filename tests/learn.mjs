import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { respond } from './quiz-helper.mjs'
const dir = process.env.QA_DIR || '.local/qa',
  run = process.env.RUN || 'learn',
  meta = { requirements: ['FR-05', 'NFR-08'], run }
const browser = await chromium.launch(),
  records = [],
  issues = []
try {
  for (const [device, width, height] of [
    ['desktop', 1366, 768],
    ['mobile', 360, 800],
  ]) {
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:4173',
      viewport: { width, height },
      hasTouch: width < 500,
      reducedMotion: 'reduce',
    })
    const p = await context.newPage()
    p.setDefaultTimeout(10000)
    p.on('console', (m) => {
      if (m.type() === 'error') issues.push(m.text().slice(0, 125))
    })
    p.on('pageerror', (e) => issues.push(e.message))
    const shot = async (scenario) => {
      const file = 'screenshots/' + device + '/' + run + '-' + scenario + '.png'
      await p.screenshot({ path: dir + '/' + file, fullPage: true })
      meta[file] = {
        testCaseId: 'LEARN-04',
        scenario,
        browserDeviceViewport:
          'Chromium ' + browser.version() + ' ' + width + 'x' + height + ' ' + device + ' DPR 1',
      }
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    try {
      await p.goto('/guest?next=/campaigns')
      await p.getByRole('button', { name: 'Vào với vai trò khách' }).click()
      await p.getByRole('button', { name: 'Ôn lịch sử Việt Nam' }).click()
      const covered = new Set()
      for (let i = 0; i < 30; i++) {
        const lesson = p.locator('[data-question]')
        await lesson.locator('form').waitFor()
        const type = await lesson.getAttribute('data-question')
        if (['image', 'map'].includes(type))
          await p.evaluate(() => Promise.all([...document.images].map((img) => img.decode())))
        if (!covered.has(type)) {
          await shot(type)
          const report = await new AxeBuilder({ page: p }).analyze()
          for (const v of report.violations)
            if (['serious', 'critical'].includes(v.impact))
              issues.push([type, v.id, v.nodes.map((n) => n.target)])
          covered.add(type)
        }
        const row = await respond(p)
        assert.equal(type, row)
        if (i === 0) await shot('explanation')
        await p.getByRole('button', { name: 'Tiếp theo' }).click()
        records.push({ device, type, i })
      }
      await p.getByText('Đã ôn xong').waitFor()
      await shot('finish')
      assert.equal(covered.size, 10)
      assert.ok((await p.locator('main').innerText()).includes('30/30'))
      console.log(device, covered.size, 'types, 30 correct')
    } catch (e) {
      await shot('error')
      throw e
    } finally {
      await context.close()
    }
  }
  assert.deepEqual(issues, [])
} finally {
  await browser.close()
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
  fs.writeFileSync(dir + '/study.json', JSON.stringify({ records, issues }, null, 2))
  console.log('attempts', records.length, issues)
}
