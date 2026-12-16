// Controlled end-of-life paths on real projected geometry. Seeded actors
// are for visual isolation, not an economically achievable build order.
import fs from 'node:fs'
import { laboratory, write, out } from './art-combat-browser.mjs'
import assert from 'node:assert/strict'
const { browser, report, prepare } = await laboratory()
const { page, attach, done } = await prepare({ width: 1540, height: 812 }, 1, true)
Object.assign(report, {
  case: 'T04, T06, T07',
  quality: 'high',
  campaign: 0,
  wave: 0,
  fixture: 'Controlled impaired, disabled and leaked families. Real advance(). No game service.',
  runs: [],
})
try {
  await page.evaluate(async () => {
    const { rules, maps } = window
    const initial = rules.initial(0)
    initial.phase = 'PREPARE'
    initial.wave = 3
    await display(initial, { quality: 'high' })
    window.go = async (leak) => {
      const roster = ['MILITIA', 'REGULAR', 'GUERRILLA', 'ARMOR', 'AIR_GUARD']
      const families = ['FOOT', 'SCOUT', 'WHEEL', 'TRACK', 'AIR']
      let b = rules.initial(0, '2.1', leak ? 'leak' : 'intercept')
      b.credits = 900
      b.phase = 'PREPARE'
      for (const [site, kind] of roster.entries()) b = rules.order(b, { type: 'BUY', site, kind })
      b = rules.begin(b)
      b.tick = 151
      b.total = 5
      for (const u of b.units) u.cooldown = 1000
      b.tokens = families.map((family, i) => {
        const duration = 210
        const start = leak ? 151 + 9 + i * 8 - duration : 151 - [16, 52, 78, 113, 94][i]
        return {
          id: i + 1,
          instanceId: 'E' + (i + 1),
          path: 0,
          family,
          sky: i === 4,
          start,
          duration,
          progress: (151 - start) / duration,
          nextAction: 1000,
          hp: 6,
          maxHp: 30,
          leak: 4,
          armor: 0,
        }
      })
      const events = []
      const plan = (target, site, launchTick, travel) => {
        const u = b.units[site],
          t = b.tokens[target],
          resolveTick = launchTick + travel
        events.push({
          id: 'End-' + ++b.sequence,
          source: u.instanceId,
          recipient: t.instanceId,
          site,
          target: t.id,
          visual: u.kind,
          launchTick,
          resolveTick,
          from: maps[0].sites[site],
          to: rules.tokenPosition(0, t, (resolveTick - t.start) / t.duration),
          power: 10,
          token: { ...t, progress: (launchTick - t.start) / t.duration },
          outcome: 'PENDING',
          pool: 'enemyHp',
          before: 0,
          after: 0,
        })
      }
      if (!leak) {
        // Two air receivers use the same sprite, only E5 owns the contact.
        b.total++
        b.tokens.push({ ...b.tokens[4], id: 6, instanceId: 'E6', progress: 77 / 210, start: 74 })
        for (const i of [0, 1, 2, 3, 4]) plan(i, i, 158, [3, 3, 3, 5, 6][i])
        plan(4, 4, 160, 6)
        plan(5, 4, 169, 6)
      }
      const capture = new Set(leak ? [156, 161, 170, 177, 185, 193] : [155, 160, 164, 166, 175])
      const seen = [],
        poses = new Set(),
        frames = [],
        pictures = []
      window.exits = pictures
      view.battle = b
      const start = performance.now()
      await new Promise((resolve) => {
        const drive = () => {
          const elapsed = performance.now() - start
          const f = canvas.combatFrame
          if (f?.tick >= 151 && f.tick < 207 && view.battle === b) {
            for (const a of f.actors) if (a.token >= 0) poses.add(a.role + ':' + a.pose)
            for (const impact of f.impacts)
              if (!seen.some((i) => i.id === impact.id))
                seen.push({ ...impact, tick: f.tick, draw: f.draw })
            const n = Math.floor(f.tick)
            if (capture.delete(n)) {
              const c = document.createElement('canvas')
              c.width = canvas.width
              c.height = canvas.height
              c.getContext('2d').drawImage(canvas, 0, 0)
              pictures.push({ n, canvas: c })
              frames.push({ n, elapsed, frame: structuredClone(f) })
            }
          }
          const t = 151 + Math.floor(elapsed / 100)
          while (b.phase === 'ACTIVE' && b.tick < t) {
            b = rules.advance(b, 1)
            b.combat.events.push(...events.filter((e) => e.launchTick === b.tick + 1))
          }
          view.battle = b
          if (t < (leak ? 203 : 183)) requestAnimationFrame(drive)
          else resolve()
        }
        requestAnimationFrame(drive)
      })
      return {
        leak,
        seen,
        poses: [...poses],
        frames,
        plan: events,
        missing: [...capture],
        phase: b.phase,
        hp: b.hp,
        leaked: b.leaked,
        prevented: b.prevented,
        tick: b.tick,
        elapsed: performance.now() - start,
        final: structuredClone(canvas.combatFrame),
      }
    }
  })
  for (const leak of [false, true]) {
    await page.evaluate(() => {
      view.battle = rules.initial(0)
    })
    await page.waitForFunction(() => canvas.dataset.tick === '0')
    const r = await page.evaluate((leak) => go(leak), leak)
    report.runs.push(r)
    write('results.json', report)
    for (const { n, elapsed, frame } of r.frames) {
      const data = await page.evaluate(
        (n) =>
          exits
            .find((c) => c.n === n)
            .canvas.toDataURL()
            .split(',')[1],
        n,
      )
      const path = 'screenshots/' + (leak ? 'leak' : 'stopped') + '-' + n + '.png'
      fs.writeFileSync(out + '/' + path, Buffer.from(data, 'base64'))
      attach(path, {
        campaign: 0,
        wave: 0,
        quality: 'high',
        tick: frame.tick,
        draw: frame.draw,
        elapsed,
        events: frame.impacts.map((e) => e.id),
      })
    }
    assert.equal(r.phase, 'SETTLE')
    assert.equal(r.hp, leak ? 80 : 100)
    assert.equal(r.leaked, leak ? 5 : 0)
    assert.equal(r.prevented, leak ? 0 : 6)
    assert.equal(r.final.actors.filter((a) => a.token >= 0).length, 0)
    assert.equal(r.seen.filter((e) => e.outcome === (leak ? 'LEAKED' : 'HIT')).length, leak ? 5 : 6)
    for (const role of ['FOOT', 'SCOUT', 'WHEEL', 'TRACK', 'AIR']) {
      assert.ok(r.poses.includes(role + ':IMPAIRED'), role)
      assert.ok(r.poses.includes(role + ':EXIT'), role)
    }
    assert.deepEqual(r.missing, [])
    if (!leak) {
      assert.equal(r.seen.filter((e) => e.outcome === 'EXPIRED').length, 1)
      const f = r.frames.find((x) => x.n === 166).frame
      assert.equal(f.actors.find((a) => a.id === 'E6').hp, 6)
      assert.equal(f.labels.filter((l) => l.recipient === 'E5').length, 1)
      assert.equal(f.labels.filter((l) => l.recipient === 'E6').length, 0)
    }
    console.log('PASS', leak ? 'leak' : 'stop', r.leaked, r.prevented, r.hp, r.poses.join(' '))
  }
  await done('exits', { quality: 'high', campaign: 0, wave: 0 })
  assert.deepEqual(report.errors, [])
  report.status = 'PASS'
} finally {
  write('results.json', report)
  await browser.close()
}
