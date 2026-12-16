import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { randomUUID, createHash } from 'node:crypto'
const out = process.env.QA_DIR,
  original = '../defense-play21',
  projectId = 'demo-ht-api22'
assert.equal(fs.readFileSync('.qa-lab', 'utf8'), projectId)
assert.equal(fs.readFileSync(original + '/.qa-lab', 'utf8'), 'demo-ht-play21')
const hub = await (await fetch('http://127.0.0.1:11801/emulators')).json()
assert.equal(hub.firestore.port, 11888)
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:11888'
const app = initializeApp({ projectId })
const db = getFirestore(app),
  fixture = getFirestore(app, 'old-' + Date.now())
const prior = original + '/apps/functions/src/defense.ts'
const source = createHash('sha256').update(fs.readFileSync(prior)).digest('hex')
const stored = JSON.parse(fs.readFileSync('../../artifacts/qa/defense-v2_1/C09/buildF/source.json'))
  .hashes['apps/functions/src/defense.ts']
assert.equal(source, stored)
const bundle = await build({
  entryPoints: [prior],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  packages: 'external',
  write: false,
})
const mod = '.local/legacy-' + Date.now() + '.cjs'
fs.writeFileSync(mod, bundle.outputFiles[0].contents)
const { defense } = (await import(pathToFileURL(mod).href)).default
const browser = await chromium.launch()
const baseURL = 'http://127.0.0.1:8774'
const p = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 } })
const evidence = {
  projectId,
  baseURL,
  source,
  at: new Date(),
  browser: browser.version(),
  scenario:
    'V2.1 original handler, named Firestore with test clock. V2.2 actual browser and API, fresh guest.',
  captures: [],
  requests: [],
}
p.on('response', (r) => {
  if (!r.url().endsWith('/api/v1/defense')) return
  evidence.requests.push({
    op: r.request().postDataJSON().op,
    status: r.status(),
    requestId: r.headers()['x-request-id'],
  })
})
async function shot(state) {
  await p.screenshot({ path: out + '/' + state + '.png' })
  evidence.captures.push({
    path: state + '.png',
    route: new URL(p.url()).pathname,
    at: new Date(),
    state,
  })
}
try {
  await p.goto('/guest?next=/profile')
  const login = p.waitForResponse((r) => r.url().includes('accounts:signUp'))
  await p.getByRole('button', { name: 'Vào với vai trò khách' }).click()
  const uid = (await (await login).json()).localId
  assert.ok(uid && !(await db.doc('defenseHomes/' + uid).get()).exists)
  let now = Date.now() - 120000
  const call = (body) => defense(fixture, uid, body, randomUUID(), () => now++)
  let r = await call({ op: 'CREATE', mode: 'tutorial', campaign: 0 })
  const act = async (action) => (r = await call({ op: 'DO', run: r.id, revision: r.revision, action }))
  const next = () => act({ type: 'NEXT' })
  await next()
  await next()
  for (let i = 0; i < 3; i++) {
    await act({ type: 'ANSWER', question: r.question.id, option: null })
    await next()
  }
  await act({ type: 'START' })
  now += 40000
  r = await call({ op: 'READ', run: r.id })
  assert.equal(r.battle.phase, 'WON')
  const last = r
  r = await call({ op: 'CREATE', mode: 'solo', campaign: 0 })
  await next()
  await next()
  assert.equal(r.release, 'defense-demo-1')
  assert.equal(r.pins.rules, '2.1')
  const batch = db.batch()
  for (const k of [
    'defenseHomes/' + uid,
    'defenseHomes/' + uid + '/history/' + last.attempt,
    'defenseRuns/' + last.id,
    'defenseRuns/' + r.id,
    'defenseReplays/' + last.attempt,
  ]) {
    const snapshot = await fixture.doc(k).get()
    assert.ok(snapshot.exists)
    batch.create(db.doc(k), snapshot.data())
  }
  await batch.commit()
  await p.goto('/defense/play/' + r.id)
  await p.locator('.dv-question h2').waitFor()
  assert.ok((await p.locator('.dv-question h2').textContent()) === r.question.prompt)
  await shot('restored')
  await p.reload()
  await p.locator('.dv-question h2').waitFor()
  assert.deepEqual(
    await p.locator('.dv-question input').evaluateAll((els) => els.map((el) => el.value)),
    r.question.options.map((o) => o.id),
  )
  await p.keyboard.press('a')
  await p.keyboard.press('Enter')
  await p.locator('.dv-answer').waitFor()
  await p.goto('/defense')
  await p.getByRole('button', { name: 'Phát lại', exact: true }).click()
  await p.getByRole('button', { name: 'Đến cuối' }).click()
  await p.getByText(/Đã đối chiếu/).waitFor()
  await p.waitForFunction(() => document.querySelector('.df-surface canvas')?.dataset.sites)
  await shot('replay')
  const storedRun = (await db.doc('defenseRuns/' + r.id).get()).get('run')
  assert.equal(storedRun.answers.length, 1)
  assert.equal(storedRun.release, r.release)
  assert.deepEqual(storedRun.pins, r.pins)
  assert.ok(evidence.requests.every((x) => x.status === 200))
  Object.assign(evidence, {
    hp: last.battle.hp,
    restoredAnswers: storedRun.answers.length,
    release: r.release,
    pins: r.pins,
    pass: true,
  })
  console.log('PASS', r.release, r.pins.rules, last.battle.hp)
} finally {
  fs.writeFileSync(out + '/compat.json', JSON.stringify(evidence, null, 2))
  await browser.close()
  await deleteApp(app)
}
