import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const dir = process.env.QA_DIR || '.local/depot'
const browser = await chromium.launch()
const p = await browser.newPage({ viewport: { width: 1440, height: 960 } })
const meta = {
  run: process.env.RUN,
  requirements: ['ART-001', 'ART-002', 'ART-004', 'ART-005', 'ART-007', 'ART-013'],
}
const rows = [],
  errors = []
p.on('pageerror', (e) => errors.push(e.message))
const press = (name) => p.getByRole('button', { name, exact: typeof name === 'string' }).press('Enter')
async function shot(scene) {
  const name = 'screenshots/desktop/' + scene + '.png'
  await p.screenshot({ path: dir + '/' + name, fullPage: true })
  meta[name] = {
    scenario: scene,
    testCaseId: 'ART-WEAR',
    browserDeviceViewport: 'Chromium ' + browser.version() + ' 1440x960',
  }
  rows.push({
    scene,
    status: await p.locator('.deployed').innerText(),
    hp: await p.locator('[data-metric="Độ bền"]').innerText(),
  })
}
try {
  for (const role of ['Bảo vệ', 'Khôi phục']) {
    await p.goto('http://127.0.0.1:4173/practice')
    await p.waitForFunction(
      () =>
        document.querySelector('canvas')?.getContext('2d').getImageData(128, 360, 1, 1).data[0] > 150,
    )
    await press(/Ô 2 /)
    await press('Phóng to')
    await press('Phóng to')
    await press(new RegExp(role + ' · '))
    const id = role === 'Bảo vệ' ? 'guard' : 'restore'
    await shot(id + '-1')
    await press('Nâng cấp · 25')
    await shot(id + '-2')
    await press('Bắt đầu chặng 1')
    await p.getByText(/Bền 56\/60/).waitFor()
    await shot(id + '-active')
    await p.getByRole('button', { name: 'Bắt đầu chặng 2' }).waitFor()
    await press('Nâng cấp · 40')
    await shot(id + '-3')
    if (id === 'guard') continue
    for (let i = 2; i <= 4; i++) await press('Bắt đầu chặng ' + i)
    await p.getByText(/Bền 0\/60/).waitFor()
    await shot('disabled')
    assert.ok(await p.getByRole('button', { name: 'Đã đạt cấp tối đa' }).isDisabled())
    await press('Sửa trạm · 12')
    await p.getByText(/Bền 60\/60/).waitFor()
    await shot('restore-repaired')
    await p.getByRole('button', { name: 'Bắt đầu chặng 5' }).waitFor()
    await p.getByText(/Bền 56\/60/).waitFor()
    await shot('active-again')
  }
  assert.deepEqual(errors, [])
  console.log('PASS', rows.length, 'views, reactivated', rows.at(-1))
} finally {
  fs.writeFileSync(dir + '/metadata.json', JSON.stringify(meta, null, 2))
  fs.writeFileSync(dir + '/lifetime.json', JSON.stringify({ rows, errors }, null, 2))
  await browser.close()
}
