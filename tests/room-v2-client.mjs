import { base, identity, uuid } from './room-client.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'
import { setTimeout as delay } from 'node:timers/promises'
export { base, identity, uuid, delay }
// Bundle the actual typed shared schedule. Keep independent absolute assertions
// so a reducer timing regression cannot make both the service and test agree.
const shared = await build({
  entryPoints: ['packages/contracts/src/defense-room.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
})
export const { windows, duration, pauseLimit } = await import(
  'data:text/javascript;base64,' + Buffer.from(shared.outputFiles[0].contents).toString('base64')
)
assert.equal(duration, 795000)
assert.deepEqual(
  windows.filter((s) => s.phase === 'ACTIVE').map((s) => [s.start, s.end]),
  [
    [113000, 149000],
    [266000, 305000],
    [422000, 464000],
    [581000, 626000],
    [743000, 791000],
  ],
)
export const endpoint = '/rooms/defense'
export const settings = {
  type: 'CREATE',
  title: 'Hành trình lớp học',
  chapter: 0,
  capacity: 50,
  allowSpectators: true,
  version: 'defense-demo-1',
}
export const grid = JSON.parse(fs.readFileSync('content/defense/demo.json', 'utf8')).filter(
  (i) => i.campaign === 0 && i.pool === 'room',
)
export const correct = (q) => {
  const i = grid.find((x) => x.prompt === q.prompt)
  return q.options.find((o) => o.text === i.options[i.correct]).id
}
export const plan = [
  [
    ['ARMOR', 3],
    ['REGULAR', 6],
    ['MILITIA', 2],
  ],
  [
    ['ARMOR', 5],
    ['GUERRILLA', 7],
  ],
  [
    ['REGULAR', 0],
    ['AIR_GUARD', 4],
  ],
  [
    ['AIR_GUARD', 1],
    ['BREAKER', 9],
  ],
  [['ARMOR', 8]],
]
export const stats = (nums) => {
  const a = [...nums].sort((x, y) => x - y)
  const p = (n) => a[Math.ceil(a.length * n) - 1] ?? null
  return { n: a.length, p50: p(0.5), p95: p(0.95), max: p(1) }
}
const batches = []
export async function group(users, n, task) {
  const done = []
  const queued = performance.now()
  for (let i = 0; i < users.length; i += n) {
    batches.push({
      limit: n,
      count: Math.min(users.length - i, n),
      total: users.length,
      index: i,
      queueMs: performance.now() - queued,
    })
    const batch = await Promise.allSettled(users.slice(i, i + n).map((p, j) => task(p, i + j)))
    const err = batch.find((x) => x.status === 'rejected')
    if (err) throw err.reason
    done.push(...batch.map((x) => x.value))
  }
  return done
}
const sha = (p) =>
  fs.existsSync(p) ? createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null
export function probe(suite, phase = 'C07') {
  const run =
    suite.replace(/^class-/, 'room-') +
    '-' +
    new Date().toISOString().replace(/[:.]/g, '-') +
    '-' +
    uuid().slice(0, 5)
  const folder = path.join(process.env.QA_DIR ?? 'artifacts/qa/defense-v2_1/' + phase, run)
  let inFlight = 0,
    maximum = 0
  const requests = [],
    details = {
      start: new Date().toISOString(),
      phase,
      command: ['node', path.relative('.', process.argv[1]), ...process.argv.slice(2)],
      suite,
      run,
      base,
      node: process.version,
      platform: os.version(),
      cpu: os.cpus()[0].model,
      ram: os.totalmem(),
      status: 'RUNNING',
      files: Object.fromEntries(
        [
          'apps/functions/lib/index.js',
          'apps/web/dist/index.html',
          'apps/functions/src/defense-room.ts',
          'apps/functions/src/defense-room-state.ts',
          'apps/web/src/DefenseRoom.tsx',
          'apps/web/src/DefenseRoomPlay.tsx',
          'apps/web/src/DefenseRoom.css',
          'packages/contracts/src/defense-room.ts',
          'packages/game-rules/src/defense.ts',
          'packages/game-rules/src/defense-combat.ts',
          'packages/game-rules/src/defense-maps.ts',
          'content/defense/demo.json',
          'tests/room-v2-client.mjs',
          process.argv[1],
        ].map((p) => [path.relative('.', p), sha(p)]),
      ),
    }
  fs.mkdirSync(folder, { recursive: true })
  const record = () => {
    fs.writeFileSync(
      path.join(folder, 'run.json'),
      JSON.stringify(
        { ...details, latest: new Date().toISOString(), requests: requests.length },
        null,
        2,
      ),
    )
  }
  record()
  console.log(run)
  async function call(actor, cmd, expected = 200, label = cmd.type, key = uuid()) {
    const stamp = performance.now(),
      at = new Date().toISOString()
    const concurrency = ++inFlight
    maximum = Math.max(maximum, concurrency)
    const headers = {
      'Content-Type': 'application/json',
      ...(actor ? { Authorization: 'Bearer ' + actor.jwt } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    }
    let res, payload
    try {
      res = await fetch(base + endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(cmd),
        signal: AbortSignal.timeout(20000),
      })
      payload = await res.json()
    } finally {
      --inFlight
      const status = res?.status ?? 0,
        requestId = res?.headers.get('x-request-id')
      const matched =
        [expected].flat().includes(status) &&
        requestId &&
        payload?.requestId === requestId &&
        (status === 200 ? !!payload.data : payload?.code === 'HT_' + status)
      const entry = {
        at,
        setup:
          suite +
          ' · demo Firebase · ' +
          (process.env.ROOM_PROXY === 'preview' ? 'preview proxy' : 'Functions'),
        concurrency,
        verdict: matched ? 'PASS' : 'FAIL',
        dataAssertion:
          status === 200
            ? 'requestId + data, shape/side effects in ' + suite
            : 'requestId + HT_' + status,
        elapsed: performance.now() - stamp,
        operation: 'API-CLASS-' + cmd.type,
        operationId: 'DEF-room-' + cmd.type + (cmd.type === 'EXPORT' ? '-' + cmd.format : ''),
        ...(cmd.type === 'EXPORT' ? { format: cmd.format } : {}),
        ...(cmd.type === 'ANSWER' ? { choice: cmd.option === null ? 'skip' : 'option' } : {}),
        method: 'POST',
        path: endpoint,
        actor: actor?.role ?? 'none',
        caseId: label,
        expected,
        status,
        requestId,
        input: Object.keys(cmd),
        output: Object.keys(payload?.data ?? {}),
        state: payload?.data?.room?.state,
        revision: payload?.data?.play?.revision ?? payload?.data?.room?.revision,
      }
      requests.push(entry)
      fs.appendFileSync(path.join(folder, 'requests.ndjson'), JSON.stringify(entry) + '\n')
    }
    assert.ok([expected].flat().includes(res.status), JSON.stringify(requests.at(-1)))
    assert.ok(payload.requestId && payload.requestId === res.headers.get('x-request-id'))
    assert.doesNotMatch(
      JSON.stringify(payload),
      /"(?:uid|email|salt|verifier|banned|members|secret|password|seed|draw|sessions|stack|phrase|grading|rubric)"\s*:/i,
    )
    if (res.status !== 200) {
      assert.equal(payload.code, 'HT_' + res.status)
      return null
    }
    const data = payload.data
    if (data.room) {
      assert.equal(data.room.versions.schema, 'defense-v2')
      assert.equal(data.room.versions.scoring, 'class-v2')
      if (data.room.closedAt === undefined) {
        const actors = new Set(data.play?.battle.combat?.events ?? [])
        const safe = JSON.stringify(data, function (k, v) {
          if (k === 'source' && actors.has(this)) {
            assert.equal(typeof v, 'string')
            assert.match(v, /^[a-z0-9_-]{1,120}$/i)
            return undefined
          }
          return v
        })
        assert.doesNotMatch(safe, /"(?:answer|explanation|source|review|results)"\s*:/i)
      }
      if (data.owner || actor.role === 'spectator') assert.equal(data.play, undefined)
    }
    return data
  }
  function finish(error) {
    const seconds = (Date.now() - Date.parse(details.start)) / 1000
    Object.assign(details, {
      seconds,
      exitCode: error ? 1 : 0,
      concurrency: {
        maximum,
        queuedBatches: batches.length,
        queueMs: stats(batches.flatMap((b) => Array(b.count).fill(b.queueMs))),
      },
      http: stats(requests.map((r) => r.elapsed)),
      rate: requests.length / seconds,
      unexpected5xx: requests.filter((r) => r.status >= 500).length,
      timeouts: requests.filter((r) => !r.status).length,
      rejections: requests.filter((r) => r.status >= 400 && [r.expected].flat().includes(r.status))
        .length,
      unexpected: requests.filter((r) => ![r.expected].flat().includes(r.status)).length,
      byCase: Object.fromEntries(
        [...new Set(requests.map((r) => r.caseId))].map((k) => [
          k,
          stats(requests.filter((r) => r.caseId === k).map((r) => r.elapsed)),
        ]),
      ),
      status: error ? 'FAIL' : 'PASS',
      failure: error?.stack,
    })
    if (batches.length)
      fs.writeFileSync(path.join(folder, 'batches.json'), JSON.stringify(batches, null, 2))
    record()
    if (error) process.exitCode = 1
    console.log(details.status, run, error?.message ?? '', details.http)
  }
  return { run, folder, details, requests, call, record, finish }
}
