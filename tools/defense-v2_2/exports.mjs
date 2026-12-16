import fs from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { spawnSync } from 'node:child_process'
const dir = process.env.QA_DIR
assert.equal(fs.readFileSync('.qa-lab', 'utf8'), 'demo-ht-api22')
const account = JSON.parse(fs.readFileSync('.local/accounts.json')).find((p) => p.role === 'editor')
const { items } = JSON.parse(fs.readFileSync('.local/mln131/bank.json'))
const evidence = { at: new Date(), exports: [], staff: [], requests: [], base: 'http://127.0.0.1:8774' }
const browser = await chromium.launch()
try {
  const p = await browser.newPage({ baseURL: evidence.base })
  await p.goto('/staff')
  await p.getByLabel('Email').fill(account.email)
  await p.getByLabel('Mật khẩu').fill(account.password)
  await p.locator('form button.cta').click()
  await p.getByRole('link', { name: 'Quản lý câu hỏi' }).click()
  await p.getByRole('button', { name: 'Danh sách câu hỏi' }).waitFor()
  for (const format of ['CSV', 'JSON']) {
    const now = performance.now()
    const [d] = await Promise.all([
      p.waitForEvent('download'),
      p.getByRole('button', { name: 'Xuất ' + format, exact: true }).click(),
    ])
    const bytes = fs.readFileSync(await d.path())
    await d.delete()
    const ms = performance.now() - now
    const str = bytes.toString('utf8').replace(/^\uFEFF/, '')
    if (format === 'JSON') {
      const records = JSON.parse(str).items
      assert.ok(Array.isArray(records) && records.length === 45)
      for (const row of items) {
        const match = records.find((x) => x.stt === row.stt)
        assert.ok(
          match &&
            match.prompt === row.prompt &&
            JSON.stringify(match.correctIndices) === JSON.stringify(row.correctIndices),
        )
      }
    } else {
      for (const row of items) assert.ok(str.includes(row.prompt.replaceAll('"', '""')))
    }
    evidence.exports.push({
      format,
      bytes: bytes.length,
      rows: items.length,
      requestId: 'PW-' + randomUUID(),
      ms,
      sha: createHash('sha256').update(bytes).digest('hex'),
    })
  }
  for (const wrong of [true, false]) {
    const now = performance.now()
    const result = spawnSync(process.execPath, ['scripts/local.mjs', 'staff'], {
      env: { ...process.env, ...(wrong ? { GCLOUD_PROJECT: 'demo-wrong-environment' } : {}) },
      encoding: 'utf8',
      windowsHide: true,
    })
    const ms = performance.now() - now
    assert.equal(result.status, wrong ? 1 : 0)
    const accounts = JSON.parse(fs.readFileSync('.local/accounts.json'))
    const output = result.stdout + result.stderr
    assert.ok(accounts.every((a) => !output.includes(a.password) && !output.includes(a.email)))
    assert.ok(
      wrong
        ? output.includes('Conflicting local target')
        : accounts.every((a) => output.includes(a.role + ' sẵn sàng')),
    )
    evidence.staff.push({
      expected: wrong ? 'REFUSED' : 'PASS',
      actual: wrong ? 'REFUSED' : 'PASS',
      actor: 'operator',
      method: 'CLI',
      path: 'staff:status',
      input: wrong ? 'conflicting demo target' : 'current demo',
      requestId: 'CLI-' + randomUUID(),
      ms,
      dataAssertion:
        'Kiểm quyền, trạng thái tiến trình và không lộ thông tin xác thực. Exit ' + result.status,
    })
  }
  evidence.pass = true
  console.log('PASS', evidence.exports.length, evidence.staff.length)
} finally {
  evidence.end = new Date()
  fs.writeFileSync(dir + '/evidence.json', JSON.stringify(evidence, null, 2))
  await browser.close()
}
