import assert from 'node:assert/strict'
import fs from 'node:fs'
import { chromium } from 'playwright'
import { createHash } from 'node:crypto'
const out = process.env.QA_DIR || '.local/resilience'
const browser = await chromium.launch()
const ctx = await browser.newContext({
  baseURL: process.env.DEV ? 'http://127.0.0.1:5173' : 'http://127.0.0.1:4173',
  hasTouch: true,
  deviceScaleFactor: 2,
  viewport: { width: 390, height: 844 },
  recordVideo: { dir: out + '/videos', size: { width: 390, height: 844 } },
})
const page = await ctx.newPage()
const report = {
  begin: new Date(),
  browser: browser.version(),
  api: [],
  errors: [],
  captures: [],
  steps: [],
}
const record = (step) => report.steps.push({ step, at: new Date() })
const items = JSON.parse(fs.readFileSync('content/defense/demo.json'))
const digest = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const q = page.locator('.dv-question')
const tap = (name) => page.getByRole('button', { name, exact: typeof name === 'string' }).tap()
const wait = (phase) => page.locator('[data-phase="' + phase + '"]').waitFor({ timeout: 56000 })
const save = async (state) => {
  const path = 'screenshots/' + state + '.png'
  await page.screenshot({ path: out + '/' + path })
  report.captures.push({
    state,
    path,
    at: new Date(),
    route: new URL(page.url()).pathname,
    viewport: page.viewportSize(),
    dpr: 2,
  })
}
page.on('pageerror', (e) => report.errors.push(e.message))
let drop = true,
  commit,
  ack
const accepted = new Promise((done) => {
  commit = done
})
const unblock = new Promise((done) => {
  ack = done
})
await page.route('**/api/v1/defense', async (route) => {
  const req = route.request(),
    cmd = req.postDataJSON(),
    op = cmd.action?.type || cmd.op
  const r = await route.fetch()
  const { data } = await r.json()
  const row = {
    op,
    at: new Date(),
    key: digest(req.headers()['idempotency-key']),
    requestId: r.headers()['x-request-id'],
    status: r.status(),
    tick: data?.battle?.tick,
    phase: data?.battle?.phase,
    question: data?.question?.id,
    rev: data?.revision,
    answers: data?.answers?.length,
    credits: data?.battle?.credits,
    digest: digest(data ?? null),
  }
  report.api.push(row)
  if (op === 'ANSWER' && drop) {
    drop = false
    row.dropped = true
    commit(row)
    await unblock
    return route.abort('connectionreset')
  }
  await route.fulfill({ response: r })
})
const choice = async () => {
  const title = await q.locator('h2').innerText()
  const item = items.find((v) => v.prompt === title)
  const n = (await q.locator('label').allTextContents()).findIndex((s) =>
    s.endsWith(item.options[item.correct]),
  )
  assert.ok(n >= 0)
  await q.locator('label').nth(n).tap()
}
try {
  await page.goto('/guest?next=/defense')
  await tap('Vào với vai trò khách')
  await tap('Bắt đầu chiến dịch')
  await tap('Xem đợt 1')
  await tap('Trả lời để nhận quân phí')
  await q.waitFor()
  const identity = report.api.at(-1).question
  assert.ok(identity)
  await page.reload()
  await q.waitFor()
  assert.equal(report.api.at(-1).question, identity)
  record('refresh before submission')
  await choice()
  await tap('Xác nhận')
  const first = await accepted
  assert.equal(first.status, 200)
  assert.equal(first.credits, 140)
  await q.getByText(/Đang gửi/).waitFor()
  await page.keyboard.press('Enter')
  await save('pending')
  ack()
  await q.getByText('Gửi lại').waitFor()
  await save('lost')
  await tap('Gửi lại')
  await q.locator('.dv-answer').waitFor()
  const received = report.api.filter((r) => r.op === 'ANSWER')
  assert.equal(received.length, 2)
  assert.equal(first.digest, received[1].digest)
  assert.equal(first.key, received[1].key)
  assert.equal(received[1].answers, 1)
  await save('recovered')
  await page.reload()
  await q.locator('.dv-answer').waitFor()
  assert.equal(report.api.at(-1).credits, 140)
  assert.equal(report.api.at(-1).question, identity)
  record('same receipt and retained feedback after reload')
  await tap('Câu tiếp theo')
  await q.locator('input:enabled').first().waitFor()
  await tap('Bỏ qua')
  await save('confirm-skip')
  await tap('Xác nhận bỏ qua')
  await q.getByText('Đã bỏ qua').waitFor()
  assert.equal(report.api.at(-1).credits, 140)
  await tap('Câu tiếp theo')
  await q.locator('input:enabled').first().waitFor()
  await choice()
  await tap('Xác nhận')
  await tap('Bố trí lực lượng')
  await wait('PREPARE')
  const canvas = page.locator('.df-surface canvas')
  await page.waitForFunction(() => document.querySelector('.df-surface canvas')?.dataset.sites)
  const anchors = () => canvas.evaluate((el) => JSON.parse(el.dataset.sites))
  const original = await anchors()
  await page.evaluate(() => {
    window._touchLog = []
    for (const name of ['pointerdown', 'pointerup', 'click', 'pointercancel', 'touchstart', 'touchend'])
      document.addEventListener(
        name,
        (e) =>
          window._touchLog.push([
            name,
            e.target.tagName,
            e.target.closest('button')?.ariaLabel,
            e.timeStamp,
            e.isTrusted,
          ]),
        true,
      )
  })
  await tap('Phóng to')
  await page.waitForTimeout(350)
  const rect = await canvas.boundingBox()
  const client = await ctx.newCDPSession(page)
  const touch = (type, dx = 0) =>
    client.send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        type === 'touchEnd'
          ? []
          : [{ x: rect.x + rect.width / 2 + dx, y: rect.y + rect.height / 2, id: 4 }],
    })
  const zoomed = await anchors()
  await touch('touchStart')
  for (let i = 1; i <= 6; i++) await touch('touchMove', 10 * i)
  await touch('touchEnd')
  await page.waitForTimeout(300)
  assert.notDeepEqual(await anchors(), zoomed)
  assert.ok(!(await page.getByText(/Hãy chọn lực lượng/).isVisible()))
  await save('drag')
  await client.detach()
  await tap('Đặt lại góc nhìn')
  await page.waitForTimeout(800)
  report.touch = await page.evaluate(() => window._touchLog)
  report.reset = await anchors()
  assert.ok(await page.getByRole('button', { name: 'Thu nhỏ' }).isDisabled())
  await page.waitForFunction(
    (s) => document.querySelector('.df-surface canvas')?.dataset.sites === s,
    JSON.stringify(original),
    { timeout: 5000 },
  )
  assert.deepEqual(await anchors(), original)
  await tap('Chọn quân')
  await save('drawer')
  await page.locator('[data-kind=MILITIA]').tap()
  await page.getByText('Chọn vị trí trên bản đồ').waitFor()
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  const { x, y } = (await anchors())[0]
  await canvas.tap({ position: { x, y } })
  await tap(/^Bố trí ·/)
  await page.getByText('Thu hồi +15').waitFor()
  assert.equal(report.api.at(-1).credits, 160)
  await save('after-tap')
  await tap('Bắt đầu đợt 1')
  await wait('ACTIVE')
  await page.waitForFunction(() => Number(document.querySelector('main').dataset.tick) > 19)
  const before = Number(await page.locator('main').getAttribute('data-tick'))
  const spare = await ctx.newPage()
  await spare.bringToFront()
  if (process.env.MULTITAB === '1') {
    const received = []
    spare.on('response', async (r) => {
      if (r.url().endsWith('/api/v1/defense') && r.ok()) {
        const { data } = await r.json()
        if (data.battle)
          received.push({
            requestId: r.headers()['x-request-id'],
            tick: data.battle.tick,
            credits: data.battle.credits,
            hp: data.battle.hp,
            revision: data.revision,
            phase: data.battle.phase,
          })
      }
    })
    await spare.goto(page.url())
    await spare.locator('.df-stage[data-phase="ACTIVE"]').waitFor({ timeout: 12000 })
    await spare.waitForFunction(
      (t) => Number(document.querySelector('.df-stage').dataset.tick) > t,
      before,
    )
    assert.ok(received.length && received.at(-1).credits === 160)
    await spare.getByRole('button', { name: 'Tạm dừng', exact: true }).click()
    await spare.getByRole('button', { name: 'Tiếp tục', exact: true }).waitFor()
    const frozen = Number(await spare.locator('.df-stage').getAttribute('data-tick'))
    assert.ok(frozen > before)
    await page.bringToFront()
    await page.reload()
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).waitFor()
    assert.equal(Number(await page.locator('.df-stage').getAttribute('data-tick')), frozen)
    await save('second-tab-pause')
    await tap('Tiếp tục')
    await wait('ACTIVE')
    report.secondTab = { received, before, frozen, resumed: report.api.at(-1).tick }
    assert.equal(report.api.at(-1).credits, 160)
    record('shared pause in second tab and resume in first')
  }
  await page.waitForTimeout(1600)
  await spare.close()
  await page.bringToFront()
  await page.setViewportSize({ width: 844, height: 390 })
  await page.reload()
  await wait('ACTIVE')
  const after = report.api.at(-1)
  assert.ok(after.tick > before && after.credits === 160)
  await save('landscape-reload')
  await page.setViewportSize({ width: 390, height: 844 })
  await wait('SETTLE')
  await save('settled')
  assert.equal(report.api.at(-1).answers, 3)
  assert.ok(report.api.every((r) => r.status === 200))
  assert.deepEqual(report.errors, [])
  record('resume active and settle')
  console.log(
    'PASS',
    report.api.length,
    report.steps.map((r) => r.step),
  )
} catch (e) {
  await save('failure').catch(() => {})
  throw e
} finally {
  ack()
  report.end = new Date()
  fs.writeFileSync(out + '/resilience.json', JSON.stringify(report, null, 2))
  await ctx.close()
  await browser.close()
}
