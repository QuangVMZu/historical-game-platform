// Local-only transport rehearsal. Generate the disposable private key in memory.
// The test adapter accepts exactly its own HTTPS origin before forwarding to the
// canonical loopback adapter. A separate browser verifies ordinary HTTP profiles.
import { createHash, generateKeyPairSync, X509Certificate, randomUUID } from 'node:crypto'
import { createServer, request } from 'node:https'
import fs from 'node:fs'
import forge from 'node-forge'
import { chromium } from 'playwright'
import { handler } from '../scripts/v23/adapter.mjs'
import { abs, base, cfg, get, guard, ip } from '../scripts/v23/config.mjs'

const stamp = Date.now()
const profiles = cfg('test'),
  hybrid = cfg('hybrid-local')
const id = get(base + '/runtime/build.json').buildId
const results = {
  cross: { buildId: id, checks: [], trace: [] },
  tls: { buildId: id, checks: [], trace: [] },
}
let browser,
  server,
  current = results.cross
function verify(name, ok) {
  current.checks.push({ name, status: ok ? 'PASS' : 'FAIL' })
  if (!ok) throw Error('Unmet condition')
}
function certificate() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const x = forge.pki.createCertificate()
  x.publicKey = forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' }))
  x.serialNumber = '01'
  x.validity.notBefore = new Date(Date.now() - 60000)
  x.validity.notAfter = new Date(Date.now() + 1800000)
  const name = [{ name: 'commonName', value: ip }]
  x.setSubject(name)
  x.setIssuer(name)
  x.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 7, ip }] },
  ])
  x.sign(forge.pki.privateKeyFromPem(key), forge.md.sha256.create())
  const cert = forge.pki.certificateToPem(x)
  const hash = createHash('sha256')
    .update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' }))
    .digest('base64')
  return { cert, key, hash }
}
async function isolated(allowed) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (!allowed.includes(url.origin)) {
      current.trace.push({ blocked: true })
      return route.abort()
    }
    current.trace.push({ origin: url.origin, path: url.pathname, method: route.request().method() })
    return route.continue()
  })
  return context
}
async function open(context, origin) {
  const page = await context.newPage()
  page.setDefaultTimeout(7500)
  const r = await page.goto(origin + '/dau.svg')
  verify('same-build', r.status() === 200 && (await r.headerValue('x-build-id')) === id)
  return page
}
async function call(page, path, body, expected = 200) {
  const result = await page.evaluate(
    async ({ path, body, key }) => {
      const r = await fetch('/api/v1/' + path, {
        method: body ? (path === 'me' ? 'PATCH' : 'POST') : 'GET',
        signal: AbortSignal.timeout(6500),
        headers: { 'X-An-Binh': '2.3', 'Content-Type': 'application/json', 'Idempotency-Key': key },
        credentials: 'same-origin',
        body: JSON.stringify(body),
        redirect: 'error',
      })
      const { data, requestId } = await r.json()
      return {
        data,
        requestId,
        status: r.status,
        build: r.headers.get('x-build-id'),
        id: r.headers.get('x-request-id'),
        noStore: r.headers.get('cache-control')?.includes('no-store'),
      }
    },
    { path, body, key: randomUUID() },
  )
  verify(
    path + ' ' + expected,
    result.status === expected &&
      result.id === result.requestId &&
      result.noStore &&
      result.build === id,
  )
  current.checks.at(-1).requestId = result.requestId
  return result.data
}
async function cross() {
  const ctx = await isolated([profiles.origin, hybrid.origin])
  const t = await open(ctx, profiles.origin)
  verify('test-guest', (await call(t, 'auth/guest', {})).projectId === profiles.projectId)
  await call(t, 'me', { name: 'Mẫu thử' })
  const first = await ctx.cookies()
  const h = await open(ctx, hybrid.origin)
  const initial = await call(h, 'auth/session')
  verify(
    'other-profile-unauthenticated',
    !initial.authenticated && initial.projectId === hybrid.projectId,
  )
  await call(h, 'me', undefined, 401)
  await call(h, 'auth/guest', {})
  verify('separate-data', (await call(h, 'me')).name !== 'Mẫu thử')
  await call(h, 'me', { name: 'Diễn tập' })
  const both = await ctx.cookies()
  verify(
    'namespaces-preserved',
    first.length === 2 &&
      both.length === 4 &&
      first.every((a) => both.some((b) => b.name === a.name && b.value === a.value)),
  )
  verify(
    'host-only-http-exception',
    both.every((c) => c.httpOnly && !c.secure && c.sameSite === 'Strict' && c.domain === ip),
  )
  verify('no-js-cookie', await h.evaluate(() => document.cookie === ''))
  const copied = await isolated([hybrid.origin])
  const proof = first.find((c) => c.name.endsWith('_session'))
  const other = both.find((c) => c.name.endsWith('_session') && c.name !== proof.name)
  await copied.addCookies([{ ...other, value: proof.value }])
  const altered = await open(copied, hybrid.origin)
  await call(altered, 'me', undefined, 401)
  await copied.close()
  verify('test-still-independent', (await call(t, 'me')).name === 'Mẫu thử')
  verify('hybrid-still-independent', (await call(h, 'me')).name === 'Diễn tập')
  await call(h, 'auth/logout', {})
  await call(h, 'me', undefined, 401)
  verify('test-survives-hybrid-logout', (await call(t, 'me')).name === 'Mẫu thử')
  await call(t, 'auth/logout', {})
  verify('explicit-guest-logout-clears-proofs', (await ctx.cookies()).length === 0)
  verify('one-browser-no-foreign-network', !current.trace.some((v) => v.blocked))
  await ctx.close()
}
function tryTLS(origin, options) {
  return new Promise((resolve) => {
    const req = request(
      origin + '/api/v1/auth/session',
      { ...options, agent: false, timeout: 5000 },
      (res) => {
        res.resume()
        resolve(res.statusCode)
      },
    )
    req.on('timeout', () => req.destroy())
    req.on('error', (e) => resolve(e.code))
    req.end()
  })
}
async function tls() {
  const { cert, key, hash } = certificate()
  const adapter = handler(hybrid, id)
  let origin
  const wires = []
  server = createServer({ key, cert, minVersion: 'TLSv1.2' }, (req, res) => {
    if (
      req.headers.host !== new URL(origin).host ||
      (req.headers.origin !== undefined && req.headers.origin !== origin) ||
      (req.method !== 'GET' && req.headers.origin !== origin)
    ) {
      res.writeHead(403, { 'Cache-Control': 'private, no-store' })
      res.end()
      return
    }
    wires.push(req.socket.getProtocol())
    req.headers.host = new URL(hybrid.origin).host
    if (req.headers.origin) req.headers.origin = hybrid.origin
    const write = res.writeHead.bind(res)
    res.writeHead = (status, h) => {
      if (h?.['set-cookie']) h['set-cookie'] = h['set-cookie'].map((v) => v + '; Secure')
      return write(status, h)
    }
    adapter(req, res)
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, ip, resolve))
  origin = 'https://' + ip + ':' + server.address().port
  current.scope = 'Disposable TLS adapter, canonical HTTP upstream, guest API from SVG page'
  verify('system-trust-unchanged', (await tryTLS(origin, {})) === 'DEPTH_ZERO_SELF_SIGNED_CERT')
  verify(
    'wrong-origin-blocked',
    (await tryTLS(origin, { ca: cert, headers: { Origin: profiles.origin } })) === 403,
  )
  browser = await chromium.launch({
    args: ['--ignore-certificate-errors-spki-list=' + hash, '--disable-background-networking'],
  })
  current.browser = browser.version()
  const ctx = await isolated([origin])
  const page = await open(ctx, origin)
  verify('secure-context', await page.evaluate(() => isSecureContext))
  verify('verified-target', (await call(page, 'auth/session')).projectId === hybrid.projectId)
  await call(page, 'auth/guest', {})
  const cookies = await ctx.cookies()
  verify(
    'client-received-secure-cookies',
    cookies.length === 2 &&
      cookies.every((c) => c.secure && c.httpOnly && c.sameSite === 'Strict' && c.domain === ip),
  )
  verify('no-js-cookie', await page.evaluate(() => document.cookie === ''))
  verify('session-after-login', (await call(page, 'me')).role === 'player')
  await page.reload()
  verify('session-after-refresh', (await call(page, 'auth/session')).authenticated)
  await call(page, 'auth/logout', {})
  await call(page, 'me', undefined, 401)
  verify('no-reusable-session', (await ctx.cookies()).length === 0)
  verify('no-cross-origin-network', !current.trace.some((v) => v.blocked))
  verify('tls12-or-better', wires.length >= 6 && wires.every((v) => /^TLSv1\.[23]$/.test(v)))
  current.protocols = [...new Set(wires)]
  await ctx.close()
}
async function cleanup() {
  if (browser?.isConnected()) await browser.close().catch(() => {})
  if (server?.listening) {
    const done = new Promise((resolve) => server.close(resolve))
    server.closeAllConnections()
    await done
  }
}
for (const sig of ['SIGINT', 'SIGTERM'])
  process.once(sig, () => void cleanup().finally(() => process.exit(130)))
try {
  guard()
  for (const item of [profiles, hybrid]) {
    const reply = await fetch(item.origin + '/api/v1/auth/session', {
      signal: AbortSignal.timeout(3500),
      redirect: 'error',
    })
    verify(
      'target-' + item.profile,
      reply.ok &&
        reply.headers.get('x-build-id') === id &&
        (await reply.json()).data.projectId === item.projectId,
    )
  }
  browser = await chromium.launch({ args: ['--disable-background-networking'] })
  current.browser = browser.version()
  await cross()
  await browser.close()
  current.status = 'PASS'
  current = results.tls
  await tls()
  current.status = 'PASS'
} catch (error) {
  current.status = 'FAIL'
  current.kind = error.name
  current.line = error.stack?.match(/transport23\.mjs:(\d+)/)?.[1]
  process.exitCode = 1
} finally {
  await cleanup()
  for (const [key, report] of Object.entries(results)) {
    report.browsersClosed = !browser?.isConnected()
    report.adapterClosed = !server?.listening
    report.status ??= 'NOT_RUN'
    const dir = abs('artifacts/qa/defense-v2_3', key === 'cross' ? 'P07' : 'P08', key + '-' + stamp)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(dir + '/result.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
    console.log(dir, report.status, report.line, report.checks.length, report.checks.at(-1)?.name)
  }
}
