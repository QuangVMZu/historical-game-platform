// Fictional health and cadence force every animation pose. These settings
// bypass campaign economics. Only the real reducer may apply an HP change.
import { laboratory, out, write, hash } from './art-combat-browser.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const { browser, prepare, report } = await laboratory()
const { page, shot, attach, done } = await prepare({ width: 1540, height: 812 }, 1, true)
const fixture =
  'Controlled demonstration only. 10 already-deployed units, power and health arranged to exercise poses. No game service.'
Object.assign(report, { case: 'T04–T08', fixture, loops: [] })
try {
  await page.evaluate(async () => {
    const { rules, maps } = window
    const roster = [
      'MILITIA',
      'REGULAR',
      'GUERRILLA',
      'ARMOR',
      'MORTAR',
      'AIR_GUARD',
      'BREAKER',
      'MEDICAL',
      'ENGINEERS',
      'LOGISTICS',
    ]
    const families = ['FOOT', 'SCOUT', 'WHEEL', 'TRACK', 'AIR']
    window.arrange = (level, activity) => {
      let b = rules.initial(0, '2.1', 'show-' + level)
      b.phase = 'PREPARE'
      b.credits = 5000
      b.hp = 74
      for (const [site, kind] of roster.entries()) {
        b = rules.order(b, { type: 'BUY', site, kind })
        for (let n = 1; n < level; n++) b = rules.order(b, { type: 'UPGRADE', site })
      }
      b = rules.begin(b)
      b.tick = 135
      b.total = 5
      for (const u of b.units) {
        u.unitHp = activity === 'rest' ? u.unitMaxHp - 25 : 7
        u.stamina = 65
        u.cooldown = 1000
      }
      b.tokens = families.map((family, index) => {
        const duration = 210
        const start = 135 - [2, 29, 68, 105, 122][index]
        return {
          instanceId: 'E' + (index + 1),
          id: index + 1,
          family,
          sky: family === 'AIR',
          start,
          duration,
          path: 0,
          progress: (135 - start) / duration,
          hp: 45,
          maxHp: 45,
          leak: 4,
          armor: index === 2 ? 4 : 0,
          nextAction: 1000,
        }
      })
      const commit = (site, i, reverse, start, travel, power) => {
        const t = b.tokens[i],
          u = b.units[site],
          pose = (k) => rules.tokenPosition(0, t, (k - t.start) / t.duration),
          point = maps[0].sites[site]
        b.combat.events.push({
          id: 'D' + level + '-' + activity + '-' + ++b.sequence,
          source: reverse ? t.instanceId : u.instanceId,
          recipient: reverse ? u.instanceId : t.instanceId,
          site,
          target: t.id,
          visual: reverse ? t.family : u.kind,
          launchTick: start,
          resolveTick: start + travel,
          from: reverse ? pose(start) : point,
          to: reverse ? point : pose(start + travel),
          power,
          token: { ...t, progress: (start - t.start) / t.duration },
          outcome: 'PENDING',
          pool: reverse ? 'unitHp' : 'enemyHp',
          before: 0,
          after: 0,
        })
      }
      if (activity === 'exchange') {
        for (const [s, i] of [0, 1, 2, 3, 3, 4, 2].entries())
          commit(s, i, false, 140 + s, [3, 3, 3, 5, 6, 6, 4][s], s === 5 ? 34 : 11)
        for (const [s, i] of [0, 1, 2, 3, 4, 0, 1, 2, 3, 4].entries())
          commit(s, i, true, 156 + s, [3, 3, 4, 5, 6][i], 12)
      } else if (activity === 'rest') {
        b.tokens = b.tokens.slice(0, 1)
        b.total = 1
        commit(0, 0, false, 137, 3, 50)
      } else {
        // Two commits precede the same exit. A second hit against its previous
        // instance must dissipate with no delta on the new occupant.
        b.tokens = b.tokens.slice(0, 1)
        b.total = 1
        commit(0, 0, false, 136, 3, 45)
        commit(1, 0, false, 137, 4, 15)
      }
      // Introduce only those committed records whose anticipation is due.
      const plan = b.combat.events
      b.combat.events = plan.filter((e) => e.launchTick === b.tick + 1)
      return { b, plan }
    }
    window.animate = async (level, act, stops, last) => {
      const { b, plan } = arrange(level, act)
      let source = b
      view.battle = b
      view.paused = false
      const start = performance.now(),
        frames = [],
        seen = [],
        pictures = []
      const schedule = stops.slice()
      const actions = new Set(),
        clips = new Set()
      window.pictures = pictures
      await new Promise((resolve) => {
        const step = () => {
          const elapsed = performance.now() - start
          const f = canvas.combatFrame
          if (f?.tick >= 135 && f.tick < 190 && view.battle === source) {
            for (const a of f.actors) clips.add(a.role + ':' + a.pose)
            for (const e of f.flights) actions.add(e.visual)
            for (const e of f.impacts)
              if (!seen.some((x) => x.id === e.id))
                seen.push({ ...e, tick: f.tick, pose: f.actors.find((a) => a.id === e.recipient)?.pose })
            if (schedule.length && f.tick >= schedule[0]) {
              const n = schedule.shift()
              const c = document.createElement('canvas')
              c.width = canvas.width
              c.height = canvas.height
              c.getContext('2d').drawImage(canvas, 0, 0)
              pictures.push({ canvas: c, n })
              frames.push({ n, ms: elapsed, frame: structuredClone(f) })
            }
          }
          const tick = 135 + Math.floor(elapsed / 100)
          while (source.phase === 'ACTIVE' && source.tick < tick) {
            source = rules.advance(source, 1)
            source.combat.events.push(...plan.filter((e) => e.launchTick === source.tick + 1))
          }
          view.battle = source
          if (tick < last) requestAnimationFrame(step)
          else resolve()
        }
        requestAnimationFrame(step)
      })
      return {
        level,
        act,
        frames,
        seen,
        elapsed: performance.now() - start,
        phase: source.phase,
        base: source.hp,
        disabled: source.units.filter((u) => u.disabled).length,
        actions: [...actions],
        clips: [...clips],
        credits: source.credits,
        healed: source.combat.healed,
        units: source.units,
      }
    }
    const intro = rules.initial(0)
    intro.phase = 'PREPARE'
    intro.wave = 3
    await display(intro)
  })
  for (const level of [1, 2, 3]) {
    for (const [act, stops, last] of [
      ['exchange', [137, 145, 152, 160, 174], 177],
      ['rest', [143], 151],
    ]) {
      await page.evaluate(() => {
        view.battle = rules.initial(0)
        view.paused = false
      })
      await page.waitForFunction(() => canvas.dataset.tick === '0')
      const r = await page.evaluate(
        ({ level, act, stops, last }) => window.animate(level, act, stops, last),
        { level, act, stops, last },
      )
      report.loops.push(r)
      assert.equal(r.frames.length, stops.length)
      for (const { n, ms, frame } of r.frames) {
        const data = await page.evaluate(
          (n) =>
            pictures
              .find((p) => p.n === n)
              .canvas.toDataURL()
              .split(',')[1],
          n,
        )
        const file = 'screenshots/' + act + '-' + level + '-' + n + '.png'
        fs.writeFileSync(out + '/' + file, Buffer.from(data, 'base64'))
        attach(file, {
          act,
          level,
          tick: frame.tick,
          draw: frame.draw,
          ms,
          events: frame.impacts.map((i) => i.id),
          quality: 'medium',
        })
        assert.equal(frame.stats.missing, 0)
      }
      if (act === 'exchange') {
        assert.equal(r.disabled, 10)
        assert.equal(r.actions.length, 12)
        assert.equal(r.seen.filter((e) => e.pool === 'unitHp' && e.after === 0).length, 10)
        assert.equal(r.seen.filter((e) => e.pool === 'enemyHp' && e.after < e.before).length, 7)
        assert.equal(r.frames.at(-1).frame.actors.filter((a) => a.pose === 'DISABLED').length, 10)
        await page.evaluate(() => {
          view.battle = rules.regroup({
            ...view.battle,
            phase: 'PREPARE',
            wave: 1,
            tick: 0,
            tokens: [],
            effects: [],
          })
        })
        await page.waitForFunction(
          () => canvas.combatFrame.actors.filter((a) => a.pose === 'RECOVER').length === 10,
        )
        await shot('regroup-' + level, { level, act: 'regroup', quality: 'medium' })
        const recovered = await page.evaluate(() => view.battle.units)
        r.recovered = recovered
        assert.ok(recovered.every((u) => !u.disabled && u.unitHp === Math.ceil(0.35 * u.unitMaxHp)))
      } else {
        assert.equal(r.phase, 'SETTLE')
        assert.ok(r.healed > 0 && r.base > 74)
        assert.ok(
          ['unitHp', 'stamina', 'baseHp', 'credits'].every((pool) =>
            r.seen.some((i) => i.pool === pool && i.after > i.before),
          ),
        )
      }
      console.log(
        level,
        act,
        r.elapsed,
        r.seen.length,
        r.actions.length,
        'disabled',
        r.disabled,
        'healed',
        r.healed,
      )
      write('results.json', report)
    }
  }
  await page.evaluate(() => {
    const { b, plan } = arrange(1, 'exchange')
    b.combat.events = plan.filter((e) => e.launchTick <= 145)
    view.battle = rules.advance(b, 9)
    view.paused = true
    canvas.style.filter = 'grayscale(100%)'
  })
  await page.waitForFunction(() => canvas.dataset.tick === '144')
  await shot('grayscale', { level: 1, act: 'grayscale', quality: 'medium' })
  await page.evaluate(() => {
    canvas.style.filter = ''
    view.battle = rules.initial(0)
  })
  await page.waitForFunction(() => canvas.dataset.tick === '0')
  const expiry = await page.evaluate(() => animate(1, 'expired', [141], 146))
  report.expiry = expiry
  const expiryImage = await page.evaluate(() => pictures[0].canvas.toDataURL().split(',')[1])
  fs.writeFileSync(out + '/screenshots/expiry.png', Buffer.from(expiryImage, 'base64'))
  attach('screenshots/expiry.png', {
    level: 1,
    act: 'expired',
    tick: expiry.frames[0].frame.tick,
    quality: 'medium',
  })
  assert.equal(expiry.seen.filter((e) => e.outcome === 'EXPIRED').length, 1)
  assert.equal(expiry.frames[0].frame.labels.filter((e) => e.recipient === 'E1').length, 1)
  await done('showcase', { quality: 'medium', fixture })
  assert.deepEqual(report.errors, [])
  report.digest = hash(JSON.stringify(report.loops))
  report.status = 'PASS'
} finally {
  write('results.json', report)
  await browser.close()
}
