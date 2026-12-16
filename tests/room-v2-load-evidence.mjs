import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
const phase = 'artifacts/qa/defense-v2_1/C08'
const hashes = {}
const read = (name) => {
  const bytes = fs.readFileSync(path.join(phase, name))
  hashes[name] = createHash('sha256').update(bytes).digest('hex')
  return bytes.toString()
}
function metrics(values) {
  const sorted = values.slice().sort((a, b) => a - b)
  const n = sorted.length
  assert.ok(sorted.every((x) => Number.isFinite(x) && x >= 0))
  const at = (q) => (n ? sorted[Math.ceil(q * n) - 1] : null)
  return { n, p50: at(0.5), p95: at(0.95), max: at(1) }
}
const trials = []
for (const name of fs.readdirSync(phase).filter((n) => /^room-load-(10|25|50)-/.test(n))) {
  const meta = JSON.parse(read(name + '/run.json'))
  assert.equal(meta.run, name)
  assert.ok(['PASS', 'FAIL'].includes(meta.status), 'Wait for ' + name)
  const records = read(name + '/requests.ndjson')
    .trim()
    .split(/\r?\n/)
    .map((x) => JSON.parse(x))
  assert.equal(meta.requests, records.length)
  if (meta.interrupted) {
    assert.equal(meta.status, 'FAIL')
    assert.equal(JSON.parse(read(name + '/checkpoint.json')).status, 'RUNNING')
    trials.push({
      name,
      start: meta.start,
      preview: meta.base,
      players: meta.players,
      status: meta.status,
      interrupted: true,
      seconds: null,
      rate: null,
      http: metrics(records.map((x) => x.elapsed)),
      missing: null,
      projection: metrics([]),
      restore: metrics([]),
      offline: metrics([]),
      connected: metrics([]),
      lateSettlementViews: null,
      verified: null,
      accepted: false,
      timeouts: records.filter((x) => !x.status).length,
      unexpected5xx: records.filter((x) => x.status >= 500).length,
      unexpected: records.filter((x) => ![x.expected].flat().includes(x.status)).length,
      rejections: records.filter((x) => x.status >= 400 && [x.expected].flat().includes(x.status))
        .length,
    })
    continue
  }
  const changed = JSON.parse(read(name + '/propagation.json'))
  assert.deepEqual(metrics(records.map((x) => x.elapsed)), meta.http)
  assert.deepEqual(metrics(changed.map((x) => x.ms).filter((x) => x !== null)), meta.projection)
  assert.equal(new Set(changed.map((x) => x.key)).size, changed.length)
  assert.equal(meta.missing, changed.filter((x) => x.ms === null).length)
  assert.equal(meta.timeouts, records.filter((x) => !x.status).length)
  assert.equal(meta.unexpected5xx, records.filter((x) => x.status >= 500).length)
  assert.equal(meta.unexpected, records.filter((x) => ![x.expected].flat().includes(x.status)).length)
  assert.equal(
    meta.rejections,
    records.filter((x) => x.status >= 400 && [x.expected].flat().includes(x.status)).length,
  )
  const offline = metrics((meta.offline || []).map((x) => x.disconnected))
  const connected = metrics((meta.offline || []).map((x) => x.SDKReconnected))
  const restoreHTTP = metrics(records.filter((x) => x.caseId === 'restore').map((x) => x.elapsed))
  const n = meta.players
  const done = Boolean(meta.verified)
  const complete = done && offline.n === 5
  const all =
    meta.http.p95 <= 500 &&
    meta.projection.p95 <= 2000 &&
    meta.restore.p95 <= 5000 &&
    meta.projection.n > 0 &&
    meta.restore.n > 0 &&
    meta.missing === 0 &&
    meta.timeouts === 0 &&
    meta.unexpected === 0 &&
    meta.unexpected5xx === 0
  if (done) {
    assert.equal(meta.verified.members, n)
    assert.equal(meta.verified.winners, n - 2)
    assert.equal(meta.verified.lost, 1)
    assert.equal(meta.verified.abandoned, 1)
    assert.equal(meta.verified.successfulPlayerSlots, 15 * (n - 2))
    assert.equal(meta.verified.report, n)
    assert.equal(meta.rejections, 1)
    assert.equal(meta.restore.n, 5 * (n - 2))
    assert.equal(restoreHTTP.n, meta.restore.n)
    assert.equal(
      changed.length,
      records.filter(
        (r) =>
          ['API-CLASS-BUY', 'API-CLASS-ANSWER', 'API-CLASS-ABANDON'].includes(r.operation) &&
          r.status === 200,
      ).length,
    )
    assert.equal(records.filter((x) => x.operation === 'API-CLASS-BUY').length, 10 * (n - 2))
    assert.equal(records.filter((x) => x.caseId === 'late' && x.status === 409).length, 1)
    assert.equal(records.filter((x) => x.caseId === 'ARCHIVE' && x.status === 200).length, 1)
    assert.equal(new Set(records.map((x) => x.requestId)).size, records.length)
    assert.ok(meta.seconds >= 795)
    assert.equal(meta.matchClock, 795000)
    assert.equal(meta.versions.rules, '2.1')
    assert.equal(meta.boundary.index, 34)
    assert.equal(meta.terminal.received, n)
    assert.equal(meta.terminal.updates.length, n)
    assert.ok(
      meta.metrics.length === 5 &&
        meta.metrics.every((w) => w.samples.length === n - 2 && w.samples.every((s) => s.received > 0)),
    )
    assert.equal(read(name + '/class.csv').split('\r\n').length, n + 3)
    assert.equal(JSON.parse(read(name + '/batches.json')).length, meta.concurrency.queuedBatches)
    assert.equal(meta.status, all ? 'PASS' : 'FAIL')
  }
  if (meta.status === 'PASS') assert.ok(done && all)
  trials.push({
    name,
    start: meta.start,
    preview: meta.base,
    players: n,
    status: meta.status,
    seconds: meta.seconds,
    terminal: meta.terminal?.received ?? null,
    concurrency: meta.concurrency,
    combatPause: meta.combatPause,
    versions: meta.versions,
    http: meta.http,
    rate: meta.rate,
    projection: meta.projection,
    restore: meta.restore,
    restoreHTTP,
    offline,
    connected,
    missing: meta.missing,
    rejections: meta.rejections,
    timeouts: meta.timeouts,
    unexpected: meta.unexpected,
    unexpected5xx: meta.unexpected5xx,
    verified: meta.verified ?? null,
    lateSettlementViews: meta.lateSettlementViews?.length ?? null,
    accepted: complete && all,
  })
}
trials.sort((a, b) => a.start.localeCompare(b.start))
const scenarios = [10, 25, 50].map((players) => {
  const runs = trials.filter((x) => x.players === players)
  const measured = runs.filter((x) => x.verified && x.offline.n === 5)
  const last = measured.at(-1)
  const retest = measured.length >= 1 && last?.accepted && runs.at(-1) === last
  return {
    players,
    attempts: runs.length,
    measured: measured.length,
    passed: measured.filter((x) => x.accepted).length,
    last: last?.name,
    status: retest ? 'PASS' : 'FAIL',
  }
})
const run = 'room-verification-' + new Date().toISOString().replace(/[:.]/g, '-')
const summary = {
  run,
  start: new Date().toISOString(),
  status: scenarios.every((s) => s.status === 'PASS') ? 'PASS' : 'FAIL',
  scenarios,
  hashes,
}
const dir = path.join(phase, run)
fs.mkdirSync(dir)
fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(summary, null, 2))
fs.writeFileSync(path.join(dir, 'measurements.json'), JSON.stringify(trials, null, 2))
console.log(run, summary.status, scenarios)
if (summary.status !== 'PASS') process.exitCode = 1
