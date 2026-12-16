import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { finished } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { createGzip } from 'node:zlib'
import { channel } from 'node:diagnostics_channel'
import { guard, cfg } from '../../../scripts/v23/config.mjs'
import { read, sha, release, payload } from './oracle.mjs'
export { delay, randomUUID as key }
export const stats = (nums) => {
  const sorted = [...nums].sort((a, b) => a - b)
  const p = (q) => sorted[Math.ceil(q * sorted.length) - 1] ?? null
  return { n: sorted.length, p50: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1) }
}
const iso = () => new Date().toISOString()
export const safeFailure = (e) => ({
  name: e.name,
  code: /^[A-Z_0-9]+$/.test(e.code || '') ? e.code : undefined,
  lines: [...String(e.stack).matchAll(/\/(\w[\w-]*\.mjs:\d+:\d+)/g)].map((m) => m[1]).slice(-6),
  ...(typeof e.actual === 'number' && typeof e.expected === 'number'
    ? { actual: e.actual, expected: e.expected }
    : {}),
})
const fingerprint = () =>
  Object.fromEntries(
    [
      'pnpm-lock.yaml',
      'tests/fixtures/defense-play.json',
      'tests/room-edu-reader.py',
      ...[
        'apps/functions/src',
        'apps/web/src',
        'packages/contracts/src',
        'packages/game-rules/src',
        'tools/v23/class',
      ].flatMap((dir) =>
        fs
          .readdirSync(dir, { recursive: true })
          .filter((f) => /\.(ts|tsx|css|mjs)$/.test(f))
          .map((f) => dir + '/' + f.replaceAll('\\', '/')),
      ),
    ].map((p) => [p, sha(fs.readFileSync(p))]),
  )

export function probe(suite, profile) {
  guard()
  assert.ok(['test', 'hybrid-local'].includes(profile))
  assert.ok(['L10', 'L40', 'L45', 'L50', 'L2R', 'LNET', 'oracle'].includes(suite))
  const settings = cfg(profile)
  const conf = {
    profile,
    projectId: settings.projectId,
    origin: settings.origin,
    api: settings.port,
    firestore: settings.firestorePort,
  }
  const { origin, projectId } = conf
  const phase = suite === 'oracle' ? 'P06' : 'P10'
  const run = suite + '-' + iso().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 6)
  const folder = path.resolve('artifacts/qa/defense-v2_3', phase, run)
  fs.mkdirSync(path.join(folder, 'screenshots'), { recursive: true })
  const write = (file, obj) =>
    fs.writeFileSync(path.join(folder, file + '.json'), JSON.stringify(obj, null, 2))
  const source = fingerprint()
  write('files', source)
  const details = {
    run,
    suite,
    phase,
    profile,
    projectId,
    origin,
    start: iso(),
    status: 'RUNNING',
    source: sha(JSON.stringify(source)),
    content: { release, payload },
    node: process.version,
    platform: os.version(),
    cpu: os.cpus()[0].model,
    threads: os.cpus().length,
    memory: os.totalmem(),
    physicalDevices: 0,
    clock: '1x',
    percentile: 'nearest rank, ceil(p*n), all samples',
    command: [
      'node',
      path.relative('.', process.argv[1]).replaceAll('\\', '/'),
      ...process.argv.slice(2),
    ],
    errors: [],
    steps: [],
    captures: [],
    bursts: [],
    recoveries: [],
  }
  const record = () => write('run', { ...details, updated: iso() })
  record()
  console.log('START', run)
  const trace = createGzip({ level: 1 })
  const log = fs.createWriteStream(path.join(folder, 'traffic.ndjson.gz'), { flags: 'wx' })
  trace.pipe(log)
  const clients = new Set()
  const sourceUrl = origin + '/api/v1'
  const latency = {}
  const delivered = [],
    painted = [],
    recovered = []
  const health = []
  let peak = 0,
    flight = 0,
    burstPeak = 0,
    burst = 0,
    requests = 0,
    failures = 0,
    rejected = 0,
    unexpected5xx = 0,
    metricsTimer,
    sampling
  let stage = 'setup'
  const now = () => Date.now() - Date.parse(details.start)
  const fail = (name, e) => {
    failures++
    if (details.errors.length < 20) details.errors.push({ at: iso(), stage: name, ...safeFailure(e) })
  }
  function observe(row) {
    requests++
    if (!row.valid) {
      failures++
      if (row.status >= 500) unexpected5xx++
      if (details.errors.length < 20) details.errors.push(row)
    } else if (row.status >= 400) rejected++
    const kind = row.status >= 400 && row.valid ? 'expectedDenial' : row.kind
    const group = (latency[kind] ??= { http: [], server: [] })
    group.http.push(row.elapsed)
    if (Number.isFinite(row.server)) group.server.push(row.server)
    trace.write(JSON.stringify(row) + '\n')
  }
  async function sample() {
    const res = await fetch('http://127.0.0.1:' + conf.api + '/metrics', {
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    })
    assert.equal(res.status, 200)
    const { cpuUsage, memoryUsage, connections, eventLoopMs, requests, peakInFlight, inFlight } = (
      await res.json()
    ).data
    assert.ok(cpuUsage && memoryUsage && Number.isInteger(connections))
    health.push({
      at: iso(),
      cpuUsage,
      memoryUsage,
      connections,
      eventLoopMs,
      requests,
      peakInFlight,
      inFlight,
    })
  }
  async function connect() {
    const m = read('.local/v23/runtime/' + profile + '/instance.json')
    assert.equal(m.profile, profile)
    assert.equal(m.projectId, projectId)
    assert.equal(m.state, 'READY')
    assert.equal(m.origin, origin)
    assert.ok(m.buildId)
    const res = await fetch(sourceUrl + '/health', {
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('x-build-id'), m.buildId)
    const session = await fetch(sourceUrl + '/auth/session', {
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    })
    const { data } = await session.json()
    assert.ok(
      data.profile === profile &&
        data.projectId === projectId &&
        data.browserOrigin === origin &&
        !data.authenticated,
    )
    details.buildId = m.buildId
    const page = await fetch(origin + '/', { signal: AbortSignal.timeout(5000), redirect: 'error' })
    assert.equal(page.status, 200)
    details.servedIndex = sha(await page.text())
    await sample()
    metricsTimer = setInterval(() => {
      if (!sampling && stage !== 'restart')
        sampling = sample()
          .catch((e) => fail('metrics', e))
          .finally(() => {
            sampling = null
          })
    }, 5000)
    record()
  }
  let wirePeak = 0,
    wireRequests = 0
  const acceptedKeys = new Set(),
    sent = new Set()
  const track = ({ request }) => {
    if (request.origin !== origin || request.path !== '/api/v1/rooms/defense') return
    const h = request.headers
    const key = Array.isArray(h)
      ? h[h.indexOf('idempotency-key') + 1]
      : /idempotency-key:\s*([-a-z0-9]+)/i.exec(h)?.[1]
    if (!acceptedKeys.has(key)) return
    sent.add(request)
    wireRequests++
    wirePeak = Math.max(wirePeak, sent.size)
  }
  const complete = ({ request }) => sent.delete(request)
  const listeners = [
    ['bodySent', track],
    ['headers', complete],
    ['error', complete],
  ].map(([name, fn]) => [channel('undici:request:' + name), fn])
  for (const [ch, fn] of listeners) ch.subscribe(fn)
  async function request(
    actor,
    route,
    body,
    { expect = 200, key = randomUUID(), kind = 'command', label = body.type ?? route } = {},
  ) {
    const start = performance.now()
    const answer = body.type === 'ANSWER' && kind === 'command'
    const concurrency = ++flight
    peak = Math.max(peak, flight)
    if (answer) {
      burstPeak = Math.max(burstPeak, ++burst)
      acceptedKeys.add(key)
    }
    const row = {
      at: now(),
      actor: actor.label,
      route,
      label,
      kind,
      stage,
      expect,
      concurrency,
      status: 0,
      valid: false,
    }
    try {
      const res = await fetch(origin + route, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-an-binh': '2.3',
          origin,
          'idempotency-key': key,
          ...(actor.cookie ? { cookie: actor.cookie } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(18000),
        redirect: 'error',
      })
      row.status = res.status
      row.requestId = res.headers.get('x-request-id')
      const timing = res.headers.get('server-timing')?.match(/app;dur=([.\d]+)/)
      if (timing) row.server = Number(timing[1])
      const out = await res.json()
      row.elapsed = performance.now() - start
      assert.ok([expect].flat().includes(row.status))
      assert.equal(res.headers.get('x-build-id'), details.buildId)
      assert.match(res.headers.get('cache-control') ?? '', /no-store/)
      assert.ok(row.requestId && row.requestId === out.requestId)
      assert.ok(timing)
      if (row.status >= 400) {
        assert.equal(out.code, 'HT_' + row.status)
        row.valid = true
        return null
      }
      const data = out.data
      assert.ok(data)
      const cookies = res.headers.getSetCookie()
      for (const line of cookies) {
        const pair = line.split(';')[0],
          i = pair.indexOf('=')
        assert.ok(i > 0)
        actor.cookies.set(pair.slice(0, i), pair.slice(i + 1))
      }
      if (cookies.length) actor.cookie = [...actor.cookies].map(([k, v]) => k + '=' + v).join('; ')
      if (data.room) {
        assert.equal(data.room.version, release)
        assert.equal(data.room.versions.rules, '2.1')
        assert.ok(!data.members && !data.sessions && !data.room.verifier)
        if (!data.owner) assert.equal(data.teacher, undefined)
        if (!data.results)
          assert.ok(
            !data.play?.review && !data.play?.feedback?.answer && !data.play?.question?.correctIndices,
          )
        row.roomRevision = data.room.revision
        row.revision = data.play?.revision
      }
      row.valid = true
      return data
    } finally {
      --flight
      if (answer) {
        --burst
        acceptedKeys.delete(key)
      }
      row.elapsed ??= performance.now() - start
      observe(row)
    }
  }
  async function identity(role = 'guest', label = role) {
    assert.ok(details.buildId)
    const actor = { role, label, cookies: new Map() }
    const guest = role === 'guest'
    const fixture = guest
      ? {}
      : read('.local/v23/private/' + profile + '/accounts.json').find((a) => a.role === role)
    const data = await request(
      actor,
      '/api/v1/auth/' + (guest ? 'guest' : 'login'),
      guest ? {} : { email: fixture.email, password: fixture.password },
      { kind: 'auth' },
    )
    assert.ok(actor.cookie && data.authenticated && data.guest === guest && !clients.has(actor.cookie))
    clients.add(actor.cookie)
    return actor
  }
  const call = (actor, cmd, opts = {}) =>
    request(actor, '/api/v1/rooms/defense', cmd, {
      kind: ['VIEW', 'MONITOR', 'PULSE'].includes(cmd.type)
        ? 'read'
        : ['REPLAY', 'EXPORT', 'HISTORY'].includes(cmd.type)
          ? 'results'
          : 'command',
      ...opts,
    })
  const sync = (actor, id) => request(actor, '/student/sync', { id }, { kind: 'sync' })
  function heartbeat(players, id) {
    const timers = new Set(),
      pending = new Set()
    let stop = false
    function tick(p, ms) {
      const t = setTimeout(() => {
        timers.delete(t)
        const active = sync(p, id)
          .then((s) => {
            assert.ok(s.online.includes(p.v.pid))
            assert.equal(s.ttl, 15000)
            p.online = s
          })
          .catch((e) => fail('sync', e))
          .finally(() => {
            pending.delete(active)
            if (!stop) tick(p, 800 + Math.random() * 200)
          })
        pending.add(active)
      }, ms)
      timers.add(t)
    }
    players.forEach((p, i) => tick(p, (i * 900) / players.length))
    return async () => {
      stop = true
      timers.forEach(clearTimeout)
      await Promise.allSettled(pending)
    }
  }
  async function finish(err) {
    for (const [ch, fn] of listeners) ch.unsubscribe(fn)
    clearInterval(metricsTimer)
    await sampling
    if (err) fail(stage, err)
    trace.end()
    await finished(log)
    write('resources', health)
    write('latencies', { delivered, painted, recovered })
    const http = Object.fromEntries(
      Object.entries(latency).map(([kind, v]) => [
        kind,
        { http: stats(v.http), server: stats(v.server) },
      ]),
    )
    const gate = {}
    if (['L10', 'L40', 'L45', 'L50'].includes(suite)) {
      gate.http = !!http.command && http.command.http.p95 <= 500
      gate.dashboard = painted.length > 0 && stats(painted).p95 <= 2000
      gate.recovery = recovered.length > 0 && stats(recovered).p95 <= 5000
      gate.burst = burstPeak >= Number(suite.slice(1)) && wirePeak >= Number(suite.slice(1))
    }
    Object.assign(details, {
      end: iso(),
      durationMs: now(),
      identities: clients.size,
      peak,
      burstPeak,
      wirePeak,
      wireRequests,
      requests,
      rejected,
      failures,
      unexpected5xx,
      http,
      delivered: stats(delivered),
      dashboard: stats(painted),
      recovery: stats(recovered),
      gate,
      status: failures || Object.values(gate).includes(false) ? 'FAIL' : 'PASS',
    })
    record()
    if (details.status === 'FAIL') process.exitCode = 1
    console.log(run, details.status, gate, failures, details.errors[0] ?? '')
  }
  return {
    conf,
    folder,
    details,
    write,
    record,
    identity,
    call,
    request,
    sync,
    heartbeat,
    connect,
    finish,
    fail,
    delivered,
    painted,
    recovered,
    observe,
    setStage: (s) => {
      stage = s
    },
  }
}
