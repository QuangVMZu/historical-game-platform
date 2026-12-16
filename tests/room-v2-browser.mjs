import fs from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium, firefox, webkit } from 'playwright'
import { observeCombat, saveCombat, compareCombat } from './room-v2-trace.mjs'
process.env.ROOM_PROXY = 'preview'
const { probe, plan, grid, delay, duration, windows } = await import('./room-v2-client.mjs')
const engine = process.argv[2] || 'chromium',
  short = process.argv.includes('--smoke'),
  replayOnly = process.argv.includes('--replay')
assert.ok(!short || !replayOnly)
const { details, folder, finish, record } = probe(
  'class-ui-' + engine + (short ? '-smoke' : replayOnly ? '-replay' : ''),
  'C06',
)
const origin = process.env.ROOM_DEV ? 'http://127.0.0.1:5173' : 'http://127.0.0.1:4173'
const start = Date.now(),
  events = [],
  errors = [],
  all = []
const staff = JSON.parse(fs.readFileSync('.local/accounts.json'))
const browser = await { chromium, firefox, webkit }[engine].launch({ headless: true })
Object.assign(details, {
  origin,
  engine,
  fixture: 'defense-demo-1 / room / 0',
  script: createHash('sha256').update(fs.readFileSync('tests/room-v2-trace.mjs')).digest('hex'),
  observations: [],
  referenceTime: new Date(start).toISOString(),
  version: browser.version(),
  scenario: short ? 'J09' : replayOnly ? 'J08-replay' : 'J08–09',
  profiles: [],
  expectedErrors: [],
  images: [],
})
const click = (page, name) => page.getByRole('button', { name, exact: true }).click()
async function actor(label, width, height, role, path = '/classroom') {
  const viewport = { width, height }
  const context = await browser.newContext({
    baseURL: origin,
    viewport,
    ...(label === 'desktop' && !short
      ? { recordVideo: { dir: folder + '/videos', size: viewport } }
      : {}),
  })
  const open = Date.now()
  const page = await context.newPage()
  if (page.video()) details.video = { startEstimate: open, pageReady: Date.now(), viewport }
  details.profiles.push({ label, width, height, role: role || 'guest' })
  all.push({ page, context, label })
  page.setDefaultTimeout(70000)
  page.on('pageerror', (e) => errors.push({ label, type: 'page', error: e.message }))
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    if (
      label === 'mobile' &&
      m.location().url.endsWith('/rooms/defense') &&
      /\b409\b/.test(m.text()) &&
      !details.expectedErrors.length
    )
      details.expectedErrors.push({ label, type: 'JOIN while locked', status: 409 })
    else errors.push({ label, type: 'console', error: m.text().split('?')[0].slice(0, 120) })
  })
  page.on('requestfailed', (r) =>
    events.push({
      label,
      type: 'failed',
      at: Date.now() - start,
      url: r.url().split('?')[0],
      reason: r.failure()?.errorText,
    }),
  )
  page.on('response', (r) => {
    if (!r.url().endsWith('/rooms/defense')) return
    const operation = r.request().postDataJSON().type
    events.push({
      label,
      operation,
      at: Date.now() - start,
      status: r.status(),
      requestId: r.headers()['x-request-id'],
    })
  })
  if (role) {
    const user = staff.find((x) => x.role === role)
    const destination = new URL(path, origin)
    await page.goto('/login?next=' + encodeURIComponent(destination.pathname + destination.search))
    await page.getByLabel('Email').fill(user.email)
    await page.getByLabel('Mật khẩu').fill(user.password)
    await click(page, 'Đăng nhập')
  } else {
    await page.goto(path)
    await page.getByText('Dùng phiên khách', { exact: true }).click()
    await click(page, 'Vào với vai trò khách')
  }
  return page
}
async function snap(page, stage) {
  const { label } = all.find((a) => a.page === page)
  const path = 'screenshots/' + label + '-' + stage + '.png'
  const timestamp = new Date().toISOString()
  const bytes = await page.screenshot({ path: folder + '/' + path, fullPage: true, timeout: 12000 })
  const dimensions = await page.evaluate(() => {
    const timer = document.querySelector('.class-projector [role=timer]')
    const field = document.querySelector('.df-stage')
    const scene = field?.querySelector('canvas')?.combatFrame
    return {
      width: innerWidth,
      height: innerHeight,
      dpr: devicePixelRatio,
      campaign: field?.dataset.campaign,
      wave: field?.dataset.wave,
      phase: field?.dataset.phase,
      tick: field?.dataset.tick,
      mode: localStorage.getItem('ht-quality') ?? 'medium',
      events: scene ? [...scene.flights, ...scene.impacts].map((e) => e.id) : [],
      route: location.pathname,
      scroll: document.documentElement.scrollWidth,
      timer: timer && {
        width: timer.clientWidth,
        scroll: timer.scrollWidth,
        lines: Math.round(timer.clientHeight / parseFloat(getComputedStyle(timer).lineHeight)),
      },
    }
  })
  details.images.push({
    id: 'VIS-C06-' + details.run + '-' + label + '-' + stage,
    path,
    stage,
    label,
    timestamp,
    ...dimensions,
    at: Date.now() - start,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    status: 'CAPTURED',
  })
  if (dimensions.scroll > dimensions.width + 1)
    errors.push({ label, type: 'layout overflow', path, ...dimensions })
  if (label === 'projector') {
    const t = dimensions.timer
    if (!t || t.lines !== 1 || t.scroll > t.width + 1)
      errors.push({ label, type: 'timer layout', path, ...dimensions })
  }
  record()
}
async function answer(p, question) {
  const title = p.locator('.dv-question h2').filter({ hasText: question.prompt })
  await title.waitFor({ timeout: 50000 })
  await p.locator('.dv-choices').getByText(question.options[question.correct], { exact: true }).click()
  await click(p, 'Xác nhận')
  const feedback = p.locator('.dv-answer')
  await feedback.waitFor()
  assert.match(await feedback.innerText(), /Chính xác/)
  assert.equal(await p.locator('[data-key=true]').count(), 0)
}
async function enter(p, code, link = false) {
  const input = p.getByLabel('Mã phòng')
  await input.waitFor()
  if (link) assert.equal(await input.inputValue(), code)
  else await input.fill(code)
  await click(p, 'Tham gia')
  await p.locator('.class-roster').waitFor()
}
async function buy(p, kind, site) {
  const button = p.locator('[data-kind="' + kind + '"]')
  // Exercise focus and native button activation in WebKit. Retain the pointer
  // path in the full classroom and Firefox. Never alter the live clock.
  const activate = async (target) => {
    if (!replayOnly || engine !== 'webkit') return target.click()
    await target.and(p.locator(':enabled')).waitFor()
    await target.focus()
    assert.ok(await target.isEnabled())
    assert.ok(await target.evaluate((e) => e === document.activeElement))
    await target.press('Enter')
  }
  await activate(button)
  await activate(p.getByRole('button', { name: 'Danh sách vị trí', exact: true }))
  await activate(p.locator('.df-pads').getByText('Vị trí ' + (site + 1) + ' · Trống', { exact: true }))
  const submit = async () => {
    const sent = p.waitForRequest(
      (r) =>
        r.method() === 'POST' && r.url().endsWith('/rooms/defense') && r.postDataJSON().type === 'BUY',
    )
    await activate(p.locator('.df-buy'))
    const request = await sent
    return { request, response: await request.response() }
  }
  let sent = await submit()
  if (!sent.response && engine === 'webkit' && replayOnly) {
    const previous = sent.request
    const key = previous.headers()['idempotency-key']
    assert.ok(key)
    errors.push({ type: 'BUY transport failure', kind, site })
    details.retry = { kind, site, at: Date.now() }
    record()
    await p
      .getByText(/Kết nối bị gián đoạn/)
      .first()
      .waitFor()
    // The failed action keeps this site's selection. Re-select its unit in
    // the visible UI. Keep this trial failed regardless of recovery.
    await activate(button)
    sent = await submit()
    Object.assign(details.retry, {
      sameKey: sent.request.headers()['idempotency-key'] === key,
      sameBody: sent.request.postData() === previous.postData(),
      status: sent.response?.status() ?? 0,
    })
    record()
    assert.ok(details.retry.sameKey && details.retry.sameBody)
  }
  assert.equal(sent.response?.status(), 200)
  await p.locator('.df-detail').getByText(/Cấp 1/).waitFor()
}
async function inspectReplay(user) {
  const read = user.waitForResponse(
    (r) => r.url().endsWith('/rooms/defense') && r.request().postDataJSON().type === 'REPLAY',
  )
  await click(user, 'Phát lại')
  const recording = (await (await read).json()).data
  assert.equal(recording.frames.length, replayOnly ? 1 : 5)
  assert.ok(recording.frames[0].combat)
  details.combat = await compareCombat(folder, recording)
  record()
  assert.ok(details.combat.every((w) => w.received > 0 && w.matchedBothWays))
  const controls = user.locator('.class-replay-controls')
  await controls.waitFor()
  const frame = user.locator('.class-replay .df-surface canvas')
  await frame.first().waitFor()
  await user.waitForFunction(
    () =>
      Number(document.querySelector('.class-replay .df-stage')?.dataset.tick) >= 20 &&
      !document.body.innerText.includes('Đang mở bản đồ'),
  )
  await snap(user, 'replay-live')
  await controls.getByRole('button', { name: 'Dừng', exact: true }).click()
  await controls.getByRole('button', { name: 'Tiếp tục', exact: true }).waitFor()
  const frozen = await user.locator('.class-replay .df-stage').getAttribute('data-tick')
  await delay(300)
  assert.equal(await user.locator('.class-replay .df-stage').getAttribute('data-tick'), frozen)
  details.replay = []
  for (const size of [
    { width: 1366, height: 768 },
    { width: 390, height: 844 },
  ]) {
    await user.setViewportSize(size)
    await delay(500)
    const dock = await controls.boundingBox()
    const map = await user.locator('.class-replay .df-board').boundingBox()
    const timer = await user.locator('.class-replay .df-phase').boundingBox()
    const icons = await user.locator('.class-replay .df-head .df-icon').evaluateAll((buttons) =>
      buttons.map((button) => ({
        label: button.getAttribute('aria-label'),
        color: getComputedStyle(button).color,
        field: getComputedStyle(button.closest('.df-stage')).color,
        iconWidth: button.querySelector('svg')?.getBoundingClientRect().width,
      })),
    )
    details.replay.push({ size, map, dock, timer, icons, tick: Number(frozen) })
    await snap(user, size.width === 1366 ? 'replay' : 'replay-mobile')
    assert.ok(icons.length >= 3)
    for (const icon of icons) {
      assert.equal(icon.color, icon.field)
      assert.ok(icon.iconWidth >= 16)
    }
    assert.ok(dock.y >= map.y + map.height - 1)
    if (timer) assert.ok(dock.y >= timer.y + timer.height - 1)
    assert.ok(
      dock.x >= 0 && dock.x + dock.width <= size.width + 1 && dock.y + dock.height <= size.height + 1,
    )
  }
  await user.setViewportSize({ width: 1366, height: 768 })
  const slider = controls.getByRole('slider', { name: 'Tua Đợt' })
  assert.equal(Number(await slider.getAttribute('max')), recording.limits[0])
  await slider.focus()
  details.seeks = []
  for (const [key, expected] of [
    ['End', recording.limits[0]],
    ['Home', 0],
    ['ArrowRight', 1],
  ]) {
    await slider.press(key)
    const field = user.locator('.class-replay .df-stage')
    await field.evaluate(
      (el) => new Promise((resolve) => requestAnimationFrame(() => resolve(el.dataset.tick))),
    )
    const value = Number(await field.getAttribute('data-tick'))
    details.seeks.push({ key, expected, value })
    assert.equal(value, expected)
  }
  await controls.getByRole('button', { name: 'Tiếp tục', exact: true }).click()
  await controls.getByRole('button', { name: 'Xem lại', exact: true }).waitFor()
  await snap(user, 'replay-end')
  await controls.getByRole('button', { name: 'Đóng', exact: true }).click()
}
let failure
try {
  const host = await actor('host', 1440, 900, 'host')
  await host.getByLabel('Bản phát hành đã duyệt').selectOption('defense-demo-1')
  await host.getByLabel('Số người chơi').fill('3')
  await host.getByText(/13 phút 15 giây/).waitFor()
  await snap(host, 'create')
  const opened = host.waitForResponse(
    (r) => r.url().endsWith('/rooms/defense') && r.request().postDataJSON().type === 'CREATE',
  )
  await click(host, 'Mở phòng học')
  details.versions = (await (await opened).json()).data.room.versions
  assert.equal(details.versions.rules, '2.1')
  assert.equal(details.versions.content, 'defense-demo-1')
  assert.equal(details.versions.timing, '210-795')
  const code = await host.locator('.class-id').innerText()
  assert.match(code, /^[A-Z0-9]{6}$/)
  const link = await host.locator('.class-invite').getAttribute('href')
  const user = await actor('desktop', 1366, 768, null, link)
  await enter(user, code, true)
  await host.locator('.class-roster li').first().waitFor()
  await snap(host, 'lobby')
  await click(host, 'Khóa phòng')
  await host.getByText('Mở khóa', { exact: true }).waitFor()
  await user.getByText('Đã khóa phòng').waitFor()
  let mobile
  if (!short && !replayOnly) {
    mobile = await actor('mobile', 390, 844)
    await mobile.getByLabel('Mã phòng').fill(code)
    const denied = mobile.waitForResponse(
      (r) => r.url().endsWith('/rooms/defense') && r.request().postDataJSON().type === 'JOIN',
    )
    await click(mobile, 'Tham gia')
    assert.equal((await denied).status(), 409)
    await mobile.locator('.class-entry [role=alert]').waitFor()
    await snap(mobile, 'locked')
  }
  await click(host, 'Mở khóa')
  if (short) {
    await click(user, 'Sẵn sàng')
    await host.getByText('Sẵn sàng', { exact: true }).waitFor()
    await snap(user, 'ready')
    host.once('dialog', (d) => d.accept())
    await click(host, 'Hủy phòng')
    await user.getByText(/Phòng đã hủy/).waitFor()
    await click(host, 'Lưu trữ phòng')
    await host.getByText('Đã lưu trữ').waitFor()
    await user.getByText('Về phòng học').click()
    await user.getByLabel('Mã phòng').fill('VNR202')
    await click(user, 'Tham gia')
    await user.waitForURL('**/rooms?code=VNR202')
    assert.equal(await user.getByLabel('Mã phòng').inputValue(), 'VNR202')
    await click(user, 'Tham gia')
    await user.waitForURL('**/rooms/VNR202SampleRoom0001')
    assert.equal(await user.locator('.joinbox strong').innerText(), 'VNR202')
    await snap(user, 'sample-v1')
  } else if (replayOnly) {
    await click(user, 'Sẵn sàng')
    await host.getByText(/1 sẵn sàng/).waitFor()
    await click(host, 'Bắt đầu trận')
    for (let tier = 0; tier < 3; tier++)
      await answer(
        user,
        grid.find((i) => i.wave === 0 && i.tier === tier),
      )
    await user.locator('.df-stage[data-phase="PREPARE"]').waitFor()
    for (const [kind, site] of plan[0]) await buy(user, kind, site)
    const before = await user.locator('.df-stage').getAttribute('data-unit-hp')
    assert.ok(before && before.includes('='))
    details.reload = { before, orders: engine === 'webkit' ? 'keyboard' : 'pointer', at: Date.now() }
    await user.reload()
    await user.locator('.df-stage[data-phase="PREPARE"]').waitFor()
    details.reload.after = await user.locator('.df-stage').getAttribute('data-unit-hp')
    details.reload.returned = Date.now()
    assert.equal(details.reload.after, before)
    record()
    await observeCombat(user)
    await user.locator('.df-stage[data-phase="ACTIVE"]').waitFor()
    await delay(6000)
    await snap(user, 'first-active')
    await user.locator('.df-stage[data-phase="SETTLE"]').waitFor()
    await delay(200)
    details.observations.push(await saveCombat(user, folder, 1))
    await host.getByText('Tổng kết', { exact: true }).waitFor()
    host.once('dialog', (d) => d.accept())
    await click(host, 'Dừng trận')
    await user.locator('.class-report').waitFor()
    assert.equal(await user.locator('.class-review details').count(), 3)
    await inspectReplay(user)
    await click(host, 'Lưu trữ phòng')
    await host.getByText('Đã lưu trữ').waitFor()
  } else {
    const [tablet, viewer] = await Promise.all([
      actor('tablet', 1024, 768),
      actor('projector', 1901, 908, 'spectator', link),
    ])
    await enter(tablet, code)
    await enter(mobile, code)
    await enter(viewer, code, true)
    for (const p of [user, tablet, mobile]) {
      await click(p, 'Sẵn sàng')
      await p.getByRole('button', { name: 'Hủy sẵn sàng', exact: true }).waitFor()
    }
    await host.getByText(/3 sẵn sàng/).waitFor()
    await snap(mobile, 'ready')
    await host.getByRole('button', { name: 'Bắt đầu trận' }).click()
    await user.locator('.df-stage').waitFor()
    await click(viewer, 'Chế độ máy chiếu')
    assert.equal(
      Number(await viewer.getByRole('progressbar', { name: 'Thời gian thi' }).getAttribute('max')),
      duration,
    )
    await snap(viewer, 'watch')
    await host.reload()
    await click(host, 'Tạm dừng')
    await user
      .getByText(/Chủ phòng đã tạm dừng/)
      .first()
      .waitFor()
    await snap(host, 'paused')
    await click(host, 'Tiếp tục')
    const stage = (p, name, timeout = 70000) =>
      p.locator('.df-stage[data-phase="' + name + '"]').waitFor({ timeout })
    for (let wave = 0; wave < 5; wave++) {
      for (let tier = 0; tier < 3; tier++) {
        const q = grid.find((i) => i.wave === wave && i.tier === tier)
        await answer(user, q)
        if (!wave && !tier) {
          await snap(user, 'private')
          await snap(viewer, 'private')
          await answer(tablet, q)
          await answer(mobile, q)
          await tablet.context().setOffline(true)
          await delay(1600)
          await tablet.context().setOffline(false)
          await tablet.reload()
          await tablet.locator('.dv-answer').waitFor()
          assert.equal(await viewer.locator('.dv-answer').count(), 0)
          await snap(tablet, 'reconnected')
        }
        if (!wave && tier === 1) {
          await tablet.locator('.dv-question .urgent').waitFor({ timeout: 26000 })
          await snap(tablet, 'expiring')
        }
        details.step = { wave: wave + 1, tier: tier + 1 }
        record()
      }
      await stage(user, 'PREPARE')
      if (!wave) {
        await click(mobile, 'Rời bản đồ')
        mobile.once('dialog', (d) => d.accept())
        await click(mobile, 'Bỏ cuộc')
        await mobile.getByText(/Bạn có thể theo dõi/).waitFor()
        await snap(mobile, 'abandoned')
      }
      for (const [kind, site] of plan[wave]) await buy(user, kind, site)
      await snap(user, 'prepare-' + wave)
      await observeCombat(user)
      if (!wave) {
        await stage(user, 'COUNTDOWN')
        await snap(user, 'countdown')
      }
      await stage(user, 'ACTIVE')
      const field = user.locator('.df-stage')
      assert.equal(await field.getAttribute('data-rules'), '2.1')
      const phase = windows.find((w) => w.wave === wave && w.phase === 'ACTIVE')
      const max = (phase.end - phase.start) / 1000
      const visible = parseInt(await user.locator('.df-phase b').innerText(), 10)
      assert.ok(visible > max - 5 && visible <= max)
      await delay(6400)
      if (!wave) {
        await click(user, 'Tùy chỉnh')
        const opening = Number(await field.getAttribute('data-tick'))
        await delay(500)
        assert.ok(Number(await field.getAttribute('data-tick')) > opening)
        await click(user, 'Đóng tùy chỉnh')
        await click(host, 'Tạm dừng')
        await user
          .getByText(/Chủ phòng đã tạm dừng/)
          .first()
          .waitFor()
        const held = await field.getAttribute('data-tick')
        await delay(500)
        assert.equal(await field.getAttribute('data-tick'), held)
        await snap(user, 'paused-combat')
        await click(host, 'Tiếp tục')
        await user
          .getByText(/Chủ phòng đã tạm dừng/)
          .first()
          .waitFor({ state: 'hidden' })
      }
      await snap(user, 'active-' + wave)
      await stage(user, 'SETTLE')
      if (wave === 3) {
        await user
          .getByText(/Đã giữ vững · Chờ đợt kế/)
          .first()
          .waitFor({ timeout: 2500 })
        await snap(user, 'early-clear')
      }
      await delay(240)
      details.observations.push(await saveCombat(user, folder, wave + 1))
      record()
      if (wave === 1) {
        await tablet.getByText(/Bạn có thể theo dõi/).waitFor()
        await snap(tablet, 'defeat')
      }
    }
    await host.locator('.class-report').waitFor()
    const rows = await host.locator('tbody').innerText()
    fs.writeFileSync(folder + '/displayed.txt', rows, 'utf8')
    assert.match(rows, /Hoàn thành/)
    assert.match(rows, /Thất bại/)
    assert.match(rows, /Đã dừng/)
    for (const { page } of all) assert.equal(await page.locator('tbody').innerText(), rows)
    await snap(host, 'report')
    await snap(user, 'review')
    assert.equal(await user.locator('.class-review summary').count(), 15)
    await tablet
      .locator('.class-review summary')
      .filter({ hasText: 'Hết giờ' })
      .first()
      .scrollIntoViewIfNeeded()
    await snap(tablet, 'expired')
    for (const kind of ['CSV', 'XLSX']) {
      const download = host.waitForEvent('download')
      await click(host, 'Tải ' + kind)
      await (await download).saveAs(folder + '/class.' + kind.toLowerCase())
    }
    if (engine === 'chromium')
      await host.pdf({
        path: folder + '/class.pdf',
        landscape: true,
        format: 'A4',
        printBackground: true,
      })
    await host.getByRole('searchbox').fill('zzz')
    await host.getByText('Không có biệt danh phù hợp.').waitFor()
    const winningRow = host.locator('tbody tr').first()
    const suffix = (await winningRow.locator('th').innerText()).split(' ').at(-1)
    await host.getByRole('searchbox').fill(suffix)
    assert.equal(await host.locator('tbody tr:visible').count(), 1)
    assert.equal(await winningRow.locator('td').first().innerText(), '1')
    await snap(host, 'filtered')
    await host.getByRole('searchbox').fill('')
    assert.equal(await host.locator('tbody').innerText(), rows)
    await inspectReplay(user)
    await click(host, 'Lưu trữ phòng')
    await host.getByText('Đã lưu trữ').waitFor()
    await snap(host, 'archived')
    await user.getByText('Về phòng học').click()
    await user.locator('.class-history a').first().waitFor()
    await snap(user, 'history')
    await user.locator('.class-history a').first().click()
    assert.equal(await user.locator('tbody').innerText(), rows)
    details.statuses = ['WON', 'LOST', 'ABANDONED']
  }
  assert.deepEqual(errors, [])
} catch (e) {
  failure = e
  for (const { page, label } of all) {
    if (!page.isClosed() && page.url().includes('/classroom'))
      await page
        .screenshot({ path: folder + '/errors/' + label + '.png', timeout: 3000 })
        .catch(() => {})
  }
} finally {
  details.errors = errors
  details.closing = []
  const checkpoint = (step) => {
    details.closing.push({ step, at: new Date().toISOString() })
    fs.writeFileSync(folder + '/browser.json', JSON.stringify(events, null, 2))
    record()
  }
  // Keep raw responses even on a stalled video flush or driver teardown.
  const watchdog = setTimeout(() => {
    checkpoint('TIMEOUT')
    finish(failure ?? new Error('Playwright did not finish cleanup within 90 s'))
    process.exit(1)
  }, 90000)
  try {
    for (const { page, context, label } of all) {
      checkpoint('close context ' + label)
      const video = page.video()
      await context.close()
      if (video) {
        checkpoint('flush recording ' + label)
        const name = await video.path()
        const bytes = fs.readFileSync(name)
        Object.assign(details.video, {
          path: 'videos/' + name.split(/[\\/]/).at(-1),
          sha256: createHash('sha256').update(bytes).digest('hex'),
          bytes: bytes.length,
        })
      }
    }
  } catch (e) {
    checkpoint('context or video failure')
    failure ??= e
  }
  try {
    checkpoint('close browser')
    await browser.close()
    checkpoint('browser closed')
  } catch (e) {
    checkpoint('browser close failure')
    failure ??= e
  }
  clearTimeout(watchdog)
  finish(failure)
}
