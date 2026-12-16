import { readFileSync as read, writeFileSync as write } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createHash as hash, randomUUID } from 'node:crypto'
const dir = process.env.QA_DIR
const { items, version } = JSON.parse(read('.local/mln131/bank.json'))
const project = read('.qa-lab', 'utf8')
assert.ok(['demo-ht-play22', 'demo-ht-api22'].includes(project))
const hub = JSON.parse(read('firebase.json')).emulators.hub.port
const base = 'http://127.0.0.1:' + (7174 + 2 * (hub - 11001))
const { auth } = await (await fetch('http://127.0.0.1:' + hub + '/emulators')).json()
const report = {
  base,
  project,
  at: new Date(),
  version,
  server: hash('sha256').update(read('apps/functions/lib/index.js')).digest('hex'),
  requests: [],
  assertions: [],
}
const log = () => write(dir + '/http.json', JSON.stringify(report, null, 2))
const check = (ok, message) => {
  assert.ok(ok, message)
  report.assertions.push(message)
}
async function user() {
  const res = await fetch(
    'http://127.0.0.1:' + auth.port + '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ returnSecureToken: true }),
    },
  )
  assert.ok(res.ok)
  return (await res.json()).idToken
}
const actors = await Promise.all([user(), user(), user()])
async function call(actor, body, expected = 200, scenario = '', key = randomUUID()) {
  const now = performance.now()
  const reply = await fetch(base + '/api/v1/defense', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + actors[actor],
      'Idempotency-Key': key,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const { requestId, data, code } = await reply.json()
  const action = body.action?.type ?? body.op
  report.requests.push({
    actor: 'guest-' + actor,
    op: action,
    scenario,
    fields: Object.keys(body.action ?? body),
    method: 'POST',
    path: '/defense',
    expected,
    status: reply.status,
    requestId,
    ms: performance.now() - now,
    phase: data?.battle?.phase,
    schema: Object.keys(data ?? {}),
    revision: data?.revision,
    score: data?.battle?.points,
    answers: data?.answers?.length,
    credits: data?.battle?.credits,
  })
  log()
  assert.ok(
    requestId &&
      requestId === reply.headers.get('x-request-id') &&
      reply.headers.get('cache-control') === 'no-store',
  )
  assert.ok([expected].flat().includes(reply.status), scenario + ' HTTP ' + reply.status)
  if (!reply.ok) {
    assert.equal(code, 'HT_' + reply.status)
    assert.equal(data, undefined)
  }
  if (data?.question) {
    const q = data.question
    const row = items.find((i) => i.prompt === q.prompt)
    assert.ok(
      row &&
        data.release === version &&
        q.options.every((o, i) => o.text === row.options[i] && o.id.length === 24),
    )
    assert.equal(q.required, row.correctIndices.length)
    assert.ok(Object.keys(q).every((k) => ['prompt', 'id', 'options', 'required', 'tier'].includes(k)))
    assert.ok(q.options.every((o) => Object.keys(o).every((k) => ['id', 'text'].includes(k))))
  }
  return data
}
const cmd = (r, action) => ({ op: 'DO', run: r.id, revision: r.revision, action })
const respond = (r, option) => cmd(r, { type: 'ANSWER', option, question: r.question.id })
const next = (r) => cmd(r, { type: 'NEXT' })
async function reach(actor) {
  let r = await call(actor, { op: 'CREATE', campaign: 0, mode: 'solo' })
  for (let wave = 0; wave < 2; wave++) {
    r = await call(actor, next(r))
    r = await call(actor, next(r))
    for (let j = 0; j < 3; j++) {
      if (wave === 1 && j === 2) return r
      r = await call(actor, respond(r, null), 200, 'explicit skip')
      assert.ok(r.feedback.skipped && !r.feedback.correct)
      r = await call(actor, next(r))
    }
    r = await call(actor, cmd(r, { type: 'START' }))
    await wait(39500)
    r = await call(actor, { op: 'READ', run: r.id })
    assert.equal(r.battle.phase, 'SETTLE')
  }
}
try {
  const [one, two] = await Promise.all([reach(0), reach(1)])
  const row = items.find((x) => x.stt === 27)
  const chosen = (r) => row.correctIndices.map((i) => r.question.options[i].id).reverse()
  const correct = chosen(one),
    ids = chosen(two)
  check(
    one.question.prompt === row.prompt &&
      two.question.prompt === row.prompt &&
      correct.every((x) => !ids.includes(x)),
    '27 · identifiers distinct between sessions',
  )
  const invalid = [
    [],
    correct.slice(1),
    [...correct, correct[0]],
    [correct[0], correct[1], correct[0]],
    ids,
    [...correct.slice(0, 2), 'X'.repeat(24)],
    correct[0],
    false,
  ]
  for (const [i, option] of invalid.entries()) await call(0, respond(one, option), 400, 'invalid-' + i)
  await call(1, respond(one, correct), 404, 'foreign')
  const readOne = { op: 'READ', run: one.id }
  const opened = await call(0, readOne)
  check(
    opened.revision === one.revision &&
      opened.answers.length === 5 &&
      opened.feedback === null &&
      opened.battle.credits === one.battle.credits,
    '8 invalid sets and foreign user leave slot open',
  )
  const key = randomUUID()
  const data = respond(one, correct)
  const [r1, r2] = await Promise.all([
    call(0, data, 200, '27 reversed', key),
    call(0, data, 200, 'lost response', key),
  ])
  assert.deepEqual(r1, r2)
  check(
    r1.feedback.correct &&
      r1.answers.length === 6 &&
      r1.battle.points === one.battle.points + 200 &&
      r1.battle.credits === one.battle.credits + 50,
    '27 · one full hard award on replay',
  )
  await call(0, data, 409, 'old revision')
  await call(0, respond(one, null), 409, 'same key different payload', key)
  const ack = await call(0, readOne)
  check(
    ack.feedback.correct && ack.revision === r1.revision && ack.answers.length === 6,
    'refresh recovers original grade',
  )
  ids[1] = two.question.options.find((o) => !ids.includes(o.id)).id
  const wrong = respond(two, ids)
  const race = await Promise.all([
    call(1, wrong, [200, 409], 'tab-1'),
    call(1, wrong, [200, 409], 'tab-2'),
  ])
  const accepted = race.filter(Boolean)
  check(
    accepted.length === 1 &&
      !accepted[0].feedback.correct &&
      accepted[0].battle.credits === two.battle.credits &&
      accepted[0].battle.points === two.battle.points,
    '27 · replaced one choice, stale tab rejected, zero award',
  )
  const intro = await call(2, { op: 'CREATE', campaign: 0, mode: 'tutorial' })
  const study = await call(2, next(await call(2, next(intro))))
  const dry = await call(2, respond(study, study.question.options[0].id))
  const home = await call(2, { op: 'HOME' })
  check(
    dry.answers.length === 1 &&
      home.solo === null &&
      home.history.length === 0 &&
      home.tutorial.answers.length === 1 &&
      study.question.prompt === items.find((i) => i.stt === 1).prompt,
    'tutorial reuses first item in separate session',
  )
  report.pass = true
  console.log('PASS', report.requests.length, report.assertions)
} finally {
  report.end = new Date()
  log()
}
