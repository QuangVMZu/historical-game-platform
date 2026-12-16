// Adapted from tests/edu-solo.mjs. Use disposable V2.3 identities and the served build.
import { chromium } from 'playwright'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { bank, read, sha, release as version, payload } from './oracle.mjs'
import { safeFailure } from './probe.mjs'
import assert from 'node:assert/strict'
const items = bank()
const journey = process.argv[2] ?? 'full'
assert.ok(['full', 'retry', 'mobile', 'tutorial'].includes(journey))
const profile = process.argv[3] ?? 'test'
assert.ok(['test', 'hybrid-local'].includes(profile))
const baseURL = profile === 'test' ? 'http://127.0.0.1:4173' : 'http://127.0.0.1:8974'
const runtime = read('.local/v23/runtime/' + profile + '/instance.json')
assert.equal(runtime.profile, profile)
assert.equal(runtime.origin, baseURL)
assert.equal(runtime.projectId, profile === 'test' ? 'demo-hanh-trinh' : 'demo-ht-hybrid23')
const health = await fetch(baseURL + '/api/v1/health', {
  redirect: 'error',
  signal: AbortSignal.timeout(5000),
})
assert.equal(health.status, 200)
assert.ok(runtime.buildId && runtime.buildId === health.headers.get('x-build-id'))
const run = 'J02-' + journey + '-' + Date.now() + '-' + randomUUID().slice(0, 6)
const out = 'artifacts/qa/defense-v2_3/P10/' + run
mkdirSync(out + '/screenshots', { recursive: true })
console.log('START', run)
const touch = journey === 'mobile'
const w = touch ? 390 : 1912,
  h = touch ? 844 : 901
const browser = await chromium.launch()
const context = await browser.newContext({
  baseURL,
  serviceWorkers: 'block',
  viewport: { width: w, height: h },
  hasTouch: true,
  deviceScaleFactor: touch ? 2 : 1,
})
const p = await context.newPage()
if (touch) await (await context.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: 3 })
const proof = {
  run,
  journey,
  profile,
  buildId: runtime.buildId,
  status: 'RUNNING',
  origin: baseURL,
  projectId: runtime.projectId,
  payload,
  command: ['node', 'tools/v23/class/solo.mjs', journey, profile],
  source: sha(readFileSync(process.argv[1])),
  clock: '1x',
  version,
  browser: 'chromium ' + browser.version(),
  baseURL,
  begin: new Date(),
  viewport: [w, h],
  dpr: touch ? 2 : 1,
  cpu: touch ? 3 : 1,
  slots: [],
  captures: [],
  actions: [],
  errors: [],
  api: [],
  waves: [],
}
const action = (t) => proof.actions.push({ action: t, at: Date.now() })
p.setDefaultTimeout(60000)
p.on('pageerror', (e) => proof.errors.push(safeFailure(e)))
await context.route('**/*', (route) => {
  const url = new URL(route.request().url())
  if (url.origin === baseURL || ['data:', 'blob:'].includes(url.protocol)) return route.continue()
  proof.errors.push('external')
  return route.abort()
})
p.on('response', (res) => {
  if (res.url().endsWith('/api/v1/defense')) {
    const cmd = res.request().postDataJSON()
    if (res.headers()['x-build-id'] !== runtime.buildId || !res.headers()['x-request-id'])
      proof.errors.push('unverified build')
    proof.api.push({
      at: Date.now(),
      op: cmd.action?.type ?? cmd.op,
      status: res.status(),
      correlation: res.headers()['x-request-id'],
    })
  } else if (res.status() >= 400) proof.errors.push([res.status(), new URL(res.url()).pathname])
})
const btn = (name) => p.getByRole('button', { name, exact: typeof name === 'string' })
async function click(name) {
  action(String(name))
  await btn(name).click()
}
const shot = async (state) => {
  if (proof.captures.some((entry) => entry.state === state)) state += '-after-retry'
  const path = 'screenshots/' + state + '.png'

  assert.equal(await p.locator('input[type=password]:visible').count(), 0)
  const bytes = await p.screenshot({
    path: out + '/' + path,
    mask: [p.locator('.dv-answer, .dv-choices:has([data-key=true]), .class-review')],
  })
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  proof.captures.push({
    caseId: 'J02',
    actor: 'guest',
    profile,
    browser: proof.browser,
    viewport: p.viewportSize(),
    dpr: touch ? 2 : 1,
    overflow,
    state,
    build: runtime.buildId,
    caption: 'Chơi cá nhân · ' + state,
    path,
    sha256: sha(bytes),
    at: new Date(),
    review: 'CAPTURED',
  })
}
const wait = (phase) => p.locator('main[data-phase="' + phase + '"]').waitFor({ timeout: 130000 })
const value = async (key) => await p.locator('[data-currency="' + key + '"]').innerText()
const balance = async (n) => {
  await p.waitForFunction(
    (n) => Number(document.querySelector('[data-currency="credits"]')?.textContent) === n,
    n,
  )
  assert.equal(await value('credits'), String(n))
}
const pick = async (i) => {
  const c = p.locator('.df-surface canvas')
  await p.waitForFunction(() => document.querySelector('.df-surface canvas')?.dataset.sites)
  await p.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
  const { x, y } = JSON.parse(await c.getAttribute('data-sites'))[i]
  if (touch) await c.tap({ position: { x, y } })
  else await c.click({ position: { x, y } })
  action('site ' + i)
}
const card = async (kind) => {
  if (await btn('Chọn quân').isVisible()) await click('Chọn quân')
  await p.locator('[data-kind="' + kind + '"]').click()
  action(kind)
}
const buy = async (kind, site) => {
  await card(kind)
  await pick(site)
  await click(/^Bố trí ·/)
  await btn(/Thu hồi \+/).waitFor()
}

async function question(c, wave, i, correct, lose) {
  const root = p.locator('.dv-question')
  const row = items.find((r) => r.campaign === c && r.wave === wave && r.tier === i)
  await root.locator('h2').waitFor()
  await p.waitForFunction(
    (v) => document.querySelector('.dv-question h2')?.textContent === v,
    row.prompt,
  )
  assert.ok((await root.locator('label span').allTextContents()).every((v, k) => v === row.options[k]))
  const { stt, correctIndices: original } = row,
    n = original.length,
    multi = n > 1
  const mobile = [21, 27, 29, 28, 43].includes(stt)
  if (mobile && !touch)
    await p.setViewportSize({
      width: [27, 28].includes(stt) ? 320 : 390,
      height: [27, 28].includes(stt) ? 568 : 844,
    })
  const chosen = [...original].reverse()
  if (!correct) chosen[0] = [0, 1, 2, 3].find((k) => !original.includes(k))
  assert.equal(await root.getByRole(multi ? 'checkbox' : 'radio', { includeHidden: true }).count(), 4)
  const confirm = btn('Xác nhận')
  assert.ok(await confirm.isDisabled())
  if (mobile || multi || stt === 1 || stt === 32 || stt === 22) await shot('item-' + stt + '-open')
  if (lose && i === 0) {
    await click('Bỏ qua')
    await click('Quay lại')
    await click('Bỏ qua')
    await click('Xác nhận bỏ qua')
  } else {
    const choose = async (k) =>
      mobile || touch
        ? root.locator('label').nth(k).tap()
        : p.keyboard.press((stt % 2 ? 'abcd' : '1234')[k])
    for (let j = 0; j < n; j++) {
      await choose(chosen[j])
      if (j === 0 && multi) {
        assert.ok(await confirm.isDisabled())
        await choose(chosen[j])
        assert.equal(await root.locator('input:checked').count(), 0)
        await choose(chosen[j])
        if (stt === 27) {
          await p.reload()
          await root.locator('input:checked').first().waitFor({ state: 'attached' })
          assert.equal(await root.locator('input:checked').count(), 1)
          proof.restored = true
        }
      }
      assert.equal(await root.locator('input:checked').count(), j + 1)
    }
    if (multi) {
      await choose([0, 1, 2, 3].find((k) => !chosen.includes(k)))
      assert.equal(await root.locator('input:checked').count(), n)
      assert.ok((await root.locator('.dv-count').innerText()).includes(n + '/' + n))
    }
    assert.ok(await confirm.isEnabled())
    const box = await confirm.boundingBox()
    assert.ok(box && box.y >= 0 && box.y + box.height <= p.viewportSize().height + 1)
    if (mobile || touch) await confirm.tap()
    else await p.keyboard.press('Enter')
  }
  await root.locator('.dv-answer').waitFor()
  assert.equal(await root.locator('.dv-answer').getAttribute('data-ok'), String(correct))
  assert.ok((await root.locator('.dv-answer').textContent()).includes(row.explanation))

  proof.slots.push({
    stt,
    chapter: c + 1,
    wave: wave + 1,
    tier: i,
    n,
    correct,
    viewport: p.viewportSize(),
    at: new Date(),
  })
  if (mobile && !touch) await p.setViewportSize({ width: w, height: h })
  await click(i === 2 ? 'Bố trí lực lượng' : 'Câu tiếp theo')
}
const plans = JSON.parse(readFileSync('tests/fixtures/defense-play.json'))
;[53, 52, 20].forEach((hp, i) => (plans[i].hp = hp))
const wins = []
p.on('response', async (res) => {
  if (!res.url().endsWith('/api/v1/defense') || !res.ok()) return
  try {
    const { data: r } = await res.json()
    if (!r?.battle) return
    if (r.release !== version || !r.battle.combat) proof.errors.push('Wrong version')
    if (r.question && ('correct' in r.question || 'explanation' in r.question || 'source' in r.question))
      proof.errors.push('unsafe')
    if (r.score) proof.score = r.score
    if (r.battle.phase === 'WON' && !wins.some((v) => v.attempt === r.attempt))
      wins.push({ attempt: r.attempt, hp: r.battle.hp, waves: r.waves, answers: r.answers })
  } catch {
    proof.errors.push('response')
  }
})
async function tutorial() {
  await p.goto('/guest?next=/defense/tutorial')
  await click('Vào với vai trò khách')
  await btn('Bắt đầu hướng dẫn').waitFor()
  await shot('tutorial')
  await click('Bắt đầu hướng dẫn')
  await click('Xem đợt 1')
  await click('Trả lời để nhận quân phí')
  for (let i = 0; i < 3; i++) await question(0, 0, i, true, false)
  await wait('PREPARE')
  await buy('MILITIA', 0)
  await click('Bắt đầu đợt 1')
  await wait('ACTIVE')
  await p.waitForFunction(() => Number(document.querySelector('.df-stage')?.dataset.tick) > 12)
  await click('Tạm dừng')
  await btn('Tiếp tục').waitFor()
  const tick = await p.locator('.df-stage').getAttribute('data-tick')
  await shot('tutorial-pause')
  await p.reload()
  await btn('Tiếp tục').waitFor()
  assert.equal(await p.locator('.df-stage').getAttribute('data-tick'), tick)
  proof.pauseReload = { tick, restored: true }
  await click('Tiếp tục')
  await wait('WON')
  await p.locator('dialog[open] #df-title').waitFor()
  await shot('tutorial-won')
  if (process.argv.includes('--check-replay')) {
    await click('Xem bản ghi')
    await p.waitForFunction(() => {
      const map = document.querySelector('.df-stage canvas')?.dataset
      return Number(map?.frames) >= 1 && Number(map?.tick) === 0 && map.tick === document.querySelector('.df-stage')?.dataset.tick
    })
    await p.locator('.df-replay').waitFor()
    await shot('tutorial-replay')
    await click('Đến cuối')
    await p.getByText(/Đã đối chiếu/).waitFor()
    await p.waitForFunction(() => {
      const map = document.querySelector('.df-stage canvas')?.dataset
      return Number(map?.frames) >= 1 && Number(map?.tick) > 0 && map.tick === document.querySelector('.df-stage')?.dataset.tick
    })
    await shot('tutorial-verified')
    await click('Đóng bản ghi')
    proof.renderedReplay = true
  }
}
async function play() {
  await p.goto('/')
  await p.getByRole('link', { name: 'Chơi cá nhân' }).waitFor()
  await shot('landing')
  await p.getByRole('link', { name: 'Chơi cá nhân' }).click()
  await click('Vào với vai trò khách')
  await btn('Bắt đầu hành trình').waitFor()
  await shot('catalogue')
  await click('Bắt đầu hành trình')
  let lose = journey === 'retry'
  for (let c = 0; c < 3; c++) {
    await wait('INTRO')
    await p
      .getByText(/MLN131/)
      .first()
      .waitFor()
    await shot('c' + (c + 1) + '-intro')
    await click('Xem đợt 1')
    for (let wave = 0; wave < (lose ? 2 : 5); wave++) {
      const tag = 'c' + (c + 1) + '-w' + (wave + 1)
      await wait('PREVIEW')
      await click('Trả lời để nhận quân phí')
      for (let i = 0; i < 3; i++)
        await question(c, wave, i, !lose && plans[c].correct[wave * 3 + i], lose)
      await wait('PREPARE')
      await p.waitForFunction(() => document.querySelector('canvas')?.dataset.sites)
      for (const op of lose ? [] : plans[c].ops.filter((op) => op.w === wave)) {
        if (op.type === 'BUY') await buy(op.kind, op.site)
        else {
          await pick(op.site)
          await click(/^Nâng cấp ·/)
        }
        await p.locator('.df-start:enabled').waitFor()
      }
      if (!wave) await shot(tag + '-board')
      if (!c && !wave && !lose && !touch) {
        await click('Tạm dừng')
        await btn('Tiếp tục').waitFor()
        await shot('solo-pause')
        await p.reload()
        await btn('Tiếp tục').waitFor()
        await click('Tiếp tục')
        await wait('PREPARE')
        proof.pauseReload = true
      }
      if (touch && (await btn('Chọn quân').isVisible())) {
        await click('Chọn quân')
        await shot('drawer')
        await click('Đóng')
      }
      await click('Bắt đầu đợt ' + (wave + 1))
      await wait('ACTIVE')
      const start = Date.now()
      await p.evaluate(() => {
        const canvas = document.querySelector('.df-stage canvas')
        const begin = performance.now()
        const series = [[0, +canvas.dataset.frames]]
        function loop() {
          const elapsed = performance.now() - begin
          if (elapsed - series.at(-1)[0] >= 1000) series.push([elapsed, +canvas.dataset.frames])
          if (canvas.closest('.df-stage')?.dataset.phase === 'ACTIVE') requestAnimationFrame(loop)
        }
        window.__draws = series
        requestAnimationFrame(loop)
      })
      if (!wave) {
        await p.waitForFunction(() => Number(document.querySelector('main').dataset.tick) > 81)
        await shot(tag + '-active')
      }
      const finish = lose && wave === 1 ? 'LOST' : wave === 4 ? 'WON' : 'SETTLE'
      await wait(finish)
      const elapsed = Date.now() - start
      await p.locator('dialog[open] #df-title').waitFor()
      const series = await p.evaluate(() => window.__draws)
      const rates = series
        .slice(1)
        .map(([t, n], j) => (1000 * (n - series[j][1])) / (t - series[j][0]))
        .sort((a, b) => a - b)
      assert.ok(rates.length > 2)
      const median = rates[Math.floor(rates.length / 2)]
      proof.waves.push({ tag, finish, elapsed, hp: await value('hp'), series, median })
      writeFileSync(out + '/run.json', JSON.stringify(proof, null, 2))
      console.log(tag, finish, elapsed, median, await value('hp'))
      if (finish !== 'SETTLE' || touch) await shot(tag + '-end')
      if (touch) {
        assert.ok(median >= 28)
        return
      }
      if (finish === 'SETTLE') await click('Xem đợt ' + (wave + 2))
    }
    if (lose) {
      await click('Chơi lại chương')
      await wait('INTRO')
      await shot('retry')
      assert.equal(await value('hp'), '100/100')
      await balance(120)
      await click('Xem đợt 1')
      await click('Trả lời để nhận quân phí')
      await question(0, 0, 0, true, false)
      return
    }
    assert.equal(await value('hp'), plans[c].hp + '/100')
    await p.getByText('Xem lại kiến thức').click()

    await click('Xem bản ghi')
    await click('Đến cuối')
    await p.getByText(/Đã đối chiếu/).waitFor()
    await shot('c' + (c + 1) + '-replay')
    await click('Đóng bản ghi')
    if (c < 2) await click('Sang chương tiếp theo')
  }
  const k = wins
    .flatMap((x) => x.answers)
    .reduce((n, m) => n + (m.correct ? [80, 120, 200][m.tier] : 0), 0)
  const d = wins
    .flatMap((x) => x.waves)
    .reduce((n, x) => n + Math.round((200 * x.prevented) / x.total), 0)
  const integrity = Math.round((wins.reduce((n, v) => n + v.hp, 0) * 10) / 3)
  proof.reconciliation = { k, d, integrity, total: k + d + integrity }
  assert.equal(proof.slots.length, 45)
  assert.equal(new Set(proof.slots.map((s) => s.stt)).size, 45)
  assert.equal(proof.slots.filter((s) => s.n > 1).length, 7)
  assert.equal(proof.score.total, k + d + integrity)
  await click('Bảng xếp hạng')
  await p.getByText(/\(Bạn\)/).waitFor()
  await shot('rank')
}
try {
  if (journey === 'tutorial') await tutorial()
  else await play()
  assert.deepEqual(proof.errors, [])
  assert.ok(proof.api.every((a) => a.status === 200))
  if (journey === 'full') {
    assert.equal(proof.reconciliation.total, 7264)
    assert.equal(proof.waves.length, 15)
    assert.ok(proof.restored && proof.pauseReload)
  }
  proof.status = 'PASS'
  console.log('PASS', run, proof.waves.length, proof.reconciliation)
} catch (e) {
  proof.status = 'FAIL'
  proof.failure = safeFailure(e)
  console.log('FAIL', run, proof.failure, proof.actions.at(-1), proof.api.at(-1))
  process.exitCode = 1
} finally {
  await context.close()
  proof.end = new Date()
  mkdirSync(out, { recursive: true })
  proof.wins = wins.map((x) => ({ hp: x.hp, waves: x.waves.length, answers: x.answers.length }))
  writeFileSync(out + '/run.json', JSON.stringify(proof, null, 2))
  await browser.close()
}
