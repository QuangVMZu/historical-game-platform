import fs from 'node:fs'
import { laboratory, write, out } from './art-combat-browser.mjs'
import assert from 'node:assert/strict'
const { browser, report, prepare } = await laboratory()
const { page, attach } = await prepare({ width: 1540, height: 812 })
Object.assign(report, {
  fixture:
    'Reachable campaign 1. Medical site 8 and each class at site 9. Full budget. Real advance, no service.',
  cases: [],
})
try {
  const boards = await page.evaluate(async () => {
    const { rules: r } = window
    const list = []
    for (const kind of r.kinds) {
      let b = r.initial(0, '2.1', kind)
      for (let w = 0; w < 4; w++) {
        b.phase = 'QUESTION'
        for (let i = 0; i < 3; i++) b = r.award(b, i, true)
        b = r.regroup({ ...b, phase: 'PREPARE' })
        if (!w) {
          b = r.order(b, { type: 'BUY', kind: 'MEDICAL', site: 7 })
          b = r.order(b, { type: 'BUY', kind, site: 8 })
        }
        if (w === 1) b = r.order(b, { type: 'BUY', kind: 'REGULAR', site: 1 })
        b = r.advance(r.begin(b), r.waveTicks(b))
        if (b.phase === 'LOST') break
        list.push({ kind, w, b })
        b = r.nextWave(b)
      }
    }
    const initial = r.initial(0)
    initial.wave = 4
    await window.display(initial)
    return list
  })
  for (const { kind, w, b } of boards) {
    const recipient = b.units.find((u) => u.site === 8).instanceId
    const events = b.combat.events.filter((e) => e.outcome === 'RECOVERED' && e.recipient === recipient)
    const result = { kind, w, recipient, events, overlaps: [] }
    report.cases.push(result)
    if (new Set(events.map((e) => e.pool)).size < 2) continue
    await page.evaluate(async (b) => {
      view.battle = rules.initial(0)
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)))
      view.battle = b
    }, b)
    const data = await page.evaluate(
      async ({ recipient, tick }) => {
        let frame,
          samples = []
        window.review = null
        await new Promise((resolve) => {
          const step = () => {
            const f = canvas.combatFrame
            if (f?.tick >= tick) {
              const d = f.labels.filter((l) => l.recipient === recipient)
              if (d.length >= 2) {
                const close = Math.abs(d[0].y - d[1].y) < 13
                samples.push({ tick: f.tick, d: structuredClone(d), close })
                if (!window.review && f.tick >= tick + 3) {
                  const image = document.createElement('canvas')
                  image.width = canvas.width
                  image.height = canvas.height
                  image.getContext('2d').drawImage(canvas, 0, 0)
                  window.review = { image, tick: f.tick, draw: f.draw, d: structuredClone(d) }
                }
                if (close && !frame) frame = structuredClone(f)
              }
              if (f.tick >= tick + 8) {
                resolve()
                return
              }
            }
            requestAnimationFrame(step)
          }
          requestAnimationFrame(step)
        })
        return { frame, samples }
      },
      { recipient, tick: b.tick },
    )
    assert.ok(data.samples.length)
    if (kind === 'GUERRILLA' && w === 1) {
      const { tick, draw, d, bytes } = await page.evaluate(() => ({
        tick: review.tick,
        draw: review.draw,
        d: review.d,
        bytes: review.image.toDataURL().split(',')[1],
      }))
      const path = 'screenshots/recovery.png'
      fs.writeFileSync(out + '/' + path, Buffer.from(bytes, 'base64'))
      attach(path, { tick, draw, d, campaign: 0, wave: w, quality: 'medium' })
    }
    result.samples = data.samples.length
    result.overlaps = data.samples.filter((s) => s.close)
    result.frame = data.frame
    if (data.frame)
      console.log('overlap', kind, w + 1, data.frame.tick, result.overlaps.length, data.samples.length)
    write('results.json', report)
  }
  console.log('checked', boards.length, 'pairs', report.cases.filter((v) => v.samples).length)
  report.status = report.cases.some((v) => v.overlaps.length) ? 'FAIL' : 'PASS'
  if (report.status === 'FAIL') process.exitCode = 1
} finally {
  write('results.json', report)
  await browser.close()
}
