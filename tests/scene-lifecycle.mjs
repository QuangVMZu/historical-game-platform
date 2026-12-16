import fs from 'node:fs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const dir = process.env.QA_DIR || '.local/scene'
fs.mkdirSync(dir, { recursive: true })
const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] })
const p = await browser.newPage({
  baseURL: 'http://127.0.0.1:4173',
  viewport: { width: 1366, height: 768 },
})
p.setDefaultTimeout(14000)
const cdp = await p.context().newCDPSession(p)
const records = { browser: browser.version(), iterations: [], audio: [], errors: [], writes: [] }
p.on('pageerror', (e) => records.errors.push(e.message))
p.on('request', (r) => {
  if (r.method() !== 'GET' && r.url().includes('/api/')) records.writes.push(new URL(r.url()).pathname)
})
await p.addInitScript(() => {
  const connect = AudioNode.prototype.connect
  window.meters = []
  AudioNode.prototype.connect = function (node, ...extra) {
    if (node === this.context.destination) {
      const meter = this.context.createAnalyser()
      connect.call(this, meter)
      window.meters.push(meter)
    }
    return connect.call(this, node, ...extra)
  }
  window.measure = () => {
    const m = window.meters.at(-1)
    if (!m) return { state: 'locked', rms: 0 }
    const a = new Float32Array(m.fftSize)
    m.getFloatTimeDomainData(a)
    return { rms: Math.sqrt(a.reduce((r, x) => r + x * x, 0) / a.length), state: m.context.state }
  }
})
async function sample(check, kind) {
  await p.waitForFunction(check)
  records.audio.push({ kind, ...(await p.evaluate(() => window.measure())) })
}
const press = (label) =>
  p.getByRole('button', { name: label, exact: typeof label === 'string' }).press('Enter')
async function map() {
  await p.waitForFunction(
    () =>
      document.querySelectorAll('canvas').length === 1 &&
      document.querySelector('canvas').getContext('2d').getImageData(128, 360, 1, 1).data[0] > 150,
  )
}
async function volume(name, n) {
  await p.getByLabel(name, { exact: true }).evaluate((el, v) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    set.call(el, String(v))
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, n)
}
try {
  await p.goto('/')
  for (let i = 0; i < 12; i++) {
    await p.getByText('Bắt đầu chơi', { exact: true }).press('Enter')
    await map()
    if (i === 0) await sample(() => !window.meters.length, 'autoplay')
    await press('Âm thanh')
    await sample(() => window.measure().rms > 0.0001, 'start')
    if (i === 0) {
      await press('Tùy chỉnh trò chơi')
      for (const [k, v] of [
        ['Nhạc nền', 14],
        ['Môi trường', 84],
        ['Hiệu ứng', 28],
        ['Âm lượng tổng', 0],
      ])
        await volume(k, v)
      await sample(() => window.measure().rms === 0, 'master zero')
      await volume('Âm lượng tổng', 60)
      await sample(() => window.measure().rms > 0.0001, 'master restored')
      for (const tier of ['high', 'low', 'medium']) {
        await p.getByLabel('Chất lượng đồ họa').selectOption(tier)
        await p.waitForFunction(
          (q) =>
            performance
              .getEntriesByType('resource')
              .some((r) => r.name.endsWith('/rung-' + q + '.webp')),
          tier,
        )
        await map()
      }
      await p.getByRole('checkbox').check()
      await press('Đóng tùy chỉnh')
      assert.ok(await p.locator('main.still').isVisible())
    }
    if (i === 1) {
      await press('Tùy chỉnh trò chơi')
      await p.getByRole('checkbox').uncheck()
      await press('Đóng tùy chỉnh')
    }
    await press(/Hậu cần · 30/)
    await press('Nâng cấp · 25')
    await press('Nâng cấp · 40')
    await press('Bắt đầu chặng 1')
    await p.waitForFunction(
      () =>
        document.querySelector('.gameclock').textContent.includes('0.') &&
        Number.parseFloat(document.querySelector('.gameclock').textContent) > 0.1,
    )
    await press('Tạm dừng')
    await sample(() => window.measure().state === 'suspended', 'pause')
    await press('Tiếp tục')
    await sample(() => window.measure().rms > 0.0001 && window.measure().state === 'running', 'resume')
    if (i % 2 === 0) await press('Âm thanh')
    await p.getByRole('link', { name: 'Về trang chủ' }).press('Enter')
    await p.locator('canvas').waitFor({ state: 'detached' })
    await sample(() => window.meters.every((m) => m.context.state === 'closed'), 'cleanup')
    await p.evaluate(() => {
      window.meters = []
    })
    await p.evaluate(
      () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    await cdp.send('HeapProfiler.collectGarbage')
    const stats = await cdp.send('Memory.getDOMCounters'),
      heap = await cdp.send('Runtime.getHeapUsage')
    records.iterations.push({ i, ...stats, ...heap, canvas: await p.locator('canvas').count() })
    assert.equal(records.iterations.at(-1).canvas, 0)
  }
  console.log('Lifecycle', records.iterations[1], records.iterations.at(-1), records.audio.slice(0, 6))
  assert.deepEqual(records.errors, [])
  assert.deepEqual(records.writes, [])
  const steady = records.iterations.slice(2)
  assert.ok(
    Math.max(...steady.map((r) => r.jsEventListeners)) -
      Math.min(...steady.map((r) => r.jsEventListeners)) <
      15,
    'growing listener count',
  )
  assert.ok(steady.at(-1).nodes - steady[0].nodes < 200, 'retained DOM nodes')
} finally {
  fs.writeFileSync(dir + '/lifecycle.json', JSON.stringify(records, null, 2))
  await browser.close()
}
