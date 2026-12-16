// Index technical visual reviews separately from browser assertions.
// Supply an existing JSON log of actual notes keyed by run ID + PNG path.
// A path without a note cannot acquire REVIEWED or ACCEPTED status.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const [notesPath, output, publish, previous] = process.argv.slice(2)
const base = 'artifacts/qa/defense-v2_1/C07/'
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
const hash = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const notes = read(notesPath)
if (previous) assert.match(previous, /^api-visual-\d+$/)
const prior = previous ? read(base + previous + '/reviews.json') : []
const rows = []
const routes = {
  'tutorial-registered': '/defense/play/:id',
  'tutorial-guest': '/defense/play/:id',
  profile: '/profile',
  'v2-home': '/',
  home: '/legacy',
  report: '/host/report/:id',
  'report-narrow': '/host/report/:id',
  'custom-replay': '/play/:id',
  custom: '/play/:id',
  'custom-map': '/play/:id',
  'return-after-tutorial': '/play/:id',
  playback: '/play/:id',
  paused: '/tutorial',
  landscape: '/practice',
  membership: '/leaderboard',
  awards: '/achievements',
}
assert.match(output, /^api-visual-\d+$/)
for (const [file, review] of Object.entries(notes)) {
  const [id, ...rest] = file.split('/')
  assert.match(id, /^api-[a-z-]+-\d+-[a-f0-9]+$/)
  const local = rest.join('/')
  assert.ok(!local.includes('..') && local.endsWith('.png'))
  const folder = base + id + '/'
  const data = read(folder + 'run.json')
  assert.ok(data.status === 'PASS' && data.stable && data.reference)
  const cms = data.suite.startsWith('cms-')
  const entries = read(folder + 'evidence-index.json').files
  const sha256 = hash(base + file)
  assert.equal(entries.find((f) => f.path === local)?.sha256, sha256)
  const png = fs.readFileSync(base + file)
  assert.equal(png.toString('ascii', 1, 4), 'PNG')
  const pixelSize = png.readUInt32BE(16) + 'x' + png.readUInt32BE(20)
  const result = cms ? read(folder + 'result.json') : null
  const frame = cms
    ? result.captures.find((r) => (r.path ?? r.file) === local)
    : read(folder + 'metadata.json')[local]
  assert.ok(frame, file)
  const caseId = cms
    ? (frame.test ?? 'J07')
    : data.suite === 'browser' || data.suite === 'dev'
      ? 'J01'
      : 'J10'
  const script = frame.id ?? frame.scenario ?? result.id
  const viewport = frame.viewport ?? (frame.width ? frame : null)
  const device = frame.browserDeviceViewport
  const view = viewport ? viewport.width + 'x' + viewport.height : device.match(/\d+x\d+/)[0]
  const browser =
    frame.browser ??
    (cms ? 'Chromium ' + result.browser : device.match(/(?:[A-Za-z]+ [\d.]+|[\d.]+ Chromium)/)[0])
  const dpr = frame.dpr ?? Number(device?.match(/DPR (\d+)/)?.[1] ?? 1)
  const route =
    frame.route ??
    review.route ??
    (cms
      ? '/admin/defense'
      : data.suite === 'study'
        ? '/play/:id'
        : frame.testCaseId.startsWith('PLAY-07-')
          ? '/rooms/:id'
          : routes[script])
  assert.ok(route, file)
  const dev = ['dev', 'cms-review'].includes(data.suite)
  const accepted = review.verdict !== 'REVIEWED' && !file.endsWith('-landscape.png')
  const capture = frame.at ?? fs.statSync(base + file).mtime.toISOString()
  assert.ok(Date.parse(review.at) >= Date.parse(capture) && review.note.length > 12)
  rows.push({
    evidenceId: 'C07-IMG-' + String(prior.length + rows.length + 1).padStart(3, '0'),
    phase: 'C07',
    caseId,
    requirement: caseId === 'J01' || caseId === 'J10' ? 'T14' : 'T13',
    version: '2.1 candidate',
    fixture: frame.fixture ?? 'api21 synthetic',
    project: data.project,
    mode: dev ? 'dev' : 'preview',
    run: id,
    suite: data.suite,
    fingerprint: dev ? 'source set' : 'dist/index.html',
    build: dev ? data.reference.sum : data.build['apps/web/dist/index.html'],
    browser,
    viewport: view,
    dpr,
    pixelSize,
    graphics:
      data.suite === 'study' || script === 'profile' ? 'reduced motion' : 'default test settings',
    route,
    routeSource: frame.route ? 'browser' : 'test + router',
    scene: script,
    event: frame.testCaseId ?? frame.id ?? result.id,
    capturedAt: capture,
    timeSource: frame.at ? 'browser runner' : 'PNG mtime',
    decoded: 'DECODED',
    review: 'REVIEWED',
    state: accepted ? 'ACCEPTED' : 'REVIEWED',
    reviewer: 'Codex · kỹ thuật',
    reviewedAt: review.at,
    observation: review.note,
    path: base + file,
    sha256,
  })
}
assert.ok(rows.length)
const q = (v) => '"' + String(v).replaceAll('"', '""') + '"'
const csv =
  [Object.keys(rows[0]), ...rows.map(Object.values)].map((r) => r.map(q).join(',')).join('\n') + '\n'
const priorCsv = previous ? fs.readFileSync(base + previous + '/API_BROWSER_REVIEW.csv', 'utf8') : ''
assert.ok(
  !priorCsv ||
    (priorCsv.startsWith(csv.split('\n')[0]) && rows.every((r) => !priorCsv.includes(r.path))),
)
const combined = priorCsv ? priorCsv + csv.slice(csv.indexOf('\n') + 1) : csv
const root = base + output + '/'
fs.mkdirSync(root)
const write = (name, obj) => fs.writeFileSync(root + name, JSON.stringify(obj, null, 2) + '\n')
const result = {
  status: 'INDEXED',
  phase: 'C07',
  at: new Date(),
  reviewed: rows.length,
  prior: previous,
  priorCsvSha256: priorCsv ? hash(base + previous + '/API_BROWSER_REVIEW.csv') : undefined,
  command: 'node tools/defense-v2_1/api-visual.mjs ' + process.argv.slice(2).join(' '),
  accepted: rows.filter((r) => r.state === 'ACCEPTED').length,
  sourceHash: hash('tools/defense-v2_1/api-visual.mjs'),
}
write('review-notes.json', notes)
write(
  'reviews.json',
  rows.map((r) => ({
    path: r.path,
    sha256: r.sha256,
    reviewer: 'Codex/AI',
    review: 'REVIEWED',
    status: 'REVIEWED',
    state: r.state,
    test: r.caseId,
    browser: r.browser,
    viewport: r.viewport,
    route: r.route,
    dpr: r.dpr,
    fixture: r.fixture,
    build: r.build,
    comment: r.observation,
    seconds: [],
    at: r.reviewedAt,
  })),
)
write('run.json', result)
write('evidence-index.json', { files: rows.map(({ path, sha256 }) => ({ path, sha256 })) })
fs.writeFileSync(root + 'API_BROWSER_REVIEW.csv', combined)
fs.writeFileSync(
  root + 'SHA256SUMS.txt',
  fs
    .readdirSync(root)
    .map((n) => hash(root + n) + '  ' + n)
    .join('\n') + '\n',
)
if (publish === '--final') fs.writeFileSync('docs/defense-v2_1/qa/API_BROWSER_REVIEW.csv', combined)
console.log(output, result)
