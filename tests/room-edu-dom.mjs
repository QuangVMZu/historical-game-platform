// Passive teacher timing during an already running 45-client linked trial.
// Start near the end of chapter 2, before the host advances to chapter 3.
import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { staff, digest } from './room-edu-dashboard.mjs'

const trial = path.resolve(process.argv[2])
const run = JSON.parse(fs.readFileSync(path.join(trial, 'run.json'), 'utf8'))
const baseURL = process.env.ROOM_ORIGIN || 'http://127.0.0.1:4173'
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/)
assert.ok(run.linked && run.status === 'RUNNING' && run.suite === 'class-edu-45')
assert.ok(run.matches.length === 2 && run.matches[1].starts)
const output = path.join(process.env.QA_DIR ?? 'artifacts/qa/defense-v2_2/E06', 'dom-' + Date.now())
fs.mkdirSync(output, { recursive: true })
const log = {
  phase: 'E06',
  id: path.basename(output),
  source: path.basename(trial),
  command: ['node', 'tests/room-edu-dom.mjs', process.argv[2]],
  origin: baseURL,
  roomId: run.roomId,
  status: 'RUNNING',
  started: new Date().toISOString(),
  build: digest(fs.readFileSync('apps/web/dist/index.html')),
  observer: digest(fs.readFileSync(process.argv[1])),
  method:
    'Each participant starts from their own submission count at the end of chapter 2. Observe a rendered increment and check the displayed submitted = correct + wrong. Two animation frames before sampling. All 45 use the earliest send in each batch as a conservative upper bound because HTTP logs do not contain student identifiers.',
  errors: [],
  batches: [],
}
const write = () => fs.writeFileSync(path.join(output, 'run.json'), JSON.stringify(log, null, 2))
write()
const browser = await chromium.launch()
try {
  log.browser = browser.version()
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => log.errors.push(e.name))
  page.setDefaultTimeout(10000)
  await staff(page, 'host', '/classroom/' + run.roomId)
  await page.locator('[data-submitted]').nth(44).waitFor({ state: 'attached' })
  const values = await page.evaluate(() => {
    const baseline = {}
    const events = []
    const last = {}
    const value = (r, field) => {
      const cell = r.querySelector('[data-title="' + field + '"]')
      return cell?.getClientRects().length ? Number(cell.textContent) : -1
    }
    const scan = () => {
      const at = Date.now()
      for (const row of document.querySelectorAll('[data-submitted]')) {
        const i = row.dataset.monRow
        const submitted = value(row, 'Đã nộp')
        if (submitted < 0 || submitted !== Number(row.dataset.submitted)) continue
        if (!(i in last)) {
          last[i] = baseline[i] = submitted
        } else if (submitted > last[i]) {
          events.push({
            at,
            row: Number(i),
            revision: Number(row.dataset.revision),
            increment: submitted - baseline[i],
            submitted,
            correct: value(row, 'Đúng'),
            wrong: value(row, 'Sai'),
          })
          last[i] = submitted
        }
      }
    }
    const start = Date.now()
    scan()
    return new Promise((resolve) => {
      let scheduled = false
      const done = () => {
        observer.disconnect()
        clearTimeout(timer)
        resolve({ start, baseline, events })
      }
      const observer = new MutationObserver(() => {
        if (scheduled) return
        scheduled = true
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            scheduled = false
            scan()
            if (events.length >= 135) done()
          }),
        )
      })
      const timer = setTimeout(done, 105000)
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-submitted'],
      })
    })
  })
  log.observation = values
  write()
  const req = fs
    .readFileSync(path.join(trial, 'requests.ndjson'), 'utf8')
    .split('\n')
    .filter((s) => s.includes('"API-CLASS-ANSWER"'))
    .map((s) => JSON.parse(s))
    .filter((r) => Date.parse(r.at) > values.start && r.status === 200 && r.caseId === 'ANSWER')
    .sort((a, b) => a.at.localeCompare(b.at))
  assert.equal(Object.keys(values.baseline).length, 45)
  assert.equal(values.events.length, 135)
  assert.equal(req.length, 135)
  const bounds = []
  for (let step = 1; step <= 3; step++) {
    const block = req.slice((step - 1) * 45, step * 45)
    const batch = values.events.filter((x) => x.increment === step)
    const earliest = Date.parse(block[0].at)
    const latest = Date.parse(block.at(-1).at)
    assert.equal(new Set(batch.map((r) => r.row)).size, 45)
    assert.ok(
      batch.every(
        (e) => e.submitted === e.correct + e.wrong && e.at >= earliest && e.at - earliest < 25000,
      ),
    )
    const upper = batch.map((r) => r.at - earliest)
    bounds.push(...upper)
    log.batches.push({
      step,
      earliest,
      latest,
      firstRequest: block[0].requestId,
      lastRequest: block.at(-1).requestId,
      n: batch.length,
      maxMs: Math.max(...upper),
    })
  }
  bounds.sort((a, b) => a - b)
  log.metric = {
    n: bounds.length,
    p50UpperMs: bounds[Math.ceil(0.5 * bounds.length) - 1],
    p95UpperMs: bounds[Math.ceil(0.95 * bounds.length) - 1],
    maxUpperMs: bounds.at(-1),
    targetMs: 2000,
  }
  assert.equal(log.errors.length, 0)
  assert.ok(
    log.metric.p95UpperMs <= log.metric.targetMs,
    'Upper bound exceeds target. Inconclusive for actual per-user latency.',
  )
  log.status = 'PASS'
} catch (e) {
  process.exitCode = 1
  log.status = 'FAIL'
  log.failure = { name: e.name, line: e.stack?.split('\n').find((s) => s.includes('room-edu-dom.mjs:')) }
} finally {
  await browser.close()
  log.end = new Date().toISOString()
  log.exitCode = process.exitCode || 0
  write()
  console.log(log.id, log.status, log.metric, log.failure)
}
