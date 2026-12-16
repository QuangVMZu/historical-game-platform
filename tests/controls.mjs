import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const dir = process.env.QA_DIR || '.local/qa'
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('http://127.0.0.1:5173/tutorial')
  const get = (name) => page.getByRole('button', { name })
  const press = (name) => get(name).press('Enter')
  const canvas = page.locator('canvas')
  await page.waitForFunction(() => {
    const c = document.querySelector('canvas')?.getContext('2d')
    return c && c.getImageData(128, 360, 1, 1).data[0] > 150
  })
  await press('Phóng to')
  const box = await canvas.boundingBox()
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2, { steps: 15 })
  await page.mouse.up()
  await page.screenshot({ path: dir + '/screenshots/desktop/pan.png', fullPage: true })
  assert.equal(await get(/Ô 1 trống/).getAttribute('aria-pressed'), 'true')
  await press('Thu nhỏ')
  await press(/Bảo vệ · 45/)
  await press(/Nâng cấp · 25/)
  await press(/Nâng cấp · 40/)
  assert.ok(await get('Đã đạt cấp tối đa').isDisabled())
  await press('Tháo trạm · +55')
  assert.equal(await page.locator('[data-metric="Hậu cần"]').innerText(), '65')
  await press('Bắt đầu chặng 1')
  await page.getByText('1/18', { exact: true }).waitFor()
  const hp = page.locator('[data-metric="Độ bền"]')
  const before = await hp.innerText()
  assert.notEqual(before, '100/100')
  await press(/Sửa đường/)
  assert.equal(await hp.innerText(), '100/100')
  await page.screenshot({ path: dir + '/screenshots/desktop/repair.png', fullPage: true })
  assert.deepEqual(errors, [])
  console.log('PASS drag, keyboard, level 3, refund 55, repair', before, '=> 100/100')
  fs.mkdirSync(dir + '/test-results/e2e', { recursive: true })
  fs.writeFileSync(
    dir + '/test-results/e2e/controls.json',
    JSON.stringify({
      browser: browser.version(),
      before,
      after: await hp.innerText(),
      errors,
      time: new Date(),
    }),
  )
} finally {
  await browser.close()
}
