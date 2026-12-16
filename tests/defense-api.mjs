import fs from 'node:fs'
import assert from 'node:assert/strict'
import { identity, base, uuid } from './room-client.mjs'
import { verifyBundle } from './combat-api-pin.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { project } from '../packages/contracts/src/index.ts'
const combat = process.env.COMBAT_API
if (combat) assert.equal(fs.readFileSync('.qa-lab', 'utf8'), project)
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8088'
const app = combat ? initializeApp({ projectId: project }) : null,
  db = app ? getFirestore(app) : null
const persistence = []
const dir = process.env.QA_DIR ?? '.local/defense-tests'
fs.mkdirSync(dir, { recursive: true })
const items = process.env.AN_BINH
  ? JSON.parse(fs.readFileSync('.local/mln131/bank.json')).items
  : JSON.parse(fs.readFileSync('content/defense/demo.json'))
const evidence = [],
  user = await identity(),
  other = await identity(),
  viewer = await identity('spectator')
const entry = base + '/defense'
async function post(body, expect = 200, actor = user, key = uuid()) {
  const at = new Date(),
    t = performance.now()
  const resp = await fetch(entry, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(actor ? { Authorization: 'Bearer ' + actor.jwt } : {}),
    },
    body: JSON.stringify(body),
  })
  const { requestId, data, code } = await resp.json()
  const row = {
    id: 'DF-' + (evidence.length + 1),
    op: body.action?.type ?? body.op,
    actor: actor === user ? 'player' : actor === other ? 'other' : (actor?.role ?? 'none'),
    path: '/defense',
    nested: body.op === 'DO' ? Object.keys(body) : undefined,
    method: 'POST',
    fields: Object.keys(body.action ?? body),
    expected: expect,
    status: resp.status,
    code,
    requestId,
    at,
    ms: performance.now() - t,
  }
  if (data?.battle)
    Object.assign(row, {
      phase: data.battle.phase,
      rules: data.pins.rules,
      balance: data.pins.balance,
      combat: data.battle.combat?.ledger,
      tick: data.battle.tick,
      wave: data.battle.wave,
      hp: data.battle.hp,
      revision: data.revision,
      credits: data.battle.credits,
      points: data.battle.points,
    })
  evidence.push(row)
  assert.ok(requestId && requestId === resp.headers.get('x-request-id'))
  assert.ok([expect].flat().includes(resp.status), JSON.stringify(row))
  if (resp.status !== 200) {
    assert.equal(code, 'HT_' + resp.status)
    assert.equal(data, undefined)
  }
  if (data?.question)
    assert.doesNotMatch(
      JSON.stringify(data.question),
      /rubric|correct|explanation|source|uid|secret|token/i,
    )
  fs.writeFileSync(dir + '/http.json', JSON.stringify(evidence, null, 2))
  return data
}
let r
const read = async () => (r = await post({ op: 'READ', run: r.id }))
const cmd = (action) => ({ op: 'DO', run: r.id, revision: r.revision, action })
const send = async (action) =>
  (r = await post(cmd(typeof action === 'string' ? { type: action } : action)))
const start = { op: 'CREATE', mode: 'solo', campaign: 0 }
const audit = async (label) => {
  if (!db) return
  const doc = db.doc('defenseRuns/' + r.id)
  const [stored, events, receipts] = await Promise.all([
    doc.get(),
    doc.collection('events').get(),
    db.collection('defenseReceipts').where('result.id', '==', r.id).get(),
  ])
  const record = stored.get('run')
  assert.equal(record.revision, r.revision)
  assert.equal(record.battle.hp, r.battle.hp)
  assert.deepEqual(record.answers, r.answers)
  assert.deepEqual(record.waves, r.waves)
  assert.equal(events.size, r.revision + 1)
  assert.equal(receipts.size, events.docs.filter((e) => e.get('action') !== 'SETTLE').length)
  persistence.push({
    label,
    revision: r.revision,
    events: events.size,
    receipts: receipts.size,
    waves: r.waves.length,
    answers: r.answers.length,
    phase: r.battle.phase,
  })
}
const settle = async () => {
  const budget = r.pins.rules === '2.1' ? 360 + 30 * r.battle.wave : 160 + 10 * r.battle.wave
  await delay(Math.max(0, r.starts + budget * 100 - Date.now()))
  await read()
  assert.ok(
    r.waves.at(-1) && r.waves.at(-1).tick <= budget,
    'Missing server settlement by tick ' + budget + ', received ' + r.battle.tick,
  )
}
try {
  for (const q of [
    { op: 'HOME' },
    start,
    { op: 'REPLAY', attempt: 'A'.repeat(20) },
    { op: 'RANK', run: 'A'.repeat(20) },
    { op: 'READ', run: 'A'.repeat(20) },
  ]) {
    await post(q, 401, null)
    await post({ ...q, wrong: 1 }, 400)
    await post(q, 400, user, null)
  }
  const valid = 'a'.repeat(20)
  const variants = [
    { type: 'ANSWER', question: 'a'.repeat(24), option: null },
    { type: 'SELL', site: 0 },
    { type: 'UPGRADE', site: 0 },
    { type: 'BUY', site: 0, kind: 'MILITIA' },
    ...['NEXT', 'RETRY', 'ABANDON', 'START', 'PAUSE', 'RESUME'].map((type) => ({ type })),
  ]
  for (const action of variants) {
    const intent = { op: 'DO', run: valid, revision: 0, action }
    await post(intent, 401, null)
    await post({ ...intent, action: { ...action, extra: 'giá trị dư' } }, 400)
    await post(intent, 400, user, null)
    await post(intent, 404, viewer)
  }
  await post({ ...start, campaign: 1 }, 400)
  await post({ ...start, campaign: 3 }, 400)
  await post({ ...start, points: 10000 }, 400)
  await post({ op: 'HOME', foo: 'n'.repeat(4400) }, 400)
  const key = uuid()
  r = await post(start, 200, user, key)
  assert.deepEqual(await post(start, 200, user, key), r)
  await post({ ...start, mode: 'practice' }, 409, user, key)
  await post(start, 409)
  assert.equal(r.battle.credits, 120)
  if (combat) {
    await verifyBundle(r)
    assert.equal(r.pins.rules, '2.1')
    assert.ok(r.battle.combat)
    for (const field of [
      'hp',
      'unitHp',
      'score',
      'release',
      'clock',
      'result',
      'pins',
      'phase',
      'tick',
      'starts',
      'combat',
      'revision',
    ]) {
      await post({ ...start, [field]: 999 }, 400)
      await post(cmd({ type: 'NEXT', [field]: 999 }), 400)
    }
    await audit('forged fields rejected')
  }
  await post({ op: 'RANK', run: r.id }, 409)
  await post({ op: 'RANK', run: r.id }, 404, other)
  await post({ op: 'READ', run: r.id }, 404, viewer)
  await post(cmd({ type: 'NEXT' }), 404, other)
  for (const action of variants) await post(cmd(action), 404, other)
  await post(cmd({ type: 'START' }), 409)
  await post(cmd({ type: 'RESUME' }), 409)
  await send('NEXT')
  await send('NEXT')
  for (let i = 0; i < 3; i++) {
    const q = r.question,
      item = items.find((x) => x.prompt === q.prompt)
    assert.equal(i, q.tier)
    assert.deepEqual((await read()).question, q)
    const option = q.options.find((o) => (o.text === item.options[item.correct]) === (i !== 1))
    const data = cmd({ type: 'ANSWER', question: q.id, option: option.id })
    await post({ ...data, correct: true }, 400)
    await post(data, 404, other)
    const once = uuid()
    const [a, b] = await Promise.all([post(data, 200, user, once), post(data, 200, user, once)])
    assert.deepEqual(a, b)
    r = a
    await post(data, 409)
    await post(cmd(data.action), 409)
    const current = await read()
    assert.deepEqual(current.feedback, a.feedback)
    assert.equal(current.answers.length, i + 1)
    await audit('single answer ' + i)
    await send('NEXT')
  }
  assert.deepEqual([r.battle.credits, r.battle.points], [190, 280])
  await post(cmd({ type: 'BUY', site: 11, kind: 'REGULAR' }), 400)
  await post(cmd({ type: 'BUY', site: 1, kind: 'REGULAR', amount: 0 }), 400)
  const buy = { type: 'BUY', site: 1, kind: 'MILITIA' }
  await send(buy)
  await post(cmd(buy), 409)
  await send({ type: 'UPGRADE', site: 1 })
  await send({ type: 'BUY', site: 2, kind: 'REGULAR' })
  assert.equal(r.battle.credits, 92)
  const sell = cmd({ type: 'SELL', site: 1 })
  const pair = await Promise.all([post(sell, [200, 409]), post(sell, [200, 409])])
  assert.equal(pair.filter(Boolean).length, 1)
  await read()
  await post(cmd(sell.action), 409)
  assert.deepEqual(
    [r.battle.credits, r.battle.points, r.answers.length, r.battle.units.length],
    [116, 280, 3, 1],
  )
  await audit('one sale despite concurrent actions')
  await send('START')
  await post(cmd(buy), 409)
  await send('PAUSE')
  const old = r.starts
  await post(cmd({ type: 'PAUSE' }), 409)
  await send('RESUME')
  assert.ok(r.starts > old)
  await settle()
  await audit('server settlement')
  assert.equal(r.battle.phase, 'SETTLE')
  await send('NEXT')
  await send('ABANDON')
  await post(cmd({ type: 'NEXT' }), 409)
  await post({ op: 'REPLAY', attempt: r.attempt }, 404)
  r = await post({ ...start, mode: 'practice', campaign: 2 })
  const currentRules = r.pins.rules === '2.1'
  let waves = 0
  while (waves < (currentRules ? 5 : 2) && r.battle.phase !== 'LOST') {
    waves++
    await send('NEXT')
    await send('NEXT')
    for (let t = 0; t < 3; t++) {
      await send({ type: 'ANSWER', question: r.question.id, option: null })
      await send('NEXT')
    }
    await send('START')
    await settle()
  }
  assert.equal(r.battle.phase, 'LOST')
  const id = r.attempt
  const replay = await post({ op: 'REPLAY', attempt: id })
  assert.equal(replay.waves.length, currentRules ? waves : 2)
  assert.deepEqual(replay.waves, r.waves)
  await audit('terminal replay')
  await post({ op: 'REPLAY', attempt: id }, 404, other)
  await send('RETRY')
  assert.notEqual(id, r.attempt)
  assert.equal(r.battle.hp, 100)
  assert.equal(r.answers.length, 0)
  await audit('retry')
  const saved = await post({ op: 'HOME' })
  assert.equal(saved.practice.attempt, r.attempt)
  const page = await post({ op: 'HOME', after: saved.history[0].attempt })
  assert.deepEqual(page.history, saved.history.slice(1))
  await post({ op: 'HOME', after: saved.history[0].attempt }, 404, other)
  console.log('PASS', evidence.length, 'requests, exactly-once grade and sale, restore, loss and retry')
} finally {
  fs.writeFileSync(dir + '/http.json', JSON.stringify(evidence, null, 2))
  if (db) {
    fs.writeFileSync(dir + '/persistence.json', JSON.stringify(persistence, null, 2))
    await db.terminate()
    await deleteApp(app)
  }
}
