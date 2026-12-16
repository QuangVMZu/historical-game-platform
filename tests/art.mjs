import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const dir = process.env.QA_DIR || '.local/qa/CR-ART-001',
  run = process.env.RUN || 'art'
const browser = await chromium.launch()
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 950 },
  recordVideo: { dir: dir + '/video', size: { width: 1440, height: 950 } },
})
const page = await ctx.newPage(),
  errors = [],
  timeline = [],
  start = Date.now()
const meta = {
  run,
  requirements: ['ART-001', 'ART-002', 'ART-003', 'ART-004', 'ART-005', 'ART-007', 'ART-013'],
}
const describe = (scenario) => ({
  scenario,
  testCaseId: 'ART-05',
  browserDeviceViewport: 'Chromium ' + browser.version() + ' 1440x950 DPR 1',
})
const press = (name) => page.getByRole('button', { name }).press('Enter')
const digest = async () =>
  createHash('sha256')
    .update(await page.locator('canvas').evaluate((canvas) => canvas.toDataURL('image/png')))
    .digest('hex')
const shot = async (scene) => {
  const file = 'screenshots/desktop/' + scene + '.png'
  const stamp = Date.now() - start
  await page.screenshot({ path: dir + '/' + file, fullPage: false })
  meta[file] = describe(scene)
  timeline.push({
    scene,
    ms: stamp,
    supplies: await page.locator('[data-metric="Hậu cần"]').innerText(),
    hash: await digest(),
  })
}
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(r.status())
})
try {
  await page.goto('http://127.0.0.1:4173/practice')
  await page.waitForFunction(
    () => document.querySelector('canvas')?.getContext('2d').getImageData(128, 360, 1, 1).data[1] > 65,
  )
  await shot('cards')
  await page.waitForTimeout(700) // Capture the unoccupied route before deployment.
  await press(/Hậu cần · 30/)
  await shot('placed')
  await press('Nâng cấp · 25')
  await shot('enhanced')
  await press('Nâng cấp · 40')
  await shot('full')
  await press('Bắt đầu chặng 1')
  await page.waitForTimeout(950)
  await shot('drive')
  await page.waitForFunction(
    () => Number(document.querySelector('[data-metric="Hậu cần"]').innerText) > 25,
  )
  await shot('supply')
  await page.waitForTimeout(600) // Record the full duration of the resource animation.
  await press('Tạm dừng')
  await shot('freeze')
  await page.waitForTimeout(1050)
  await shot('still')
  assert.equal(timeline.at(-1).hash, timeline.at(-2).hash)
  await press('Tiếp tục')
  await page.waitForTimeout(1600)
  await shot('resume')
  assert.notEqual(timeline.at(-1).hash, timeline.at(-2).hash)
  await page.getByRole('button', { name: 'Bắt đầu chặng 2' }).waitFor()
  await shot('arrived')
  await page.waitForTimeout(900) // Keep the arrival feedback on screen in the recording.
  await shot('settled')
  assert.equal(timeline.find((r) => r.scene === 'supply').supplies, '34')
  assert.deepEqual(errors, [])
  console.log('PASS placement, upgrading, driving, +9, pause pixel equality, resume', timeline.length)
} finally {
  const video = page.video()
  await ctx.close()
  const rel = 'video/' + (await video.path()).split(/[\\/]/).at(-1)
  meta[rel] = describe('Gameplay capture')
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
  fs.writeFileSync(dir + '/timeline.json', JSON.stringify({ timeline, rel, errors }, null, 2))
  await browser.close()
}
