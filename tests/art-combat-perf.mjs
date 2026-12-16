import fs from 'node:fs'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { browser, player, report, save } from './art-v2-player.mjs'

assert.equal(process.env.ART21, '1', 'Use isolated art21')
const dir = process.env.QA_DIR
const repeat = process.env.ART_REPEAT === '1'
const redraw = repeat && process.env.ART_REDRAW === '1'
const layoutOnly = process.env.ART_LAYOUT_ONLY === '1'
const fullBenchmark = process.env.ART_FULL === '1'
assert.ok(!layoutOnly || (repeat && !redraw), 'Layout requires ART_REPEAT=1 without ART_REDRAW')
assert.ok(
  !fullBenchmark || (repeat && !layoutOnly && !redraw),
  'Full benchmark requires only ART_REPEAT=1 and ART_FULL=1',
)
assert.ok(dir)
fs.mkdirSync(dir + '/performance', { recursive: true })
const plan = JSON.parse(fs.readFileSync('tests/fixtures/defense-play.json'))[2]
const code = await build({
  entryPoints: ['packages/game-rules/src/defense.ts'],
  platform: 'node',
  target: 'node22',
  bundle: true,
  format: 'esm',
  write: false,
})
const rules = await import(
  'data:text/javascript;base64,' + Buffer.from(code.outputFiles[0].text).toString('base64')
)
const percentile = (a, p = 0.5) => a.slice().sort((x, y) => x - y)[Math.ceil(a.length * p) - 1]
const distribution = (a) => ({
  p50: percentile(a),
  p95: percentile(a, 0.95),
  p99: percentile(a, 0.99),
  max: Math.max(...a),
})
report.method =
  'Board III.5 from authenticated demo practice. Read cached views only. Clear Chromium HTTP cache for first trial of each pair. Collect actual renderer calls, independent RAFs and game objects. Nearest-rank distribution. Complete runs include all active ticks. Short samples center the busiest six seconds.'
report.profiles = []
report.concurrent = []
report.observer = []
const filename = 'campaign-performance.json'
function write(name, data) {
  fs.writeFileSync(dir + '/performance/' + name + '.json', JSON.stringify(data))
}
function instrument() {
  const canvas = document.querySelector('.df-surface canvas')
  const samples = [],
    impacts = {},
    labels = {},
    flights = {},
    tasks = []
  let callbacks = 0,
    request,
    last,
    travel = 0,
    ticks = 0
  const heap = () => performance.memory?.usedJSHeapSize
  const observer = new PerformanceObserver((list) => {
    for (const { startTime, duration, name } of list.getEntries())
      tasks.push({ startTime, duration, name })
  })
  observer.observe({ entryTypes: ['longtask'] })
  const count = () => {
    callbacks++
    request = requestAnimationFrame(count)
  }
  request = requestAnimationFrame(count)
  const capture = () => {
    const s = canvas.combatFrame
    if (!s) return
    const actor = s.actors.find((a) => a.token >= 0 && a.exit < 0)
    if (last && actor && last[0] === actor.id) travel += Math.hypot(last[1] - actor.x, last[2] - actor.y)
    if (actor) last = [actor.id, actor.x, actor.y]
    for (const i of s.impacts) {
      if (impacts[i.id]) continue
      const a = s.actors.find((a) => a.id === i.recipient)
      impacts[i.id] = [
        s.tick,
        i.outcome,
        i.before,
        i.after,
        i.pool,
        a?.hp,
        a ? Math.hypot(a.anchor.x - i.x, a.anchor.y - i.y) : null,
      ]
    }
    for (const d of s.labels) for (const id of d.ids) labels[id] ??= [s.tick, d.delta, d.ids.length]
    for (const f of s.flights) {
      const entry = (flights[f.id] ??= [s.tick, 0, f.x, f.y, 0])
      entry[1]++
      entry[4] = Math.max(entry[4], Math.hypot(entry[2] - f.x, entry[3] - f.y))
    }
    const t = performance.now()
    samples.push([
      t,
      s.draw,
      s.tick,
      s.actors.length,
      s.flights.length,
      s.actors.filter((a) => a.bar).length,
      s.labels.length,
      s.impacts.length,
      s.stats.drawMs,
      Number(canvas.dataset.animated),
      callbacks,
      ticks++ % 24 === 0 ? heap() : null,
    ])
  }
  const meter = new MutationObserver(capture)
  meter.observe(canvas, { attributes: true, attributeFilter: ['data-frames'] })
  window.readPerf = () => {
    meter.disconnect()
    observer.disconnect()
    cancelAnimationFrame(request)
    return {
      samples,
      impacts,
      labels,
      flights,
      tasks,
      travel,
      stats: canvas.combatFrame.stats,
      heap: heap(),
      callbacks,
    }
  }
}
function results(raw, start, until, expected) {
  const rows = raw.samples.filter((r) => r[2] >= start && r[2] <= until + 0.9999)
  assert.ok(rows.length > 40, 'few active draws')
  const head = rows[0],
    tail = rows.at(-1)
  const intervals = rows.slice(1).map((r, i) => r[0] - rows[i][0])
  let worst = { fps: Infinity }
  for (let i = 0, j = 0; i < rows.length && rows[i][0] + 1000 <= tail[0]; i++) {
    while (j < rows.length && rows[j][0] < rows[i][0] + 1000) j++
    if (j - i < worst.fps)
      worst = { fps: j - i, tick: rows[i][2], at: rows[i][0], callbacks: rows[j - 1][10] - rows[i][10] }
  }
  const peak = (i) => Math.max(...rows.map((r) => r[i]))
  const elapsed = tail[0] - head[0],
    draws = tail[1] - head[1],
    callbacks = tail[10] - head[10]
  const missing = [],
    wrong = [],
    late = [],
    short = [],
    loss = []
  const actual = new Set()
  for (const e of expected) {
    if (e.resolveTick < start || e.resolveTick > until) continue
    const i = raw.impacts[e.id]
    if (!i) missing.push(e.id)
    else {
      actual.add(e.id)
      if (
        i[1] !== e.outcome ||
        i[2] !== e.before ||
        i[3] !== e.after ||
        i[4] !== e.pool ||
        i[0] < e.resolveTick ||
        (e.outcome === 'HIT' && i[6] > 4)
      )
        wrong.push(e.id)
      if (i[0] - e.resolveTick >= 1) late.push(e.id)
    }
    if (e.after !== e.before && !raw.labels[e.id]) loss.push(e.id)
    if (
      !e.group &&
      e.launchTick >= start &&
      e.launchTick < e.resolveTick &&
      e.pool !== 'armor' &&
      e.outcome !== 'EXPIRED' &&
      (raw.flights[e.id]?.[1] ?? 0) < 3
    )
      short.push(e.id)
  }
  const fps = (draws * 1000) / elapsed
  return {
    start,
    until,
    first: head[2],
    last: tail[2],
    elapsed,
    draws,
    observed: rows.length,
    callbacks,
    animated: tail[9] - head[9],
    fps,
    worst,
    interval: distribution(intervals),
    drawTime: distribution(rows.map((r) => r[8])),
    over50: intervals.filter((x) => x > 50).length,
    over100: intervals.filter((x) => x > 100).length,
    longTasks: raw.tasks.length,
    heap: peak(11),
    peak: { actors: peak(3), flights: peak(4), bars: peak(5), labels: peak(6), impacts: peak(7) },
    motionPx: raw.travel,
    stats: raw.stats,
    matched: actual.size,
    missing,
    wrong,
    late,
    loss,
    short,
    severe: fps < 20 || worst.fps < 20 || Math.max(...intervals) > 250,
  }
}
function project(boards) {
  let b = boards[4]
  const events = new Map(),
    rows = []
  while (b.phase === 'ACTIVE') {
    b = rules.advance(b, 1)
    const pending = b.combat.events.filter((e) => e.outcome === 'PENDING')
    for (const e of b.combat.events) if (e.outcome !== 'PENDING') events.set(e.id, e)
    rows.push({
      tick: b.tick,
      entities: b.tokens.length + b.units.length,
      flights: pending.length,
      score: b.tokens.length + pending.length,
    })
  }
  let peak = 0,
    start = 0
  for (let i = 0; i + 60 < rows.length; i++) {
    const score = rows.slice(i, i + 60).reduce((n, r) => n + r.score, 0)
    if (score > peak) {
      peak = score
      start = rows[i].tick
    }
  }
  assert.equal(b.phase, 'SETTLE')
  assert.ok(b.tick >= 350 && b.tick <= 480)
  write('expected', { events: [...events.values()], rows })
  return { timeline: [...events.values()], start, end: b.tick }
}
const profiles = [
  [1440, 900],
  [1912, 901],
  [390, 844],
]
async function record() {
  const { p, context, enter, start, prepare, op, click, phase, shot } = await player(1440, 900, !repeat)
  report.recorded = {
    started: new Date(),
    viewport: [1440, 900],
    dpr: 1,
    quality: 'medium',
    plan: plan.ops,
    route: '/defense/play/:id',
    mode: 'practice',
  }
  try {
    await p.addInitScript(() => localStorage.setItem('ht-quality', 'medium'))
    await enter()
    await start()
    for (let w = 0; w < 5; w++) {
      for (const item of plan.ops.filter((o) => o.w === w)) await op(item)
      if (repeat && w === 4) {
        await phase('PREPARE')
        await p.waitForTimeout(2200)
        report.prepare = await p.evaluate(() => {
          const c = document.querySelector('.df-surface canvas')
          return {
            draw: c.combatFrame.draw,
            count: c.combatFrame.actors.length,
            phase: document.querySelector('.df-stage').dataset.phase,
          }
        })
        assert.equal(report.prepare.count, 7)
      }
      await click('Bắt đầu đợt ' + (w + 1))
      await phase('ACTIVE')
      if (w === 4) await p.evaluate(instrument)
      await phase(w === 4 ? 'WON' : 'SETTLE')
      console.log('practice', w + 1, await p.locator('[data-currency="hp"]').innerText())
      if (w !== 4) {
        await click('Xem đợt ' + (w + 2))
        await prepare()
      } else {
        const raw = await p.evaluate(() => window.readPerf())
        write('live', raw)
        report.recorded.fps =
          ((raw.samples.length - 1) * 1000) / (raw.samples.at(-1)[0] - raw.samples[0][0])
      }
      save(filename)
    }
    const replay = p.waitForResponse(
      (r) => r.url().endsWith('/api/v1/defense') && r.request().postDataJSON().op === 'REPLAY',
    )
    await click('Xem bản ghi')
    const { data } = await (await replay).json()
    assert.equal(data.boards.length, 5)
    const { timeline, start: windowStart, end } = project(data.boards)
    assert.equal(end, data.waves[4].tick)
    const offset = data.waves.slice(0, 4).reduce((n, w) => n + w.tick, 0)
    report.recorded = {
      ...report.recorded,
      ended: new Date(),
      offset,
      windowStart,
      end,
      events: timeline.length,
      hp: data.record.hp,
      digest: data.digest,
      clip: repeat ? undefined : 'videos/' + (await p.video().path()).split(/[\\/]/).at(-1),
    }
    save(filename)
    return {
      state: await context.storageState({ indexedDB: true }),
      route: new URL(p.url()).pathname,
      timeline,
      windowStart,
      end,
      offset,
    }
  } catch (e) {
    await shot('unexpected', 'Kiểm tra thao tác trước khi có bản ghi').catch(() => {})
    throw e
  } finally {
    await context.close()
  }
}
async function series(scope, plan, w, h, trial = 0) {
  const video = scope === 'observer',
    mobile = w === 390
  const { context, p, cdp, phase, ready, click, btn } = await player(w, h, video, plan.state)
  const group = {
    scope,
    w,
    h,
    dpr: mobile ? 2 : 1,
    cpu: mobile ? 3 : 1,
    quality: mobile ? 'low' : 'medium',
    samples: [],
  }
  report[scope].push(group)
  try {
    await p.addInitScript((quality) => localStorage.setItem('ht-quality', quality), group.quality)
    await cdp.send('Network.enable')
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: group.cpu })
    const rounds = scope === 'profiles' ? 10 : 1
    for (let i = 0; i < rounds; i++) {
      const cache = i % 2 ? 'warm' : 'cold'
      if (cache === 'cold') await cdp.send('Network.clearBrowserCache')
      const begin = new Date()
      await p.goto(plan.route)
      await phase('WON')
      await ready()
      await click('Xem bản ghi')
      await btn('Phát').waitFor()
      const scrub = p.getByRole('slider', { name: 'Tua bản ghi' })
      assert.equal(Number(await scrub.getAttribute('max')), plan.offset + plan.end)
      const full = video || (scope === 'profiles' && i === 0)
      const start = full ? 0 : plan.windowStart
      const until = full ? plan.end : start + 59
      await scrub.fill(String(plan.offset + start))
      await p.waitForFunction((start) => {
        const surface = document.querySelector('.df-surface canvas')
        return (
          document.querySelector('.df-stage')?.dataset.wave === '5' &&
          Number(surface?.dataset.tick) === start &&
          surface?.combatFrame
        )
      }, start)
      if (repeat && video) {
        // Wait at the paused starting frame. No time is subtracted from
        // the recorded wave or its leading projectile.
        const mark = Date.now()
        await p.evaluate(() => document.fonts.ready.then(() => true))
        await p.waitForTimeout(3500)
        group.preflight = await p.evaluate(() => {
          const s = document.querySelector('.df-surface canvas').combatFrame
          return {
            draw: s.draw,
            tick: s.tick,
            actors: s.actors.length,
            flights: s.flights.length,
            readyState: document.readyState,
          }
        })
        group.preflight.waitMs = Date.now() - mark
        assert.equal(group.preflight.tick, 0)
        assert.equal(group.preflight.actors, 7)
      } else await p.waitForTimeout(220)
      const calls = report.calls.length
      await p.evaluate(instrument)
      await click('Phát')
      await p.waitForFunction(
        (until) => Number(document.querySelector('.df-surface canvas')?.dataset.tick) >= until,
        until,
        { timeout: 63000 },
      )
      const raw = await p.evaluate(() => window.readPerf())
      const score = results(raw, start, until, plan.timeline)
      const key = scope + '-' + w + '-' + (i + trial)
      write(key, raw)
      const sample = {
        i,
        key,
        begin,
        finish: new Date(),
        cache,
        full,
        calls: report.calls.length - calls,
        ...score,
      }
      group.samples.push(sample)
      console.log(
        key,
        score.fps.toFixed(2),
        'fps',
        'worst',
        score.worst.fps,
        'peak ms',
        score.interval.max.toFixed(1),
        'miss',
        score.missing.length,
        'wrong',
        score.wrong.length,
        'short',
        score.short.length,
      )
      if (video) group.clip = 'videos/' + (await p.video().path()).split(/[\\/]/).at(-1)
      save(filename)
    }
    group.median = percentile(group.samples.map((s) => s.fps))
    group.threshold = mobile ? 28 : 55
    group.status =
      group.median >= group.threshold &&
      group.samples.every(
        (s) =>
          s.missing.length + s.wrong.length + s.loss.length + s.stats.missing + s.calls === 0 &&
          s.motionPx > 10,
      )
        ? 'PASS'
        : 'FAIL'
    save(filename)
  } finally {
    await context.close()
  }
}
async function checkPortrait(plan) {
  const { context, p, phase, ready, click, btn, shot } = await player(390, 844, false, plan.state)
  report.portrait = []
  report.layoutRevision = 'D'
  fs.mkdirSync(dir + '/screenshots', { recursive: true })
  try {
    await p.addInitScript(() => {
      localStorage.setItem('ht-quality', 'low')
      window.stopText = []
      const proto = CanvasRenderingContext2D.prototype
      const draw = proto.fillText
      proto.fillText = function (t, x, y, ...args) {
        if (t === 'Tạm ngưng') window.stopText.push({ x, y, w: this.measureText(t).width + 4, h: 15 })
        draw.call(this, t, x, y, ...args)
      }
    })
    await p.goto(plan.route)
    await phase('WON')
    await ready()
    await click('Xem bản ghi')
    await btn('Phát').waitFor()
    const scrub = p.getByRole('slider', { name: 'Tua bản ghi' })
    await scrub.fill(String(plan.offset + 300))
    await p.waitForFunction(() => document.querySelector('.df-surface canvas')?.dataset.tick === '300')
    await p.evaluate(() => document.fonts.ready.then(() => true))
    const sizes = [
      [390, 844],
      [320, 650],
      [360, 740],
      [375, 812],
      [414, 896],
      [430, 932],
      [600, 850],
      [601, 850],
      [844, 390],
      [320, 568],
    ]
    if (layoutOnly) {
      sizes.push(
        [320, 580],
        [320, 620],
        [320, 649],
        [360, 568],
        [360, 640],
        [375, 600],
        [390, 600],
        [414, 640],
        [430, 640],
        [480, 640],
        [540, 640],
        [600, 640],
        [601, 320],
        [640, 360],
        [650, 320],
        [740, 360],
        [768, 360],
        [812, 375],
        [896, 414],
        [900, 320],
        [900, 579],
      )
    }
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height })
      const reference = width === 390 && height === 844
      for (const tick of reference ? [203, 320, 419, 471] : [320, 419]) {
        await p.evaluate(() => (window.stopText = []))
        await scrub.fill(String(plan.offset + tick))
        await p.waitForFunction((t) => {
          const c = document.querySelector('.df-surface canvas')
          return +c?.dataset.tick === t && window.stopText.length > 0
        }, tick)
        await p.waitForTimeout(180)
        const m = await p.evaluate(() => {
          const board = document.querySelector('.df-board').getBoundingClientRect().toJSON()
          const c = document.querySelector('.df-surface canvas')
          const map = c.getBoundingClientRect().toJSON()
          const buttons = Array.from(document.querySelectorAll('.df-camera button')).map((e) =>
            e.getBoundingClientRect().toJSON(),
          )
          const replay = document.querySelector('.df-replay').getBoundingClientRect().toJSON()
          const controls = Array.from(
            document.querySelectorAll('.df-replay button, .df-replay input'),
          ).map((e) => e.getBoundingClientRect().toJSON())
          const fits = (child, parent) =>
            child.left >= parent.left &&
            child.right <= parent.right &&
            child.top >= parent.top &&
            child.bottom <= parent.bottom
          const page = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
          const fit =
            fits(board, page) &&
            fits(replay, page) &&
            buttons.length === 4 &&
            buttons.every((b) => fits(b, board) && b.width >= 44 && b.height >= 44) &&
            controls.length === 4 &&
            controls.every((b) => fits(b, replay)) &&
            document.documentElement.scrollWidth <= innerWidth &&
            document.documentElement.scrollHeight <= innerHeight
          const a = c.combatFrame.actors.filter((a) => a.site >= 0 && !a.hp)
          const labels = window.stopText
            .slice(-a.length)
            .map((t) => ({ ...t, x: map.x + t.x, y: map.y + t.y }))
          const covered = labels.filter((t) =>
            buttons.some(
              (b) =>
                t.x + t.w / 2 > b.left &&
                t.x - t.w / 2 < b.right &&
                t.y + t.h / 2 > b.top &&
                t.y - t.h / 2 < b.bottom,
            ),
          )
          return {
            board,
            map,
            buttons,
            replay,
            controls,
            fit,
            labels,
            covered,
            tick: c.combatFrame.tick,
            disabled: a.map((a) => a.site),
            devicePixelRatio,
            rule: matchMedia(
              '(max-width: 600px) and (orientation: portrait) and (min-height: 568px), ' +
                '(min-width: 601px) and (max-width: 900px) and (min-height: 320px) and (max-height: 579px)',
            ).matches,
            direction: getComputedStyle(document.querySelector('.df-camera')).flexDirection,
          }
        })
        const row = { width, height, ...m }
        report.portrait.push(row)
        const expected =
          (width <= 600 && height >= width && height >= 568) ||
          (width >= 601 && width <= 900 && height >= 320 && height <= 579)
        row.expected = expected
        row.ok =
          m.rule === expected &&
          m.direction === (expected ? 'column' : 'row') &&
          m.tick === tick &&
          m.disabled.length > 0 &&
          m.labels.length === m.disabled.length &&
          m.fit &&
          m.covered.length === 0 &&
          (!expected || m.buttons.every((b) => b.right <= m.map.left + 0.1))
        console.log(
          'portrait',
          width,
          height,
          tick,
          m.direction,
          m.disabled.length,
          'overlap',
          m.covered.length,
          row.ok,
        )
        if (tick === 419 || reference || (width === 320 && height === 568))
          await shot(
            'screenshots/replay-' + width + 'x' + height + '-' + tick,
            'Góc nhìn mặc định, tổ dừng và nút camera',
          )
        save(filename)
      }
      if (
        reference ||
        (width === 320 && height === 650) ||
        (layoutOnly && ((width === 320 && height === 568) || (width === 844 && height === 390)))
      ) {
        await btn('Phóng to').tap()
        await p.waitForFunction(() => !document.querySelector('[aria-label="Thu nhỏ"]').disabled)
        await btn('Đặt lại góc nhìn').tap()
        await p.waitForFunction(() => document.querySelector('[aria-label="Thu nhỏ"]').disabled)
        report.portrait.at(-1).touchZoomReset = true
      }
    }
  } finally {
    await context.close()
  }
}
try {
  const plan = await record()
  if (!repeat) for (const [w, h] of profiles) await series('concurrent', plan, w, h)
  if (process.env.METRIC_AFTER) {
    const delay = Date.parse(process.env.METRIC_AFTER) - Date.now()
    if (delay > 0) {
      report.waitUntil = process.env.METRIC_AFTER
      save(filename)
      console.log('Waiting for isolation', delay / 1000, 's')
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
  if (fullBenchmark) {
    report.method +=
      ' Isolated play21 retest. Three profiles, each with five cold and five warm samples. Record each full wave separately after fonts load and at least 3.5 s paused at tick zero.'
    for (const [w, h] of profiles) await series('profiles', plan, w, h)
    for (const [w, h] of profiles) await series('observer', plan, w, h)
    report.status =
      [...report.profiles, ...report.observer].every(
        (g) => g.status === 'PASS' && g.samples.every((s) => s.short.length === 0 && !s.severe),
      ) && !report.errors.length
        ? 'PASS'
        : 'FAIL'
  } else if (layoutOnly) {
    report.method =
      'Layout regression only. New guest. Full real campaign III at 1×, then paused replay III.5 at 31 sizes. No FPS series or observer benchmark.'
    await checkPortrait(plan)
    report.status =
      report.portrait.length === 64 &&
      report.portrait.every((r) => r.ok) &&
      report.portrait.filter((r) => r.touchZoomReset).length === 4 &&
      !report.errors.length
        ? 'PASS'
        : 'FAIL'
  } else if (redraw) {
    report.method +=
      ' Portrait replay regression. New guest. Full wave then 9 busy slices, paired cold and warm. One separate observer, 3.5 s paused before tick zero. Then independent paused portrait checks, including unaffected viewports.'
    await series('profiles', plan, 390, 844)
    await series('observer', plan, 390, 844)
    await checkPortrait(plan)
    report.status =
      [...report.profiles, ...report.observer].every(
        (g) => g.status === 'PASS' && g.samples.every((s) => s.short.length === 0 && !s.severe),
      ) &&
      report.portrait.length === 22 &&
      report.portrait.every((r) => r.ok) &&
      !report.errors.length
        ? 'PASS'
        : 'FAIL'
  } else if (repeat) {
    report.method +=
      ' Observer retest only. New guest. 2.2 s on PREPARE and at least 3.5 s paused at tick zero for each full 0-to-end recording. No previous cache from other trials.'
    await series('observer', plan, 390, 844)
    await series('observer', plan, 390, 844, 1)
    await series('observer', plan, 1912, 901)
    report.status =
      report.observer.every(
        (g) => g.status === 'PASS' && g.samples.every((s) => s.short.length === 0 && !s.severe),
      ) && !report.errors.length
        ? 'PASS'
        : 'FAIL'
  } else {
    for (const [w, h] of profiles) await series('profiles', plan, w, h)
    for (const [w, h] of profiles) await series('observer', plan, w, h)
    report.status =
      report.profiles.every((g) => g.status === 'PASS') && !report.errors.length ? 'PASS' : 'FAIL'
  }
  if (report.status !== 'PASS') process.exitCode = 1
} finally {
  report.end = new Date()
  save(filename)
  await browser.close()
}
