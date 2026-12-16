import { duringPublication } from './pin-campaign.mjs'
import { respond } from './quiz-helper.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const baseURL = 'http://127.0.0.1:4173',
  dir = process.env.QA_DIR || '.local/qa',
  run = process.env.RUN || 'campaign'
const browser = await chromium.launch()
const results = [],
  meta = { requirements: ['FR-03', 'FR-04', 'FR-06'], run }
const labels = ['Giữ mạch Trường Sơn', 'Bảo vệ Hà Nội', 'Tổng tiến công']
async function journey(chapter, win, device) {
  const size = { desktop: [1440, 900], mobile: [390, 844], tablet: [768, 1024] }[device]
  const [width, height] = size
  const ctx = await browser.newContext({
    baseURL,
    viewport: { width, height },
    hasTouch: width < 1000,
    deviceScaleFactor: device === 'mobile' ? 2 : 1,
    reducedMotion: win && process.env.MOVIES ? 'no-preference' : 'reduce',
  })
  const p = await ctx.newPage(),
    errors = [],
    actions = []
  p.setDefaultTimeout(process.env.FULL ? 95000 : 22000)
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push([new URL(r.url()).pathname, r.status()])
  })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 150))
  })
  const btn = (name) => p.getByRole('button', { name, exact: typeof name === 'string' })
  const touch = async (loc) => (width < 1000 ? loc.tap() : loc.click())
  const click = async (name) => {
    actions.push(String(name))
    await touch(btn(name))
  }
  let i = chapter
  const shot = async (scene) => {
    const name =
      'screenshots/' + device + '/' + run + '-' + (win ? 'win' : 'loss') + '-' + i + '-' + scene + '.png'
    await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    await p.screenshot({ path: dir + '/' + name, fullPage: true })
    meta[name] = {
      testCaseId: 'STORY-03',
      scenario: scene,
      browserDeviceViewport:
        browser.version() +
        ' Chromium ' +
        width +
        'x' +
        height +
        ' ' +
        device +
        ' DPR ' +
        (device === 'mobile' ? 2 : 1),
    }
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow')
  }
  const metric = (name) => p.locator('[data-metric="' + name + '"]')
  const waitSave = async (name) => {
    const pending = p.waitForResponse(
      (r) => r.url().includes('/events') && r.request().method() === 'POST',
    )
    await click(name)
    const r = await pending
    assert.equal(r.status(), 200)
    await p.locator('fieldset:not([disabled])').waitFor()
  }
  try {
    await p.goto('/guest?next=/campaigns')
    await click('Vào với vai trò khách')
    await p.locator('.catalogue').waitFor()
    if (!win) await p.getByLabel('Chế độ').selectOption('practice')
    await click(new RegExp(labels[i]))
    await p.getByLabel('Độ khó').selectOption(win ? 'easy' : 'hard')
    await p.getByLabel('Thời lượng').selectOption(process.env.FULL ? 'full' : 'short')
    await shot('intro')
    await click('Vào chương')
    const end = win ? 3 : chapter + 1
    for (; i < end; i++) {
      const start = Date.now()
      await p.getByRole('heading', { name: labels[i], exact: true }).waitFor()
      await p.locator('canvas').waitFor()
      await p.waitForFunction(
        () =>
          document.querySelector('canvas')?.getContext('2d').getImageData(128, 360, 1, 1).data[1] > 65,
      )
      await shot('start')
      if (win && i === 0 && process.env.COMBAT_API) {
        const old = p.url()
        const supply = await metric('Hậu cần').innerText()
        await p.goto('/defense/tutorial')
        const make = p.waitForResponse(
          (response) =>
            response.url().endsWith('/api/v1/defense') &&
            response.request().postDataJSON()?.op === 'CREATE',
        )
        await click('Bắt đầu hướng dẫn')
        const { data: modern, requestId } = await (await make).json()
        assert.equal(modern.mode, 'tutorial')
        assert.equal(modern.pins.rules, '2.1')
        await btn('Xem đợt 1').waitFor()
        const personal = p.waitForResponse(
          (response) =>
            response.url().endsWith('/sessions/' + old.split('/').at(-1)) &&
            response.request().method() === 'GET',
        )
        await p.goto(old)
        const { data: legacy, requestId: restored } = await (await personal).json()
        assert.equal(legacy.preset.mode, 'campaign')
        assert.equal(legacy.state.phase, 'READY')
        assert.equal(legacy.revision, 0)
        assert.equal(legacy.learning.version, 'demo-1')
        await p.locator('canvas').waitFor()
        assert.equal(await metric('Hậu cần').innerText(), supply)
        await shot('return-after-tutorial')
        fs.writeFileSync(
          dir + '/version-separation.json',
          JSON.stringify(
            {
              requestId,
              restored,
              v2: modern.pins,
              v1: legacy.learning.version,
              revision: legacy.revision,
              supply,
            },
            null,
            2,
          ),
        )
      }
      if (win && process.env.MOVIES)
        await p.locator('canvas').evaluate((canvas) => {
          const stream = canvas.captureStream(25)
          const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
          const chunks = []
          recorder.addEventListener('dataavailable', (e) => chunks.push(e.data))
          window.endCapture = () =>
            new Promise((resolve) => {
              recorder.onstop = async () => {
                const reader = new FileReader()
                reader.onload = () => resolve(reader.result.split(',')[1])
                reader.readAsDataURL(new Blob(chunks, { type: 'video/webm' }))
                stream.getTracks().forEach((t) => t.stop())
              }
              recorder.stop()
            })
          recorder.start()
        })
      if (i === 2 && win) await waitSave(/Tăng tốc · 15/)
      for (let j = 0; j < 6; j++) {
        if ([1, 3, 5].includes(j)) {
          const quiz = p.locator('[data-question]')
          await quiz.or(btn('Chơi lại chương')).waitFor()
          if (await quiz.isVisible()) {
            await shot('question-' + j)
            if (win && j === 1) {
              const prompt = await quiz.locator('h1').innerText()
              await p.reload()
              assert.equal(await quiz.locator('h1').innerText(), prompt)
            }
            const type = await respond(p, win)
            await shot('card-' + j)
            actions.push(type)
            const pick = quiz.locator('[data-card]').first()
            await touch(pick)
            await p.locator('canvas').waitFor()
            if (win && process.env.MOVIES) {
              if (j === 1) await click('Âm thanh')
              await p.waitForFunction(
                () =>
                  document
                    .querySelector('button[aria-label="Âm thanh"]')
                    ?.getAttribute('aria-pressed') === 'true',
              )
              actions.push('sound-' + i + '-' + j)
            }
          }
        }
        const button = btn('Bắt đầu chặng ' + (j + 1))
        await button.or(btn('Chơi lại chương')).waitFor()
        if (await btn('Chơi lại chương').isVisible()) break
        if (win) {
          const slot = [
            [1, 2, 4, 5, 6, 6],
            [1, 2, 3, 4, 5, 6],
            [1, 2, 2, 4, 5, 6],
          ][i][j]
          await click(new RegExp('Ô ' + slot + ' '))
          const protect = i === 1 && j % 2 === 1,
            build = protect ? /Bảo vệ · 45/ : /Khôi phục · 60/
          if (
            (await btn(build).isVisible()) &&
            Number(await metric('Hậu cần').innerText()) >= (protect ? 45 : 60)
          )
            await waitSave(build)
          if (
            (await btn('Nâng cấp · 25').isVisible()) &&
            Number(await metric('Hậu cần').innerText()) >= 25
          )
            await waitSave('Nâng cấp · 25')
          if (
            Number((await metric('Độ bền').innerText()).split('/')[0]) <= 95 &&
            Number(await metric('Hậu cần').innerText()) >= 15 &&
            (await btn('Sửa đường +25').isEnabled())
          )
            await waitSave('Sửa đường +25')
        }
        await waitSave('Bắt đầu chặng ' + (j + 1))
        if (j === 0) {
          await p.waitForFunction(() => parseFloat(document.querySelector('progress').value) > 0.045)
          await shot('moving')
          if (win && process.env.MOVIES) {
            await p.waitForFunction(() => document.querySelector('progress').value > 0.32)
            await shot('activity')
            const capture = await p.evaluate(() => window.endCapture())
            const movie = 'video/chapter-' + i + '.webm'
            fs.mkdirSync(dir + '/video', { recursive: true })
            fs.writeFileSync(dir + '/' + movie, Buffer.from(capture, 'base64'))
            meta[movie] = {
              scenario: 'moving chapter ' + i,
              browserDeviceViewport: 'Chromium ' + browser.version() + ' 1440x900 · canvas 960x640',
              testCaseId: 'ART-003',
            }
          }
          if (win) {
            const supplies = await metric('Hậu cần').innerText()
            await p.reload()
            await p.locator('canvas').waitFor()
            assert.equal(await metric('Hậu cần').innerText(), supplies)
            await shot('reload')
          }
        }
      }
      await btn('Chơi lại chương').waitFor()
      const outcome = await p.locator('h1').innerText()
      await shot('debrief')
      if (process.env.REPLAY) {
        await click('Xem bản ghi')
        await p.locator('.recording canvas').waitFor()
        await click('Đến cuối')
        await p.getByText(/Kết quả đã đối chiếu/).waitFor()
        await shot('playback')
        await click('Đóng bản ghi')
      }
      const record = {
        device,
        i,
        expected: win,
        outcome,
        elapsed: Date.now() - start,
        score: await p.locator('.breakdown').innerText(),
        actions: [...actions],
        errors: [...errors],
      }
      console.log(record)
      results.push(record)
      assert.equal(
        outcome,
        win ? (i === 2 ? 'Hoàn thành chiến dịch' : 'Hoàn thành chương') : 'Chưa hoàn thành',
      )
      assert.deepEqual(errors, [])
      if (win)
        assert.ok(
          record.score.includes((i + 1) * 3 + ' đúng · 0 sai · ' + (6 - i * 3) + ' chưa trả lời'),
          record.score,
        )
      if (win && i === 0 && process.env.PIN_RELEASE === 'yes') {
        const proof = await duringPublication(async () => {
          const request = p.waitForResponse(
            (r) => r.request().method() === 'POST' && r.url().endsWith('/sessions'),
          )
          await click('Chương tiếp theo')
          const s = (await (await request).json()).data
          return { version: s.learning.version, previous: s.learning.previous.length }
        })
        fs.writeFileSync(dir + '/pin-check.json', JSON.stringify(proof, null, 2))
      } else if (win && i < 2) await click('Chương tiếp theo')
      else {
        await click('Chơi lại chương')
        await p.locator('canvas').waitFor()
        assert.equal(await metric('Hậu cần').innerText(), '120')
        await shot('retry')
      }
    }
  } catch (e) {
    console.log(device, i, errors, e.message)
    results.push({ device, i, errors, error: e.message, actions })
    await shot('failure')
    throw e
  } finally {
    await ctx.close()
  }
}
try {
  const jobs = process.env.ONLY_WIN
    ? [journey(0, true, 'desktop')]
    : [
        journey(0, true, 'desktop'),
        journey(0, false, 'mobile'),
        journey(1, false, 'tablet'),
        journey(2, false, 'mobile'),
      ]
  const records = await Promise.allSettled(jobs)
  for (const r of records) if (r.status === 'rejected') throw r.reason
} finally {
  await browser.close()
  fs.mkdirSync(dir + '/test-results/e2e', { recursive: true })
  fs.writeFileSync(dir + '/test-results/e2e/' + run + '.json', JSON.stringify(results, null, 2))
  const file = dir + '/metadata.json'
  fs.writeFileSync(
    file,
    JSON.stringify(
      { ...(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : {}), ...meta },
      null,
      2,
    ),
  )
}
