import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { items } from './quiz-helper.mjs'
const browser = await chromium.launch(),
  dir = process.env.QA_DIR || '.local/qa',
  meta = { run: process.env.RUN || 'conference', requirements: ['FR-05', 'FR-13'] },
  issues = []
const context = await browser.newContext({
  viewport: { width: 1024, height: 768 },
  baseURL: 'http://127.0.0.1:4173',
})
const p = await context.newPage()
p.on('pageerror', (e) => issues.push(e.message))
const press = (name) => p.getByRole('button', { name, exact: typeof name === 'string' }).press('Enter')
const snap = async (scene) => {
  const file = 'screenshots/laptop/' + scene + '.png'
  await p.screenshot({ path: dir + '/' + file, fullPage: true })
  meta[file] = {
    testCaseId: 'LEARN-04',
    scenario: scene,
    browserDeviceViewport: 'Chromium ' + browser.version() + ' 1024x768 laptop DPR 1',
  }
}
try {
  await p.goto('/guest?next=/campaigns')
  await press('Vào với vai trò khách')
  await p.getByLabel('Thời lượng').selectOption('short')
  await press('Vào chương')
  await p.locator('canvas').waitFor()
  await press('Bắt đầu chặng 1')
  await p.locator('.lesson').waitFor()
  const start = Date.now()
  await p.getByText('Xem giải thích', { exact: true }).waitFor({ timeout: 67000 })
  await snap('expired')
  await press('Xem giải thích')
  await p.getByText('Chưa trả lời', { exact: true }).waitFor()
  await press(/Tiếp sức/)
  await p.getByRole('button', { name: 'Bắt đầu chặng 2' }).waitFor()
  console.log('Real-time expiry followed by fallback', Date.now() - start)
  await p.goto('/campaigns')
  await press('Ôn lịch sử Việt Nam')
  await p.locator('.choice').first().waitFor()
  const prompt = await p.locator('h1').innerText()
  const good = items.find((r) => r.prompt === prompt).rubric.answers[0]
  const choices = await p.locator('.choice').allTextContents()
  await p
    .locator('.choice')
    .nth(choices.findIndex((t) => !t.endsWith(good)))
    .press('Enter')
  await press('Gửi câu trả lời')
  await p.getByText('Cùng xem lại').waitFor()
  await snap('wrong')
  await p.reload()
  await p.getByText('Cùng xem lại').waitFor()
  await press('Tiếp theo')
  await p.locator('.choice').first().waitFor()
  assert.notEqual(await p.locator('h1').innerText(), prompt)
  await p.goto('/tutorial')
  await p.locator('canvas').waitFor()
  await press('Bắt đầu chặng 1')
  await p.getByText(/Hội nghị mẫu · VN01/).waitFor()
  await snap('sample')
  const measure = async () => Number(await p.locator('[data-metric="Hậu cần"]').innerText())
  const v = await measure()
  await press('Đường Hồ Chí Minh')
  await press(/Hậu cần \+20/)
  assert.equal(await measure(), v + 30)
  await snap('reward')
  console.log('Practice wrong with reload, tutorial sample and credit PASS', v, v + 30)
  assert.deepEqual(issues, [])
} finally {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
  await browser.close()
}
