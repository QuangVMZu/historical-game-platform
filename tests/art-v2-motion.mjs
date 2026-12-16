import fs from 'node:fs'
import assert from 'node:assert/strict'
import { report, browser, player, save } from './art-v2-player.mjs'
const plan = JSON.parse(fs.readFileSync('tests/fixtures/defense-play.json'))[2]
const pilot = process.env.PILOT === '1'
report.fixture = 'Luyện riêng III, 15 câu mẫu, 5 đợt thật. Đo riêng bản ghi đợt 5 từ tick 100, 1×.'
report.method =
  'Nearest rank. drawImage on public actor sheets. MutationObserver follows Phaser draws. requestAnimationFrame counted separately. Re-open saved run and scrub to the same replay segment each time.'
report.profiles = []
const quantile = (a, q = 0.5) => a.slice().sort((x, y) => x - y)[Math.ceil(q * a.length) - 1]
function metrics(raw) {
  const elapsed = raw.draws.at(-1)[0] - raw.draws[0][0]
  const n = raw.draws.at(-1)[1] - raw.draws[0][1]
  const animated = raw.draws.at(-1)[2] - raw.draws[0][2]
  const delta = raw.draws.slice(1).map(([time], i) => time - raw.draws[i][0])
  const peak = Math.max(...raw.draws.map((d) => d[4]))
  return {
    elapsed,
    redraw: n,
    animated,
    peak,
    callbacks: raw.callbacks,
    copies: raw.copies,
    fps: (n * 1000) / elapsed,
    p50: quantile(delta),
    p95: quantile(delta, 0.95),
    stalls: delta.filter((ms) => ms > 50).length,
    longest: Math.max(...delta),
    heap: raw.heap,
    draws: raw.draws,
  }
}
// Instrument only the live renderer. Never write to the timer, app store or reducer.
function meter() {
  const c = document.querySelector('.df-surface canvas')
  const ctx = c.getContext('2d')
  const native = ctx.drawImage
  const classes = new WeakMap()
  let opponents = 0,
    copies = 0,
    callbacks = 0,
    active = true
  const draws = []
  ctx.drawImage = function (img, ...args) {
    if (!classes.has(img)) {
      const src = img.src || ''
      classes.set(img, src.includes('/units/opponents/') ? 2 : src.includes('/assets/units/') ? 1 : 0)
    }
    const n = classes.get(img)
    if (n) copies++
    if (n === 2) opponents++
    return native.call(this, img, ...args)
  }
  let request
  function loop() {
    if (active) {
      callbacks++
      request = requestAnimationFrame(loop)
    }
  }
  loop()
  const observer = new MutationObserver(() => {
    draws.push([
      performance.now(),
      Number(c.dataset.frames),
      Number(c.dataset.animated),
      Number(c.dataset.tick),
      opponents,
    ])
    opponents = 0
  })
  observer.observe(c, { attributes: true, attributeFilter: ['data-frames'] })
  window.endCapture = () => {
    active = false
    cancelAnimationFrame(request)
    observer.disconnect()
    ctx.drawImage = native
    return { draws, callbacks, copies, heap: performance.memory.usedJSHeapSize }
  }
}
async function record() {
  const { p, context, enter, start, prepare, click, op, phase, shot } = await player(1440, 900, true)
  try {
    await enter()
    await start()
    for (let wave = 0; wave < 5; wave++) {
      for (const item of plan.ops.filter((op) => op.w === wave)) await op(item)
      if (wave === 4) await shot('before-final', 'Bố trí thật trước đợt cuối của màn III')
      await click('Bắt đầu đợt ' + (wave + 1))
      await phase('ACTIVE')
      if (wave === 4) {
        await p.evaluate(meter)
        await p.waitForFunction(
          () => Number(document.querySelector('.df-surface canvas')?.dataset.tick) >= 126,
        )
        await shot('dense', 'Các nhóm trên đường khoảnh khắc giữa đợt cuối')
        await p.waitForFunction(
          () => document.querySelector('.df-surface canvas')?.dataset.clear === '1',
          {},
          { timeout: 7000 },
        )
        await p.waitForTimeout(600)
        report.clear = await p.evaluate(() => ({
          ...document.querySelector('.df-surface canvas').dataset,
        }))
        await shot('route-clear', 'Tất cả mục tiêu đã chốt, cờ và nhãn thay cho khoảng chờ cuối đợt')
        assert.equal(Number(report.clear.flags), 3)
        assert.equal(Number(report.clear.targets), 0)
        assert.equal(Number(report.clear.tokens), 0)
        assert.ok(Number(report.clear.actions) > 0)
        assert.equal(
          Number(report.clear.prevented) + Number(report.clear.leaked),
          Number(report.clear.total),
        )
      }
      await phase(wave === 4 ? 'WON' : 'SETTLE')
      if (wave === 4) {
        report.live = metrics(await p.evaluate(() => window.endCapture()))
        console.log('campaign III final, video included', report.live.fps, 'peak', report.live.peak)
      } else {
        await click('Xem đợt ' + (wave + 2))
        await prepare()
      }
      console.log('wave', wave + 1, 'HP', await p.locator('[data-currency="hp"]').innerText())
      save('motion.json')
    }
    assert.equal(await p.locator('[data-currency="hp"]').innerText(), plan.hp + '/100')
    const state = await context.storageState({ indexedDB: true }),
      route = new URL(p.url()).pathname
    await context.close()
    return { state, route }
  } catch (e) {
    await shot('unexpected', 'Lỗi thao tác').catch(() => {})
    throw e
  }
}
try {
  const { state, route } = await record()
  // Keep the synthetic session in memory. Optional idle period separates
  // recording, concurrent classroom traffic and the serial replay samples.
  if (process.env.METRIC_AFTER) {
    const remaining = Date.parse(process.env.METRIC_AFTER) - Date.now()
    if (remaining > 0) {
      report.idle = { at: new Date(), until: process.env.METRIC_AFTER }
      save('motion.json')
      console.log('Holding between tests, seconds', Math.ceil(remaining / 1000))
      await new Promise((resolve) => setTimeout(resolve, remaining))
    }
  }
  for (const [w, h] of pilot
    ? [[1440, 900]]
    : [
        [1440, 900],
        [1901, 908],
        [390, 844],
      ]) {
    const { p, context, cdp, phase, ready, click, btn } = await player(w, h, false, state)
    const mobile = w === 390
    const group = {
      viewport: [w, h],
      dpr: mobile ? 2 : 1,
      cpu: mobile ? 3 : 1,
      quality: mobile ? 'low' : 'medium',
      mbps: 12,
      latency: 40,
      samples: [],
    }
    report.profiles.push(group)
    await p.addInitScript((q) => localStorage.setItem('ht-quality', q), group.quality)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 40,
      downloadThroughput: 1500000,
      uploadThroughput: 1500000,
    })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: group.cpu })
    for (let i = 0; i < (pilot ? 1 : 5); i++)
      for (const cache of ['cold', 'warm']) {
        if (process.env.SAMPLE_GAP)
          await new Promise((resolve) => setTimeout(resolve, Number(process.env.SAMPLE_GAP)))
        const at = new Date()
        if (cache === 'cold') await cdp.send('Network.clearBrowserCache')
        await p.goto(route)
        await phase('WON')
        await ready()
        await click('Xem bản ghi')
        await btn('Phát').waitFor()
        await ready()
        const scrub = p.getByRole('slider', { name: 'Tua bản ghi' })
        assert.equal(await scrub.getAttribute('max'), '900')
        await scrub.fill('800')
        await p.waitForFunction(
          () =>
            document.querySelector('.df-stage')?.dataset.wave === '5' &&
            document.querySelector('.df-surface canvas')?.dataset.tick === '100',
        )
        await p.evaluate(meter)
        await click('Phát')
        await p.waitForFunction(
          () => Number(document.querySelector('.df-surface canvas')?.dataset.tick) >= 146,
        )
        const stats = metrics(await p.evaluate(() => window.endCapture()))
        group.samples.push({ at, i, cache, ...stats })
        console.log(w, i, cache, 'fps', stats.fps, 'peak', stats.peak, 'stalls', stats.stalls)
        save('motion.json')
        assert.ok(stats.peak >= 4 && stats.animated > 30 && stats.copies > 200)
      }
    group.median = quantile(group.samples.map((s) => s.fps))
    group.target = mobile ? 28 : 55
    group.status = group.median >= group.target ? 'PASS' : 'FAIL'
    await context.close()
  }
  assert.deepEqual(report.errors, [])
  report.status = report.profiles.every((p) => p.status === 'PASS') ? 'PASS' : 'FAIL'
  if (report.status === 'FAIL') process.exitCode = 1
} finally {
  report.end = new Date()
  save('motion.json')
  await browser.close()
}
