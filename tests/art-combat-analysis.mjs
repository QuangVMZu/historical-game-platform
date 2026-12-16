// Read-only second pass over recorded telemetry. Never infer a contact
// from the mere presence of a label, an HTTP request or a simulated tick.
import fs from 'node:fs'
import assert from 'node:assert/strict'
const source = process.argv[2]
assert.match(source, /^C08\/art-perf[0-9]+$/)
const dir = 'artifacts/qa/defense-v2_1/' + source + '/'
const out = process.env.QA_DIR
assert.ok(out)
const load = (name) => JSON.parse(fs.readFileSync(dir + name + '.json', 'utf8'))
const report = load('campaign-performance')
const { events } = load('performance/expected')
assert.equal(events.length, report.recorded.events)
const quantile = (list, q) =>
  list.slice().sort((a, b) => a - b)[Math.max(0, Math.ceil(q * list.length) - 1)]
const summarize = (list) => ({
  min: Math.min(...list),
  p50: quantile(list, 0.5),
  p95: quantile(list, 0.95),
  p99: quantile(list, 0.99),
  max: Math.max(...list),
})
const analysis = {
  date: new Date().toISOString(),
  source,
  build: report.build,
  art: report.assets,
  recording: report.recorded.digest,
  method:
    'Nearest-rank. Check recipient HP at observed tick after all simultaneous deltas. Real motion sums consecutive position changes for the same leading entity. Memory sampled periodically from Chromium.',
  cases: [],
}
function assess(id, start, until) {
  const raw = load('performance/' + id)
  const rows = raw.samples.filter((s) => s[2] >= start && s[2] < until + 1)
  const intervals = rows.slice(1).map((r, i) => r[0] - rows[i][0])
  const issues = [],
    late = [],
    tasks = []
  const first = rows[0],
    last = rows.at(-1)
  const span = (last[0] - first[0]) / 1000
  // Preserve the evaluation order used by the meter for exact median checks.
  const fps = ((last[1] - first[1]) * 1000) / (last[0] - first[0])
  let worst = { fps: Infinity }
  for (let i = 0, j = 0; i < rows.length && rows[i][0] + 1000 <= last[0]; i++) {
    while (j < rows.length && rows[j][0] < rows[i][0] + 1000) j++
    if (j - i < worst.fps)
      worst = { fps: j - i, tick: rows[i][2], callbacks: rows[j - 1][10] - rows[i][10], t: rows[i][0] }
  }
  for (const t of raw.tasks) {
    const j = rows.findIndex((r) => r[0] >= t.startTime)
    tasks.push({
      ...t,
      nearestTick: j >= 0 ? rows[j][2] : null,
      drawMs: j >= 0 ? rows[j][8] : null,
      lastGapMs: j > 0 ? intervals[j - 1] : null,
    })
  }
  const stalls = intervals
    .map((ms, i) => ({
      ms,
      from: rows[i][2],
      to: rows[i + 1][2],
      draw: rows[i + 1][8],
      callbacks: rows[i + 1][10] - rows[i][10],
      tasks: tasks.filter((t) => t.startTime < rows[i + 1][0] && t.startTime + t.duration >= rows[i][0])
        .length,
    }))
    .filter((x) => x.ms > 50)
  const due = events.filter((e) => e.resolveTick >= start && e.resolveTick <= until)
  for (const e of due) {
    const hit = raw.impacts[e.id]
    const obj = { key: e.id, tick: e.resolveTick, from: e.source, to: e.recipient }
    if (!hit) {
      issues.push({ ...obj, error: 'impact' })
      continue
    }
    const [at, outcome, before, after, pool, hp, error] = hit
    if (
      at < e.resolveTick ||
      e.outcome !== outcome ||
      e.before !== before ||
      e.after !== after ||
      e.pool !== pool
    )
      issues.push({ ...obj, error: 'inconsistent', hit })
    if (at - e.resolveTick >= 1) late.push({ ...obj, at })
    if (before !== after && !raw.labels[e.id]) issues.push({ ...obj, error: 'label' })
    if (outcome === 'HIT') {
      if (error === null || error > 4) issues.push({ ...obj, error: 'anchor', hit })
      const applicable = events.filter(
        (v) =>
          v.recipient === e.recipient &&
          v.pool === pool &&
          v.outcome === 'HIT' &&
          v.resolveTick >= e.resolveTick &&
          v.resolveTick <= Math.floor(at),
      )
      const value = applicable.at(-1).after
      if (hp !== value) issues.push({ ...obj, error: 'recipient hp', value, hit })
    }
    if (
      !e.group &&
      e.launchTick >= start &&
      e.launchTick < e.resolveTick &&
      e.pool !== 'armor' &&
      e.outcome !== 'EXPIRED' &&
      (raw.flights[e.id]?.[1] ?? 0) < 3
    )
      issues.push({ ...obj, error: 'travel' })
  }
  return {
    id,
    start,
    until,
    span,
    firstTick: first[2],
    lastTick: last[2],
    fps,
    draws: last[1] - first[1],
    callbacks: last[10] - first[10],
    raf: (last[10] - first[10]) / span,
    animated: last[9] - first[9],
    observed: rows.length,
    interval: summarize(intervals),
    draw: summarize(rows.map((r) => r[8])),
    worst,
    over50: stalls.length,
    over100: stalls.filter((s) => s.ms > 100).length,
    stalls,
    tasks,
    issues,
    late,
    expected: due.length,
    actual: due.filter((e) => raw.impacts[e.id]).length,
    peak: [3, 4, 5, 6, 7].map((idx) => Math.max(...rows.map((r) => r[idx]))),
    motion: raw.travel,
    stats: raw.stats,
    heap: summarize(rows.map((r) => r[11]).filter((x) => x != null)),
    severe: fps < 20 || worst.fps < 20 || intervals.some((i) => i > 250),
  }
}
analysis.live = assess('live', 0, report.recorded.end)
const repeat = process.argv[3] === '--repeat'
const redraw = process.argv[3] === '--redraw'
const layoutOnly = process.argv[3] === '--layout'
const fullBenchmark = process.argv[3] === '--full'
const expanded = report.layoutRevision === 'D'
if (fullBenchmark) {
  assert.equal(report.prepare?.count, 7)
  assert.equal(report.recorded.end, 480)
  assert.equal(report.concurrent.length, 0)
  for (const groups of [report.profiles, report.observer]) {
    assert.deepEqual(
      groups.map((g) => [g.w, g.h, g.cpu, g.dpr, g.quality]),
      [
        [1440, 900, 1, 1, 'medium'],
        [1912, 901, 1, 1, 'medium'],
        [390, 844, 3, 2, 'low'],
      ],
    )
    for (const g of groups) {
      assert.equal(g.samples[0].start, 0)
      assert.equal(g.samples[0].until, 480)
      assert.equal(g.samples[0].cache, 'cold')
    }
  }
}
if (redraw || layoutOnly) {
  assert.equal(report.prepare?.count, 7)
  assert.equal(report.profiles.length, layoutOnly ? 0 : 1)
  assert.equal(report.observer.length, layoutOnly ? 0 : 1)
  if (layoutOnly) {
    assert.ok(expanded)
    assert.equal(report.recorded.end, 480)
  } else {
    assert.equal(report.profiles[0].w, 390)
    assert.equal(report.observer[0].w, 390)
  }
  const results = report.portrait || []
  analysis.camera = {
    expected: layoutOnly ? 64 : 22,
    count: results.length,
    unique: new Set(results.map((r) => [r.width, r.height, r.tick].join('/'))).size,
    labels: results.reduce((n, r) => n + r.labels.length, 0),
    reset: results.filter((r) => r.touchZoomReset).length,
    vertical: results.filter((r) => r.direction === 'column').length,
    issues: results.filter(
      (r) => !r.ok || (expanded && !r.fit) || ((expanded || r.expected) && r.covered.length),
    ),
    outsideScope: results
      .filter((r) => !r.expected && r.covered.length)
      .map((r) => [r.width, r.height, r.tick, r.covered.length]),
  }
}
if (repeat) {
  assert.equal(report.prepare?.count, 7)
  assert.equal(report.observer.length, 3)
  assert.deepEqual(
    report.observer.map((g) => g.w),
    [390, 390, 1912],
  )
  assert.equal(report.profiles.length, 0)
}
for (const scope of ['concurrent', 'profiles', 'observer']) {
  for (const group of report[scope]) {
    const samples = group.samples.map((s) => ({
      ...assess(s.key, s.start, s.until),
      cache: s.cache,
      calls: s.calls,
      begin: s.begin,
      finish: s.finish,
    }))
    const summary = {
      scope,
      viewport: [group.w, group.h],
      cpu: group.cpu,
      dpr: group.dpr,
      quality: group.quality,
      samples,
      issues: samples.flatMap((s) => s.issues).length,
      severe: samples.filter((s) => s.severe).length,
      cold: summarize(samples.filter((s) => s.cache === 'cold').map((s) => s.fps)),
      warm: samples.some((s) => s.cache === 'warm')
        ? summarize(samples.filter((s) => s.cache === 'warm').map((s) => s.fps))
        : null,
      fps: summarize(samples.map((s) => s.fps)),
      expected: samples.reduce((t, s) => t + s.expected, 0),
      actual: samples.reduce((t, s) => t + s.actual, 0),
      minWindow: Math.min(...samples.map((s) => s.worst.fps)),
      maxGap: Math.max(...samples.map((s) => s.interval.max)),
      calls: samples.reduce((t, s) => t + s.calls, 0),
    }
    if (scope === 'profiles') {
      assert.equal(samples.length, 10)
      assert.equal(samples.filter((s) => s.cache === 'cold').length, 5)
      assert.equal(group.samples.filter((s) => s.full).length, 1)
      assert.equal(summary.fps.p50, group.median)
      summary.minimum = samples.slice().sort((a, b) => a.fps - b.fps)[0].id
      summary.highestDelay = samples.slice().sort((a, b) => b.interval.max - a.interval.max)[0].id
    }
    if (scope === 'observer') {
      if (repeat || redraw || fullBenchmark) {
        assert.equal(samples.length, 1)
        assert.equal(group.preflight.tick, 0)
        assert.equal(group.preflight.actors, 7)
        assert.ok(group.preflight.waitMs >= 3490)
        assert.equal(samples[0].start, 0)
        assert.equal(samples[0].until, 480)
        const first = events.find((e) => e.id.endsWith('-4-320'))
        const t = load('performance/' + samples[0].id)
        summary.first = {
          event: first,
          travel: t.flights[first.id],
          hit: t.impacts[first.id],
          label: t.labels[first.id],
        }
      }
      if (!repeat) {
        const baseline = analysis.cases.find((c) => c.scope === 'profiles' && c.viewport[0] === group.w)
        summary.observerDelta = samples[0].fps - baseline.samples[0].fps
      }
    }
    analysis.cases.push(summary)
    console.log(
      scope,
      group.w,
      summary.fps.p50.toFixed(2),
      summary.minWindow,
      summary.maxGap.toFixed(1),
      summary.expected,
      summary.actual,
      summary.issues,
      summary.severe,
    )
  }
}
analysis.status =
  report.status === 'PASS' &&
  analysis.cases.length === (repeat ? 3 : redraw ? 2 : layoutOnly ? 0 : fullBenchmark ? 6 : 9) &&
  (!(redraw || layoutOnly) ||
    (analysis.camera.count === analysis.camera.expected &&
      analysis.camera.unique === analysis.camera.expected &&
      analysis.camera.reset === (layoutOnly ? 4 : 2) &&
      analysis.camera.vertical === (layoutOnly ? 62 : expanded ? 20 : 16) &&
      !analysis.camera.issues.length)) &&
  !analysis.live.issues.length &&
  analysis.cases.every((g) => !g.issues && !g.calls)
    ? 'PASS'
    : 'FAIL'
fs.writeFileSync(out + '/measurements.json', JSON.stringify(analysis, null, 2))
console.log(
  'campaign',
  analysis.live.fps,
  analysis.live.issues.length,
  analysis.live.actual,
  analysis.live.severe,
)
if (analysis.status !== 'PASS') process.exitCode = 1
