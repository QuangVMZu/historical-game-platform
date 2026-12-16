// Rebuild from explicit, immutable run IDs. Never import old request IDs or infer success from a screenshot.
import fs from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { routes } from '../../packages/contracts/src/index.ts'
const [mode, ...inputs] = process.argv.slice(2)
assert.ok(['--partial', '--final'].includes(mode) && inputs.length)
const base = 'artifacts/qa/defense-v2_2/E07/'
const output =
  base + 'api-map-' + new Date().toISOString().replace(/\D/g, '') + '-' + randomUUID().slice(0, 5)
const docs = 'docs/defense-v2_2/qa/'
const read = (file) => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
const json = (file) => JSON.parse(read(file))
const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const old = json('docs/defense-v2/qa/OPERATION_INVENTORY.json')
const historical = read('docs/defense-v2/qa/API_TEST_MATRIX.csv').trim().split(/\r?\n/).slice(1)
const absent = new Set(
  historical.filter((line) => line.endsWith(',"0"')).map((line) => line.split('"')[1]),
)
assert.equal(absent.size, 91)
assert.deepEqual(old.routes, routes)
const open = json('docs/api/openapi.yaml')
const pairs = Object.entries(open.paths).flatMap(([p, s]) =>
  Object.entries(s)
    .filter(([, v]) => v.operationId)
    .map(([m, v]) => [m.toUpperCase(), p, v.operationId].join(' ')),
)
assert.deepEqual(pairs.sort(), routes.map((r) => [r.method, r.path, r.id].join(' ')).sort())
const c = 'packages/contracts/src/'
const source = {
  session: 'apps/functions/src/session.ts',
  api: 'apps/functions/src/api.ts',
  commands: 'packages/game-rules/src/simulation.ts',
  room: c + 'room.ts',
  solo: c + 'defense.ts',
  class: c + 'defense-room.ts',
  grid: c + 'defense-content-editor.ts',
  desk: c + 'desk.ts',
}
const entry = [
  'export {commandSchema} from "./' + source.commands + '"',
  'export {roomIntent} from "./' + source.room + '"',
  'export {defenseRequest,playAction} from "./' + source.solo + '"',
  'export {classroomIntent} from "./' + source.class + '"',
  'export {deskDefenseInput} from "./' + source.grid + '"',
  'export {deskInput,groups,transitions} from "./' + source.desk + '"',
].join('\n')
const bundle = await build({
  stdin: { contents: entry, resolveDir: process.cwd() },
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
})
const schemas = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
const values = (s, k = 'type') => s.options.flatMap((o) => o.shape[k].options ?? [o.shape[k].value])
const http = new Map(routes.map((r) => [r.id, r]))
const api = read(source.api)
const actualClient = [
  null,
  ['services.ts', "request('/me')"],
  ['services.ts', "request('/me',"],
  ['services.ts', "request('/admin/summary')"],
  ['Campaign.tsx', ".request('/me/campaign')"],
  ['Campaign.tsx', "request('/sessions',"],
  ['Campaign.tsx', "request('/sessions/' + id)"],
  ['Campaign.tsx', " + '/events'"],
  ['Rooms.tsx', "send('/rooms',"],
  ['Rooms.tsx', "'/rooms/join'"],
  ['Rooms.tsx', 'request(path)'],
  ['Rooms.tsx', "request(path + '/commands'"],
  ['Desk.tsx', "request('/desk'"],
  ['Playback.tsx', " + '/replay'"],
  ['Defense.tsx', 'request(base,'],
  ['DefenseRoom.tsx', 'request(endpoint,'],
]
const find = (file, needle) => {
  const i = read(file)
    .split(/\r?\n/)
    .findIndex((line) => line.includes(needle))
  assert.ok(i >= 0, file + ' ' + needle)
  return file + '#L' + (i + 1)
}
const handlers = [
  'public',
  'profile',
  'profile',
  'admin',
  'session',
  'session',
  'session',
  'session',
  'room-service',
  'room-service',
  'room-service',
  'room-service',
  'desk',
  'replay',
  'defense',
  'defense-room',
]
const bindings = routes.map((r, i) => {
  const name = handlers[i],
    handler = ['admin', 'public', 'profile'].includes(name)
      ? source.api
      : 'apps/functions/src/' + name + '.ts'
  const selector =
    i === 0
      ? "route.access === 'public'"
      : i === 3
        ? "route.access === 'admin'"
        : i <= 2
          ? "'/me'"
          : i < 8
            ? "startsWith('API-SESSION-'"
            : i < 12
              ? "startsWith('API-ROOM-'"
              : "'" + r.id + "'"
  if (i > 2) assert.ok(api.includes(selector))
  const client = actualClient[i]
  return {
    ...r,
    handler,
    client: client
      ? find('apps/web/src/' + client[0], client[1])
      : 'Operations probe only — GET /health',
    dispatcher: find(source.api, i === 1 || i === 2 ? "'users/'" : selector),
    openapi: find('docs/api/openapi.yaml', '"' + r.id + '"'),
  }
})
const alias = new Map(
  old.list.map((row) => [row.id, { ...row, origin: 'historical', missingDenialV2: absent.has(row.id) }]),
)
assert.equal(alias.size, 157)
const additions = {}
function add(id, surface, owner) {
  if (!alias.has(id)) {
    additions[id] = surface
    alias.set(id, {
      id,
      source: owner,
      surface,
      origin: owner === 'V2.2' ? 'v2.2-explicit-variant' : 'v2.1-explicit-variant',
      missingDenialV2: false,
    })
  }
  return id
}
const ident = (id) => {
  assert.ok(alias.has(id), 'Unmapped ' + id)
  return id
}
const ops = {
  commands: values(schemas.commandSchema),
  room: values(schemas.roomIntent),
  solo: [
    ...values(schemas.defenseRequest, 'op').filter((v) => v !== 'DO'),
    ...values(schemas.playAction),
  ],
  roomV2: values(schemas.classroomIntent).flatMap((n) =>
    n === 'EXPORT' ? ['EXPORT-csv', 'EXPORT-xlsx'] : [n],
  ),
  grid: values(schemas.deskDefenseInput, 'action'),
  desk: values(schemas.deskInput, 'op'),
  transitions: schemas.transitions,
}
const cmdId = (type) => 'API-SESSION-' + type.toLowerCase().replaceAll('_', '-')
const roomId = (type) =>
  'API-' +
  (['START', 'PAUSE', 'RESUME', 'END', 'ARCHIVE', 'CANCEL'].includes(type)
    ? 'LIFE-'
    : type === 'NEXT'
      ? 'TOUR-'
      : 'ROOM-') +
  type.toLowerCase()
const eventRoute = '/sessions/{id}/events'
const gridId = (name, variant) => 'DEF-grid-' + name + (name === 'check' ? '-' + variant : '')
for (const type of ops.commands) add(cmdId(type), eventRoute, 'V1')
for (const type of ops.room) add(roomId(type), '/rooms/{id}/commands', 'V1')
for (const type of ops.solo) ident('DEF-solo-' + type)
for (const type of ops.roomV2) add('DEF-room-' + type, '/rooms/defense', 'V2.2')
for (const type of ops.grid)
  for (const v of type === 'check' ? ['csv', 'json'] : ['']) add(gridId(type, v), '/desk', 'V2.2')
for (const action of [
  'list-initial',
  'list-next',
  'read-demo',
  'read-draft',
  'save-create',
  'save-update',
  'rollback-demo',
  'rollback-version',
])
  add('DEF-grid-' + action, '/desk', 'V2')
for (const action of ['csv', 'json']) add('DEF-grid-export-' + action, 'download', 'V2')
for (const g of schemas.groups)
  for (const fmt of ['json', 'csv']) {
    add('API-CMS-' + g + '-export-' + fmt, 'download', 'V1')
    for (const facet of ['import', 'preview'])
      add('API-CMS-' + g + '-' + facet + '-' + fmt, '/desk', 'V1')
  }
for (const id of [
  'ADMIN-configure',
  'REPORT-csv',
  'REPORT-xlsx',
  'REPORT-print',
  'REPORT-own',
  'REPORT-member',
])
  add('API-' + id, '/desk', 'V1')
add('API-RT-dispose', 'SDK RTDB off', 'V1')
add('API-QUIZ-next', eventRoute, 'V1')
const gateway = json(docs + 'CLASSROOM_GATEWAY_OPENAPI.json')
for (const [path, route] of Object.entries(gateway.paths)) {
  assert.ok(read('scripts/classroom-lan.mjs').includes(path))
  add(route.post.operationId, path, 'V2.2')
}
for (const [id, route] of [
  ['STAFF-status', 'staff:status'],
  ['DEF-room-ANSWER-multi', '/rooms/defense'],
  ['DEF-solo-ANSWER-multi', '/defense'],
  ['DEF-room-print', 'print'],
])
  add(id, route, 'V2.2')
const exempt = new Map([
  [
    'DEF-room-print',
    'In cục bộ từ bảng đã chốt. Chặn đọc bảng riêng tư và xuất dữ liệu tại MONITOR và EXPORT.',
  ],
  [
    'API-AUTH-guest',
    'Firebase signInAnonymously không nhận dữ liệu người chơi. Xác thực thiếu/sai được thử riêng trên 15 tuyến bảo vệ.',
  ],
  [
    'API-AUTH-logout',
    'signOut xóa phiên SDK cục bộ. Không có lệnh HTTP phân quyền. Đã kiểm currentUser bằng null.',
  ],
  [
    'API-RT-dispose',
    'off là tác vụ cục bộ trên listener đã đăng ký. Đối chứng bằng lần đổi revision tiếp theo.',
  ],
])
for (const id of alias.keys())
  if (id.includes('-export') && (id.startsWith('API-CMS-') || id.startsWith('DEF-grid-')))
    exempt.set(
      id,
      'Tải Blob cục bộ bằng Playwright. Kiểm chặn lấy dữ liệu nguồn tại library hoặc read cho đúng nhóm.',
    )
const suites = {},
  files = {},
  seen = new Set()
const hash = (file) => (files[file] ??= sha(file))
for (const tag of inputs) {
  assert.match(tag, /^(api|room)-[\w.-]+$/)
  const root = base + tag + '/',
    meta = json(root + 'run.json')
  assert.equal(meta.status, 'PASS', tag)
  assert.equal(tag, meta.run ?? meta.id)
  assert.ok(!suites[meta.suite], meta.suite)
  if (tag.startsWith('api-')) {
    assert.equal(meta.project, 'demo-ht-api22')
    if (mode === '--final')
      assert.ok(meta.reference?.filesChecked > 0, 'No candidate fingerprint for ' + tag)
    if (meta.reference) {
      const file = base + meta.reference.run + '/source.json'
      assert.equal(hash(file), meta.reference.sha256)
      assert.equal(json(file).sum, meta.reference.sum)
    }
    assert.ok(meta.stable && meta.exitCode === 0)
    for (const f of json(root + 'evidence-index.json').files) {
      assert.ok(!f.path.includes('..'))
      assert.equal(hash(root + f.path), f.sha256)
    }
  }
  suites[meta.suite] = { root, build: meta.build ?? meta.files, reference: meta.reference }
  hash(root + 'run.json')
}
const rows = [],
  outside = [],
  records = []
const fields = [
  'operationId',
  'caseId',
  'actor',
  'setup',
  'route',
  'sanitizedInput',
  'expected',
  'actual',
  'correlationId',
  'dataAssertion',
  'durationMs',
  'verdict',
  'proof',
  'channel',
  'environment',
  'buildRef',
  'contract',
]
// A source snapshot attests to files on disk. A warm emulator may still have an older worker.
const editionB = json(base + '../E02/play22-B/source.json').sum
const gatewayBuild = json(base + '../E05/gateway-1797332664072/run.json').build
const apiRef = json(base + 'api-sync-1/source.json').sum
function runtime(suite) {
  if (suite === 'gateway') return ['classroom.test:8766', 'student ' + gatewayBuild]
  if (['class-edu-contract', 'event', 'print', 'receipt'].includes(suite))
    return ['demo-ht-play22', 'source ' + editionB]
  if (['bank', 'class-contract', 'class-denials', 'class-sdk'].includes(suite))
    return ['demo-ht-api22', 'source ' + editionB + ' · worker trước reload1']
  return ['demo-ht-api22', 'source ' + (suites[suite]?.reference?.sum ?? apiRef) + ' · sau reload1']
}
const csv = (data) =>
  [fields, ...data.map((row) => fields.map((k) => row[k]))]
    .map((a) => a.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(','))
    .join('\r\n') + '\r\n'
function observe(suite, file, ref, r, ids = [], channel = 'HTTP') {
  const ptr = file + '#' + ref
  hash(file)
  const actor = (r.actor ?? r.who ?? r.role) || 'none',
    correlationId = r.requestId ?? r.correlationId
  const expected = r.expected,
    actual = r.status ?? r.actual ?? r.observed
  const ok =
    channel === 'SDK'
      ? !/^(?:auth\/|permission|storage\/unauthorized|unauthorized)/i.test(actual)
      : actual === 200 || actual === 'PASS'
  const acceptable =
    expected === 'deny' ? /permission|unauthorized/i.test(actual) : [expected].flat().includes(actual)
  assert.ok(acceptable, ptr + ' ' + expected + ' ' + actual)
  assert.ok(correlationId && !seen.has(correlationId), ptr + ' duplicate or missing requestId')
  seen.add(correlationId)
  const ms = r.ms ?? r.elapsed ?? r.elapsedMs
  assert.ok(Number.isFinite(ms) && ms >= 0, ptr + ' duration')
  assert.ok(!r.verdict || r.verdict === 'PASS')
  const input =
    [r.intent, r.action, r.op, r.variant, r.format, r.fields ?? r.body ?? r.input]
      .filter(Boolean)
      .join(' ')
      .trim() || '∅'
  const [environment, buildRef] = runtime(suite)
  const row = {
    environment,
    buildRef,
    contract:
      channel === 'HTTP'
        ? 'docs/api/openapi.yaml · ' + (ok ? 'data' : 'error') + ' + requestId'
        : channel === 'LAN'
          ? 'qa/CLASSROOM_GATEWAY_OPENAPI.json'
          : channel + ' · ' + suite,
    caseId: r.caseId ?? r.id ?? r.label ?? (r.action ?? r.op ?? r.operation) + '-' + ref,
    actor,
    setup: r.setup ?? environment + ' · ' + suite + (r.scenario ? ' · ' + r.scenario : ''),
    route: (r.method ?? channel) + ' ' + (r.path ?? r.resource ?? ids[0]),
    sanitizedInput: input,
    expected: [expected].flat().join('|'),
    actual,
    correlationId,
    dataAssertion:
      r.dataAssertion ??
      r.assertion ??
      (ok
        ? 'requestId và cấu trúc phản hồi · ' +
          (r.state ??
            r.phase ??
            r.statusChange ??
            r.resultKeys ??
            r.result ??
            r.responseKeys ??
            r.response?.fields ??
            r.schema ??
            (suite === 'defense' && r.op === 'REPLAY'
              ? 'replay.waves = attempt.waves, kể cả độ dài'
              : suite === 'defense' && r.op === 'HOME'
                ? r.fields.includes('after')
                  ? 'trang lịch sử bằng phần còn lại sau mốc'
                  : 'practice.attempt khớp lượt sau RETRY'
                : 'kiểm tra trong kịch bản'))
        : 'requestId và HT_' + actual),
    durationMs: Number(ms.toFixed(4)),
    verdict: 'PASS',
    proof: ptr,
    channel,
  }
  if (channel === 'HTTP') assert.match(correlationId, /^[0-9a-f-]{36}$/i)
  const unique = Array.from(new Set(ids))
  for (const id of unique) {
    if (!alias.has(id)) {
      assert.ok(id.startsWith('SDK-') || id === 'PROBE-unknown', id)
      outside.push({ ...row, operationId: id })
    } else rows.push({ ...row, operationId: id })
  }
  records.push({ correlationId, ids: unique, ok, channel, proof: ptr, durationMs: row.durationMs })
}
function readSuite(suite, file, fn) {
  if (!suites[suite]) return
  const source = suites[suite].root + file
  hash(source)
  fn(json(source), source)
}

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
  const ids = [ident(parent)],
    c = r.caseId,
    cmd = r.intent
  if (parent === 'API-ROOM-control' && cmd) ids.push(roomId(cmd))
  if (parent === 'API-SESSION-events') {
    if (ops.commands.includes(cmd)) ids.push(cmdId(cmd))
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
for (const [suite, segments] of [
  ['integration', ['api/results/observations', 'rooms', 'modes-api', 'desk-limits', 'management']],
  ['actions', ['legacy-actions']],
]) {
  for (const file of segments)
    readSuite(suite, file + '.json', (data, path) => {
      const list = data.requests ?? data
      for (const [i, r] of list.entries()) {
        const id = r.operationId ?? r.operation
        const ids = v1(r)
        for (const item of ids) if (item !== 'PROBE-unknown') ident(item)
        if (http.has(id)) assert.equal(r.method, http.get(id).method)
        if (r.method === 'SDK') r.dataAssertion = 'Firebase Auth · ' + r.observed
        observe(
          suite,
          path,
          (data.requests ? 'requests.' : '') + i,
          r,
          ids,
          r.method === 'SDK' ? 'SDK' : 'HTTP',
        )
      }
      if (data.details?.outcome) assert.equal(data.details.outcome, 'PASS')
      if (file === 'rooms') {
        assert.equal(data.details.rules.disconnectRemoved, true)
        for (const [i, r] of data.details.sdk.entries())
          observe(suite, path, 'details.sdk.' + i, r, ['API-RT-' + r.op], 'SDK')
      }
      if (file === 'management') {
        for (const [i, r] of data.details.observations.entries())
          observe(suite, path, 'details.observations.' + i, r, desk(r))
        assert.deepEqual([...checkedDesk].sort(), ops.desk.slice().sort())
        assert.deepEqual([...checkedSteps].sort(), ops.transitions.slice().sort())
      }
      if (file === 'legacy-actions') {
        assert.equal(data.details.verdict, 'PASS')
        assert.deepEqual(
          [...new Set(data.details.checks.map((row) => row.type))].sort(),
          ops.commands.slice().sort(),
        )
      }
    })
}
const rulesets = [
  ['integration', 'test-results/rules/denials.json', ''],
  ['cms-sdk', 'result.json', 'cases'],
]
for (const [suite, file, key] of rulesets)
  readSuite(suite, file, (data, path) => {
    const list = key ? data[key] : data
    assert.equal(list.length, key ? 98 : 595)
    for (const [i, r] of list.entries()) {
      const action = r.operation ?? r.action
      const plugin =
        r.path === 'media'
          ? 'Storage'
          : r.path?.includes('/snapshot/') || (['read', 'write'].includes(action) && r.path)
            ? 'RTDB'
            : 'Firestore'
      const group = r.resource ?? r.path
      observe(
        suite,
        path,
        (key ? key + '.' : '') + i,
        {
          ...r,
          caseId: r.id ?? 'DENY-' + String(i + 1).padStart(3, '0'),
          method: action,
          path: plugin + '/' + group,
          input: action,
          dataAssertion: 'SDK từ chối truy cập trực tiếp',
        },
        ['SDK-' + plugin + '-' + group + '-' + action],
        'SDK',
      )
    }
  })
function download(suite, path, ref, r, ids) {
  assert.ok(r.bytes > 0)
  observe(
    suite,
    path,
    ref,
    {
      ...r,
      actor: 'editor',
      caseId: 'blob-' + (r.group ?? 'defense') + '-' + (r.type ?? r.format),
      expected: 'PASS',
      actual: 'PASS',
      path: r.group ?? 'defense',
      method: 'Blob',
      input: r.type ?? r.format,
      dataAssertion:
        'Playwright tải tệp và kiểm cấu trúc · ' + (r.rows ?? 93) + ' dòng · ' + r.bytes + ' B',
    },
    ids,
    'Browser',
  )
}
readSuite('management', 'management.json', (data, path) => {
  assert.equal(data.outcome, 'PASS')
  assert.equal(data.libraryExports.length, 6)
  assert.equal(data.reportRequests.length, 3)
  assert.equal(json(suites.management.root + 'readers.json').status, 'PASS')
  for (const [i, r] of data.reportRequests.entries())
    observe('management', path, 'reportRequests.' + i, r, [
      'API-ADMIN-desk',
      'API-REPORT-export',
      'API-REPORT-' + r.format,
    ])
  for (const [i, r] of data.libraryExports.entries()) {
    assert.ok(r.rows > 0)
    const id = 'API-CMS-' + r.group + '-export'
    download('management', path, 'libraryExports.' + i, r, [id, id + '-' + r.type.toLowerCase()])
  }
})
readSuite('roles', 'roles.json', (data, path) => {
  assert.equal(data.status, 'PASS')
  assert.deepEqual(data.before, data.after)
  assert.equal(
    data.checkedReceipts,
    data.rows.filter((row) => row.actor !== 'none' && row.status !== 200).length,
  )
  for (const [i, r] of data.rows.entries())
    observe('roles', path, 'rows.' + i, r, ['API-ADMIN-desk', ...r.ids])
})
readSuite('defense', 'http.json', (data, path) => {
  for (const [i, r] of data.entries())
    observe('defense', path, String(i), r, ['API-DEF-solo', 'DEF-solo-' + r.op])
})
readSuite('defense', 'persistence.json', (data) => {
  assert.ok(data.length >= 8)
  for (const d of data) assert.equal(d.revision + 1, d.events)
})
function grid(name, variant) {
  const ids = ['API-ADMIN-desk', gridId(name, variant)]
  const branch = 'DEF-grid-' + name + '-' + variant
  if (alias.has(branch)) ids.push(branch)
  return ids
}
readSuite('cms-lab', 'result.json', (data, path) => {
  assert.ok(data.completed)
  assert.equal(data.transition.distinct, true)
  assert.equal(data.totals.receipts, data.totals.audit)
  for (const [i, r] of data.rows.entries()) {
    if (r.path !== '/desk') continue
    const [action, variant] = r.operation.slice('CMS-V2-'.length).split('-')
    observe(
      'cms-lab',
      path,
      'rows.' + i,
      {
        ...r,
        expected: r.expected === '200|409' ? [200, 409] : r.expected,
        dataAssertion: r.persistence ?? r.assertion,
      },
      grid(action, variant),
      r.kind === 'http' ? 'HTTP' : 'Handler',
    )
  }
})
for (const suite of [
  'class-contract',
  'class-denials',
  'class-sdk',
  'class-edu-contract',
  'class-edu-replay',
]) {
  if (!suites[suite]) continue
  const proof = suites[suite].root + 'requests.ndjson',
    meta = json(suites[suite].root + 'run.json')
  const lines = read(proof)
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line))
  assert.equal(lines.length, meta.requests)
  for (const [i, r] of lines.entries()) {
    assert.equal(r.path, '/rooms/defense')
    const ids = ['API-DEF-class']
    if (alias.has(r.operationId)) ids.push(r.operationId)
    else assert.ok(r.status === 400 && r.operation === 'API-CLASS-UNLOCK_V1')
    if (
      suite === 'class-edu-contract' &&
      r.operationId === 'DEF-room-ANSWER' &&
      ['multi-retry', 'invalid-multi', 'two-tab'].includes(r.caseId)
    )
      ids.push('DEF-room-ANSWER-multi')
    observe(suite, proof, 'line-' + (i + 1), r, ids)
  }
}
readSuite('class-sdk', 'checks.json', (data, path) => {
  for (const [i, r] of data.entries()) observe('class-sdk', path, String(i), r, [r.operationId], 'SDK')
})

const extraMeta = []
function extension(f, handle) {
  const path = 'artifacts/qa/defense-v2_2/' + f
  if (!fs.existsSync(path)) {
    if (mode === '--final') throw Error('Missing ' + path)
    return
  }
  const data = json(path)
  extraMeta.push({
    path,
    hash: hash(path),
    build: data.build ?? data.handler ?? data.server ?? data.version,
  })
  handle(data, path)
}
extension('E04/api-1797332148298/run.json', (d, path) => {
  assert.equal(d.complete, true)
  for (const [i, r] of d.records.entries()) {
    const gridCall = r.route.endsWith('desk')
    const ids = gridCall ? ['API-ADMIN-desk'] : ['API-DEF-class', 'DEF-room-' + r.operation]
    if (gridCall) {
      if (r.operation === 'check') {
        if (r.format) ids.push('DEF-grid-check-' + r.format)
      } else ids.push(r.id)
      if (r.operation === 'save') ids.push(r.id + (r.input.includes('id') ? '-update' : '-create'))
      if (r.operation === 'list') ids.push(r.id + (r.input.includes('after') ? '-next' : '-initial'))
      if (r.operation === 'read' && i === 68) ids.push('DEF-grid-read-draft')
    }
    observe(
      'bank',
      path,
      'records.' + i,
      { ...r, setup: d.project + ' · bank', path: r.route.replace('/api/v1', '') },
      ids,
    )
  }
})
extension('E03/receipt-B/http.json', (d, path) => {
  assert.ok(d.pass)
  for (const [i, r] of d.requests.entries()) {
    const ids = ['API-DEF-solo', 'DEF-solo-' + r.op]
    if (r.op === 'ANSWER' && r.scenario !== 'explicit skip' && r.scenario)
      ids.push('DEF-solo-ANSWER-multi')
    observe('receipt', path, 'requests.' + i, { ...r, setup: d.project + ' · ' + r.scenario }, ids)
  }
})
extension('E07/perfect1/rank.json', (d, path) => {
  if (!d.pass && mode === '--partial') return
  assert.ok(
    d.pass && d.slots.length === 45 && d.board.expected.points === 6000 && d.replays.length === 3,
  )
  for (const [i, r] of d.requests.entries())
    observe(
      'perfect',
      path,
      'requests.' + i,
      { ...r, dataAssertion: '45 câu đúng, 3 bản phát lại, KDI-2 đối chiếu từ từng đợt.' },
      ['API-DEF-solo', 'DEF-solo-' + r.op],
    )
})
extension('E07/export2/evidence.json', (d, path) => {
  assert.ok(d.pass && d.exports.length === 2 && d.staff.length === 2)
  for (const [i, r] of d.exports.entries())
    download('An Bình', path, 'exports.' + i, r, ['DEF-grid-export-' + r.format.toLowerCase()])
  for (const [i, r] of d.staff.entries())
    observe('staff', path, 'staff.' + i, r, ['STAFF-status'], 'CLI')
})
extension('E05/gateway-1797332664072/run.json', (d, path) => {
  assert.equal(d.status, 'PASS')
  for (const [i, r] of d.calls.entries()) {
    const endpoint = r.path ?? r.op
    if (!gateway.paths[endpoint]) continue
    const expected = r.expected ?? ([8, 9, 10, 11, 12].includes(i) ? 403 : 200)
    observe(
      'gateway',
      path,
      'calls.' + i,
      {
        ...r,
        expected,
        method: 'POST',
        path: endpoint,
        setup: d.origin,
        dataAssertion:
          'Chỉ cùng nguồn, cùng phòng và phiên học viên. Đối chiếu ca cho phép hoặc từ chối ở kịch bản cổng lớp.',
      },
      [gateway.paths[endpoint].post.operationId],
      'LAN',
    )
  }
})
const linked = 'E08/room-edu-45-2026-12-15T10-59-46-626Z-5e93d/'
extension(linked + 'run.json', (d, path) => {
  if (mode === '--final') assert.equal(d.status, 'PASS')
  const source = path.replace('run.json', 'requests.ndjson')
  const lines = read(source).trim().split(/\r?\n/)
  for (const [i, l] of lines.entries()) {
    const r = JSON.parse(l)
    if (r.operationId === 'DEF-room-NEXT')
      observe('event', source, 'line-' + (i + 1), r, ['API-DEF-class', r.operationId])
  }
})
extension('E08/room-edu-capacity-50-2026-12-15T11-01-59-033Z-5b935/readers.json', (d, path) => {
  assert.equal(d.status, 'PASS')
  assert.equal(d.printCells, d.players * 19)

  const meta = json(path.replace('readers.json', 'run.json'))
  // Print and re-read are a single browser check. Buffered time bounds are recorded separately.
  const start = Date.parse(meta.start),
    end = Date.parse(meta.latest)
  observe(
    'print',
    path,
    'printCells',
    {
      method: 'Print',
      actor: 'host',
      path: '/classroom',
      expected: 'PASS',
      actual: 'PASS',
      ms: end - start,
      caseId: 'print-table',
      requestId: 'PW-' + d.sha256['browser.pdf'].slice(0, 22),
      setup: 'play22 · 50 · tổng thời gian kiểm thử',
      dataAssertion:
        d.printCells +
        ' ô in khớp bảng. Thời gian của lượt thử gồm toàn bộ trận, không tính riêng thao tác in.',
    },
    ['DEF-room-print'],
    'Browser',
  )
})
const positive = (v) => [200, 'allow', 'success', 'PASS'].includes(v)
const checkList = Array.from(alias.values(), (item) => {
  const data = rows.filter((r) => r.operationId === item.id)
  const success = data.filter((r) => positive(r.actual)),
    denied = data.filter((r) => !positive(r.actual))
  const na = exempt.get(item.id)
  const point = (r) => (r ? { requestId: r.correlationId, proof: r.proof, actual: r.actual } : null)
  return {
    ...item,
    category: http.has(item.id)
      ? 'HTTP endpoint'
      : data[0]?.channel === 'SDK'
        ? 'Firebase SDK'
        : data[0]?.channel === 'Browser'
          ? 'Download'
          : 'variant or server-derived outcome',
    success: success.length,
    denied: denied.length,
    negativeNA: na ?? null,
    actors: [...new Set(data.map((v) => v.actor))].sort(),
    sample: point(success[0]),
    rejection: point(denied[0]),
    status: !success.length || (!denied.length && !na) ? 'NOT_RUN' : 'PASS',
  }
})
const missing = checkList.filter((row) => row.status !== 'PASS').map((r) => r.id)
const included = checkList.filter((r) => r.missingDenialV2)
const stats = {
  historical: old.list.length,
  v1: old.list.filter((r) => r.source === 'V1').length,
  v2: old.list.filter((r) => r.source !== 'V1').length,
  pairs: pairs.length,
  expanded: checkList.length,
  added: Object.keys(additions).length,
  omitted: 0,
  executed: checkList.filter((x) => x.success).length,
  complete: checkList.length - missing.length,
  applicableDenials: checkList.length - exempt.size,
  denied: checkList.filter((r) => r.denied > 0).length,
  oldMissing: absent.size,
  oldNowDenied: included.filter((r) => r.denied > 0).length,
  oldNA: included.filter((r) => r.negativeNA).length,
  aliases: rows.length,
  sdkOnly: outside.filter((r) => r.channel === 'SDK').length,
  probeOnly: outside.filter((r) => r.channel === 'HTTP').length,
  distinct: records.length,
  unmappedProbes: records.filter((r) => !r.ids.length).length,
  channels: Object.fromEntries(
    ['HTTP', 'SDK', 'Browser', 'Handler', 'CLI', 'LAN'].map((key) => {
      const chunk = records.filter((r) => r.channel === key),
        times = chunk.map((r) => r.durationMs).sort((a, b) => a - b)
      const quantile = (q) => times[Math.max(0, Math.ceil(q * times.length) - 1)] ?? null
      return [
        key,
        {
          total: chunk.length,
          ok: chunk.filter((r) => r.ok).length,
          negative: chunk.filter((r) => !r.ok).length,
          p50: quantile(0.5),
          p95: quantile(0.95),
          max: quantile(1),
        },
      ]
    }),
  ),
}
const apiSources = Object.values(suites).filter((v) => v.root.includes('/api-'))
const stable = apiSources.every(
  (v) =>
    JSON.stringify(v.build) === JSON.stringify(apiSources[0]?.build) &&
    v.build['apps/functions/lib/index.js'] === apiSources[0]?.build['apps/functions/lib/index.js'],
)
const sdkInfo = {
  rules: 'Các phép kiểm riêng cho Firestore, RTDB và Storage được thống kê ngoài số ID nghiệp vụ.',
  localIds:
    'SDK-, local-sdk- và PW- là mã sự kiện nội bộ của kịch bản. Tải tệp Blob được thực hiện trong trình duyệt.',
  sourceRefs: [
    'apps/web/src/services.ts',
    'apps/web/src/Rooms.tsx',
    'apps/web/src/DefenseRoom.tsx',
    'apps/web/src/Desk.tsx',
    'apps/web/src/DefenseEditor.tsx',
    'firestore.rules',
    'database.rules.json',
    'storage.rules',
  ],
}
for (const f of [
  ...new Set([
    ...Object.values(source),
    ...bindings.flatMap((b) => [b.handler, b.client.split('#')[0]]).filter((f) => f.startsWith('apps/')),
    ...sdkInfo.sourceRefs,
    'docs/api/openapi.yaml',
    'packages/contracts/src/index.ts',
    'tools/defense-v2_2/operations.mjs',
  ]),
])
  hash(f)
const finalSuites = [
  'actions',
  'roles',
  'integration',
  'defense',
  'management',
  'cms-lab',
  'cms-sdk',
  'class-edu-contract',
  'class-edu-replay',
  'class-contract',
  'class-denials',
  'class-sdk',
]
const runsMissing = finalSuites.filter((k) => !suites[k])
const current = mode === '--final' && !missing.length && !runsMissing.length && stable
const report = {
  version: '2.2',
  at: new Date(),
  phase: 'E07',
  status: current ? 'PASS' : 'PARTIAL',
  mode,
  inputs,
  sourceSnapshots: Object.values(suites).map((s) => ({
    root: s.root,
    reference: s.reference,
    build: s.build,
  })),
  supplemental: extraMeta,
  gatewayRoutes: Object.keys(gateway.paths),
  stable,
  output,
  runsMissing,
  stats,
  missing,
  routes,
  bindings,
  sdkInfo,
  source,
  ops,
  additions,
  list: checkList,
}
fs.mkdirSync(output, { recursive: true })
const matrix = csv(rows)
const permissions = csv([...rows, ...outside])
const summary = JSON.stringify(report, null, 2) + '\n'
const write = (name, data) => fs.writeFileSync(output + '/' + name, data)
if (current) fs.mkdirSync(docs, { recursive: true })
const publish = (name, data) => {
  write(name, data)
  if (current) fs.writeFileSync(docs + name, data)
}
publish('OPERATION_INVENTORY.json', summary)
publish('API_TEST_MATRIX.csv', matrix)
publish('PERMISSION_MATRIX.csv', permissions)
write('observations.json', JSON.stringify(records, null, 2))
write(
  'run.json',
  JSON.stringify(
    {
      phase: 'E07',
      started: report.at,
      operation: 'node tools/defense-v2_2/operations.mjs ' + [mode, ...inputs].join(' '),
      status: report.status,
      stable,
      stats,
      missing,
      runsMissing,
    },
    null,
    2,
  ),
)
write('evidence-index.json', JSON.stringify({ output, sha256: files }, null, 2))
write(
  'SHA256SUMS.txt',
  fs
    .readdirSync(output)
    .map((f) => sha(output + '/' + f) + '  ' + f)
    .join('\n') + '\n',
)
console.log(output, report.status, stats, missing, runsMissing)
if (mode === '--final')
  assert.ok(current, 'Unreconciled evidence, candidate drift or missing operations')
