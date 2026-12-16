// Match successful real requests to contract routes and their logical operations.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { routes } from '../../packages/contracts/src/index.ts'
const [dir, reg = 'final', management = 'manage', capacity = 'load'] = process.argv.slice(2)
const read = (file) => JSON.parse(fs.readFileSync(dir + '/' + file))
const matrix = fs.readFileSync('docs/qa/API_TEST_MATRIX.csv', 'utf8').trim().split(/\r?\n/).slice(1)
const ids = matrix.map((line) => line.split(',')[0])
for (const route of routes) if (route.id.startsWith('API-DEF-')) ids.push(route.id)
assert.equal(ids.length, new Set(ids).size)
const proof = Object.fromEntries(ids.map((id) => [id, []]))
const bind = (id, path, i) => {
  assert.ok(proof[id], id)
  proof[id].push(path + '#' + i)
}
const contract = JSON.parse(fs.readFileSync('docs/api/openapi.yaml'))
for (const route of routes)
  assert.equal(contract.paths[route.path][route.method.toLowerCase()].operationId, route.id)
const summary = {}
for (const file of ['api/results/observations', 'rooms', 'modes-api', 'desk-limits', 'management']) {
  const path = reg + '/' + file + '.json'
  const group = read(path)
  const rows = group.requests || group
  const verify = (row, i) => {
    const ok = row.status === 200 || row.observed === 'success'
    const op = row.operationId || row.operation
    if (!ok) return
    bind(op, path, i)
    const add = (id) => bind('API-' + id, path, i)
    const c = row.caseId
    if (op === 'API-ROOM-control' && row.intent) {
      const name = row.intent.toLowerCase()
      if (['assign', 'configure', 'ready', 'leave', 'lock', 'unlock', 'kick'].includes(name))
        add('ROOM-' + name)
      if (['start', 'pause', 'resume', 'end', 'archive', 'cancel'].includes(name)) add('LIFE-' + name)
    }
    if (op === 'API-SESSION-events') {
      if (c === 'checkpoint') add('SESSION-checkpoint')
      if (c === 'ABANDON') add('SESSION-abandon')
      if (c === 'RESUME') add('SESSION-resume')
      if (c === 'conference 1') add('QUIZ-issue')
      if (c.startsWith('grade ')) {
        add('QUIZ-answer')
        add('QUIZ-explanations')
      }
      if (c.startsWith('card duplicate')) add('QUIZ-selectCard')
    }
    if (c === 'team-report') add('TEAM-aggregate')
    if (c === 'coop-report') add('TEAM-goal')
    if (c.startsWith('tournament-')) {
      const action = { create: 'create', list: 'list', view: 'view', START: 'start', END: 'finalize' }[
        c.slice(11)
      ]
      if (action) add('TOUR-' + action)
    }
  }
  rows.forEach(verify)
  summary[file] = rows.length
  if (file === 'rooms') {
    for (const [action, flag] of Object.entries({
      subscribe: 'watcher',
      presence: 'presence',
      disconnect: 'disconnectRemoved',
    })) {
      assert.equal(group.details.rules[flag], true)
      bind('API-RT-' + action, path, 'details.rules.' + flag)
    }
  }
  if (file === 'management') {
    const desk = group.details.observations
    summary.desk = desk.length
    desk.forEach((row, i) => {
      if (row.status !== 200) return
      const add = (id) => bind('API-' + id, path, 'details.observations.' + i)
      const [kind, step] = row.op.split('/')
      if (kind === 'catalog') add('CAT-' + row.variant)
      if (row.family) {
        const action = {
          inspect: 'read',
          library: 'list',
          preview: 'preview',
          save: row.variant,
          step: step === 'submit' ? 'review' : step,
        }[kind]
        if (action) add('CMS-' + row.family + '-' + action)
        if (kind === 'save' && row.op.endsWith('/CSV')) add('CMS-' + row.family + '-import')
      }
      const id = {
        users: 'ADMIN-users',
        role: 'ADMIN-roles',
        settings: 'ADMIN-settings',
        audit: 'ADMIN-audit',
        mine: 'RANK-achievements',
        upload: 'STORAGE-upload',
        image: 'STORAGE-read',
        remove: 'STORAGE-delete',
        media: 'STORAGE-metadata',
      }[kind]
      if (id) add(id)
      if (row.op === 'rooms/admin') add('REPORT-system')
      if (kind === 'report') add(step === 'view' ? 'REPORT-room' : 'REPORT-export')
    })
  }
}
const downloads = management + '/management.json'
const cms = read(downloads).libraryExports
for (const group of ['questions', 'cards', 'campaigns']) {
  const pair = cms.filter((r) => r.group === group && r.rows > 0)
  assert.deepEqual(
    pair.map((r) => r.type),
    ['JSON', 'CSV'],
  )
  bind('API-CMS-' + group + '-export', downloads, 'libraryExports.' + cms.indexOf(pair[0]))
}
const path = capacity + '/capacity.json'
const report = read(path).details.runs.find((r) => r.count === 50)
assert.equal(report.verified.won, 50)
assert.equal(report.verified.report, 50)
assert.equal(report.missed, 0)
for (const id of ['SESSION-finish', 'RANK-results', 'RANK-standings'])
  bind(
    'API-' + id,
    path,
    'details.runs.' + read(path).details.runs.findIndex((r) => r.count === 50) + '.verified',
  )
const missing = ids.filter((id) => !proof[id].length)
const result = {
  captured: new Date(),
  routes: routes.length,
  operations: ids.length,
  summary,
  missing,
  proof,
}
fs.writeFileSync(process.env.PROOF_OUT || dir + '/operation-proof.json', JSON.stringify(result, null, 2))
console.log(result.routes, result.operations, summary, missing)
assert.deepEqual(missing, [])
