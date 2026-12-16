// Derive paired clean and marked crops from the *actual canvas copies*.
// A read-only browser call adds the test annotation on the right; the
// recorded image on the left is never altered. No simulated actions here.
import { chromium } from 'playwright'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve('artifacts/qa/defense-v2_1')
const dir = process.env.QA_DIR
assert.ok(dir)
const browser = await chromium.launch()
const results = []
try {
  const p = await browser.newPage()
  for (const id of process.argv.slice(2)) {
    assert.match(id, /^C0[35]\/art-[a-z0-9-]+$/)
    const input = root + '/' + id
    const report = JSON.parse(fs.readFileSync(input + '/results.json', 'utf8'))
    const frames = report.media.filter((m) => m.path.startsWith('frame-strips/'))
    const name = path.basename(frames[0].path).replace(/-39\.png$/, '')
    const record = JSON.parse(fs.readFileSync(input + '/combat-events/' + name + '.json', 'utf8'))
    const items = []
    for (const m of frames) {
      const bytes = fs.readFileSync(input + '/' + m.path)
      assert.equal(createHash('sha256').update(bytes).digest('hex'), m.sha256)
      items.push({
        png: bytes.toString('base64'),
        tick: m.tick,
        ms: m.ms,
        scene: record.frames[m.frame],
      })
    }
    const images = await p.evaluate(
      async ({ items, engine }) => {
        const focus = items.find((i) => Math.floor(i.tick) === 44)
        const [f, t] = ['F3', 'E7'].map((id) => focus.scene.actors.find((a) => a.id === id))
        const dx = Math.abs(f.x - t.x),
          dy = Math.abs(f.y - t.y)
        const first = new Image()
        first.src = 'data:image/png;base64,' + focus.png
        await first.decode()
        const w = Math.min(first.width, Math.ceil(dx + 280)),
          h = Math.min(first.height, Math.ceil(dy + 300))
        const left = Math.max(0, Math.floor(Math.min(f.x, t.x) - 115)),
          top = Math.max(0, Math.floor(Math.min(f.y, t.y) - 160))
        const grid = document.createElement('canvas')
        grid.width = w * 4
        grid.height = (h + 35) * 2
        const c = grid.getContext('2d')
        c.fillStyle = '#0b2923'
        c.fillRect(0, 0, grid.width, grid.height)
        const strip = [],
          notes = []
        for (const [j, item] of items.entries()) {
          const im = new Image()
          im.src = 'data:image/png;base64,' + item.png
          await im.decode()
          const x = (j % 4) * w,
            y = Math.floor(j / 4) * (h + 35)
          c.drawImage(im, left, top, w, h, x, y + 35, w, h)
          c.fillStyle = '#fff2c6'
          c.font = 'bold 15px sans-serif'
          c.fillText(
            'Tick ' + item.tick.toFixed(1) + ' · ' + item.ms.toFixed(0) + ' ms · ' + engine,
            x + 10,
            y + 23,
          )
          const impact = item.scene.impacts.find((e) => e.id === (item.tick < 46 ? 'A' : 'B'))
          if (!impact) continue
          const body = item.scene.actors.find((a) => a.id === impact.recipient)
          const source = document.createElement('canvas')
          source.width = 620
          source.height = 310
          const ctx = source.getContext('2d')
          ctx.fillStyle = '#0c2823'
          ctx.fillRect(0, 0, 620, 310)
          const l = Math.max(0, Math.floor(body.x - 126)),
            t = Math.max(0, Math.floor(body.y - 142))
          for (const x of [8, 316]) ctx.drawImage(im, l, t, 246, 205, x, 38, 295, 246)
          ctx.fillStyle = '#fff2c6'
          ctx.font = 'bold 15px sans-serif'
          ctx.fillText('Khung gốc · tick ' + item.tick.toFixed(2), 10, 24)
          ctx.fillText(
            impact.id +
              ' · ' +
              impact.source +
              ' → ' +
              impact.recipient +
              ' · HP ' +
              impact.before +
              ' → ' +
              impact.after,
            318,
            24,
          )
          ctx.font = '13px sans-serif'
          const error = Math.hypot(impact.x - body.anchor.x, impact.y - body.anchor.y)
          ctx.fillText(
            'Dấu tròn ở điểm chạm · sai số ' + error.toFixed(2) + ' px CSS so với điểm neo',
            12,
            302,
          )
          const b = body.bounds
          ctx.save()
          ctx.translate(316, 38)
          ctx.scale(295 / 246, 246 / 205)
          ctx.strokeStyle = '#77ffe9'
          ctx.lineWidth = 2
          ctx.strokeRect(b.x - l, b.y - t, b.w, b.h)
          ctx.beginPath()
          ctx.arc(impact.x - l, impact.y - t, 8, 0, Math.PI * 2)
          ctx.stroke()
          ctx.restore()
          notes.push({
            event: impact.id,
            draw: item.scene.draw,
            tick: item.tick,
            ms: item.ms,
            error,
            bytes: source.toDataURL().split(',')[1],
          })
        }
        strip.push({ event: 'AB', bytes: grid.toDataURL().split(',')[1] })
        return [...strip, ...notes]
      },
      { items, engine: report.engine },
    )
    for (const im of images) {
      const file = path.basename(id) + '-' + im.event + '.png'
      const bytes = Buffer.from(im.bytes, 'base64')
      fs.writeFileSync(dir + '/' + file, bytes, { flag: 'wx' })
      const { event, tick, ms, draw, error } = im
      results.push({
        file,
        source: id,
        fixture: report.fixture,
        browser: [report.engine, report.version],
        event,
        tick,
        ms,
        draw,
        error,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      })
    }
    assert.deepEqual(
      images.map((i) => i.event),
      ['AB', 'A', 'B'],
    )
    console.log(id, images.length, 'annotated crops and strips')
  }
  fs.writeFileSync(dir + '/derived.json', JSON.stringify(results, null, 2))
} finally {
  await browser.close()
}
