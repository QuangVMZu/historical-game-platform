import { laboratory, write, hash } from './art-combat-browser.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const { browser, prepare, report } = await laboratory()
const { page, shot, done } = await prepare({ width: 380, height: 452 }, 1)
const file = 'apps/web/src/defense.css'
const css = fs.readFileSync(file, 'utf8')
const regression = process.argv.includes('--regression')
const proposals = regression
  ? { current: '/* inspect active product media query */' }
  : {
      baseline: '/* current */',
      column: '.df-stage[data-rules="2.1"]:has(.df-replay) .df-camera{flex-direction:column}',
      split:
        '.df-stage[data-rules="2.1"]:has(.df-replay) .df-camera{right:4px;display:grid;grid-template-columns:44px 44px auto 44px 44px;pointer-events:none}.df-camera button{pointer-events:auto}.df-camera button:nth-child(3){grid-column:4}',
      reserved:
        '.df-stage[data-rules="2.1"]:has(.df-replay) .df-camera{flex-direction:column}.df-stage[data-rules="2.1"]:has(.df-replay) .df-surface{left:48px}',
    }
const sizes = [
  [310, 224],
  [310, 238],
  [310, 300],
  [310, 380],
  [310, 460],
  [310, 550],
  [310, 624],
  [350, 298],
  [350, 400],
  [350, 450],
  [350, 590],
  [365, 420],
  [380, 452],
  [380, 456],
  [380, 529],
  [380, 622],
  [380, 650],
  [400, 520],
  [420, 544],
  [420, 645],
  [480, 556],
  [500, 640],
  [580, 571],
]
Object.assign(report, {
  case: 'T09 CSS comparison',
  fixture:
    'Controlled replay board inner sizes. All ten posts disabled, zoom=1, DPR1. Camera buttons from current CSS. No live requests.',
  comparisonOnly: !regression,
  css: hash(css),
  proposals,
  sizes,
  results: [],
})
try {
  await page.addStyleTag({ content: css })
  await page.addStyleTag({
    content:
      '*{box-sizing:border-box}button{padding:0}#board{position:fixed;inset:0;border:0}#field{width:auto;height:auto;position:absolute}',
  })
  await page.evaluate(() => {
    document.body.innerHTML =
      '<main class="df-stage" data-rules="2.1"><section class="df-board" id="board"><div class="df-surface" id="field"></div><div class="df-camera"><button>−</button><button>↶</button><button>+</button><button>⛶</button></div></section><section class="df-replay"></section></main>'
    window.texts = []
    const ctx = CanvasRenderingContext2D.prototype
    const fillText = ctx.fillText
    ctx.fillText = function (t, x, y, ...args) {
      if (t === 'Tạm ngưng') window.texts.push({ x, y, w: this.measureText(t).width + 4, h: 15 })
      fillText.call(this, t, x, y, ...args)
    }
  })
  for (let scene = 0; scene < 3; scene++) {
    await page.evaluate(async (scene) => {
      const b = rules.initial(scene)
      b.phase = 'ACTIVE'
      b.units = maps[scene].sites.map((s, site) => ({
        site,
        kind: 'MILITIA',
        level: 1,
        spent: 30,
        actions: 0,
        chain: 0,
        cooldown: 100,
        stamina: 85,
        unitHp: 0,
        unitMaxHp: 30,
        disabled: true,
        instanceId: 'F' + site,
      }))
      b.tick = 200
      b.wave = 4
      await display(b, { paused: true, quality: 'low' })
    }, scene)
    for (const [w, h] of sizes) {
      // Exercise the media query with a portrait page surrounding the board.
      // Keep every previously sampled board's inner content size exact.
      const viewport = regression
        ? { width: w + 10, height: Math.max(650, h + 390) }
        : { width: w, height: h }
      await page.setViewportSize(viewport)
      if (regression)
        await page.evaluate(
          ({ w, h }) => {
            const board = document.querySelector('#board')
            board.style.width = w + 'px'
            board.style.height = h + 'px'
          },
          { w, h },
        )
      for (const [patch, content] of Object.entries(proposals)) {
        const style = await page.addStyleTag({ content })
        const outcome = await page.evaluate(async () => {
          const buttons = Array.from(document.querySelectorAll('.df-camera button')).map((e) =>
            e.getBoundingClientRect().toJSON(),
          )
          const el = document.querySelector('#field')
          const start = +canvas.dataset.frames
          window.texts = []
          view.reset++
          for (let i = 0; i < 20; i++) {
            await new Promise((r) => requestAnimationFrame(r))
            if (
              canvas.width === el.offsetWidth &&
              canvas.height === el.offsetHeight &&
              +canvas.dataset.frames > start &&
              window.texts.length >= 10
            )
              break
          }
          const box = canvas.getBoundingClientRect()
          const sides = window.texts
            .slice(-10)
            .map((t) => ({ ...t, x: box.left + t.x, y: box.top + t.y }))
          const actors = canvas.combatFrame.actors
          const points = actors.flatMap((a) => [
            { x: box.x + a.bar.x, y: box.y + a.bar.y, w: 34, h: 9 },
            { x: box.x + a.x, y: box.y + a.y, w: 25, h: 25 },
          ])
          const overlaps = (items) =>
            items.filter((t) =>
              buttons.some(
                (b) =>
                  t.x + t.w / 2 > b.left &&
                  t.x - t.w / 2 < b.right &&
                  t.y + t.h / 2 > b.top &&
                  t.y - t.h / 2 < b.bottom,
              ),
            )
          return {
            width: canvas.width,
            height: canvas.height,
            left: box.left,
            buttons,
            sides,
            overlaps: overlaps(sides),
            covered: overlaps(points),
          }
        })
        assert.equal(outcome.sides.length, 10)
        report.results.push({ scene, patch, w, h, viewport, ...outcome })
        if (scene === 2 && w === 380 && h === 452)
          await shot('camera-' + patch, { scene, patch, quality: 'low' })
        if (regression) {
          assert.equal(outcome.overlaps.length + outcome.covered.length, 0)
          assert.equal(outcome.left, 48)
          assert.equal(outcome.width, w - 48)
          assert.equal(outcome.height, h)
          assert.ok(
            outcome.buttons.every(
              (b) =>
                b.right <= outcome.left &&
                b.top >= 0 &&
                b.bottom <= h &&
                b.height >= 44 &&
                b.width >= 44,
            ),
          )
        }
        await style.evaluate((e) => e.remove())
      }
    }
  }
  for (const patch of Object.keys(proposals)) {
    const pick = report.results.filter((r) => r.patch === patch)
    console.log(
      patch,
      pick.length,
      pick
        .filter((r) => r.overlaps.length || r.covered.length)
        .map((r) => [r.scene, r.w, r.h, r.overlaps.length, r.covered.length]),
    )
  }
  await done()
  assert.deepEqual(report.errors, [])
  if (regression) assert.equal(report.results.length, 69)
  report.status = regression ? 'PASS' : 'MEASURED'
} finally {
  write('results.json', report)
  await browser.close()
}
