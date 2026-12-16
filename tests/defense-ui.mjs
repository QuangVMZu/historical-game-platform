import { chromium, firefox, webkit } from 'playwright'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const out = process.env.QA_DIR || '.local/defense-ui'
const items = JSON.parse(readFileSync('content/defense/demo.json'))
const w = Number(process.env.W || 1901),
  h = Number(process.env.H || 908)
const baseURL = process.env.APP_URL ?? 'http://127.0.0.1:4173'
if (!/^http:\/\/127\.0\.0\.1:(4173|5173|6174|6173|7975)$/.test(baseURL)) throw Error('loopback only')
const browser = await { chromium, firefox, webkit }[process.env.ENGINE || 'chromium'].launch()
const journey = process.env.JOURNEY || 'slice',
  touch = w < 800
const context = await browser.newContext({
  baseURL,
  viewport: { width: w, height: h },
  hasTouch: touch,
  deviceScaleFactor: touch ? 2 : 1,
  recordVideo: { dir: out + '/videos', size: { width: w - (w % 2), height: h } },
})
const videoEpoch = Date.now()
const p = await context.newPage()
const proof = {
  browser: browser.browserType().name() + ' ' + browser.version(),
  viewport: [w, h],
  dpr: touch ? 2 : 1,
  journey,
  baseURL,
  videoEpoch,
  begin: new Date(),
  captures: [],
  actions: [],
  errors: [],
  api: [],
  waves: [],
}
const action = (t) => proof.actions.push({ action: t, at: Date.now() })
p.setDefaultTimeout(11000)
p.on('pageerror', (e) => proof.errors.push(e.message))
p.on('response', (res) => {
  if (res.url().endsWith('/api/v1/defense')) {
    const cmd = res.request().postDataJSON()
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
  const path = 'screenshots/' + state + '.png'
  // Avoid a synchronous full-page readback on the presentation thread.
  // During active play mark the frame in the continuous 1x recording instead.
  if (/(active-|motion-)/.test(state) && process.env.STILLS !== 'yes') {
    ;(proof.videoFrames ??= []).push({
      state,
      at: Date.now(),
      tick: Number(await p.locator('.df-stage').getAttribute('data-tick')),
      route: new URL(p.url()).pathname,
    })
    return
  }
  await p.screenshot({ path: out + '/' + path })
  proof.captures.push({ state, path, at: new Date(), route: new URL(p.url()).pathname })
}
const wait = (phase) => p.locator('main[data-phase="' + phase + '"]').waitFor({ timeout: 58000 })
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
async function question(i, correct, tag) {
  const root = p.locator('.dv-question')
  await root.locator('h2').waitFor()
  const prompt = await root.locator('h2').innerText()
  const row = items.find((q) => q.prompt === prompt)
  assert.ok(row && row.tier === i, 'Expected tier ' + i)
  const target = row.options[correct ? row.correct : (row.correct + 1) % 4]
  const opts = await root.locator('label').allTextContents()
  const index = opts.findIndex((t) => t.endsWith(target))
  assert.ok(index >= 0)
  if (tag) await shot(tag + '-open')
  await root.locator('label').nth(index).click()
  if (tag) await shot(tag + '-selected')
  await click('Xác nhận')
  await p.locator('.dv-answer').waitFor()
  assert.equal(await p.locator('.dv-answer').getAttribute('data-ok'), String(correct))
  if (tag) await shot(tag + '-graded')
  await click(i === 2 ? 'Bố trí lực lượng' : 'Câu tiếp theo')
  if (i < 2)
    await p.waitForFunction((v) => document.querySelector('.dv-question h2')?.innerText !== v, prompt)
}
async function first() {
  await p.goto('/')
  await p.getByRole('link', { name: 'Chơi chiến dịch' }).waitFor()
  await shot('landing')
  await p.getByRole('link', { name: 'Chơi chiến dịch' }).click()
  await click('Vào với vai trò khách')
  await btn('Bắt đầu chiến dịch').waitFor()
  await shot('catalogue')
  await click('Bắt đầu chiến dịch')
  await wait('INTRO')
  await shot('intro')
  await click('Xem đợt 1')
  await click('Trả lời để nhận quân phí')
  for (let i = 0; i < 3; i++) await question(i, i !== 1, 'q' + i)
  await wait('PREPARE')
  await balance(190)
  assert.equal(await value('points'), '280')
  const surface = p.locator('.df-surface canvas')
  await surface.waitFor()
  await p.waitForFunction(() => document.querySelector('canvas')?.dataset.sites)
  proof.dimensions = {
    shell: await p.locator('.df-stage').boundingBox(),
    terrain: await surface.boundingBox(),
    start: await btn('Bắt đầu đợt 1').boundingBox(),
    overflow: await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  }
  await shot('prepare')
  await buy('MILITIA', 0)
  await balance(160)
  await shot('placed')
  await click(/Nâng cấp · 18/)
  await balance(142)
  await buy('REGULAR', 2)
  await balance(92)
  await shot('pair')
  await pick(0)
  await click('Thu hồi +24')
  await balance(116)
  await p.reload()
  await wait('PREPARE')
  await balance(116)
  assert.equal(await value('points'), '280')
  await pick(2)
  await btn('Thu hồi +25').waitFor()
  await shot('restored')
  await click('Bắt đầu đợt 1')
  await wait('COUNTDOWN')
  await shot('countdown')
  await wait('ACTIVE')
  const start = Date.now()
  for (const t of [12, 70, 135]) {
    await p.waitForFunction((t) => Number(document.querySelector('main')?.dataset.tick) >= t, t)
    await shot('motion-' + t)
  }
  await wait('SETTLE')
  proof.waves.push({ elapsed: Date.now() - start, hp: await value('hp') })
  await p.locator('dialog[open] #df-title').waitFor()
  await shot('summary')
}
const plans = JSON.parse(readFileSync('tests/fixtures/defense-play.json'))
const reference = journey === 'reference'
const airTour = journey === 'air'
if (!process.env.LEGACY) [53, 52, 20].forEach((hp, i) => (plans[i].hp = hp))
if (reference) plans[0].correct[4] = true
if (reference) plans[0].ops.push({ w: 1, type: 'BUY', site: 0, kind: 'MILITIA' })
const campaignLimit = airTour ? 2 : Number(process.env.CHAPTERS || 3)
const full = async () => {
  const captures = [],
    result = []
  proof.results = result
  p.on('response', async (res) => {
    if (!res.url().endsWith('/api/v1/defense') || res.status() !== 200) return
    const { data: r } = await res.json()
    if (r?.battle) {
      const b = r.battle
      if (b.phase === 'COUNTDOWN') {
        mkdirSync(out + '/combat-events', { recursive: true })
        writeFileSync(
          out + '/combat-events/' + r.attempt + '-' + b.wave + '.json',
          JSON.stringify({ start: r.starts, pins: r.pins, battle: b }),
        )
      }
      captures.push({
        at: r.at,
        revision: r.revision,
        attempt: r.attempt,
        run: r.id,
        release: r.release,
        wave: b.wave,
        campaign: b.campaign,
        phase: b.phase,
        hp: b.hp,
        tick: b.tick,
        credits: b.credits,
        points: b.points,
        prevented: b.prevented,
        leaked: b.leaked,
        slot: r.question?.id,
        action: res.request().postDataJSON().action?.type,
      })
      if (r.score) proof.final = { score: r.score, wins: r.wins }
      if (r.waves.length && ['LOST', 'WON', 'SETTLE'].includes(b.phase))
        result.push({
          campaign: b.campaign,
          phase: b.phase,
          answers: r.answers,
          waves: r.waves,
          release: r.release,
          attempt: r.attempt,
        })
    }
  })
  proof.timeline = captures
  await p.goto('/guest?next=/defense')
  await click('Vào với vai trò khách')
  if (airTour)
    await btn(/Luyện riêng/)
      .nth(1)
      .click()
  else await click('Bắt đầu chiến dịch')
  for (let c = airTour ? 1 : 0; c < campaignLimit; c++) {
    const plan = plans[c]
    const attempts = journey === 'retry' ? 2 : 1
    for (let a = 0; a < attempts; a++) {
      const lose = a + 1 < attempts
      const prefix = 'c' + (c + 1) + (lose ? '-loss' : '')
      await wait('INTRO')
      await shot(prefix + '-intro')
      await click('Xem đợt 1')
      for (let w = 0; w < (lose ? 2 : 5); w++) {
        const tag = prefix + '-w' + (w + 1)
        await wait('PREVIEW')
        const askedAt = Date.now()
        await click('Trả lời để nhận quân phí')
        for (let i = 0; i < 3; i++) await question(i, !lose && plan.correct[3 * w + i], null)
        await wait('PREPARE')
        const prepAt = Date.now()
        if (reference && w === 1)
          proof.bounds = {
            stage: await p.locator('.df-stage').boundingBox(),
            board: await p.locator('.df-surface canvas').boundingBox(),
          }
        await p.waitForFunction(() => document.querySelector('canvas')?.dataset.sites)
        for (const op of lose ? [] : plan.ops.filter((op) => op.w === w)) {
          if (op.type === 'BUY') await buy(op.kind, op.site)
          else {
            await pick(op.site)
            await click(/^Nâng cấp ·/)
          }
          await p.locator('.df-start:enabled').waitFor()
        }
        if (!w || w === 4 || process.env.OBSERVE) await shot(tag + '-board')
        if (airTour && w === 0) {
          await p.reload()
          await wait('PREPARE')
          await btn('Bắt đầu đợt 1').waitFor()
          await shot('after-reload')
        }
        if (airTour && w === 3) {
          await click('Tùy chỉnh')
          await p.locator('.df-hp-choice select').selectOption('always')
          await shot('diagnostics')
          await click('Đóng tùy chỉnh')
        }
        if (w === 0 && process.env.PAUSE === 'yes') {
          await click('Tạm dừng')
          await p.locator('dialog[open] h2').waitFor()
          await shot(tag + '-paused')
          await click('Tiếp tục')
          await btn('Tạm dừng').waitFor()
        }
        const startAt = Date.now()
        await p.evaluate(
          ({ enable, air, tag, observe }) => {
            window._stills = {}
            const previousPoses = new Map()
            const clips = new Map()
            window._strips = clips
            // Take native canvas copies at draw time. Defer PNG encoding to settlement.
            function burst(canvas, frame) {
              const crop = (a, state, id) => {
                const el = document.createElement('canvas')
                const box = canvas.getBoundingClientRect()
                const width = 232,
                  height = 212
                const left = Math.round(a.x - width / 2),
                  top = Math.round(a.y - height / 2)
                el.width = width
                el.height = height
                const ctx = el.getContext('2d')
                const sx = canvas.width / box.width,
                  sy = canvas.height / box.height
                ctx.drawImage(canvas, left * sx, top * sy, width * sx, height * sy, 0, 0, width, height)
                return {
                  el,
                  state,
                  id,
                  left,
                  top,
                  epoch: Date.now(),
                  tick: frame.tick,
                  draw: frame.draw,
                  x: a.x,
                  y: a.y,
                  pose: a.pose,
                  hp: a.hp,
                }
              }
              const selected = air ? ['AIR', 'AIR_GUARD'] : ['FOOT', 'REGULAR']
              for (const a of frame.actors) {
                if (a.pose === 'ANTICIPATE' && selected.includes(a.role) && !clips.has(a.role))
                  previousPoses.set(a.id, crop(a, 'prepare', a.id))
              }
              for (const f of frame.flights) {
                if (
                  !selected.includes(f.visual) ||
                  (f.visual === 'AIR_GUARD' && !frame.actors.find((a) => a.id === f.recipient)?.shadow)
                )
                  continue
                if (!clips.has(f.visual) && previousPoses.has(f.source) && f.progress < 0.22) {
                  clips.set(f.visual, {
                    id: f.id,
                    from: f.source,
                    to: f.recipient,
                    rows: [previousPoses.get(f.source), crop(f, 'launch', f.id)],
                  })
                }
                const c = clips.get(f.visual)
                if (c?.id !== f.id) continue
                if (c.rows.length === 2 && f.progress >= 0.32) c.rows.push(crop(f, 'travel', f.id))
                if (c.rows.length === 3 && f.progress >= 0.7) c.rows.push(crop(f, 'approach', f.id))
              }
              for (const [k, c] of clips) {
                const a = frame.actors.find((a) => a.id === c.to)
                const e = frame.impacts.find((e) => e.id === c.id)
                if (e && !c.event) {
                  if (e.outcome !== 'HIT' || !a || c.rows.length !== 4) {
                    clips.delete(k)
                    continue
                  }
                  c.event = structuredClone(e)
                  c.rows.push(crop(a, 'impact', e.id))
                } else if (a && c.event && c.rows.length === 5 && frame.tick - c.rows[4].tick >= 3.2) {
                  c.rows.push(crop(a, 'after', c.id))
                }
              }
            }
            window._proofTiming = null
            window._moves = []
            const seen = new Set()
            let lastDraw = -1
            window._lastTick = -1
            const samples = []
            let frames = [],
              all = [],
              begin = performance.now(),
              start = 0,
              previous = -1
            const loop = () => {
              const stage = document.querySelector('.df-stage'),
                canvas = stage?.querySelector('canvas'),
                t = performance.now()
              const tick = Number(canvas?.dataset.tick),
                phase = stage?.dataset.phase
              const frame = canvas?.combatFrame
              if (frame && frame.draw !== lastDraw && (phase === 'ACTIVE' || start)) {
                lastDraw = frame.draw
                if (enable) burst(canvas, frame)
                if (observe && phase === 'ACTIVE') {
                  const hold = (key) => {
                    if (window._stills[key]) return
                    const el = document.createElement('canvas')
                    el.width = canvas.width
                    el.height = canvas.height
                    el.getContext('2d').drawImage(canvas, 0, 0)
                    window._stills[key] = {
                      el,
                      tag,
                      key,
                      epoch: Date.now(),
                      tick,
                      draw: frame.draw,
                      actors: structuredClone(frame.actors),
                      impacts: structuredClone(frame.impacts),
                      labels: structuredClone(frame.labels),
                      flights: structuredClone(frame.flights),
                      board: canvas.getBoundingClientRect().toJSON(),
                      unitHp: stage.dataset.unitHp,
                      hud: stage.innerText,
                    }
                  }
                  if (tag === 'c1-w2' && [1, 133, 139, 350, 389].includes(tick)) hold('tick-' + tick)
                  if (tag === 'c2-w4' || tag === 'c3-w5') {
                    if (frame.flights.length >= 3) hold('cross')
                    if (frame.actors.some((a) => a.shadow) && frame.flights.length >= 2 && tick > 80)
                      hold('dense')
                    if (
                      frame.impacts.some(
                        (e) =>
                          e.visual === 'AIR_GUARD' &&
                          e.outcome === 'HIT' &&
                          frame.actors.some((a) => a.id === e.recipient && a.shadow),
                      )
                    )
                      hold('up')
                    if (frame.impacts.some((e) => e.visual === 'AIR' && e.outcome === 'HIT'))
                      hold('down')
                  }
                  if (tag === 'c2-w2' || tag === 'c3-w4') {
                    if (frame.actors.some((a) => a.site >= 0 && a.hp > 0 && a.hp <= a.maxHp * 0.15))
                      hold('critical')
                    if (frame.actors.some((a) => a.pose === 'DISABLED')) hold('disabled')
                  }
                }
                const impacts = frame.impacts.filter((e) => !seen.has(e.id))
                for (const e of impacts) seen.add(e.id)
                if (impacts.length || frame.flights.length || tick !== previous) {
                  const box = canvas.getBoundingClientRect()
                  window._moves.push({
                    epoch: Date.now(),
                    tick,
                    ft: frame.tick,
                    draw: frame.draw,
                    rect: [box.x, box.y, box.width, box.height],
                    units: stage.dataset.unitHp,
                    actors: frame.actors.map((a) => [
                      a.id,
                      a.role,
                      a.hp,
                      a.pose,
                      +a.x.toFixed(1),
                      +a.y.toFixed(1),
                    ]),
                    moving: frame.flights.map((e) => [
                      e.id,
                      +e.x.toFixed(1),
                      +e.y.toFixed(1),
                      +e.progress.toFixed(3),
                    ]),
                    ...(impacts.length
                      ? {
                          impacts: structuredClone(impacts),
                          bodies: structuredClone(frame.actors),
                          labels: structuredClone(frame.labels),
                        }
                      : {}),
                  })
                }
                window._highwater = frame.stats
              }
              if (phase === 'ACTIVE') {
                start ||= t
                all.push([t - start, Number(canvas?.dataset.frames)])
                if (previous !== tick) {
                  frames.push([Number((t - start).toFixed(2)), tick])
                  previous = tick
                }
                const d = canvas.dataset
                if (d.targets !== undefined && tick !== window._lastTick) {
                  window._lastTick = tick
                  samples.push([
                    +(t - start).toFixed(1),
                    tick,
                    +d.targets,
                    +d.tokens,
                    +d.actions,
                    +d.clear,
                    +d.flags,
                    +d.prevented,
                    +d.leaked,
                    +d.total,
                  ])
                }
              } else if (start || t - begin > 30000) {
                window._proofTiming = {
                  firstFrame: start,
                  samples,
                  bounds: [begin, t],
                  gaps: all.slice(1).map((x, i) => +(x[0] - all[i][0]).toFixed(2)),
                  dropped: all.slice(1).filter((x, i) => x[1] === all[i][1]).length,
                  frames,
                  draws: all.length,
                  rendered: all.at(-1)?.[1] - all[0]?.[1],
                  elapsed: t - start,
                }
                return
              }
              requestAnimationFrame(loop)
            }
            requestAnimationFrame(loop)
          },
          {
            enable: !!process.env.BURST && !lose && (w === 0 || w === 3 || w === 4),
            air: w >= 3,
            tag,
            observe: !!process.env.OBSERVE,
          },
        )
        const launch = Date.now()
        const delayed = reference && w === 0 && process.env.DELAY_RECEIPT === '1'
        let release
        let released
        if (delayed) {
          const hold = new Promise((resolve) => {
            release = resolve
          })
          released = new Promise((resolve) => {
            let first = true
            let receiptKey
            p.route('**/api/v1/defense', async (route) => {
              const request = route.request()
              if (request.postDataJSON().op !== 'READ') return route.continue()
              const key = request.headers()['idempotency-key']
              if (!first) {
                proof.delay.sameKey = key === receiptKey
                return route.continue()
              }
              first = false
              receiptKey = key
              const response = await route.fetch()
              proof.delay = {
                status: response.status(),
                at: Date.now(),
                stage: (await response.json()).data.battle.phase,
              }
              await hold
              await route.fulfill({ response })
              proof.delay.released = Date.now()
              resolve()
            })
          })
        }
        await click('Bắt đầu đợt ' + (w + 1))
        await wait('ACTIVE')
        if (process.env.EXCHANGE_PAUSE && w === 0) {
          const get = () =>
            p.locator('.df-stage').evaluate((el) => ({
              tick: Number(el.dataset.tick),
              hp: el.dataset.unitHp,
              phase: el.dataset.phase,
            }))
          const targets = process.env.EXCHANGE_PAUSE === 'early' ? [11, 19, 31, 40] : [12, 21]
          for (const t of targets) {
            await p.waitForFunction(
              (t) => Number(document.querySelector('.df-stage').dataset.tick) >= t,
              t,
            )
            const before = await get()
            await click('Tạm dừng')
            await btn('Tiếp tục').waitFor()
            const paused = await get()
            await shot('paused-' + t)
            await p.waitForTimeout(450)
            const stable = await get()
            assert.deepEqual(stable, paused)
            await click('Tiếp tục')
            await btn('Tạm dừng').waitFor()
            ;(proof.pauses ??= []).push({ target: t, before, paused, stable, resumed: await get() })
          }
        }
        const targets =
          reference && w === 1
            ? [2, 80, 133, 139, 190, 300, 368, 383]
            : lose
              ? [10]
              : w === 4
                ? [24, 54, 57, 62, 90, 143, 270, 399, 459]
                : w === 0
                  ? [12, 68, 125, 240, 335]
                  : w === 3
                    ? [44, 47, 50, 78, 148, 219, 317, 418]
                    : [78, 243]
        for (const t of targets) {
          await p.waitForFunction(
            (t) =>
              Number(document.querySelector('.df-stage')?.dataset.tick) >= t ||
              document.querySelector('.df-stage')?.dataset.phase !== 'ACTIVE',
            t,
            { timeout: 55000 },
          )
          await shot(tag + '-active-' + t)
          if (process.env.INSPECT && t === 68 && w === 0) {
            await click('Danh sách vị trí')
            await p.locator('.df-pads').last().getByRole('button').last().click()
            await p.locator('.df-detail').getByText(/Giáp/).waitFor()
            await shot('inspect-enemy')
            await click('Hủy chọn')
          }
        }
        const finish = lose && w === 1 ? 'LOST' : w === 4 ? 'WON' : 'SETTLE'
        await wait(finish)
        if (delayed) {
          await p.getByText('Đang xác nhận kết quả…').waitFor()
          await shot('confirming')
          await btn('Đồng bộ lại').waitFor()
          await shot('late-read')
          proof.delay.alert = await p.locator('.df-error[role="alert"]').evaluate((el) => {
            const style = getComputedStyle(el)
            const luminance = (str) =>
              str
                .match(/\d+/g)
                .slice(0, 3)
                .reduce((acc, n, i) => {
                  const c = Number(n) / 255
                  return (
                    acc +
                    [0.2126, 0.7152, 0.0722][i] *
                      (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
                  )
                }, 0)
            const fg = luminance(style.color),
              bg = luminance(style.backgroundColor)
            return {
              color: style.color,
              background: style.backgroundColor,
              contrast: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
              fits: el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
            }
          })
          assert.ok(proof.delay.alert.contrast >= 4.5 && proof.delay.alert.fits)

          assert.equal(proof.delay.stage, finish)
          assert.equal(proof.delay.status, 200)
          await click('Đồng bộ lại')
          await btn('Xem đợt 2').waitFor()
          assert.ok(proof.delay.sameKey)
          const before = await value('hp')
          release()
          await released
          await p.waitForTimeout(180)
          assert.equal(await value('hp'), before)
          assert.equal(await p.locator('dialog[open]').count(), 1)
          await p.unroute('**/api/v1/defense')
          await shot('recovered')
        }
        await p.locator('dialog[open] #df-title').waitFor()
        await p.waitForFunction(() => window._proofTiming)
        const data = await p.evaluate(() => window._proofTiming)
        data.stats = await p.evaluate(() => window._highwater)
        const trace = await p.evaluate(() => JSON.stringify(window._moves))
        writeFileSync(out + '/combat-events/' + tag + '-frames.json', trace)
        if (!process.env.LEGACY) assert.ok(trace.length > 100, 'combat frames must be observed')
        if (process.env.OBSERVE) {
          const stills = await p.evaluate(() =>
            Object.values(window._stills).map(({ el, ...r }) => ({ ...r, png: el.toDataURL() })),
          )
          for (const { png, ...m } of stills) {
            const path = 'screenshots/' + tag + '-' + m.key + '.png'
            writeFileSync(out + '/' + path, Buffer.from(png.split(',')[1], 'base64'))
            ;(proof.exact ??= []).push({ path, ...m })
          }
        }
        if (process.env.BURST) {
          const clips = await p.evaluate(() =>
            Array.from(window._strips, ([name, c]) => ({
              ...c,
              name,
              rows: c.rows.map(({ el, ...rest }) => ({ ...rest, png: el.toDataURL() })),
            })),
          )
          if (clips.length) {
            const dir = out + '/frame-strips/' + tag
            mkdirSync(dir, { recursive: true })
            for (const clip of clips)
              for (const row of clip.rows) {
                row.path = clip.name + '-' + row.state + '.png'
                writeFileSync(dir + '/' + row.path, Buffer.from(row.png.split(',')[1], 'base64'))
                delete row.png
              }
            writeFileSync(dir + '/index.json', JSON.stringify(clips, null, 2))
          }
        }
        proof.waves.push({
          tag,
          finish,
          askedAt,
          prepAt,
          startAt,
          launch,
          endAt: Date.now(),
          hp: await value('hp'),
          ...data,
        })
        if (!lose && data.samples.length) {
          const last = data.samples.at(-1)
          assert.ok(data.samples.some((r) => r[3] > 0))
          assert.ok(last[9] > 0)
          if (process.env.LEGACY && data.samples.some((r) => r[5]))
            assert.ok(data.samples.some((r) => r[6] > 0))
        }
        writeFileSync(out + '/progress.json', JSON.stringify(proof, null, 2))
        console.log(tag, finish, data.elapsed, await value('hp'))
        await shot(tag + '-result')
        if (reference && w === 1) return
        if (finish === 'SETTLE') await click('Xem đợt ' + (w + 2))
      }
      if (lose) {
        await click('Chơi lại chiến dịch')
        continue
      }
      assert.equal(await value('hp'), plan.hp + '/100')
      await click('Xem bản ghi')
      if (airTour) {
        const slider = p.getByRole('slider', { name: 'Tua bản ghi' })
        const seek = async (tick) => {
          await slider.fill(String(tick))
          await p.waitForFunction(
            (t) => Number(document.querySelector('.df-stage')?.dataset.tick) === t,
            tick - 1170,
          )
        }
        await seek(1216)
        await shot('replay-46')
        await click('Phát')
        await p.waitForFunction(() => Number(document.querySelector('.df-stage')?.dataset.tick) > 54)
        await click('Tạm dừng phát')
        await shot('replay-after')
        await seek(1216)
        await click('Phóng to')
        await shot('replay-zoom')
        await click('Đặt lại góc nhìn')
        await seek(1218)
        await shot('replay-48')
      }
      await click('Đến cuối')
      await p.getByText(/Đã đối chiếu/).waitFor()
      await shot(prefix + '-replay')
      await click('Đóng bản ghi')
      if (c < campaignLimit - 1) await click('Sang chiến dịch tiếp theo')
    }
  }
  if (campaignLimit === 3) {
    const { score, wins } = proof.final
    assert.equal(new Set(wins.map((v) => v.attempt)).size, 3)
    const passed = result.filter((v) => v.phase === 'WON')
    assert.equal(passed.length, 3)
    assert.equal(
      new Set(
        captures.filter((t) => passed.some((v) => v.attempt === t.attempt) && t.slot).map((t) => t.slot),
      ).size,
      45,
    )
    const k = passed
      .flatMap((s) => s.answers)
      .reduce((n, m) => n + (m.correct ? [80, 120, 200][m.tier] : 0), 0)
    const d = passed
      .flatMap((s) => s.waves)
      .reduce((n, x) => n + Math.round((x.prevented * 200) / x.total), 0)
    const integrity = Math.round((passed.reduce((n, s) => n + s.waves[4].hp, 0) * 10) / 3)
    assert.equal(k + d + integrity, score.total)
    proof.reconciliation = { k, d, integrity, total: k + d + integrity }
    await click('Bảng xếp hạng')
    await p.getByText(/\(Bạn\)/).waitFor()
    await shot('rank')
  }
}
const roster = async () => {
  const costs = {
    MILITIA: 30,
    REGULAR: 50,
    GUERRILLA: 45,
    ARMOR: 85,
    MORTAR: 65,
    AIR_GUARD: 60,
    BREAKER: 70,
    LOGISTICS: 50,
    MEDICAL: 55,
    ENGINEERS: 55,
  }
  await p.goto('/guest?next=/defense')
  await click('Vào với vai trò khách')
  p.on('dialog', (d) => d.accept())
  let wave
  p.on('response', async (res) => {
    if (!res.url().endsWith('/api/v1/defense') || !res.ok()) return
    const { data: r } = await res.json()
    if (r.battle?.phase === 'SETTLE') wave = r.battle
  })
  for (const [kind, cost] of Object.entries(costs)) {
    if (process.env.CLASSES && !process.env.CLASSES.split(',').includes(kind)) continue
    await btn(/Luyện riêng/)
      .first()
      .click()
    await click('Xem đợt 1')
    await click('Trả lời để nhận quân phí')
    for (let i = 0; i < 3; i++) await question(i, true)
    await balance(220)
    await pick(0)
    await card(kind)
    await click(/^Bố trí ·/)
    await balance(220 - cost)
    let paid = cost
    for (const mult of [6, 9]) {
      const price = Math.ceil((cost * mult) / 10)
      await shot(kind + (mult === 6 ? '-1' : '-2'))
      await click('Nâng cấp · ' + price)
      paid += price
      await balance(220 - paid)
    }
    assert.ok(await btn('Cấp tối đa').isDisabled())
    await shot(kind + '-3')
    if (kind === 'MEDICAL') await buy('MILITIA', 1)
    wave = null
    await click('Bắt đầu đợt 1')
    await wait('ACTIVE')
    const start = Date.now()
    for (let t of [34, 90]) {
      await p.waitForFunction((t) => Number(document.querySelector('.df-stage')?.dataset.tick) >= t, t)
      await shot(kind + '-motion-' + t)
    }
    await wait('SETTLE')
    for (let retry = 0; !wave && retry < 100; retry++) await p.waitForTimeout(40)
    assert.ok(wave?.hp > 0 && wave.units[0].kind === kind)
    const cue = { MEDICAL: 'HEAL', LOGISTICS: 'SUPPLY', ENGINEERS: 'REPAIR' }[kind]
    if (cue)
      assert.ok(
        wave.effects.some((e) => e.kind === cue && e.amount > 0),
        cue,
      )
    else assert.ok(wave.units[0].actions > 0, kind)
    const earned = wave.credits
    proof.waves.push({
      kind,
      paid,
      hp: wave.hp,
      elapsed: Date.now() - start,
      units: wave.units,
      earned,
      events: wave.effects.filter((e) => e.kind === cue),
    })
    await p.locator('dialog[open] #df-title').waitFor()
    await shot(kind + '-after')
    await click('Xem đợt 2')
    await click('Trả lời để nhận quân phí')
    for (let i = 0; i < 3; i++) await question(i, true)
    await balance(earned + 100)
    await pick(0)
    const returned = Math.floor(paid / 2)
    await click('Thu hồi +' + returned)
    await balance(earned + 100 + returned)
    await buy('REGULAR', 0)
    await balance(earned + 50 + returned)
    await shot(kind + '-replace')
    console.log(kind, paid, returned, wave?.units[0]?.actions || cue)
    writeFileSync(out + '/progress.json', JSON.stringify(proof, null, 2))
    await click('Rời bản đồ')
  }
}
try {
  if (journey === 'roster') await roster()
  else if (journey === 'slice') await first()
  else await full()
  assert.deepEqual(proof.errors, [])
  assert.ok(proof.api.every((a) => a.status === 200))
  console.log('PASS', proof.dimensions, proof.waves.length, proof.reconciliation)
} catch (e) {
  await shot('failure').catch(() => {})
  console.log('Last action', proof.actions.at(-1), proof.errors, proof.api.at(-1))
  throw e
} finally {
  await context.close()
  proof.end = new Date()
  mkdirSync(out, { recursive: true })
  writeFileSync(out + '/browser.json', JSON.stringify(proof, null, 2))
  await browser.close()
}
