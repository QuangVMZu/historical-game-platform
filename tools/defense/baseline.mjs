import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const b = await chromium.launch(),
  d = process.env.QA_DIR,
  baseURL = 'http://127.0.0.1:6174',
  report = { version: b.version(), screens: [], access: [], errors: [] }
const docs = JSON.parse(fs.readFileSync('.local/accounts.json'))
try {
  for (const [width, height] of [
    [1901, 908],
    [1366, 768],
    [390, 844],
  ]) {
    const p = await b.newPage({ baseURL, viewport: { width, height } })
    p.on('pageerror', (e) => report.errors.push(e.message))
    await p.goto('/tutorial')
    await p.waitForFunction(
      () =>
        document.querySelector('canvas')?.getContext('2d')?.getImageData(128, 360, 1, 1).data[0] > 150,
    )
    const box = async (sel) => p.locator(sel).first().boundingBox()
    const rec = {
      width,
      height,
      time: new Date(),
      shell: await box('main.game'),
      map: await box('canvas'),
      start: await p.getByRole('button', { name: 'Bắt đầu chặng 1' }).boundingBox(),
    }
    await p.screenshot({ path: d + '/screenshots/v1-' + width + '.png' })
    await p.getByRole('button', { name: /Hậu cần · 30/ }).click()
    await p.getByRole('button', { name: 'Bắt đầu chặng 1' }).click()
    rec.frame = await p.evaluate(async () => {
      let prev = performance.now(),
        dt = []
      for (let i = 0; i < 90; i++) {
        await new Promise(requestAnimationFrame)
        const t = performance.now()
        dt.push(t - prev)
        prev = t
      }
      return {
        n: dt.length,
        mean: dt.reduce((a, b) => a + b) / dt.length,
        p95: dt.sort((a, b) => a - b)[85],
      }
    })
    await p.screenshot({ path: d + '/screenshots/active-' + width + '.png' })
    report.screens.push(rec)
    console.log(width, rec.map, rec.frame)
    await p.close()
  }
  for (let [role, target] of [
    ['host', '/host'],
    ['admin', '/admin'],
    ['editor', '/admin/questions'],
    ['reviewer', '/admin/questions'],
    ['spectator', '/rooms'],
    ['player', '/campaigns'],
  ]) {
    let p = await b.newPage({ baseURL })
    p.on('pageerror', (e) => report.errors.push(e.message))
    p.setDefaultTimeout(8000)
    let a = docs.find((s) => s.role === role)
    await p.goto((a ? '/login' : '/guest') + '?next=' + encodeURIComponent(target))
    if (a) {
      await p.getByLabel('Email').fill(a.email)
      await p.getByLabel('Mật khẩu').fill(a.password)
    }
    await p.locator('form button').first().click()
    await p.waitForURL('**' + target)
    await p.getByRole('heading').first().waitFor()
    report.access.push({ role, target, heading: await p.getByRole('heading').first().innerText() })
    console.log(role, target)
    if (!a) {
      await p.getByLabel('Thời lượng').selectOption('short')
      await p.getByRole('button', { name: 'Vào chương' }).click()
      await p.locator('canvas').waitFor()
      const result = p.waitForResponse((r) => r.url().endsWith('/events'))
      await p.getByRole('button', { name: /Hậu cần · 30/ }).click()
      const res = await result
      assert.equal(res.status(), 200)
      const { data, requestId } = await res.json()
      report.trace = {
        path: '/sessions/{id}/events',
        status: res.status(),
        requestId,
        revision: data.revision,
        balance: data.state.supplies,
      }
      await p.reload()
      await p.locator('canvas').waitFor()
      assert.equal(Number(await p.locator('[data-metric="Hậu cần"]').innerText()), 90)
      report.trace.restore = true
    }
    await p.close()
  }
  assert.deepEqual(report.errors, [])
} finally {
  fs.writeFileSync(d + '/baseline.json', JSON.stringify(report, null, 2))
  await b.close()
}
