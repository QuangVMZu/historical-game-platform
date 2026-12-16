import { chromium, webkit, firefox } from 'playwright'
import { AxeBuilder } from '@axe-core/playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const dir = process.env.QA_DIR || '.local/gallery'
const meta = {
    run: process.env.RUN,
    requirements: Array.from({ length: 13 }, (_, i) => 'ART-' + String(i + 1).padStart(3, '0')),
  },
  rows = []
fs.mkdirSync(dir, { recursive: true })
let failed = 0
for (const type of [chromium, webkit, firefox]) {
  const name = type.name()
  const browser = await type.launch()
  try {
    const desktop = name === 'chromium'
    for (const [width, height, tier] of desktop
      ? [
          [1440, 900, 'high'],
          [1366, 768, 'medium'],
          [768, 1024, 'medium'],
          [390, 844, 'low'],
          [320, 640, 'low'],
          [844, 390, 'medium'],
        ]
      : [
          [1366, 768, 'high'],
          [390, 844, 'low'],
        ]) {
      const dpr = width < 500 ? 2 : 1
      const ctx = await browser.newContext({
        baseURL: 'http://127.0.0.1:4173',
        viewport: { width, height },
        hasTouch: width < 900,
        deviceScaleFactor: dpr,
      })
      const row = {
        name,
        version: browser.version(),
        width,
        height,
        tier,
        dpr,
        errors: [],
        checks: [],
        sizes: [],
        scans: [],
      }
      rows.push(row)
      const p = await ctx.newPage()
      p.setDefaultTimeout(10000)
      const btn = (label) => p.getByRole('button', { name: label, exact: typeof label === 'string' })
      const act = async (label) => (width < 900 ? btn(label).tap() : btn(label).press('Enter'))
      const shot = async (scene) => {
        const file = 'screenshots/' + name + '/' + width + '-' + scene + '.png'
        if (scene !== 'dialog') await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
        await p.screenshot({ path: dir + '/' + file, fullPage: scene !== 'dialog' })
        const extra = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        meta[file] = {
          scenario: scene,
          testCaseId: 'ART-012',
          browserDeviceViewport:
            name + ' ' + browser.version() + ' windows ' + width + 'x' + height + ' DPR ' + dpr,
          actualResult: 'overflow ' + extra + ' pixels',
        }
        row.sizes.push([scene, extra])
        assert.equal(extra, 0)
      }
      const scan = async (scene) => {
        const issues = (await new AxeBuilder({ page: p }).analyze()).violations.map((v) => [
          v.id,
          v.impact,
          v.nodes.map((n) => n.target),
        ])
        row.scans.push([scene, issues])
        assert.deepEqual(
          issues.filter((v) => ['serious', 'critical'].includes(v[1])),
          [],
        )
      }
      p.on('pageerror', (e) => row.errors.push(e.message))
      p.on('console', (m) => {
        if (m.type() === 'error') row.errors.push(m.text().slice(0, 150))
      })
      p.on('response', (r) => {
        if (r.status() >= 400) row.errors.push(new URL(r.url()).pathname)
      })
      const waitMap = async () =>
        p.waitForFunction(
          () =>
            document.querySelectorAll('.board canvas').length === 1 &&
            document.querySelector('.board canvas').getContext('2d').getImageData(128, 360, 1, 1)
              .data[0] > 150,
        )
      try {
        await p.goto('/settings')
        await p.getByLabel('Chất lượng đồ họa').selectOption(tier)
        await p.getByLabel('Nhạc nền', { exact: true }).press('ArrowRight')
        await shot('settings')
        if (desktop && width === 1440) await scan('settings')
        await p.goto('/practice')
        await waitMap()
        await p.locator('.game[data-quality=' + tier + ']').waitFor()
        await shot('field')
        await act('Tùy chỉnh trò chơi')
        await p.getByRole('dialog').waitFor()
        assert.equal(await p.getByLabel('Nhạc nền', { exact: true }).inputValue(), '33')
        await shot('dialog')
        if (desktop && width === 1440) await scan('dialog')
        await p.keyboard.press('Escape')
        await p.getByRole('dialog').waitFor({ state: 'hidden' })
        if (width >= 900)
          assert.ok(await btn('Tùy chỉnh trò chơi').evaluate((el) => document.activeElement === el))
        const canvas = p.locator('canvas')
        await canvas.scrollIntoViewIfNeeded()
        let box = await canvas.boundingBox()
        const point = async (x, y) =>
          width < 900
            ? p.touchscreen.tap(box.x + (x * box.width) / 960, box.y + (y * box.height) / 640)
            : p.mouse.click(box.x + (x * box.width) / 960, box.y + (y * box.height) / 640)
        await point(41, 170)
        await p.getByRole('alert').waitFor()
        await point(306, 300)
        await p.waitForFunction(
          () => document.querySelectorAll('.slots button')[1].getAttribute('aria-pressed') === 'true',
        )
        await act('Phóng to')
        await act('Thu nhỏ')
        await act(/Ô 1 /)
        const kind = width === 1440 ? 'Bảo vệ' : width === 768 ? 'Hậu cần' : 'Khôi phục'
        await act(new RegExp(kind + ' · '))
        await act('Nâng cấp · 25')
        await shot('deployed')
        if (desktop && width === 1440) await scan('deployed')
        await act('Bắt đầu chặng 1')
        if (width === 390) {
          await p.setViewportSize({ width: 844, height: 390 })
          await p.locator('canvas').scrollIntoViewIfNeeded()
          box = await canvas.boundingBox()
          await point(306, 300)
          await p.waitForFunction(
            () => document.querySelectorAll('.slots button')[1].getAttribute('aria-pressed') === 'true',
          )
          await p.setViewportSize({ width, height })
          row.checks.push('orientation tap')
        }
        await act('Tạm dừng')
        await shot('paused')
        await act('Tiếp tục')
        await p.waitForFunction(
          () => document.querySelector('[data-metric="Độ bền"]').textContent !== '100/100',
        )
        await act(/Ô 1 /)
        await shot('worn')
        await act('Sửa trạm · 12')
        await p.getByText(/Bền 60\/60/).waitFor()
        await shot('repair')
        await act('Tháo trạm · +' + (kind === 'Bảo vệ' ? 35 : kind === 'Hậu cần' ? 27 : 42))
        await act(/Hậu cần · 30/)
        await shot('replacement')
        await p.reload()
        await waitMap()
        assert.equal(await p.locator('main').getAttribute('data-quality'), tier)
        assert.deepEqual(row.errors, [])
        row.ok = true
        console.log('PASS', name, width, tier, row.checks, row.scans)
      } catch (e) {
        failed++
        row.problem = e.message.slice(0, 550)
        console.log('FAIL', name, width, row.problem, row.errors)
        await shot('failed').catch(() => {})
        if (process.env.FIRST) throw e
      } finally {
        await ctx.close()
        fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
        fs.writeFileSync(dir + '/gallery.json', JSON.stringify(rows, null, 2))
      }
    }
  } finally {
    await browser.close()
  }
}
assert.equal(failed, 0)
