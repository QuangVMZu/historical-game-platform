import { laboratory, write } from './art-combat-browser.mjs'
import assert from 'node:assert/strict'
const { browser, prepare, report } = await laboratory()
const { page, shot, done, context } = await prepare({ width: 382, height: 582 }, 2)
Object.assign(report, {
  case: 'T07, T09, T15',
  fixture:
    'Controlled site and health fixture. City portrait, gauge separation, camera and context event tests. No service calls.',
  checks: [],
})
try {
  await page.evaluate(async () => {
    let b = rules.initial(1)
    b.phase = 'PREPARE'
    b.wave = 3
    b.credits = 1000
    b.hp = 75
    for (const [site, kind] of [
      [7, 'ARMOR'],
      [1, 'MORTAR'],
      [4, 'REGULAR'],
      [8, 'BREAKER'],
      [9, 'AIR_GUARD'],
      [3, 'REGULAR'],
    ])
      b = rules.order(b, { type: 'BUY', kind, site })
    const start = rules.begin(b)
    const source = window.controlled(true)
    start.tick = 42
    start.tokens = [source.tokens[0]]
    start.tokens[0].progress = 0.42
    const squad = start.units.find((u) => u.site === 9)
    start.combat.events = source.combat.events.map((e, i) => ({
      ...e,
      site: 9,
      ...(i === 0
        ? { source: squad.instanceId, from: maps[1].sites[9] }
        : { recipient: squad.instanceId, to: maps[1].sites[9] }),
    }))
    await display(start, { paused: true })
  })
  const read = () =>
    page.evaluate(() => ({
      dpr: devicePixelRatio,
      width: canvas.width,
      height: canvas.height,
      rect: canvas.getBoundingClientRect().toJSON(),
      frame: canvas.combatFrame,
    }))
  for (const [width, height] of [
    [382, 582],
    [320, 391],
    [390, 624],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForFunction((w) => canvas.width === w * 2, width)
    const sample = await read()
    report.checks.push(sample)
    const actor = sample.frame.actors.find((a) => a.site === 7)
    assert.ok(actor.bar.y > actor.y)
    const enemy = sample.frame.actors.find((a) => a.token === 7)
    assert.ok(enemy.y + 18 < enemy.shadow.y)
    assert.equal(sample.frame.flights.length, 2)
    await shot('city-' + width, { quality: 'medium', tick: 42, campaign: 1, wave: 3 })
    await page.touchscreen.tap(enemy.x, enemy.y)
    await page.waitForFunction(() => view.selectedEnemy === 7)
    await page.evaluate(() => {
      view.selectedEnemy = null
    })
  }
  await page.evaluate(() => {
    view.selected = 9
    view.zoom = 2
  })
  await page.waitForFunction(() => canvas.combatFrame.actors.find((a) => a.site === 9).width > 70)
  const before = await read()
  await page.mouse.move(120, 240)
  await page.mouse.down()
  await page.mouse.move(185, 305, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(90)
  const moved = await read()
  assert.notDeepEqual(before.frame.flights[0].from, moved.frame.flights[0].from)
  assert.equal(before.frame.flights[0].progress, moved.frame.flights[0].progress)
  await page.setViewportSize({ width: 844, height: 390 })
  await page.waitForFunction(() => canvas.width === 1688)
  await page.evaluate(() => {
    view.zoom = 1
    view.reset++
  })
  await page.waitForTimeout(90)
  const wide = await read(),
    enemy = wide.frame.actors.find((a) => a.id === 'E7')
  await page.touchscreen.tap(enemy.x, enemy.y)
  await page.waitForFunction(() => view.selectedEnemy === 7)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 844,
    height: 390,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await page.waitForFunction(() => canvas.width === 844)
  const changed = await read()
  assert.equal(changed.dpr, 1)
  assert.deepEqual(changed.frame.flights, wide.frame.flights)
  const recovered = await page.evaluate(async () => {
    const draws = canvas.dataset.frames
    canvas.dispatchEvent(new Event('contextlost'))
    view.reset++
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const frozen = canvas.dataset.frames
    canvas.dispatchEvent(new Event('contextrestored'))
    return {
      draws,
      frozen,
      after: canvas.dataset.frames,
      frame: canvas.combatFrame,
      graphics: canvas.dataset.graphics,
    }
  })
  assert.equal(recovered.draws, recovered.frozen)
  assert.ok(Number(recovered.after) > Number(recovered.frozen))
  assert.deepEqual(recovered.frame.flights, wide.frame.flights)
  Object.assign(report, { before, moved, wide, changed, recovered })
  await done('city')
  assert.deepEqual(report.errors, [])
  console.log('PASS portrait, touch, pan, turn, zoom, DPR, simulated 2D context events')
  report.status = 'PASS'
} finally {
  write('results.json', report)
  await browser.close()
}
