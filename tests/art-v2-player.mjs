import fs from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import os from 'node:os'
const modern = process.env.ART21 === '1'
const repeat = modern && process.env.ART_REPEAT === '1'
export const url = repeat
  ? 'http://127.0.0.1:7974'
  : modern
    ? 'http://127.0.0.1:7774'
    : 'http://127.0.0.1:6174'
if (
  fs.readFileSync('.qa-lab', 'utf8').trim() !==
  (repeat ? 'demo-ht-play21' : modern ? 'demo-ht-art21' : ['demo', 'hanh', 'trinh', 'qa'].join('-'))
)
  throw Error('Phải dùng bản sao QA')
if (modern) {
  const hub = await fetch(
    repeat ? 'http://127.0.0.1:11401/emulators' : 'http://127.0.0.1:11301/emulators',
  ).then((r) => r.json())
  for (const [id, port] of Object.entries({
    functions: 11302,
    firestore: 11388,
    auth: 11398,
    database: 11300,
    storage: 11399,
  })) {
    assert.equal(hub[id]?.port, port + (repeat ? 100 : 0))
    assert.equal(hub[id]?.host, '127.0.0.1')
  }
  assert.ok((await fetch(url + '/api/v1/health').then((r) => r.json())).data.ready)
  if (repeat) {
    const served = await fetch(url + '/').then((r) => r.arrayBuffer())
    assert.ok(Buffer.from(served).equals(fs.readFileSync('apps/web/dist/index.html')), 'Unknown preview')
  }
}
const folder = process.env.QA_DIR || '.local/art-lab'
fs.mkdirSync(folder, { recursive: true })
export const hash = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const items = JSON.parse(fs.readFileSync('content/defense/demo.json'))
export const browser = await chromium.launch()
export const report = {
  start: new Date(),
  browser: browser.version(),
  os: os.type() + ' ' + os.release(),
  cpu: os.cpus()[0].model,
  logical: os.cpus().length,
  ram: os.totalmem(),
  build: hash('apps/web/dist/index.html'),
  assets: hash('apps/web/dist/assets/manifests/' + (modern ? 'combat-' : '') + 'asset-manifest.json'),
  calls: [],
  errors: [],
  shots: [],
  status: 'IN_PROGRESS',
}
export function save(filename) {
  fs.writeFileSync(folder + '/' + filename, JSON.stringify(report, null, 2))
}
export const player = async (w = 1440, h = 900, video = false, storageState) => {
  const mobile = w === 390
  const context = await browser.newContext({
    baseURL: url,
    storageState,
    viewport: { width: w, height: h },
    deviceScaleFactor: mobile ? 2 : 1,
    hasTouch: mobile,
    isMobile: mobile,
    recordVideo: video
      ? { dir: folder + (modern ? '/videos' : '/video'), size: { width: w - (w % 2), height: h } }
      : undefined,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(18000)
  p.on('pageerror', (e) => report.errors.push(e.message))
  p.on('response', (r) => {
    const path = new URL(r.url()).pathname
    if (path === '/api/v1/defense') {
      const body = r.request().postDataJSON()
      report.calls.push({ at: new Date(), op: body.action?.type ?? body.op, status: r.status() })
    }
    if (r.status() >= 400) report.errors.push([path.replace(/play\/.+/, 'play/:id'), r.status()])
  })
  const btn = (name) => p.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name) => btn(name).click()
  const phase = (name) =>
    p.locator('[data-phase="' + name + '"]').waitFor({ timeout: modern ? 64000 : 30000 })
  const canvas = p.locator('.df-surface canvas')
  const shot = async (name, expected) => {
    const f = name + '.png'
    await p.screenshot({ path: folder + '/' + f })
    report.shots.push({
      file: f,
      at: new Date(),
      sha256: hash(folder + '/' + f),
      expected,
      viewport: p.viewportSize(),
      dpr: mobile ? 2 : 1,
      route: new URL(p.url()).pathname.replace(/play\/.+/, 'play/:id'),
      status: 'CAPTURED',
    })
  }
  const enter = async () => {
    await p.goto('/guest?next=/defense')
    await click('Vào với vai trò khách')
    await btn('Bắt đầu chiến dịch').waitFor()
  }
  const prepare = async () => {
    await phase('PREVIEW')
    await click('Trả lời để nhận quân phí')
    for (let i = 0; i < 3; i++) {
      const root = p.locator('.dv-question'),
        prompt = await root.locator('h2').innerText()
      const row = items.find((q) => q.prompt === prompt)
      assert.ok(row)
      const options = await root.locator('label').allTextContents()
      const index = options.findIndex((t) => t.endsWith(row.options[row.correct]))
      assert.ok(index >= 0)
      await root.locator('label').nth(index).click()
      await root.locator('input[type=radio]:checked').waitFor({ state: 'attached' })
      await btn('Xác nhận').press('Space')
      await p.locator('.dv-answer[data-ok="true"]').waitFor()
      await click(i === 2 ? 'Bố trí lực lượng' : 'Câu tiếp theo')
      if (i < 2)
        await p.waitForFunction(
          (old) => document.querySelector('.dv-question h2')?.innerText !== old,
          prompt,
        )
    }
    await phase('PREPARE')
    await ready()
  }
  const ready = () =>
    p.waitForFunction(() => !!document.querySelector('.df-surface canvas')?.dataset.sites)
  const start = async () => {
    await btn(/Luyện riêng/)
      .last()
      .click()
    await phase('INTRO')
    await click('Xem đợt 1')
    await prepare()
  }
  const pick = async (site) => {
    await ready()
    const pos = JSON.parse(await canvas.getAttribute('data-sites'))[site]
    if (mobile) await canvas.tap({ position: pos })
    else await canvas.click({ position: pos })
  }
  const op = async ({ type, site, kind }) => {
    if (type === 'BUY') {
      if (await btn('Chọn quân').isVisible()) await click('Chọn quân')
      await p.locator('[data-kind="' + kind + '"]').click()
      await pick(site)
      await click(/^Bố trí ·/)
      await btn(/Thu hồi \+/).waitFor()
    } else {
      await pick(site)
      await click(/^Nâng cấp ·/)
    }
    await p.locator('.df-start:enabled').waitFor()
  }
  return {
    context,
    p,
    btn,
    click,
    ready,
    shot,
    enter,
    phase,
    start,
    prepare,
    pick,
    op,
    canvas,
    cdp: await context.newCDPSession(p),
  }
}
