import { chromium } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import assert from 'node:assert/strict'
const dir = process.env.QA_DIR || '.local/perf',
  baseline = !!process.env.BEFORE
fs.mkdirSync(dir, { recursive: true })
const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] })
const report = {
  browser: browser.version(),
  at: new Date().toISOString(),
  cpu: os.cpus()[0].model,
  ram: os.totalmem(),
  base: baseline,
  linkMbps: 12,
  latency: 40,
  measurements: [],
}
const meta = {
  run: process.env.RUN,
  requirements: ['ART-009', 'ART-010', 'ART-012', 'NFR-01', 'NFR-02', 'NFR-03'],
}
function dist(a) {
  const sorted = a.slice().sort((a, b) => a - b)
  return {
    count: a.length,
    p50: sorted[Math.ceil(a.length * 0.5) - 1],
    p95: sorted[Math.ceil(a.length * 0.95) - 1],
  }
}
try {
  for (const [quality, w, h, dpr, cpu] of [
    ['medium', 1440, 900, 1, 1],
    ['low', 390, 844, 2, 3],
    ['high', 1440, 900, 1, 1],
  ]) {
    if (baseline && quality === 'high') continue
    const row = { quality, w, h, dpr, cpu, cold: [], warm: [], errors: [] }
    report.measurements.push(row)
    const ctx = await browser.newContext({
      viewport: { width: w, height: h },
      deviceScaleFactor: dpr,
      hasTouch: w < 500,
      baseURL: 'http://127.0.0.1:4173',
    })
    const p = await ctx.newPage()
    p.on('pageerror', (e) => row.errors.push(e.message))
    p.on('response', (r) => {
      if (r.status() >= 400) row.errors.push(new URL(r.url()).pathname)
    })
    await p.addInitScript((q) => {
      localStorage.setItem('ht-quality', q)
      window.framesQA = []
      window.mapsQA = []
      const draw = CanvasRenderingContext2D.prototype.drawImage
      CanvasRenderingContext2D.prototype.drawImage = function (...args) {
        const value = draw.apply(this, args)
        if (
          !this.canvas.isConnected &&
          args[0] instanceof HTMLImageElement &&
          args[3] === 960 &&
          args[4] === 640
        )
          window.mapsQA.push(performance.now())
        if (
          this.canvas.isConnected &&
          args[0] instanceof HTMLCanvasElement &&
          args[0].width === 960 &&
          args[0].height === 640
        ) {
          window.framesQA.push(performance.now())
        }
        return value
      }
    }, quality)
    const cdp = await ctx.newCDPSession(p)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 40,
      downloadThroughput: 1500000,
      uploadThroughput: 500000,
    })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu })
    const load = async (cold) => {
      if (cold) await cdp.send('Network.clearBrowserCache')
      await p.goto('/tutorial')
      await p.waitForFunction(
        () =>
          window.framesQA.length > 0 &&
          document.querySelector('canvas').getContext('2d').getImageData(128, 360, 1, 1).data[0] > 150,
      )
      const result = await p.evaluate(() => ({
        ready: window.framesQA[0],
        resources: performance
          .getEntriesByType('resource')
          .map((r) => [new URL(r.name).pathname, r.transferSize, r.decodedBodySize]),
        heap: performance.memory.usedJSHeapSize,
      }))
      result.transfer = result.resources.reduce((a, r) => a + r[1], 0)
      ;(cold ? row.cold : row.warm).push(result)
    }
    for (let trial = 0; trial < (baseline ? 2 : 5); trial++) {
      await load(true)
      await load(false)
    }
    row.coldMs = dist(row.cold.map((r) => r.ready))
    row.warmMs = dist(row.warm.map((r) => r.ready))
    const btn = (name) => p.getByRole('button', { name })
    await btn(/Hậu cần · 30/).click()
    await btn(/Nâng cấp · 25/).click()
    await btn(/Nâng cấp · 40/).click()
    const path = 'screenshots/' + quality + '/placed.png'
    await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    await p.screenshot({ path: dir + '/' + path, fullPage: true })
    meta[path] = {
      browserDeviceViewport: 'Chromium ' + report.browser + ' Windows 11 ' + w + 'x' + h + ' DPR ' + dpr,
      scenario: quality + ' level 3',
      testCaseId: 'ART-010',
    }
    await btn(/Bắt đầu chặng 1/).click()
    row.intervals = await p.evaluate(async () => {
      const from = performance.now()
      const frame = []
      const sample = (t) => {
        frame.push(t)
        if (t < from + 6800) requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
      await new Promise((resolve) => setTimeout(resolve, 7000))
      const diff = (a) => a.slice(1).map((t, i) => t - a[i])
      return {
        raf: diff(frame),
        map: diff(window.mapsQA.filter((t) => t > from)),
        canvas: diff(window.framesQA.filter((t) => t > from)),
        heap: performance.memory.usedJSHeapSize,
      }
    })
    const summary = (a) => ({ ...dist(a), fps: (1000 * a.length) / a.reduce((x, y) => x + y, 0) })
    row.raf = summary(row.intervals.raf)
    row.canvas = summary(row.intervals.canvas)
    row.map = summary(row.intervals.map)
    console.log('map updates', row.map)
    assert.ok(row.map.count > 10)
    console.log(quality, row.coldMs, row.warmMs, row.cold[0].transfer, row.raf, row.canvas, row.errors)
    assert.ok(row.canvas.count > 10)
    assert.deepEqual(row.errors, [])
    await ctx.close()
  }
} finally {
  fs.writeFileSync(dir + '/performance.json', JSON.stringify(report, null, 2))
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
  await browser.close()
}
