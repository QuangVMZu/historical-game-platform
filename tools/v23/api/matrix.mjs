// Preserve V2.2 operation IDs for like-for-like comparisons. Count HTTP requests separately.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { get } from '../../../scripts/v23/config.mjs'
import { routes } from '../../../packages/contracts/src/index.ts'
const known = new Set(get('docs/defense-v2_2/qa/OPERATION_INVENTORY.json').list.map((r) => r.id))
const cmdId = (type) => 'API-SESSION-' + type.toLowerCase().replaceAll('_', '-')
const roomId = (type) =>
  'API-' +
  (['START', 'PAUSE', 'RESUME', 'END', 'ARCHIVE', 'CANCEL'].includes(type)
    ? 'LIFE-'
    : type === 'NEXT'
      ? 'TOUR-'
      : 'ROOM-') +
  type.toLowerCase()
const checkedDesk = new Set(),
  checkedSteps = new Set()
const deskMap = {
  users: 'ADMIN-users',
  role: 'ADMIN-roles',
  settings: 'ADMIN-settings',
  configure: 'ADMIN-configure',
  audit: 'ADMIN-audit',
  mine: 'RANK-achievements',
  upload: 'STORAGE-upload',
  image: 'STORAGE-read',
  remove: 'STORAGE-delete',
  media: 'STORAGE-metadata',
}
function desk(r) {
  const ids = ['API-ADMIN-desk']
  const op = r.op.split('/')[0]
  if (r.status === 200) checkedDesk.add(op)
  if (op === 'catalog') ids.push('API-CAT-' + r.variant)
  if (op === 'rooms') ids.push('API-REPORT-' + (r.scope === 'admin' ? 'system' : r.scope))
  if (op === 'report') {
    if (r.format === 'view') ids.push('API-REPORT-room')
    else ids.push('API-REPORT-export', 'API-REPORT-' + r.format)
  }
  if (deskMap[op]) ids.push('API-' + deskMap[op])
  if (r.family) {
    const action = {
      inspect: 'read',
      library: 'list',
      preview: 'preview',
      save: r.variant,
      step: r.step === 'submit' ? 'review' : r.step,
    }[op]
    if (action) ids.push('API-CMS-' + r.family + '-' + action)
    if (op === 'step' && r.status === 200) checkedSteps.add(r.step)
    if (op === 'save') ids.push('API-CMS-' + r.family + '-import')
    if (op === 'save' || op === 'preview')
      ids.push(
        'API-CMS-' +
          r.family +
          '-' +
          (op === 'save' ? 'import' : 'preview') +
          '-' +
          r.format.toLowerCase(),
      )
  }
  return ids
}
function v1(r) {
  const parent = r.operationId ?? r.operation
  if (parent === 'unknown') {
    assert.equal(r.status, 404)
    return ['PROBE-unknown']
  }
  const ids = [parent],
    c = r.caseId,
    cmd = r.intent
  if (parent === 'API-ROOM-control' && cmd && known.has(roomId(cmd))) ids.push(roomId(cmd))
  if (parent === 'API-SESSION-events') {
    if (cmd && known.has(cmdId(cmd))) ids.push(cmdId(cmd))
    if (cmd === 'checkpoint') {
      ids.push('API-SESSION-checkpoint')
      if (c === 'conference 1' || c === 'foreign conference') ids.push('API-QUIZ-issue')
    }
    if (cmd === 'next') ids.push('API-QUIZ-next')
    if (cmd === 'submit') {
      ids.push('API-QUIZ-answer')
      if (c.startsWith('grade ') || c === 'foreign quiz') ids.push('API-QUIZ-explanations')
      if ((r.session?.phase === 'WON' && c === 'rush-rush-answer') || c === 'rush-duplicate-finish')
        ids.push('API-SESSION-finish')
    }
    if (cmd === 'select') ids.push('API-QUIZ-selectCard')
  }
  const facet = {
    'team-report': 'TEAM-aggregate',
    'coop-report': 'TEAM-goal',
    'rush-results': 'RANK-results',
    'rush-standings': 'RANK-standings',
  }[c]
  if (facet) ids.push('API-' + facet)
  if (c.startsWith('tournament-')) {
    const link = {
      create: 'create',
      'create-role': 'create',
      list: 'list',
      'list-role': 'list',
      view: 'view',
      START: 'start',
      END: 'finalize',
    }[c.slice(11)]
    if (link && (link !== 'view' || parent === 'API-ROOM-view')) ids.push('API-TOUR-' + link)
  }
  return ids
}

function grid(row, req) {
  const op = row.operation ?? row.action
  const main = 'DEF-grid-' + op
  if (op === 'check') return [main + '-' + req.variant]
  const extra = []
  if (op === 'read' && req.demo) extra.push(main + '-demo')
  if (op === 'read' && !req.demo && row.input?.includes('id') && req.draft) extra.push(main + '-draft')
  if (op === 'list') extra.push(main + (req.fields.includes('after') ? '-next' : '-initial'))
  if (op === 'save') extra.push(main + (req.fields.includes('id') ? '-update' : '-create'))
  if (op === 'rollback') extra.push(main + (req.demo ? '-demo' : '-version'))
  return [main, ...extra]
}
function classify(name, r, req) {
  if (name === 'roles')
    return [
      'API-ADMIN-desk',
      ...r.ids,
      ...(r.ids.includes('DEF-grid-read') ? ['DEF-grid-read-demo'] : []),
    ]
  if (name === 'bank' && r.route.endsWith('/desk')) return ['API-ADMIN-desk', ...grid(r, req)]
  if (req.path === '/api/v1/rooms/defense') {
    const id = name === 'bank' ? 'DEF-room-' + r.operation : r.operationId
    return [
      'API-DEF-class',
      ...(known.has(id) ? [id] : []),
      ...(req.multi ? ['DEF-room-ANSWER-multi'] : []),
    ]
  }
  if (req.path === '/api/v1/defense')
    return [
      'API-DEF-solo',
      ...(r.op ? ['DEF-solo-' + r.op] : []),
      ...(req.multi ? ['DEF-solo-ANSWER-multi'] : []),
    ]
  if (name === 'desk' && r.op) return desk(r)
  return v1(r)
}
const lines = (p) =>
  fs.existsSync(p)
    ? fs
        .readFileSync(p, 'utf8')
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((s) => JSON.parse(s))
    : []
export const columns = [
  'requirementId',
  'operationId',
  'method',
  'path',
  'action',
  'actor',
  'fixture',
  'caseId',
  'channel',
  'expected',
  'actual',
  'postcondition',
  'status',
  'durationMs',
  'requestId',
  'buildId',
  'evidencePath',
]
export function csv(rows) {
  return (
    [columns, ...rows.map((r) => columns.map((k) => r[k]))]
      .map((values) => values.map((v) => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(','))
      .join('\r\n') + '\r\n'
  )
}
export function collect({ name, buildId, folder, fixture, run, success }) {
  const files = fs.readdirSync(fixture, { recursive: true }).map((f) => f.replaceAll('\\', '/'))
  const raw = lines(path.join(fixture, 'requests.ndjson'))
  const requests = new Map(raw.map((r) => [r.requestId, r]))
  assert.equal(raw.length, requests.size)
  const rows = [],
    observations = [],
    seen = new Set()
  const evidencePath = folder + '/observations.ndjson'
  const observe = (r, sdk = false) => {
    const requestId = r.requestId ?? r.correlationId
    assert.ok(requestId && !seen.has(requestId))
    seen.add(requestId)
    const req = requests.get(requestId)
    const actual = r.actual ?? r.status ?? r.observed
    const method = req?.method ?? r.method ?? r.action ?? r.operation ?? (sdk ? 'SDK' : undefined)
    const route = req?.path ?? r.path ?? r.resource ?? 'Firebase Auth'
    const ids = sdk
      ? [r.operationId ?? (r.op ? 'API-RT-' + r.op : 'SDK-' + (r.operation ?? r.action))]
      : classify(name, r, req)
    if (!sdk) {
      assert.ok(req && req.status === actual && req.valid)
      if (!ids.includes('PROBE-unknown')) {
        const endpoint = routes.find((s) => s.method === method && '/api/v1' + s.path === route)
        assert.ok(endpoint, 'Unmapped route')
        assert.ok(ids.includes(endpoint.id), 'Missing route alias')
      }
      for (const id of ids) assert.ok(known.has(id) || id === 'PROBE-unknown', 'Unknown operation ' + id)
    }
    const matches =
      r.expected === 'deny'
        ? /permission|unauthorized/i.test(actual)
        : [r.expected].flat().includes(actual)
    const expected = [r.expected].flat().join('|')
    const durationMs = r.ms ?? r.elapsed ?? r.elapsedMs
    assert.ok(Number.isFinite(durationMs))
    const observed = {
      requirementId: 'R08',
      method,
      path: route,
      action: req?.action ?? r.op ?? r.intent ?? r.operationId ?? r.action ?? r.operation ?? ids[0],
      actor: r.actor ?? r.who ?? r.role ?? 'none',
      fixture: name,
      caseId: run + '-' + String(observations.length + 1).padStart(4, '0'),
      channel: sdk ? 'SDK' : 'HTTP',
      expected,
      actual,
      postcondition:
        r.assertion ??
        r.dataAssertion ??
        (sdk
          ? 'SDK và quyền truy cập được kiểm tra trong kịch bản'
          : actual === 200
            ? 'Mã yêu cầu, no-store, phản hồi và kiểm tra trạng thái trong kịch bản'
            : 'Mã yêu cầu, no-store, mã HT tương ứng và không có dữ liệu'),
      status: !matches ? 'FAIL' : success ? 'PASS' : 'BLOCKED',
      durationMs,
      requestId,
      buildId,
      evidencePath,
    }
    observations.push({ ...observed, test: r.caseId ?? r.scenario ?? r.id, ids, at: req?.at })
    for (const operationId of new Set(ids)) rows.push({ ...observed, operationId })
  }
  for (const f of files) {
    if (!f.endsWith('.json') && !f.endsWith('.ndjson')) continue
    if (f === 'requests.ndjson' || f === 'sources.ndjson') continue
    const filename = path.join(fixture, f)
    if (f.endsWith('/requests.ndjson')) {
      for (const r of lines(filename)) observe(r)
      continue
    }
    const obj = get(filename)
    if (f === 'api/results/observations.json') for (const r of obj) observe(r, r.method === 'SDK')
    else if (f === 'roles.json') for (const r of obj.rows) observe(r)
    else if (f === 'http.json' || f === 'rank.json') for (const r of obj.requests ?? obj) observe(r)
    else if (f === 'test-results/rules/denials.json' || f.endsWith('/checks.json'))
      for (const r of obj) observe(r, true)
    else if (f === 'result.json' && name === 'content') for (const r of obj.cases) observe(r, true)
    else if (name === 'bank' && f.endsWith('/run.json')) for (const r of obj.records) observe(r)
    else if (obj.details && Array.isArray(obj.requests)) {
      for (const r of obj.requests) observe(r)
      for (const r of obj.details.observations ?? []) observe(r)
      for (const r of obj.details.sdk ?? []) observe(r, true)
    }
  }
  fs.writeFileSync(evidencePath, observations.map((x) => JSON.stringify(x)).join('\n') + '\n')
  fs.writeFileSync(folder + '/matrix.csv', csv(rows))
  const missing = raw.filter((r) => !seen.has(r.requestId)).length
  return {
    http: raw.length,
    observations: observations.length,
    labels: rows.length,
    missing,
    failed: rows.filter((r) => r.status === 'FAIL').length,
  }
}
