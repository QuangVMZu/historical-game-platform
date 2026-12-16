import { laboratory, out, write } from './art-combat-browser.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const sky = process.env.AIR === '1',
  phone = process.env.PHONE === '1',
  engine = process.env.ENGINE || 'chromium'
const { browser, report, prepare } = await laboratory(engine)
const label = (sky ? 'air' : 'ground') + (phone ? '-phone' : '')
const selected = phone ? { width: 390, height: 624 } : { width: 1540, height: 812 }
const meta = { campaign: 0, wave: 0, sky, quality: phone ? 'low' : 'medium', case: sky ? 'T07' : 'T03' }
const close = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
try {
  const { page, shot, attach, done } = await prepare(selected, phone ? 2 : 1, true)
  await page.evaluate(async ({ sky, quality }) => {
    window.startBattle = window.controlled(sky)
    const b = rules.initial(0)
    b.phase = 'PREPARE'
    await window.display(b, { quality })
    window.first = performance.now()
  }, meta)
  await page.waitForTimeout(500)
  const run = await page.evaluate(async () => {
    // Synchronize a clean canvas copy to the first paint of each milestone.
    // PNG encoding occurs after the one-timespeed replay, outside the loop.
    const clips = [],
      frames = [],
      required = [39, 40, 41, 42, 43, 44, 46, 52]
    const t0 = performance.now()
    let last = -1
    window.holds = clips
    await new Promise((resolve) => {
      const drive = () => {
        const ms = performance.now() - t0
        const s = canvas.combatFrame
        if (s?.draw !== last && s?.tick >= 39) {
          last = s.draw
          frames.push({
            ...structuredClone(s),
            ms,
            base: view.battle.hp,
            stamina: view.battle.units[0].stamina,
          })
          if (required.length && s.tick >= required[0]) {
            const t = required.shift()
            const dom = document.createElement('canvas')
            dom.width = canvas.width
            dom.height = canvas.height
            dom.getContext('2d').drawImage(canvas, 0, 0)
            clips.push({ canvas: dom, t, frame: frames.length - 1 })
          }
        }
        const n = 39 + Math.floor(ms / 100)
        if (n <= 55 && n !== view.battle.tick) window.jump(n)
        if (n >= 56) resolve()
        else requestAnimationFrame(drive)
      }
      requestAnimationFrame(drive)
    })
    view.paused = true
    return {
      frames,
      clips: clips.map(({ t, frame }) => ({ t, frame })),
      elapsed: performance.now() - t0,
      events: view.battle.combat.events,
      versions: rules.versions,
    }
  })
  write('combat-events/' + label + '.json', run)
  for (const { t, frame } of run.clips) {
    const data = await page.evaluate(
      (t) =>
        window.holds
          .find((h) => h.t === t)
          .canvas.toDataURL()
          .split(',')[1],
      t,
    )
    const file = 'frame-strips/' + label + '-' + t + '.png'
    fs.writeFileSync(out + '/' + file, Buffer.from(data, 'base64'))
    const s = run.frames[frame]
    attach(file, {
      ...meta,
      tick: s.tick,
      draw: s.draw,
      frame,
      ms: s.ms,
      events: [...s.flights, ...s.impacts].map((e) => e.id),
    })
  }
  report.run = { ...meta, elapsed: run.elapsed, frames: run.frames.length, events: run.events }
  report.intersections = []
  assert.equal(run.clips.length, 8)
  for (const { t, frame } of run.clips) assert.equal(Math.floor(run.frames[frame].tick), t)
  for (const f of run.frames) {
    const friendly = f.actors.find((a) => a.id === 'F3'),
      enemy = f.actors.find((a) => a.id === 'E7')
    assert.equal(f.base, 100)
    assert.equal(f.stamina, 85)
    assert.equal(friendly.hp, f.tick < 46 ? 30 : 24)
    assert.equal(enemy.hp, f.tick < 44 ? 24 : 15)
    assert.ok(friendly.bar && enemy.bar)
    for (const actor of f.actors) assert.ok(Number.isFinite(actor.ms) && actor.ms >= 0)
    assert.equal(f.stats.missing, 0)
    if (sky) {
      assert.ok(enemy.bar.y < enemy.y)
      assert.ok(enemy.shadow.y - enemy.y > 18)
    }
  }
  assert.ok(run.frames.some((f) => f.flights.length === 2))
  for (const [id, on, off] of [
    ['A', 40, 44],
    ['B', 41, 46],
  ]) {
    const shots = run.frames.flatMap((f) => f.flights.filter((g) => g.id === id))
    const paths = new Set(shots.map((o) => [o.x, o.y].join('/')))
    assert.ok(paths.size >= 3, 'distinct positions')
    assert.ok(
      shots.every((s) => close(s.from, shots[0].from) < 0.01),
      'source fixed after launch',
    )
    const launch = run.frames.find((f) => f.flights.some((g) => g.id === id))
    const impact = run.frames.find((f) => f.impacts.some((g) => g.id === id))
    assert.equal(Math.floor(launch.tick), on)
    assert.equal(Math.floor(impact.tick), off)
    const hit = impact.impacts.find((g) => g.id === id)
    const body = impact.actors.find((a) => a.id === hit.recipient)
    assert.ok(!impact.flights.some((g) => g.id === id))
    const { x, y, w, h } = body.bounds
    const error = close(hit, body.anchor)
    assert.ok(hit.x >= x && hit.x <= x + w && hit.y >= y && hit.y <= y + h && error <= 4)
    const label = impact.labels.find((l) => l.ids.includes(id))
    assert.equal(label.delta, hit.after - hit.before)
    report.intersections.push({
      id,
      distinct: paths.size,
      from: shots[0].from,
      endpoint: shots[0].to,
      launch: launch.tick,
      contact: impact.tick,
      draw: impact.draw,
      hit,
      body,
      error,
      endpointError: close(hit, shots[0].to),
      label,
    })
  }
  const snapshot = await page.evaluate(async () => {
    const history = JSON.stringify(view.battle)
    const replay = JSON.stringify(rules.advance(startBattle, 16))
    await jump(43)
    view.reset++
    return { replayEqual: history === replay }
  })
  assert.ok(snapshot.replayEqual)
  const grab = async (tick) => {
    await page.waitForFunction((t) => Math.floor(canvas.combatFrame?.tick) === t, tick)
    return await page.evaluate(() => canvas.combatFrame)
  }
  const paused = await grab(43)
  await page.waitForTimeout(250)
  const held = await grab(43)
  assert.deepEqual(paused, held)
  await page.evaluate(() => jump(44))
  const contact = await grab(44)
  await page.waitForTimeout(180)
  assert.deepEqual(contact, await grab(44))
  await page.evaluate(() => jump(46))
  const previous = await grab(46)
  await page.evaluate(async () =>
    window.display(structuredClone(view.battle), { paused: true, quality: view.quality }),
  )
  const next = await grab(46)
  assert.deepEqual(
    next.labels.map((l) => l.text),
    previous.labels.map((l) => l.text),
  )
  assert.equal(next.labels.length, 2)
  assert.equal(next.flights.length, 0)
  const opponent = next.actors.find((a) => a.id === 'E7')
  if (phone) await page.touchscreen.tap(opponent.x, opponent.y)
  else await page.mouse.click(opponent.x, opponent.y)
  await page.waitForFunction(() => view.selectedEnemy === 7)
  await page.evaluate(() => {
    view.reduced = true
    view.selected = window.startBattle.units[0].site
    view.zoom = 1.5
    jump(42)
  })
  const zoomed = await grab(42)
  assert.equal(zoomed.flights.length, 2)
  await page.mouse.move(100, 130)
  await page.mouse.down()
  await page.mouse.move(136, 175, { steps: 3 })
  await page.mouse.up()
  await page.setViewportSize({ width: selected.height, height: selected.width })
  await page.waitForFunction(() => canvas.width === innerWidth)
  await page.evaluate(() => {
    view.zoom = 1
    view.reset++
    jump(44)
  })
  const resized = await grab(44)
  assert.ok(resized.impacts.some((e) => e.id === 'A'))
  report.resilience = { paused, held, contact, previous, next, zoomed, resized, ...snapshot }
  if (sky) {
    await page.setViewportSize(selected)
    await page.evaluate(() => {
      const f = controlled(true),
        a = f.tokens[0]
      const other = { ...a, id: 8, instanceId: 'E8', progress: 0.51, start: -12 }
      f.tokens.push(other)
      f.total = 2
      window.startBattle = f
      view.reduced = false
      view.reset++
      view.selected = null
      view.selectedEnemy = null
      jump(44)
    })
    await page.waitForFunction(() => canvas.combatFrame.actors.length === 3)
    const two = await grab(44)
    assert.equal(two.actors.find((a) => a.id === 'E8').hp, 24)
    assert.equal(two.actors.find((a) => a.id === 'E7').hp, 15)
    report.two = two
    await shot(label + '-two', meta)
  }
  await done(label, meta)
  assert.deepEqual(report.errors, [])
  report.status = 'PASS'
  console.log(
    'PASS',
    label,
    report.run.frames,
    'frames',
    report.intersections.map((i) => [i.id, i.distinct, i.error, i.endpointError]),
  )
} finally {
  write('results.json', report)
  await browser.close()
}
