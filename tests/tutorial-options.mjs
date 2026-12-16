import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const dir = process.env.QA_DIR || '.local/qa/tutorial-options'
const browser = await chromium.launch()
const p = await browser.newPage({
  baseURL: 'http://127.0.0.1:4173',
  viewport: { width: 1366, height: 768 },
})
const meta = { run: process.env.RUN || 'tutorial-options', requirements: ['FR-01', 'FR-04', 'FR-05'] },
  assertions = [],
  errors = []
p.on('pageerror', (e) => errors.push(e.message))
const measure = async () => Number(await p.locator('[data-metric="Hậu cần"]').innerText())
const click = (name) => p.getByRole('button', { name, exact: true }).click()
try {
  for (const skip of [true, false]) {
    await p.goto('/tutorial')
    await p.locator('canvas').waitFor()
    await click('Ẩn gợi ý')
    await click('Gợi ý')
    await click('Bắt đầu chặng 1')
    await p.getByText(/Hội nghị mẫu · VN01/).waitFor()
    const before = await measure()
    if (skip) await click('Bỏ qua hội nghị mẫu')
    else {
      await click('Đường Hùng Vương')
      await p.getByText(/Cùng xem lại/).waitFor()
      await click('Tiếp sức +5')
    }
    await p.getByText(/Hội nghị mẫu · VN01/).waitFor({ state: 'hidden' })
    const after = await measure()
    assert.equal(after, before + (skip ? 0 : 5))
    const shot = 'screenshots/laptop/' + (skip ? 'skipped' : 'fallback') + '.png'
    await p.screenshot({ path: dir + '/' + shot, fullPage: true })
    meta[shot] = {
      scenario: skip ? 'Bỏ qua câu mẫu' : 'Thẻ sau khi trả lời sai',
      testCaseId: 'RC-TUTORIAL',
      browserDeviceViewport: 'Chromium ' + browser.version() + ' 1366x768',
    }
    await click('Bắt đầu chặng 2')
    await p.getByRole('button', { name: 'Đang vận chuyển' }).waitFor()
    assertions.push({ skip, before, after, next: true, time: new Date() })
  }
  assert.deepEqual(errors, [])
  console.log('PASS', assertions)
} finally {
  await browser.close()
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
  fs.writeFileSync(dir + '/choices.json', JSON.stringify({ assertions, errors }, null, 2))
}
