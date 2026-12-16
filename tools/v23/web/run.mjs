// Run against an already verified, isolated V2.3 browser origin. No operator profile.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium, firefox, webkit } from 'playwright'
import { loginJourney } from './login.mjs'
import { classroomJourney, roomRace } from './rooms.mjs'
import { editorialJourney } from './author.mjs'
import { downloads } from './downloads.mjs'

process.chdir(fileURLToPath(new URL('../../../', import.meta.url)))
const [journey, target, name = 'chromium'] = process.argv.slice(2)
const journeys = {
  J01: loginJourney,
  J03: editorialJourney,
  J04: classroomJourney,
  J05: roomRace,
  J06: classroomJourney,
  downloads,
}
const settings = { test: [4173, 'demo-hanh-trinh'], 'hybrid-local': [8974, 'demo-ht-hybrid23'] }
const engines = { chromium, firefox, webkit }
for (const [map, key] of [
  [journeys, journey],
  [settings, target],
  [engines, name],
])
  assert(Object.hasOwn(map, key))
const [port, projectId] = settings[target]
const baseURL = 'http://127.0.0.1:' + port
const phase =
  journey === 'J01' ? 'P01' : journey === 'J06' ? 'P08' : journey === 'downloads' ? 'P09' : 'P05'
const id = [journey, target, name, Date.now(), randomUUID().slice(0, 5)].join('-')
const out = 'artifacts/qa/defense-v2_3/' + phase + '/' + id
mkdirSync(out, { recursive: true })
const sha = (raw) => createHash('sha256').update(raw).digest('hex')
const record = {
  id,
  journey,
  phase,
  profile: target,
  projectId,
  baseURL,
  started: new Date(),
  engine: name,
  status: 'RUNNING',
  steps: [],
  observations: [],
  captures: [],
  errors: [],
  blocked: 0,
  physicalDevices: 0,
  rate: '1×',
}
const save = () => writeFileSync(out + '/run.json', JSON.stringify(record, null, 2) + '\n')
function step(label) {
  record.steps.push({ label, at: new Date(), observations: record.observations.length })
  save()
  console.log(id, label)
}
const button = (p, name) => p.getByRole('button', { name, exact: true })
const link = (p, name) => p.getByRole('link', { name, exact: true })
let browser, staff
const actors = new WeakMap()
async function page(actor, width = 1440, height = 900) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width, height },
    deviceScaleFactor: 1,
    hasTouch: width < 900,
    serviceWorkers: 'block',
  })
  const p = await context.newPage()
  actors.set(p, actor)
  p.setDefaultTimeout(15000)
  await p.context().route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === baseURL) return route.continue()
    record.blocked++
    return route.abort('blockedbyclient')
  })
  p.on('pageerror', (e) => record.errors.push({ actor, name: e.name }))
  p.on('response', (res) => {
    const path = new URL(res.url()).pathname
    if (!/^\/(?:api\/v1|student)\//.test(path)) return
    const req = res.request()
    const body = path.endsWith('/rooms/defense') || path.endsWith('/desk') ? req.postDataJSON() : null
    const headers = res.headers()
    record.observations.push({
      actor,
      at: new Date(),
      path,
      method: req.method(),
      action: body?.type ?? body?.action ?? body?.op,
      status: res.status(),
      requestId: headers['x-request-id'],
      noStore: headers['cache-control']?.includes('no-store'),
      version: headers['x-an-binh-version'],
      buildId: headers['x-build-id'],
      ms: req.timing().responseStart,
    })
  })
  return p
}
async function shot(p, state, caption) {
  assert(!record.captures.some((x) => x.state === state))
  await p.evaluate(() => document.fonts.ready)
  const { overflow, dpr } = await p.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    dpr: devicePixelRatio,
  }))
  const path = state + '.png'
  const sensitive = await p
    .locator('input[type=email],input[type=password]')
    .evaluateAll((list) => list.some((field) => field.value.length > 0))
  const bytes = await p.screenshot({
    path: out + '/' + path,
    animations: 'disabled',
    maskColor: '#525849',
    mask: [
      p.locator(
        (sensitive ? 'input[type=email],input[type=password],' : '') +
          '.de-modal form .de-answer input,.de-modal form label:has-text("Lời giải") textarea,.de-modal form label:has-text("Nguồn") textarea',
      ),
    ],
  })
  record.captures.push({
    caseId: journey,
    actor: actors.get(p),
    profile: target,
    browser: record.browser,
    viewport: p.viewportSize(),
    dpr,
    overflow,
    state,
    build: record.buildId,
    caption,
    path,
    sha256: sha(bytes),
    at: new Date(),
    review: 'CAPTURED',
  })
  save()
  assert(overflow <= 1, 'viewport overflow')
}
async function login(p, role) {
  assert.equal(new URL(p.url()).origin, baseURL)
  await p.getByLabel('Email', { exact: true }).waitFor()
  const person = staff.find((s) => s.role === role)
  await p.locator('input[name=email]').fill(person.email)
  await p.locator('input[name=password]').fill(person.password)
  const [login, me] = await Promise.all([
    p.waitForResponse((r) => r.url().endsWith('/api/v1/auth/login')),
    p.waitForResponse((r) => r.url().endsWith('/api/v1/me')),
    button(p, 'Đăng nhập').click(),
  ])
  assert.equal(login.status(), 200)
  assert.equal(me.status(), 200)
  assert.equal((await me.json()).data.role, role)
  const cookies = await p.context().cookies()
  const observed = cookies.map(({ domain, httpOnly, sameSite }) => ({
    sameHost: domain === '127.0.0.1',
    httpOnly,
    sameSite,
  }))
  record.cookieAttributes = observed
  const policy = await login.headerValue('set-cookie')
  const protectedCookie = observed.some(
    (c) => c.httpOnly && c.sameHost && ['Lax', 'Strict'].includes(c.sameSite),
  )
  const explicit =
    !!policy &&
    /;\s*HttpOnly/i.test(policy) &&
    /;\s*SameSite=(?:Strict|Lax)/i.test(policy) &&
    !/(?:;\s*)Domain=/i.test(policy)
  record.cookiePolicySource = protectedCookie ? 'context' : explicit ? 'response' : 'unknown'
  assert(protectedCookie || explicit)
  assert(await p.evaluate(() => document.cookie === ''))
}
const cleanup = async () => {
  if (browser) await browser.close()
}
for (const event of ['SIGINT', 'SIGTERM'])
  process.once(event, async () => {
    record.status = 'FAIL'
    record.error = { name: event }
    save()
    await cleanup()
    process.exit(1)
  })
try {
  step('verify')
  const get = (path) => fetch(baseURL + path, { redirect: 'error', signal: AbortSignal.timeout(8000) })
  const res = await get('/api/v1/auth/session')
  assert.equal(res.status, 200)
  const { data } = await res.json()
  assert(
    data.projectId === projectId &&
      data.profile === target &&
      data.browserOrigin === baseURL &&
      !data.authenticated,
  )
  assert.equal(res.headers.get('x-an-binh-version'), '2.3')
  record.buildId = res.headers.get('x-build-id')
  assert(record.buildId)
  record.htmlSha256 = sha(readFileSync('apps/web/dist/index.html'))
  assert.equal(sha(Buffer.from(await (await get('/')).arrayBuffer())), record.htmlSha256)
  record.manifestSha256 = sha(readFileSync('apps/web/dist/.vite/manifest.json'))
  staff = JSON.parse(readFileSync('.local/v23/private/' + target + '/accounts.json', 'utf8'))
  browser = await engines[name].launch()
  record.browser = name + ' ' + browser.version()
  await journeys[journey]({
    journey,
    record,
    baseURL,
    page,
    login,
    button,
    link,
    step,
    shot,
    name,
    target,
    out,
  })
  assert.equal(record.errors.length, 0)
  assert.equal(record.blocked, 0)
  record.status = 'PASS'
} catch (e) {
  record.status = 'FAIL'
  record.error = { name: e.name, code: e.code, locations: e.stack?.match(/[a-z]+\.mjs:\d+:\d+/g) }
  console.error(record.error)
  process.exitCode = 1
} finally {
  await cleanup()
  record.ended = new Date()
  save()
  console.log(record.status, out)
}
