/** Isolated rendering harness. Loads the actual Phaser scene, public assets
 * and rules. No game sessions, no services, no calls to a remote origin.
 * Use the shipped application for all release and player-journey evidence. */
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'
const proof = process.env.PROOF === '1'
const hash = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const out = process.env.QA_DIR || '.local/art-tests'
fs.mkdirSync(out, { recursive: true })
const script = await build({
  stdin: {
    contents: `
import {mount} from './packages/game-engine/src/defense'
import {initial as newBattle,begin,advance,kinds,legacySchedules as schedules} from './packages/game-rules/src/defense'
const initial=c=>newBattle(c,'2.0')
window.openBoard=async(campaign,active=false)=>{
 window.dispose?.()
 const b=initial(campaign)
 b.phase='PREPARE'
 b.wave=4
 b.total=schedules[campaign][4].length
 if(active){
 b.units=kinds.map((kind,site)=>({kind,site,level:1+site%3,spent:100,actions:0,chain:0,cooldown:0,stamina:100}))
 Object.assign(b,advance(begin(b),58))
 }
 const frame=window.frame={battle:b,selected:null,ghost:null,paused:false,reduced:false,quality:'medium',zoom:1,reset:0}
 window.problem=''
 window.dispose=await mount(document.getElementById('field'),()=>frame,site=>frame.selected=site,m=>window.problem=m)
}
window.completeBoard=()=>{
 let b=window.frame.battle
 while(b.phase==='ACTIVE'&&b.prevented+b.leaked<b.total)b=advance(b,1)
 window.frame.battle=b
}
window.tier=level=>{
 const kinds=['MILITIA','MEDICAL','LOGISTICS','REGULAR','GUERRILLA','ARMOR','MORTAR','AIR_GUARD','BREAKER','ENGINEERS']
 const b=initial(2)
 b.wave=3
 b.total=schedules[2][3].length
 b.phase='PREPARE'
 b.hp=73
 b.units=kinds.map((kind,site)=>({kind,site,level,spent:100,actions:0,chain:0,cooldown:0,stamina:72}))
 window.frame.battle=b
 window.frame.reset++
}
window.observe=()=>{
 let b=begin(window.frame.battle)
 const start=performance.now()
 window.done=false
 const seen=new Map()
 const drive=()=>{
  const elapsed=performance.now()-start,n=Math.floor(elapsed/100)
  b=advance(b,Math.max(0,n-b.tick))
  window.frame.battle=b
  for(const ev of b.effects)seen.set(ev.id,ev)
  if(b.phase==='ACTIVE')requestAnimationFrame(drive)
  else window.done={elapsed,tick:b.tick,phase:b.phase,hp:b.hp,effects:[...seen.values()],units:b.units.map(u=>[u.kind,u.actions]),credits:b.credits,healed:b.units.map(u=>u.stamina)}
 }
 requestAnimationFrame(drive)
}
`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  minify: true,
})
const browser = await chromium.launch()
const report = {
  at: new Date(),
  version: browser.version(),
  warnings: [],
  results: [],
  levels: [],
  fixture:
    'Phaser isolated, shared rules. Tier test uses a full board for artwork, bypasses budget. No API or persisted runs.',
  shots: [],
  source: createHash('sha256').update(script.outputFiles[0].text).digest('hex'),
  assets: hash('apps/web/public/assets/manifests/asset-manifest.json'),
}
try {
  const p = await browser.newPage({
    viewport: { width: 1496, height: 768 },
    recordVideo: proof ? { dir: out + '/video', size: { width: 1496, height: 768 } } : undefined,
  })
  const shot = async (name, expected) => {
    const path = name + '.png'
    await p.screenshot({ path: out + '/' + path })
    report.shots.push({
      at: new Date(),
      path,
      hash: hash(out + '/' + path),
      expected,
      viewport: p.viewportSize(),
      dpr: 1,
      status: 'CAPTURED',
      route: 'http://127.0.0.1:32760/',
    })
  }
  p.setDefaultTimeout(7000)
  let fail = false
  p.on('pageerror', (e) => {
    console.error(e)
    report.warnings.push(e.message)
  })
  await p.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://127.0.0.1:32760') return route.abort()
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><style>body{margin:0}#field{position:relative;width:100vw;height:100vh}</style><div id="field"></div>',
      })
    if (fail && url.pathname.endsWith('FOOT.webp')) return route.abort()
    if (!/^\/(assets|rung|pho|dong)/.test(url.pathname)) return route.abort()
    return route.fulfill({ path: 'apps/web/public' + url.pathname })
  })
  await p.goto('http://127.0.0.1:32760/')
  await p.addScriptTag({ content: script.outputFiles[0].text })
  fail = true
  await p.evaluate(() => window.openBoard(0))
  assert.ok((await p.evaluate(() => window.problem)).length > 0)
  assert.equal(await p.locator('canvas').count(), 0)
  fail = false
  const canvas = p.locator('canvas')
  for (let c = 0; c < 3; c++) {
    for (let active of [false, true]) {
      await p.evaluate(({ c, active }) => window.openBoard(c, active), { c, active })
      await p.waitForFunction(() => Number(document.querySelector('canvas')?.dataset.frames) >= 4)
      assert.equal(await canvas.count(), 1)
      const name = 'board-' + c + '-' + (active ? 'active' : 'preview')
      await shot(name, active ? '10 mô hình và mục tiêu đang di chuyển' : '10 vị trí và hướng vào')
      report.results.push({ name, frames: await canvas.getAttribute('data-frames') })
      console.log(name)
    }
  }
  const sites = async () => JSON.parse(await canvas.getAttribute('data-sites'))
  for (const [width, height] of [
    [388, 516],
    [680, 340],
    [1496, 768],
  ]) {
    await p.setViewportSize({ width, height })
    await p.waitForFunction((w) => document.querySelector('canvas').width === w, width)
    const point = (await sites())[4]
    console.log(width, point)
    await p.mouse.click(point.x, point.y)
    await p.waitForFunction(() => window.frame.selected === 4)
    await shot('view-' + width, 'Lựa chọn vị trí tại kích thước mới')
    await p.evaluate(() => (window.frame.zoom = 2))
    await p.waitForFunction(
      (x) => JSON.parse(document.querySelector('canvas').dataset.sites)[4].x !== x,
      point.x,
    )
    const zoomed = (await sites())[4]
    await p.mouse.move(zoomed.x, zoomed.y)
    await p.mouse.down()
    await p.mouse.move(zoomed.x + 42, zoomed.y, { steps: 5 })
    await p.mouse.up()
    assert.equal(await p.evaluate(() => window.frame.selected), 4)
    await p.evaluate(() => {
      window.frame.selected = null
      window.frame.zoom = 1
      window.frame.reset++
    })
    report.results.push({ width, height, point, zoomed, selection: 4 })
  }
  if (process.env.CLEAR === '1') {
    report.clear = []
    for (const [c, w, h, reduced] of [
      [0, 1440, 845, false],
      [1, 1040, 650, false],
      [2, 388, 510, false],
      [2, 388, 510, true],
      [0, 320, 392, false],
    ]) {
      await p.setViewportSize({ width: w, height: h })
      await p.evaluate(
        async ({ c, reduced }) => {
          await window.openBoard(c, true)
          window.frame.reduced = reduced
          window.completeBoard()
        },
        { c, reduced },
      )
      await p.waitForFunction(() => document.querySelector('canvas')?.dataset.clear === '1')
      await p.waitForTimeout(940)
      const info = await p.evaluate(() => ({ ...document.querySelector('canvas').dataset }))
      const name = 'clear-' + c + (reduced ? '-still' : w === 320 ? '-small' : '')
      await shot(name, 'Thông tuyến chỉ khi đã xử lý toàn bộ mục tiêu, có cờ tại từng lối vào')
      report.clear.push({ name, info })
      assert.equal(Number(info.flags), c + 1)
      assert.equal(Number(info.tokens), 0)
      assert.equal(Number(info.targets), 0)
      assert.equal(Number(info.prevented) + Number(info.leaked), Number(info.total))
      assert.ok(Number(info.actions) > 0)
      console.log(name, info.flags, info.clearFrames, info.actions)
    }
  }
  if (proof) {
    for (const level of [1, 2, 3]) {
      await p.evaluate((level) => window.tier(level), level)
      await p.waitForFunction(() => document.querySelector('canvas').dataset.tick === '0')
      await shot('level-' + level, 'Cấp ' + level + ' của cả 10 lớp trên sa bàn III')
      await p.evaluate(() => window.observe())
      await p.waitForFunction(() => Number(document.querySelector('canvas').dataset.tick) > 76, null, {
        timeout: 12000,
      })
      await shot('level-' + level + '-motion', 'Hiệu ứng và chuyển động cấp ' + level)
      await p.waitForFunction(() => window.done, null, { timeout: 19000 })
      await p.waitForTimeout(136)
      await shot('level-' + level + '-support', 'Chi viện, hồi thể lực, sửa cứ điểm và nhận quân phí')
      const run = await p.evaluate(() => window.done)
      report.levels.push({ level, ...run })
      assert.equal(run.phase, 'SETTLE')
      assert.equal(run.hp, 73 + 2 * level + 2)
      assert.equal(run.units.filter(([, n]) => n > 0).length, 7)
      assert.ok(['HIT', 'REPAIR', 'SUPPLY', 'HEAL'].every((k) => run.effects.some((e) => e.kind === k)))
      console.log('level', level, run.elapsed, run.hp)
      await p.waitForTimeout(800)
    }
  }
  await p.evaluate(() => window.dispose())
  await p.waitForFunction(() => !document.querySelector('canvas'))
  await p.context().close()
  assert.deepEqual(report.warnings, [])
  report.status = 'PASS'
  console.log('PASS missing texture recovery + boards + drag + tap + teardown')
} finally {
  fs.writeFileSync(out + '/render.json', JSON.stringify(report, null, 2))
  await browser.close()
}
