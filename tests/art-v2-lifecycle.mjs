import { browser, report, player, save } from './art-v2-player.mjs'
import assert from 'node:assert/strict'
function instrument() {
  const state = (window.__life = {
    audio: 0,
    sockets: 0,
    images: [],
    canvas: [],
    live: new Set(),
    timeouts: new Set(),
  })
  for (const key of ['AudioContext', 'WebSocket', 'Image']) {
    const Native = window[key]
    window[key] = new Proxy(Native, {
      construct(target, args) {
        const handle = Reflect.construct(target, args)
        if (key === 'AudioContext') {
          state.audio++
          const close = handle.close.bind(handle)
          handle.close = (...args) => {
            if (handle.state !== 'closed') state.audio--
            return close(...args)
          }
        }
        if (key === 'WebSocket') {
          state.sockets++
          handle.addEventListener('close', () => state.sockets--, { once: true })
        }
        if (key === 'Image') state.images.push(new WeakRef(handle))
        return handle
      },
    })
  }
  const createElement = document.createElement.bind(document)
  document.createElement = (name, ...rest) => {
    const el = createElement(name, ...rest)
    if (name === 'canvas') state.canvas.push(new WeakRef(el))
    return el
  }
  const interval = window.setInterval,
    timeout = window.setTimeout
  const cancelTimer = window.clearInterval,
    cancelAlarm = window.clearTimeout
  window.setInterval = (...args) => {
    const id = interval(...args)
    state.live.add(id)
    return id
  }
  window.setTimeout = (cb, ms, ...args) => {
    if (typeof cb !== 'function') return timeout(cb, ms, ...args)
    const id = timeout(
      (...values) => {
        state.timeouts.delete(id)
        cb(...values)
      },
      ms,
      ...args,
    )
    state.timeouts.add(id)
    return id
  }
  window.clearInterval = (id) => {
    state.live.delete(id)
    state.timeouts.delete(id)
    cancelTimer(id)
  }
  window.clearTimeout = (id) => {
    state.live.delete(id)
    state.timeouts.delete(id)
    cancelAlarm(id)
  }
}
const { p, enter, cdp, context, click, btn, start, op, canvas, phase, shot, ready } = await player()
const cycles = (report.cycles = [])
report.fixture =
  'Anonymous QA. Multiple mount and unmount loops in the same app document. Real saved practice, real tutorial replay. Controlled single missing texture and one held response.'
async function handles() {
  await p.waitForTimeout(280)
  await cdp.send('HeapProfiler.collectGarbage')
  const snapshot = await p.evaluate(() => {
    const s = window.__life
    const images = s.images.map((ref) => ref.deref()).filter((img) => img?.src?.endsWith('.webp'))
    return {
      at: new Date().toISOString(),
      canvases: document.querySelectorAll('canvas').length,
      alive: s.canvas.filter((ref) => ref.deref()).length,
      boards: s.canvas.filter((ref) => ref.deref()?.combatFrame).length,
      images: images.length,
      retainedImageObjects: s.images.filter((ref) => ref.deref()).length,
      textures: [...new Set(images.map((i) => i.src.split('/').at(-1)))],
      audio: s.audio,
      sockets: s.sockets,
      liveIntervals: s.live.size,
      pendingTimers: s.timeouts.size,
    }
  })
  const { metrics } = await cdp.send('Performance.getMetrics')
  const metric = (name) => metrics.find((m) => m.name === name)?.value
  return {
    ...snapshot,
    listeners: metric('JSEventListeners'),
    nodes: metric('Nodes'),
    used: metric('JSHeapUsedSize'),
  }
}
// Keep the first sample even when Chromium needs another GC to release an
// in-flight decoder. Poll only the post-disposal handles, never reload.
async function releaseSamples() {
  const samples = [await handles()]
  for (let i = 0; i < 4 && samples.at(-1).images; i++) samples.push(await handles())
  return { initial: samples[0], samples, after: samples.at(-1) }
}
async function leave(i, mode) {
  const before = await handles()
  await click('Rời bản đồ')
  await p.locator('.df-home article').waitFor()
  await p.getByRole('link', { name: 'Tiếp tục luyện riêng' }).waitFor()
  const released = i === 3 ? { after: await handles() } : await releaseSamples()
  const { after } = released
  cycles.push({ i, mode, before, ...released })
  console.log(
    i,
    mode,
    before.canvases,
    '=>',
    after.canvases,
    after.images,
    'textures',
    after.listeners,
    'listeners',
    after.liveIntervals,
    'intervals',
  )
  save('life.json')
}
const resume = () => p.getByRole('link', { name: 'Tiếp tục luyện riêng' }).click()
try {
  await cdp.send('Performance.enable')
  await p.addInitScript(instrument)
  await enter()
  report.baseline = await handles()
  await start()
  await op({ type: 'BUY', site: 4, kind: 'REGULAR' })
  await click('Bật âm thanh')
  await leave(1, 'practice-audio')
  let damaged = 0
  await p.route(
    '**/assets/buildings/BASE.webp',
    (route) => {
      damaged++
      return route.abort()
    },
    { times: 1 },
  )
  await resume()
  await btn('Thử lại').waitFor()
  assert.equal(await canvas.count(), 0)
  await shot('missing', 'Thiếu một hình phải báo lỗi và cho tải lại')
  await click('Thử lại')
  await ready()
  await shot('recovered', 'Cứ điểm và quân đã lưu xuất hiện sau lần tải thành công')
  assert.equal(damaged, 1)
  await leave(2, 'missing-retry')
  let release, observe
  const blocker = new Promise((resolve) => (release = resolve))
  const seen = new Promise((resolve) => (observe = resolve))
  await p.route(
    '**/assets/buildings/BASE.webp',
    async (route) => {
      observe()
      await blocker
      await route.continue()
    },
    { times: 1 },
  )
  await resume()
  await Promise.race([seen, p.waitForTimeout(6500)])
  await p.locator('.df-loader').waitFor()
  await leave(3, 'interrupt')
  release()
  await p.waitForTimeout(900)
  report.interruptedSamples = await releaseSamples()
  report.afterInterrupted = report.interruptedSamples.after
  for (let i = 4; i <= 12; i++) {
    await resume()
    await ready()
    assert.equal(await canvas.count(), 1)
    await click('Bật âm thanh')
    if (i % 2 === 0) await click('Tắt âm thanh')
    if (process.env.ART21 === '1') {
      await click('Tùy chỉnh')
      await p
        .getByRole('combobox', { name: 'Thanh HP' })
        .selectOption(['minimal', 'always', 'combat'][i % 3])
      await click('Đóng tùy chỉnh')
    }
    await click('Phóng to')
    await click('Đặt lại góc nhìn')
    await leave(i, 'practice')
  }
  await p.getByRole('link', { name: 'Hướng dẫn', exact: true }).click()
  await click('Bắt đầu hướng dẫn')
  await phase('INTRO')
  await click('Xem đợt 1')
  await click('Trả lời để nhận quân phí')
  for (let i = 0; i < 3; i++) {
    const prompt = await p.locator('.dv-question h2').innerText()
    await p.locator('.dv-question label').first().click()
    await btn('Xác nhận').press('Space')
    await p.locator('.dv-answer').waitFor()
    await click(i === 2 ? 'Bố trí lực lượng' : 'Câu tiếp theo')
    if (i < 2)
      await p.waitForFunction(
        (old) => document.querySelector('.dv-question h2')?.innerText !== old,
        prompt,
      )
  }
  await phase('PREPARE')
  await ready()
  await op({ type: 'BUY', site: 2, kind: 'MILITIA' })
  await op({ type: 'UPGRADE', site: 2 })
  await click('Bắt đầu đợt 1')
  await phase('WON')
  await click('Xem bản ghi')
  await ready()
  await click('Phát')
  await p.waitForFunction(() => Number(document.querySelector('canvas').dataset.tick) > 8)
  await shot('replay', 'Phát lại trên cùng máy vẽ và đúng mô hình đã nâng cấp')
  const before = await handles()
  await click('Đóng bản ghi')
  await p.getByRole('link', { name: 'Chơi chiến dịch' }).click()
  await p.locator('.df-home article').waitFor()
  const released = await releaseSamples(),
    { after } = released
  cycles.push({ i: 13, mode: 'replay', before, ...released })
  console.log(
    13,
    'replay',
    before.canvases,
    '=>',
    after.canvases,
    after.images,
    'textures',
    after.listeners,
    'listeners',
    after.liveIntervals,
    'intervals',
  )
  assert.deepEqual(report.errors, [])
  for (const cycle of cycles) {
    const s = cycle.after
    assert.equal(s.audio, 0)
    assert.equal(s.canvases, 0)
    assert.equal(s.boards, 0)
    assert.equal(s.liveIntervals, report.baseline.liveIntervals)
    assert.equal(s.sockets, report.baseline.sockets)
    if (cycle.i !== 3) assert.equal(s.images, 0)
  }
  assert.ok(cycles[11].after.listeners <= cycles[3].after.listeners + 5, 'listener growth in fixed menu')
  assert.ok(cycles[11].after.alive <= cycles[3].after.alive + 1, 'detached canvas growth')
  assert.equal(report.afterInterrupted.images, 0)
  report.status = 'PASS'
} finally {
  report.end = new Date()
  save('life.json')
  await context.close()
  await browser.close()
}
