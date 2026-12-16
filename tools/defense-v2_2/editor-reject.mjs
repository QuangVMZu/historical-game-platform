// Exercise preview-only validation. No save, submit or other write operation.
import { chromium } from 'playwright'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const lab = '.local/defense-play22/'
if (readFileSync(lab + '.qa-lab', 'utf8') !== 'demo-ht-play22') throw Error('Unexpected preview')
const proof = 'artifacts/qa/defense-v2_2/E04/reject-' + Date.now() + '/'
mkdirSync(proof, { recursive: true })
const hash = (value) => createHash('sha256').update(value).digest('hex')
const viewport = { width: 1400, height: 900 }
const origin = 'http://127.0.0.1:8574'
const browser = await chromium.launch()
const run = {
  start: new Date(),
  viewport,
  origin,
  route: '/admin/defense',
  phase: 'E04',
  version: browser.version(),
  build: hash(readFileSync(lab + 'apps/web/dist/index.html')),
  requests: [],
  complete: false,
}
try {
  const p = await browser.newPage({ viewport, locale: 'vi-VN' })
  p.setDefaultTimeout(13000)
  p.on('response', (r) => {
    if (r.url().endsWith('/desk'))
      run.requests.push({
        action: r.request().postDataJSON().action,
        status: r.status(),
        id: r.headers()['x-request-id'],
      })
  })
  const who = JSON.parse(readFileSync(lab + '.local/accounts.json', 'utf8')).find(
    (a) => a.role === 'editor',
  )
  await p.goto(origin + '/staff')
  await p.locator('input[name=email]').fill(who.email)
  await p.locator('input[name=password]').fill(who.password)
  await p.locator('form button.cta').click()
  await p.locator('a[href="/admin/defense"]').click()
  await p.getByRole('button', { name: 'Danh sách câu hỏi', exact: true }).waitFor()
  await p.getByRole('button', { name: 'Tạo bản sao để sửa' }).click()
  await p
    .locator('input[type=file]')
    .setInputFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.from('[]') })
  await p
    .getByText('Dùng tệp An Bình gồm 1 đến 45 câu. Cần đủ 45 ô để gửi duyệt.')
    .scrollIntoViewIfNeeded()
  if (run.requests.some((r) => r.status !== 200 || !['check', 'list', 'read'].includes(r.action)))
    throw Error('Unexpected operation')
  run.file = 'invalid-empty.png'
  run.sha256 = hash(await p.screenshot({ path: proof + run.file }))
  run.complete = true
} finally {
  await browser.close()
  run.end = new Date()
  writeFileSync(proof + 'run.json', JSON.stringify(run, null, 2))
  console.log(proof, run.complete)
}
