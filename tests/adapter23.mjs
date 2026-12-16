// Only the production adapter is under test here. The upstream simulates HTTP
// responses without contacting a running game, an emulator or a public host.
import { createServer } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { handler } from '../scripts/v23/adapter.mjs'
import { abs, base, get, guard, ip, sha, write } from '../scripts/v23/config.mjs'

guard()
const id = 'adapter-' + Date.now()
const dir = abs('artifacts/qa/defense-v2_3/P08', id)
mkdirSync(dir, { recursive: true })
const { buildId, items } = get(base + '/runtime/build.json')
const record = {
  id,
  buildId,
  started: new Date().toISOString(),
  adapter: 'scripts/v23/adapter.mjs',
  fixture: 'Real HTTP adapter with loopback-only simulated upstream. No business API counts.',
  status: 'FAIL',
  rows: [],
}

const upstream = createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  if (req.url === '/api/v1/stall') return
  if (req.url === '/api/v1/redirect') {
    res.writeHead(302, { Location: '/other-location', 'Content-Type': 'application/json' })
    return res.end('{}')
  }
  if (req.url === '/api/v1/wrong') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    return res.end('should not be served')
  }
  res.writeHead(req.url === '/api/v1/conflict' ? 409 : 200, {
    'Content-Type': 'application/json',
    'X-Request-Id': randomUUID(),
    'X-Build-Id': buildId,
    'X-An-Binh-Version': '2.3',
    'Cache-Control': 'public, max-age=999',
    'X-Internal': 'must-not-appear',
  })
  res.end(
    JSON.stringify({
      path: req.url,
      method: req.method,
      digest: sha(Buffer.concat(chunks)),
      origin: req.headers.origin,
      version: req.headers['x-an-binh'],
    }),
  )
})
const front = createServer()
async function listen(server) {
  server.listen(0, ip)
  await once(server, 'listening')
  return server.address().port
}
async function stop(server) {
  if (!server.listening) return
  const done = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await done
}
try {
  for (const f of [record.adapter, 'apps/web/dist/index.html', 'apps/web/dist/dau.svg']) {
    if (sha(readFileSync(abs(f))) !== items[f]) throw Error('Build mismatch')
  }
  const port = await listen(upstream)
  const origin = 'http://' + ip + ':' + (await listen(front))
  front.on('request', handler({ port, origin }, buildId))
  async function probe(name, path, expected, { method = 'GET', data, verify, headers } = {}) {
    const row = { name, path, method, expected, status: 'FAIL' }
    record.rows.push(row)
    const start = performance.now()
    const body = data && JSON.stringify(data)
    const response = await fetch(origin + path, {
      method,
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'X-An-Binh': '2.3',
        ...headers,
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(24000),
    })
    const bytes = Buffer.from(await response.arrayBuffer())
    row.elapsedMs = Math.round(performance.now() - start)
    row.actual = response.status
    row.requestId = response.headers.get('x-request-id')
    row.noStore = response.headers.get('cache-control')?.includes('no-store')
    const json = response.headers.get('content-type')?.includes('application/json')
    const result = json ? JSON.parse(bytes.toString()) : null
    const passed =
      row.actual === expected &&
      row.noStore &&
      !response.headers.has('location') &&
      !response.headers.has('x-internal') &&
      response.headers.get('x-build-id') === buildId &&
      (!json || row.requestId) &&
      (verify
        ? verify({ bytes, result, row })
        : result?.path === path &&
          result.method === method &&
          result.digest === sha(body || '') &&
          result.origin === origin &&
          result.version === '2.3')
    if (passed) row.status = 'PASS'
  }
  const denial = ({ row, result }) =>
    result?.code === 'HT_' + row.expected && result.requestId === row.requestId
  const html = ({ bytes }) => sha(bytes) === items['apps/web/dist/index.html']
  await probe('direct-refresh', '/classroom?tab=join', 200, { verify: html })
  await probe('nested-link', '/admin/defense', 200, { verify: html })
  await probe('asset', '/dau.svg', 200, {
    verify: ({ bytes }) => sha(bytes) === items['apps/web/dist/dau.svg'],
  })
  const data = { type: 'VIEW', text: 'Lớp thử nghiệm · 2', list: [3, 1] }
  await probe('query', '/api/v1/list?page=2&k=1&k=2&name=L%E1%BB%9Bp+1', 200)
  await probe('payload', '/student/command', 200, { method: 'POST', data })
  await probe('method', '/api/v1/profile', 200, { method: 'PATCH', data })
  await probe('application-error', '/api/v1/conflict', 409)
  await probe('block-upstream-redirect', '/api/v1/redirect', 502, { verify: denial })
  await probe('block-upstream-html', '/api/v1/wrong', 502, { verify: denial })
  await probe('forwarded-denied', '/api/v1/fake', 403, {
    headers: { 'X-Forwarded-Proto': 'https' },
    verify: denial,
  })
  for (const p of ['/metrics', '/readyz', '/livez', '/student/other', '/api/new', '/private/a']) {
    await probe('private-' + p, p, 404, { verify: denial })
  }
  await probe('upstream-timeout', '/api/v1/stall', 503, {
    verify: (input) => denial(input) && input.row.elapsedMs >= 16500 && input.row.elapsedMs < 24000,
  })
  await probe('spa-still-available', '/staff', 200, { verify: html })
  await probe('next-sync', '/student/sync', 200, { method: 'POST', data })
  if (record.rows.every((r) => r.status === 'PASS')) record.status = 'PASS'
} catch (e) {
  record.error = e.name
  record.code = e.code
} finally {
  await Promise.all([stop(front), stop(upstream)])
  record.ended = new Date().toISOString()
  record.listenersClosed = !front.listening && !upstream.listening
  if (!record.listenersClosed || record.status !== 'PASS') process.exitCode = 1
  write(dir + '/run.json', record)
  console.log(id, record.status, record.rows.length, record.listenersClosed)
}
