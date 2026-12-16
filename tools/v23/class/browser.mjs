import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { chromium } from 'playwright'
import { delay, stats } from './probe.mjs'
import { read, sha } from './oracle.mjs'

const classroom = '/api/v1/rooms/defense'
const twoFrames = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))
const command = (request) =>
  new URL(request.url()).pathname === classroom && request.method() === 'POST'
    ? request.postDataJSON()?.type
    : null

// Measure the actual public UI at the host. No application hooks, page stores, or mock responses.
function watchTable() {
  const events = []
  let scheduled = false
  const last = {}
  const observer = new MutationObserver(() => {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        scheduled = false
        const now = Date.now()
        for (const tr of document.querySelectorAll('[data-mon-row][data-submitted]')) {
          const cell = (key) => tr.querySelector('[data-title="' + key + '"]')
          const n = Number(tr.dataset.monRow)
          if (!cell('Đã nộp')?.getClientRects().length) continue
          const count = Number(cell('Đã nộp').textContent)
          if (last[n] !== count) {
            events.push({
              n,
              count,
              now,
              revision: Number(tr.dataset.revision),
              correct: Number(cell('Đúng').textContent),
              wrong: Number(cell('Sai').textContent),
            })
            last[n] = count
          }
        }
      }),
    )
  })
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-submitted'],
  })
  window.readClassChanges = () => events.splice(0)
}

export async function browsers(q) {
  const {
    conf: { origin },
    details,
    folder,
    fail,
  } = q
  const browser = await chromium.launch()
  const traffic = {},
    paint = [],
    responses = new Map(),
    screenChanges = []
  const contexts = []
  const status = {
    browser: 'Chromium ' + browser.version(),
    contexts: 0,
    traffic,
    external: 0,
    offline: 0,
    interrupted: 0,
  }
  details.browser = status
  const impaired = new Set()
  async function open(actor, room, width = 1440, height = 900) {
    const context = await browser.newContext({
      baseURL: origin,
      viewport: { width, height },
      locale: 'vi-VN',
      serviceWorkers: 'block',
    })
    contexts.push(context)
    status.contexts++
    await context.addCookies(
      [...actor.cookies].map(([name, value]) => ({
        name,
        value,
        url: origin,
        httpOnly: true,
        sameSite: 'Strict',
      })),
    )
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue()
      status.external++
      return route.abort()
    })
    const page = await context.newPage()
    page.actor = actor.role
    page.setDefaultTimeout(9000)
    page.on('pageerror', (e) => fail('pageerror-' + actor.role, e))
    page.on('response', async (res) => {
      const url = new URL(res.url())
      if (url.origin !== origin || !/^\/(api|student)\//.test(url.pathname)) return
      const type = command(res.request())
      const key = actor.role + ' ' + (type ?? url.pathname) + ' ' + res.status()
      traffic[key] = (traffic[key] ?? 0) + 1
      if (impaired.has(page)) {
        status.interrupted++
        return
      }
      if (res.status() >= 500) {
        fail('browser-' + res.status(), Error())
        return
      }
      if ((type !== 'MONITOR' && type !== 'VIEW') || actor.role !== 'host' || !res.ok()) return
      try {
        const data = (await res.json()).data
        const at = Date.now()
        for (const row of data.teacher ?? []) {
          const key = row.id + '/' + row.submitted
          if (!responses.has(key)) responses.set(key, at)
        }
      } catch {
        status.interrupted++
      }
    })
    await page.goto('/classroom/' + room.id, { waitUntil: 'domcontentloaded' })
    return page
  }
  async function capture(page, name, caption) {
    const url = new URL(page.url())
    assert.ok(url.origin === origin && url.pathname.startsWith('/classroom/'))
    assert.equal(await page.locator('input[type=password]:visible').count(), 0)
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate(twoFrames)
    const viewport = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      dpr: devicePixelRatio,
      scrollWidth: document.documentElement.scrollWidth,
    }))
    const file = 'screenshots/' + name + '.png'
    const bytes = await page.screenshot({ path: path.join(folder, file), timeout: 6000 })
    details.captures.push({
      at: new Date().toISOString(),
      caseId: details.suite,
      profile: details.profile,
      actor: page.actor,
      build: details.buildId,
      browser: status.browser,
      state: name,
      caption,
      path: file,
      viewport,
      dpr: viewport.dpr,
      overflow: viewport.scrollWidth - viewport.width,
      sha256: sha(bytes),
      review: 'CAPTURED',
    })
    assert.ok(viewport.scrollWidth <= viewport.width + 1)
  }
  async function monitor(host, n) {
    await host
      .locator('[data-monitor] [data-mon-row]')
      .nth(n - 1)
      .waitFor({ state: 'attached' })
    await host.evaluate(watchTable)
  }
  async function changes(host, expected) {
    const wanted = new Map(expected.map((p) => [p.ordinal, p]))
    const result = []
    const limit = Date.now() + 6000
    while (wanted.size && Date.now() < limit) {
      const events = await host.evaluate(() => window.readClassChanges())
      for (const row of events) {
        const p = wanted.get(row.n)
        if (!p || p.v.mine.submitted !== row.count || row.now < p.sent) continue
        assert.equal(row.correct + row.wrong, row.count)
        assert.equal(p.v.mine.correct, row.correct)
        assert.equal(p.v.mine.wrong, row.wrong)
        const deliveredAt = responses.get(p.v.pid + '/' + row.count)
        const rendered = row.now - p.sent
        const delivered = deliveredAt ? deliveredAt - p.sent : null
        q.painted.push(rendered)
        if (delivered !== null) q.delivered.push(delivered)
        result.push({
          n: row.n,
          count: row.count,
          revision: row.revision,
          sent: p.sent,
          rendered,
          delivered,
        })
        wanted.delete(row.n)
      }
      if (wanted.size) await delay(50)
    }
    screenChanges.push(...result)
    assert.equal(wanted.size, 0)
    return stats(result.map((s) => s.rendered))
  }
  async function answer(page, item) {
    await page.locator('.dv-question h2').filter({ hasText: item.prompt }).waitFor()
    if (item.correctIndices.length > 1 && !details.captures.some((c) => c.state === 'multi')) {
      try {
        await capture(page, 'multi', 'Câu hỏi nhiều lựa chọn trước khi nộp')
      } catch (e) {
        fail('multi-capture', e)
      }
    }
    for (const i of [...item.correctIndices].reverse())
      await page.locator('.dv-choices label').nth(i).click()
    const [res] = await Promise.all([
      page.waitForResponse((r) => command(r.request()) === 'ANSWER'),
      page.locator('.dv-question .primary').click(),
    ])
    assert.equal(res.status(), 200)
    const output = await res.json()
    assert.equal(res.headers()['x-request-id'], output.requestId)
    assert.equal(res.headers()['x-build-id'], details.buildId)
    assert.match(res.headers()['cache-control'] ?? '', /no-store/)
    const server = /app;dur=([.\d]+)/.exec(res.headers()['server-timing'] ?? '')
    assert.ok(server)
    await res.finished()
    const { startTime, responseEnd } = res.request().timing()
    assert.ok(responseEnd > 0)
    q.observe({
      at: startTime - Date.parse(details.start),
      actor: page.actor,
      route: classroom,
      label: 'ANSWER',
      kind: 'command',
      stage: 'browser',
      status: 200,
      valid: true,
      requestId: output.requestId,
      revision: output.data.play.revision,
      elapsed: responseEnd,
      server: Number(server[1]),
    })
    await page.locator('.dv-answer[data-ok=true]').waitFor()
    return output.data
  }
  async function disconnect(page) {
    impaired.add(page)
    await page.context().setOffline(true)
    status.offline++
    await page.locator('[data-sync-state=reconnecting]').first().waitFor({ state: 'attached' })
  }
  async function reconnect(page, player) {
    const start = Date.now()
    const [res] = await Promise.all([
      page.waitForResponse((r) => command(r.request()) === 'VIEW' && r.status() === 200, {
        timeout: 14500,
      }),
      page.context().setOffline(false),
    ])
    const data = (await res.json()).data
    assert.equal(data.pid, player.v.pid)
    assert.ok(data.play.revision >= player.v.play.revision)
    assert.equal(data.mine.submitted, player.v.mine.submitted)
    await page.locator('[data-sync-state=online]').first().waitFor({ state: 'attached' })
    await page.evaluate(twoFrames)
    const duration = Date.now() - start
    q.recovered.push(duration)
    details.recoveries.push({
      at: start,
      duration,
      revision: data.play.revision,
      submitted: data.mine.submitted,
    })
    impaired.delete(page)
  }
  async function fps(page) {
    const sample = await page.evaluate(async () => {
      const at = performance.now()
      let count = 0
      while (performance.now() - at < 4000) {
        await new Promise((r) => requestAnimationFrame(r))
        count++
      }
      return { before: at, ms: performance.now() - at, count }
    })
    paint.push({ ...sample, fps: (sample.count * 1000) / sample.ms })
    details.animationFrames = stats(paint.map((p) => p.fps))
  }
  async function print(page, state) {
    const {
      room: { id, resultRevision },
      results,
    } = state
    const n = results.length
    await page
      .locator('.class-scroll tbody tr')
      .nth(n - 1)
      .waitFor({ state: 'attached' })
    const cells = () =>
      page
        .locator('.class-scroll tbody tr:visible')
        .evaluateAll((rows) => rows.map((r) => Array.from(r.cells, (c) => c.innerText)))
    const rows = await cells()
    assert.equal(rows.length, n)
    const header = await page.locator('.class-report-id').innerText()
    assert.ok(header.includes(id) && header.includes('Bản ' + resultRevision + ' '))
    await capture(page, 'results', 'Bảng xếp hạng đã chốt, trước khi lọc')
    const query = page.locator('.class-search input[type=search]')
    const pick = rows.findIndex((row) => row[0] !== '1' && row[0] !== '—')
    await query.fill(rows[Math.max(0, pick)][1])
    const filtered = await cells()
    assert.equal(filtered.length, 1)
    assert.deepEqual(filtered[0], rows[Math.max(0, pick)])
    const files = {}
    for (const format of ['csv', 'xlsx']) {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Tải ' + format.toUpperCase(), exact: true }).click(),
      ])
      const file = path.join(folder, 'browser.' + format)
      await download.saveAs(file)
      files[format] = sha(fs.readFileSync(file))
    }
    await page.emulateMedia({ media: 'print' })
    assert.deepEqual(await cells(), rows)
    await capture(page, 'preview', 'Bản in khôi phục đủ hàng sau khi lọc trên màn hình')
    files.pdf = sha(
      await page.pdf({
        path: path.join(folder, 'browser.pdf'),
        format: 'A4',
        landscape: true,
        printBackground: true,
        preferCSSPageSize: true,
      }),
    )
    await page.emulateMedia({ media: 'screen' })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page
      .locator('.class-scroll tbody tr')
      .nth(n - 1)
      .waitFor({ state: 'attached' })
    assert.deepEqual(await cells(), rows)
    await page.locator('.class-scroll tbody tr').last().scrollIntoViewIfNeeded()
    await capture(page, 'reopened', 'Kết quả cuối bảng khi mở lại phòng lưu trữ')
    q.write('print', { status: 'PASS', id, header, rows, filteredRank: filtered[0][0], files })
    const reader = spawnSync('python', ['tests/room-edu-reader.py', folder], {
      timeout: 30000,
      windowsHide: true,
      encoding: 'utf8',
    })
    details.readerExit = reader.status
    if (reader.status !== 0)
      details.readerLines = [...String(reader.stderr).matchAll(/room-edu-reader\.py", line (\d+)/g)].map(
        (m) => Number(m[1]),
      )
    assert.equal(reader.status, 0)
    details.reader = read(path.join(folder, 'readers.json'))
  }
  async function close() {
    await Promise.allSettled(contexts.map((ctx) => ctx.close()))
    await browser.close()
    q.write('browser', { status, paint, screenChanges })
    if (status.external) fail('external', Error())
  }
  return { open, capture, monitor, changes, answer, disconnect, reconnect, fps, print, close, impaired }
}
