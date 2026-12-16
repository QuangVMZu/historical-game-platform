// Supplemental E03 proof. Only the named database receives writes, including teacher actions.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { isDeepStrictEqual as equal } from 'node:util'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getAuth } from 'firebase-admin/auth'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { seedAnBinh } from '../../scripts/an-binh-seed.mjs'

const projectId = 'demo-ht-api22'
const lab = '.local/defense-api22/'
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const sha = (data) => createHash('sha256').update(data).digest('hex')
const verify = (ok, label) => {
  if (!ok) throw Error(label)
}
verify(readFileSync(lab + '.qa-lab', 'utf8') === projectId, 'Wrong lab')
const hub = await (await fetch('http://127.0.0.1:11801/emulators')).json()
for (const [name, port] of Object.entries({ auth: 11898, firestore: 11888 }))
  verify(hub[name]?.port === port && hub[name].host === '127.0.0.1', 'Wrong emulator ' + name)
Object.assign(process.env, {
  GCLOUD_PROJECT: projectId,
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:11888',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:11898',
})
const database = 'receipt-' + Date.now()
const proof = 'artifacts/qa/defense-v2_2/E03/' + database + '/'
mkdirSync(proof, { recursive: true })
const app = initializeApp({ projectId })
const db = getFirestore(app, database)
const apiSource = lab + 'apps/functions/src/api.ts'
const apiPath = resolve(lab + '.local/' + database + '.cjs')
await build({
  entryPoints: [apiSource],
  platform: 'node',
  bundle: true,
  packages: 'external',
  outfile: apiPath,
})
const { createApi } = createRequire(import.meta.url)(apiPath)
const seed = json('.local/mln131/bank.json')
const item = seed.items.find((r) => r.stt === 27)
const keys = [...item.correctIndices].reverse()
const report = {
  projectId,
  database,
  start: new Date(),
  bank: seed.digest,
  version: seed.version,
  bundle: sha(readFileSync(apiPath)),
  api: sha(readFileSync(apiSource)),
  script: sha(readFileSync(new URL(import.meta.url))),
  preview: 'http://127.0.0.1:8774',
  previewDigest: sha(readFileSync(lab + 'apps/web/dist/index.html')),
  fixture:
    'Playwright forwards API calls to local HTTP createApi using real Auth and a new named Firestore. Injected clock advances 40 s per first wave only.',
  checks: [],
  requests: [],
  grades: [],
  errors: [],
  pass: false,
}
const save = () => writeFileSync(proof + 'run.json', JSON.stringify(report, null, 2))
function check(ok, label) {
  report.checks.push({ label, ok: !!ok })
  save()
  verify(ok, label)
}
let clock = Date.now() - 120000
const api = createApi(getAuth(app), db, () => ++clock)
const server = createServer(async (req, res) => {
  const bytes = []
  for await (const x of req) bytes.push(x)
  req.rawBody = Buffer.concat(bytes)
  req.body = req.rawBody.length ? JSON.parse(req.rawBody) : {}
  req.path = new URL(req.url, 'http://127.0.0.1').pathname
  req.query = {}
  req.get = (k) => req.headers[k.toLowerCase()]
  res.set = (headers) => Object.entries(headers).forEach(([k, v]) => res.setHeader(k, v))
  res.status = (n) => {
    res.statusCode = n
    return res
  }
  res.json = (response) => {
    report.requests.push({
      method: req.method,
      path: req.path,
      operation: req.body.action?.type ?? req.body.action ?? req.body.op,
      status: res.statusCode,
      requestId: response.requestId,
      revision: response.data?.revision,
    })
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(response))
  }
  await api(req, res)
})
await new Promise((yes) => server.listen(0, '127.0.0.1', yes))
const base = 'http://127.0.0.1:' + server.address().port
report.http = base
const browser = await chromium.launch()
report.browser = browser.version()
const tokens = {}
async function login(actor) {
  const settings = json(lab + '.local/accounts.json').find((r) => r.role === actor)
  const method = settings ? 'signInWithPassword' : 'signUp'
  const res = await fetch(
    'http://127.0.0.1:11898/identitytoolkit.googleapis.com/v1/accounts:' + method + '?key=demo',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: settings?.email,
        password: settings?.password,
        returnSecureToken: true,
      }),
    },
  )
  const user = await res.json()
  check(res.ok && user.idToken && (!settings || user.localId === settings.uid), 'Real Auth ' + actor)
  tokens[actor] = user.idToken
  if (settings) {
    const path = 'roles/' + user.localId
    const role = (await getFirestore(app).doc(path).get()).get('role')
    check(role === actor, 'Verified original role ' + actor)
    await db.doc(path).create({ role })
  }
}
async function post(actor, body, key = randomUUID()) {
  const path = body.op === 'defenseContent' ? '/desk' : '/defense'
  const response = await fetch(base + '/api/v1' + path, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + tokens[actor],
      'Idempotency-Key': key,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const reply = await response.json()
  verify(response.ok && reply.data && reply.requestId, actor + ' ' + body.op + ' ' + response.status)
  return reply.data
}
const desk = (actor, action, fields) => post(actor, { op: 'defenseContent', action, ...fields })
const cmd = (r, action) => ({ op: 'DO', run: r.id, revision: r.revision, action })
const answer = (r) =>
  cmd(r, { type: 'ANSWER', question: r.question.id, option: keys.map((k) => r.question.options[k].id) })
async function reach(actor, version) {
  let r = await post(actor, { op: 'CREATE', campaign: 0, mode: 'solo' })
  const act = async (type, more) => (r = await post(actor, cmd(r, { type, ...more })))
  for (let wave = 0; wave < 2; wave++) {
    await act('NEXT')
    await act('NEXT')
    for (let n = 0; n < (wave ? 2 : 3); n++) {
      await act('ANSWER', { question: r.question.id, option: null })
      await act('NEXT')
    }
    if (!wave) {
      await act('START')
      clock += 40000
      r = await post(actor, { op: 'READ', run: r.id })
    }
  }
  check(
    r.release === version &&
      r.answers.length === 5 &&
      r.question.prompt === item.prompt &&
      r.question.required === 3,
    actor + ' STT 27 pinned',
  )
  return r
}
function grade(pre, result, label) {
  const diff = {
    label,
    version: result.release,
    answers: result.answers.length,
    points: result.battle.points - pre.battle.points,
    credits: result.battle.credits - pre.battle.credits,
    correct: result.feedback?.correct,
  }
  report.grades.push(diff)
  check(
    diff.answers === 6 &&
      diff.version === pre.release &&
      diff.correct &&
      diff.points === 200 &&
      diff.credits === 50 &&
      result.feedback.explanation === item.explanation,
    label,
  )
}
try {
  check((await seedAnBinh(db)).created, 'Isolated seed')
  for (const actor of ['editor', 'reviewer', 'before', 'after']) await login(actor)
  const p = await browser.newPage({ baseURL: report.preview, viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(12000)
  p.on('pageerror', (error) => report.errors.push(error.name))
  await p.route('**/api/v1/**', async (route) => {
    const response = await route.fetch({ url: base + new URL(route.request().url()).pathname })
    await route.fulfill({ response })
  })
  const loginResponse = p.waitForResponse((r) => r.url().includes('accounts:signUp'))
  await p.goto('/guest?next=/profile')
  await p.getByRole('button', { name: 'Vào với vai trò khách' }).click()
  tokens.held = (await (await loginResponse).json()).idToken
  await p.waitForURL('**/profile')
  const first = await reach('before', seed.version)
  const key = randomUUID()
  const early = await post('before', answer(first), key)
  grade(first, early, 'Before publication')
  const held = await reach('held', seed.version)
  await p.goto('/defense/play/' + held.id)
  const box = p.locator('.dv-question')
  await box.locator('h2').waitFor()
  await p.keyboard.press(String(keys[0] + 1))
  const selected = box.locator('input:checked')
  check(await selected.evaluate((el) => document.activeElement === el), 'Checkbox focused')
  await selected.evaluate((el) =>
    el.addEventListener('blur', () => (el.dataset.observedBlur = '1'), { once: true }),
  )
  await p.keyboard.press('Tab')
  check(
    await selected.evaluate((el) => document.activeElement !== el && el.dataset.observedBlur === '1'),
    'Native blur on Tab with one choice retained',
  )
  check(
    await p.getByRole('button', { name: 'Xác nhận', exact: true }).isDisabled(),
    'Incomplete answer cannot submit',
  )
  const original = (await desk('editor', 'read', { id: seed.version })).items
  const fields = { name: 'Kiểm thử E03', profile: 'an-binh', items: original }
  const { id } = (await desk('editor', 'save', { ...fields, revision: 0 })).draft
  const updated = original.map((x) => (x.stt === 27 ? { ...x, topic: x.topic + ' · E03' } : x))
  await desk('editor', 'save', { ...fields, items: updated, id, revision: 1 })
  await desk('editor', 'submit', { id, revision: 2 })
  await desk('reviewer', 'approve', { id, revision: 3, reason: 'Diễn tập bản riêng E03' })
  await desk('reviewer', 'publish', { id, revision: 4 })
  report.teacherVersion = id
  const changed = (await desk('reviewer', 'read', { id })).items
  const expected = updated.map((r) => (r.stt === 27 ? { ...r, revision: 2 } : r))
  check(
    equal(changed, expected),
    'Only STT 27 topic and revision changed, all original keys and text intact',
  )
  check(
    equal(await post('before', answer(first), key), early),
    'Original receipt unchanged across publication',
  )
  await p.reload()
  await selected.first().waitFor({ state: 'attached' })
  check(
    (await selected.count()) === 1 &&
      (await selected.inputValue()) === held.question.options[keys[0]].id,
    'One identical opaque choice after blur, publication and reload',
  )
  for (const k of keys.slice(1)) await p.keyboard.press(String(k + 1))
  await p.getByRole('button', { name: 'Xác nhận', exact: true }).click()
  await box.locator('.dv-answer[data-ok=true]').waitFor()
  grade(
    held,
    await post('held', { op: 'READ', run: held.id }),
    'Original open question after teacher publication',
  )
  const fresh = await reach('after', id)
  check(
    fresh.question.options.every(
      (o, k) => o.text === held.question.options[k].text && o.id !== held.question.options[k].id,
    ),
    'New scoped choices, unchanged A–D order',
  )
  const later = await post('after', answer(fresh))
  grade(fresh, later, 'New question under teacher version')
  await desk('reviewer', 'rollback', { current: id, version: seed.version })
  const saved = await post('after', { op: 'READ', run: fresh.id })
  check(
    saved.release === id &&
      equal(saved.answers, later.answers) &&
      equal(saved.feedback, later.feedback) &&
      equal(saved.battle, later.battle),
    'Rollback preserves result under teacher version',
  )
  check(
    (await db.doc('system/defenseContent').get()).get('version') === seed.version &&
      equal((await db.doc('defenseReleases/' + seed.version).get()).get('items'), seed.items),
    'Seed active and unchanged',
  )
  check(
    !report.errors.length && report.requests.every((r) => r.status === 200),
    'No browser errors or unexpected status',
  )
  report.pass = true
} finally {
  report.end = new Date()
  save()
  console.log(proof, report.pass, report.checks.length, report.requests.length)
  await browser.close()
  server.close()
  await deleteApp(app)
}
