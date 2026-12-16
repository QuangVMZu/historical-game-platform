import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const out = process.env.QA_DIR || '.local/defense-controls'
const baseURL = process.env.APP_URL || 'http://127.0.0.1:4173'
if (!/^http:\/\/127\.0\.0\.1:(4173|6174|5173|6173)$/.test(baseURL)) throw Error('loopback only')
mkdirSync(out, { recursive: true })
const profile = mkdtempSync(resolve('.local/zoom-')),
  ext = profile + '/support'
mkdirSync(ext)
writeFileSync(
  ext + '/manifest.json',
  JSON.stringify({
    manifest_version: 3,
    name: 'Classroom zoom test',
    version: '1.0',
    background: { service_worker: 'zoom.js' },
  }),
)
writeFileSync(ext + '/zoom.js', 'chrome.runtime.onInstalled.addListener(()=>{});')
const ctx = await chromium.launchPersistentContext(profile + '/tmp', {
  channel: 'chromium',
  baseURL,
  viewport: { width: 1440, height: 900 },
  args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext],
  recordVideo: { dir: out + '/videos', size: { width: 1440, height: 900 } },
})
const p = ctx.pages()[0]
const report = {
  begin: new Date(),
  baseURL,
  browser: ctx.browser()?.version(),
  captures: [],
  api: [],
  axe: {},
  errors: [],
  keys: [],
  points: [],
}
const btn = (name) => p.getByRole('button', { name, exact: typeof name === 'string' })
const wait = (phase) => p.locator('main[data-phase="' + phase + '"]').waitFor({ timeout: 56000 })
const click = async (target) => {
  await target.waitFor()
  for (let n = 0; n < 60; n++) {
    if (await target.evaluate((t) => t === document.activeElement)) {
      const txt = await target.evaluate((t) => t.ariaLabel || t.innerText)
      report.keys.push({ txt, tab: n })
      await p.keyboard.press('Enter')
      return
    }
    await p.keyboard.press('Tab')
  }
  throw Error('Tab order ' + target)
}
const save = () => writeFileSync(out + '/controls.json', JSON.stringify(report, null, 2))
const snap = async (state) => {
  const path = 'screenshots/' + state + '.png'
  await p.screenshot({ path: out + '/' + path })
  const info = await p.evaluate(() => {
    const box = (s) => {
      const r = document.querySelector(s)?.getBoundingClientRect()
      return r && [r.x, r.y, r.width, r.height]
    }
    return {
      viewport: [innerWidth, innerHeight],
      dpr: devicePixelRatio,
      overflow: document.documentElement.scrollWidth - innerWidth,
      route: location.pathname,
      terrain: box('.df-surface canvas'),
      shell: box('.df-stage'),
      start: box('.df-start'),
      dialog: box('dialog[open]'),
      focus: document.activeElement.tagName,
    }
  })
  report.captures.push({ state, path, at: new Date(), ...info })
  save()
}
const check = async (state) => {
  const scan = await new AxeBuilder({ page: p })
    .setLegacyMode(true)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  report.axe[state] = {
    pass: scan.passes.length,
    incomplete: scan.incomplete.map((v) => v.id),
    violations: scan.violations.map((v) => [
      v.id,
      v.impact,
      v.nodes.map((n) => [n.target, n.failureSummary]),
    ]),
  }
  save()
}
const sizes = [
  [1912, 901],
  [1920, 1080],
  [1901, 908],
  [1440, 900],
  [1366, 768],
  [1280, 720],
  [1024, 768],
  [768, 1024],
  [844, 390],
  [390, 844],
  [360, 800],
  [320, 568],
]
async function matrix(state) {
  for (const [width, height] of sizes) {
    await p.setViewportSize({ width, height })
    await p.waitForTimeout(235)
    await snap(state + '-' + width)
    if (width === 320) await check(state + '-320')
  }
  await p.setViewportSize({ width: 1440, height: 900 })
  await check(state + '-1440')
  const extension =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 5000 }))
  async function zoom(level) {
    const factor = await extension.evaluate(async (level) => {
      const [tab] = await globalThis.chrome.tabs.query({ active: true, lastFocusedWindow: true })
      await globalThis.chrome.tabs.setZoom(tab.id, level)
      return globalThis.chrome.tabs.getZoom(tab.id)
    }, level)
    assert.equal(factor, level)
    await p.waitForTimeout(450)
  }
  await zoom(2)
  await snap(state + '-zoom')
  assert.equal(report.captures.at(-1).dpr, 2)
  await zoom(1)
  const style = await p.addStyleTag({ content: 'html{font-size:200%!important}' })
  await snap(state + '-text')
  await style.evaluate((e) => e.remove())
  await p.emulateMedia({ forcedColors: 'active', contrast: 'more', reducedMotion: 'reduce' })
  await snap(state + '-contrast')
  await p.emulateMedia({ forcedColors: 'none', contrast: 'no-preference', reducedMotion: 'reduce' })
}
p.on('pageerror', (err) => report.errors.push(err.message))
p.on('response', (res) => {
  if (res.url().endsWith('/api/v1/defense')) {
    const req = res.request().postDataJSON()
    report.api.push({ event: req.action?.type || req.op, status: res.status(), at: Date.now() })
  } else if (res.status() >= 400) report.errors.push(new URL(res.url()).pathname)
})
p.setDefaultTimeout(12500)
try {
  await p.goto('/guest?next=/defense/tutorial')
  await click(btn('Vào với vai trò khách'))
  await btn('Bắt đầu hướng dẫn').waitFor()
  await snap('intro')
  await click(btn('Bắt đầu hướng dẫn'))
  await click(btn('Xem đợt 1'))
  await click(btn('Trả lời để nhận quân phí'))
  await p.locator('.dv-question h2').waitFor()
  await matrix('quiz')
  const items = JSON.parse(readFileSync('content/defense/demo.json'))
  for (let i = 0; i < 3; i++) {
    const q = p.locator('.dv-question')
    const title = await q.locator('h2').innerText()
    const row = items.find((r) => r.prompt === title)
    const index = (await q.locator('label').allTextContents()).findIndex((v) =>
      v.endsWith(row.options[row.correct]),
    )
    assert.ok(index >= 0)
    await p.keyboard.press(String(index + 1))
    await snap('selected-' + i)
    await p.keyboard.press('Enter')
    await p.locator('.dv-answer[data-ok="true"]').waitFor()
    await snap('answer-' + i)
    if (!i) await check('feedback')
    await click(btn(i === 2 ? 'Bố trí lực lượng' : 'Câu tiếp theo'))
    if (i < 2)
      await p.waitForFunction((t) => document.querySelector('.dv-question h2')?.innerText !== t, title)
  }
  await wait('PREPARE')
  await p.locator('.df-start:enabled').waitFor()
  await matrix('prepare')
  await click(btn('Bật âm thanh'))
  await click(btn('Tắt âm thanh'))
  await click(btn('Tùy chỉnh'))
  await snap('settings')
  await click(btn('Đóng tùy chỉnh'))
  await click(btn('Phóng to'))
  await click(btn('Đặt lại góc nhìn'))
  await click(btn('Danh sách vị trí'))
  await snap('sites')
  await click(btn('Vị trí 1 · Trống'))
  await click(p.locator('[data-kind=MILITIA]'))
  await click(btn(/^Bố trí ·/))
  await btn(/Thu hồi/).waitFor()
  await snap('placed')
  await click(btn('Bắt đầu đợt 1'))
  await wait('ACTIVE')
  await p.waitForFunction(() => Number(document.querySelector('.df-stage')?.dataset.tick) > 13)
  await click(btn('Tạm dừng'))
  await btn('Tiếp tục').waitFor()
  await snap('paused')
  const tick = await p.locator('.df-stage').getAttribute('data-tick')
  await p.reload()
  await btn('Tiếp tục').waitFor()
  assert.equal(await p.locator('.df-stage').getAttribute('data-tick'), tick)
  await click(btn('Tiếp tục'))
  await wait('ACTIVE')
  await p.waitForFunction(() => Number(document.querySelector('.df-stage')?.dataset.tick) > 72)
  await snap('motion')
  await wait('WON')
  await p.locator('dialog[open] #df-title').waitFor()
  await snap('tutorial-won')
  await check('won')
  await click(p.getByRole('link', { name: 'Chơi chiến dịch' }))
  await btn('Bắt đầu chiến dịch').waitFor()
  await snap('history')
  assert.equal(report.api.filter((x) => x.event === 'ANSWER').length, 3)
  assert.deepEqual(report.errors, [])
  console.log(
    report.keys.length,
    'keyboard controls',
    report.captures.length,
    'screens',
    Object.entries(report.axe).map(([k, v]) => [k, v.violations.map((x) => x[0])]),
  )
  const overflow = report.captures
    .filter(
      (s) =>
        s.overflow > 1 || (s.start && (s.start[1] + s.start[3] > s.viewport[1] + 1 || s.start[1] < 0)),
    )
    .map((s) => s.state)
  assert.deepEqual(overflow, [])
  assert.deepEqual(
    Object.values(report.axe).flatMap((v) => v.violations.map((w) => w[0])),
    [],
  )
} catch (err) {
  await snap('failure').catch(() => {})
  throw err
} finally {
  report.end = new Date()
  save()
  await ctx.close()
}
