import fs from 'node:fs'
import assert from 'node:assert/strict'
import { report, browser, player, save } from './art-v2-player.mjs'
const warmups = process.env.PILOT === '1' ? 1 : 5
const profiles =
  warmups === 1
    ? [[1440, 900]]
    : [
        [1440, 900],
        [1901, 908],
        [390, 844],
      ]
const median = (list, q = 0.5) => list.slice().sort((a, b) => a - b)[Math.ceil(q * list.length) - 1]
report.profile = {
  coldAndWarm: warmups,
  downMbps: 12,
  upMbps: 12,
  latencyMs: 40,
  quantile: 'nearest rank',
  fixture: 'Bài luyện III.1, PREPARE có Bộ đội chủ lực, vừa khôi phục từ bản lưu thật',
}
report.profiles = []
const manifest = JSON.parse(fs.readFileSync('apps/web/dist/assets/manifests/asset-manifest.json'))
function monitor() {
  const firsts = (window.__firsts = { spriteCopies: 0 })
  const old = CanvasRenderingContext2D.prototype.drawImage
  let first
  CanvasRenderingContext2D.prototype.drawImage = function (...args) {
    const answer = Reflect.apply(old, this, args)
    if (args[0].src?.includes('/assets/units/infantry/regulars/REGULAR.webp') && args.length === 9) {
      firsts.spriteCopies++
      if (first === undefined) {
        first = args[1]
        firsts.firstActor = performance.now()
      }
      if (first !== args[1] && !firsts.motion) firsts.motion = performance.now()
    }
    return answer
  }
  function check() {
    const c = document.querySelector('.df-surface canvas')
    if (c?.dataset.sites && Number(c.dataset.frames) > 0) {
      if (!firsts.pixel) {
        const px = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data
        if (px[3]) firsts.pixel = performance.now()
      }
      if (firsts.pixel && !firsts.ready && document.querySelector('.df-start:enabled'))
        firsts.ready = performance.now()
      if (firsts.ready && firsts.motion) return
    }
    requestAnimationFrame(check)
  }
  requestAnimationFrame(check)
}
try {
  for (const [w, h] of profiles) {
    const { context, p, cdp, enter, start, op } = await player(w, h)
    const mobile = w === 390
    const current = {
      viewport: [w, h],
      dpr: mobile ? 2 : 1,
      cpu: mobile ? 3 : 1,
      quality: mobile ? 'low' : 'medium',
      runs: [],
    }
    report.profiles.push(current)
    await enter()
    await p.evaluate((q) => localStorage.setItem('ht-quality', q), current.quality)
    await start()
    await op({ type: 'BUY', site: 4, kind: 'REGULAR' })
    const resume = p.url()
    await p.addInitScript(monitor)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 40,
      downloadThroughput: 1500000,
      uploadThroughput: 1500000,
    })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: current.cpu })
    for (let i = 0; i < warmups; i++)
      for (const cache of ['cold', 'warm']) {
        if (cache === 'cold') await cdp.send('Network.clearBrowserCache')
        const at = new Date()
        await p.goto(resume)
        await p.waitForFunction(() => window.__firsts?.ready && window.__firsts?.motion)
        // Background loads continue after the player can interact. Include
        // their full transfer in the budget, but keep first readiness intact.
        await p.waitForFunction(
          () =>
            performance.getEntriesByType('resource').filter((e) => e.name.includes('/assets/units/'))
              .length === 15,
        )
        const measured = await p.evaluate(() => {
          const resources = performance
            .getEntriesByType('resource')
            .map((e) => ({
              url: new URL(e.name).pathname,
              wire: e.transferSize,
              decoded: e.decodedBodySize,
              started: e.startTime,
              duration: e.duration,
            }))
            .filter(
              (e) =>
                e.url.endsWith('.js') ||
                e.url.endsWith('.css') ||
                e.url.endsWith('.webp') ||
                e.url.endsWith('.woff2') ||
                e.url.endsWith('-manifest.json'),
            )
          return { ...window.__firsts, resources, heap: performance.memory.usedJSHeapSize }
        })
        const decoded = manifest
          .filter((e) => measured.resources.some((r) => r.url === e.uri))
          .reduce((sum, e) => sum + e.decoded, 0)
        const bytes = measured.resources.reduce((sum, e) => sum + e.wire, 0)
        const sample = { at, cache, i, bytes, decoded, ...measured }
        current.runs.push(sample)
        console.log(
          w,
          cache,
          i,
          'ready',
          Math.round(sample.ready),
          'ms',
          'pixel',
          Math.round(sample.pixel),
          'ms',
          bytes,
        )
        save('perf.json')
      }
    current.summary = ['cold', 'warm'].map((cache) => {
      const runs = current.runs.filter((r) => r.cache === cache)
      const p95 = median(
        runs.map((s) => s.ready),
        0.95,
      )
      return {
        cache,
        n: runs.length,
        p95,
        p50: median(runs.map((s) => s.ready)),
        pixel95: median(
          runs.map((s) => s.pixel),
          0.95,
        ),
        motion95: median(
          runs.map((s) => s.motion),
          0.95,
        ),
        budget: mobile ? 5000 : 3000,
        status: p95 <= (mobile ? 5000 : 3000) ? 'PASS' : 'FAIL',
      }
    })
    await context.close()
  }
  assert.deepEqual(report.errors, [])
  report.status = report.profiles.every((e) => e.summary.every((m) => m.status === 'PASS'))
    ? 'PASS'
    : 'FAIL'
  if (report.status === 'FAIL') process.exitCode = 1
} finally {
  report.end = new Date()
  save('perf.json')
  await browser.close()
}
