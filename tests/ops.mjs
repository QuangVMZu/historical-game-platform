import { flow } from './desk-flow.ts'
import { identity, base, uuid, call, settings, saveRun } from './room-client.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const labels = ['guest', 'editor', 'reviewer', 'host', 'admin', 'spectator']
const users = Object.fromEntries(
  await Promise.all(labels.map(async (name) => [name, await identity(name)])),
)
const ids = Object.fromEntries(labels.map((name) => [name, users[name].uid]))
const dir = process.env.QA_DIR || '.local/qa'
const observations = []
const groups = new Map(),
  denials = new Set()
async function query(who, input, expected = 200, key = uuid()) {
  if (process.env.COMBAT_API && expected === 200) {
    const facet = [
      input.op,
      input.group ?? groups.get(input.id),
      input.action,
      input.scope,
      input.format,
      input.id ? 'id' : 'new',
      input.version ? 'version' : input.chapter,
    ].join('/')
    if (!denials.has(facet)) {
      denials.add(facet)
      const readAll =
        ['catalog', 'mine'].includes(input.op) || (input.op === 'rooms' && input.scope === 'member')
      if (readAll) await query('none', input, 401)
      else await query('spectator', input, 403)
    }
  }
  const t = performance.now(),
    at = new Date()
  const res = await fetch(base + '/desk', {
    method: 'POST',
    body: JSON.stringify(input),
    headers: {
      'Content-Type': 'application/json',
      ...(who === 'none' ? {} : { Authorization: 'Bearer ' + users[who].jwt }),
      'Idempotency-Key': key,
    },
  })
  const result = await res.json()
  const op = [input.op, input.group, input.action, input.format, input.scope].filter(Boolean).join('/')
  if (result.data?.draft && input.group) groups.set(result.data.draft.id, input.group)
  observations.push({
    caseId: 'DESK-' + (observations.length + 1),
    schema: res.status === 200 ? 'version, total and operation fields' : 'error envelope',
    headers: [...(who === 'none' ? [] : ['Authorization']), 'Content-Type', 'Idempotency-Key'],
    family: input.group ?? groups.get(input.id),
    format: input.format,
    step: input.action,
    scope: input.scope,
    variant:
      input.op === 'save'
        ? input.id
          ? 'edit'
          : 'create'
        : input.op === 'catalog'
          ? input.version
            ? 'version'
            : input.chapter === undefined
              ? 'list'
              : 'show'
          : input.op,
    who,
    operation: 'API-ADMIN-desk',
    op,
    at,
    requestId: res.headers.get('x-request-id'),
    path: '/desk',
    method: 'POST',
    body: Object.keys(input),
    expected,
    status: res.status,
    ms: performance.now() - t,
    result: Object.keys(result.data || result),
    statusChange: result.data?.draft?.status,
    rows: result.data?.total,
    code: result.code,
  })
  assert.equal(res.status, expected, who + ' ' + op + ' ' + res.status + ' expected ' + expected)
  assert.equal(res.headers.get('x-request-id'), result.requestId)
  if (expected !== 200) {
    assert.equal(result.code, 'HT_' + expected)
    assert.equal(result.data, undefined)
    assert.deepEqual(Object.keys(result).sort(), ['code', 'message', 'requestId'])
  } else {
    assert.ok(result.data.version)
    assert.ok(Number.isInteger(result.data.total))
    assert.doesNotMatch(
      JSON.stringify(result),
      /"(password|stack|verifier|jwt|token|salt|members|email)"/i,
    )
    if (!['editor', 'reviewer', 'admin'].includes(who))
      assert.doesNotMatch(JSON.stringify(result), /"(answers|solution|rubric|explanation|uid|author)"/i)
  }
  return result.data
}
const { host, guest } = users
const create = () => call(host, '/rooms', { ...settings, title: '-Lớp thử nghiệm' })
const old = await create(),
  evidence = { versions: [], observations }
try {
  await flow(
    query,
    ids,
    async (prev, fresh) => {
      const newer = await create()
      assert.equal(newer.room.version, fresh)
      for (const [v, version] of [
        [old, prev],
        [newer, fresh],
      ]) {
        const path = '/rooms/' + v.room.id,
          cmd = path + '/commands'
        const player = await call(guest, '/rooms/join', { code: v.room.code, watch: false })
        assert.equal(player.room.version, version)
        await call(guest, cmd, { type: 'READY', ready: true })
        const view = await call(host, path)
        const start = await call(host, cmd, { type: 'START', revision: view.room.revision })
        const game = await call(guest, path)
        const save = await call(guest, '/sessions/' + game.sessionId)
        assert.equal(save.learning.version, version)
        if (version === fresh) assert.equal(save.learning.intro.name, 'Đường qua rừng')
        evidence.versions.push(version)
        await query('host', { op: 'report', id: v.room.id, format: 'view' }, 409)
        await new Promise((resolve) =>
          setTimeout(resolve, Math.max(0, start.room.starts - Date.now() + 60)),
        )
        const current = await call(host, path)
        await call(host, cmd, { type: 'END', revision: current.room.revision })
        const report = { op: 'report', id: v.room.id, format: 'view' }
        await query('editor', report, 403)
        const value = (await query('host', report)).report
        assert.equal(value.stopped, 1)
        assert.equal(
          value.rows[0].score,
          (await call(guest, '/sessions/' + game.sessionId)).learning.score.total,
        )
        assert.deepEqual((await query('admin', { ...report, format: 'print' })).report, value)
        assert.equal((await query('admin', { ...report, term: 'không có' })).report.rows.length, 0)
        for (const format of ['csv', 'xlsx']) {
          const data = (await query('host', { ...report, format })).report.data
          const bytes = Buffer.from(data, 'base64')
          if (format === 'csv') assert.match(bytes.toString(), /"'-Lớp thử nghiệm"/)
          else assert.equal(bytes.subarray(0, 2).toString(), 'PK')
          fs.mkdirSync(dir + '/exports', { recursive: true })
          fs.writeFileSync(dir + '/exports/' + version + '.' + format, bytes)
        }
      }
    },
    old.room.id,
  )
  evidence.outcome = 'PASS'
  console.log('PASS', observations.length, 'operations and pinned versions', evidence.versions)
} finally {
  saveRun('management', evidence)
}
