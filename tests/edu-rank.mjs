import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs'
import { build } from 'esbuild'
export async function verifyBundle(state) {
  const { outputFiles } = await build({
    entryPoints: ['packages/game-rules/src/defense.ts'],
    platform: 'node',
    bundle: true,
    format: 'esm',
    write: false,
  })
  const { versions, durations } = await import(
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  )
  assert.deepEqual(state.pins, versions, 'Stale emulator worker')
  assert.deepEqual(durations, schedule)
}
const schedule = [360, 390, 420, 450, 480]
// Read the same legal purchase policy as the browser. No synthetic clock, private write or client score.
export async function campaign(solo, state, items, evidence, save) {
  const c = state.battle.campaign
  const plan = JSON.parse(fs.readFileSync('tests/fixtures/defense-play.json'))[c]
  const pin = state.release
  const act = async (action) =>
    (state = await solo('DO', { action, run: state.id, revision: state.revision }))
  const next = () => act({ type: 'NEXT' })
  await verifyBundle(state)
  assert.equal(state.pins.rules, '2.1')
  assert.ok(state.battle.combat)
  for (let w = 0; w < 5; w++) {
    while (['INTRO', 'PREVIEW', 'SETTLE'].includes(state.battle.phase)) await next()
    for (let tier = 0; tier < 3; tier++) {
      const slot = w * 3 + tier,
        q = state.question,
        item = items[15 * c + slot]
      assert.equal(q.tier, tier)
      assert.equal(q.prompt, item.prompt)
      assert.doesNotMatch(JSON.stringify(q), /correct|explanation|answer|rubric|source|secret/i)
      const good = true
      assert.ok(q.options.every((o, i) => o.text === item.options[i]))
      const selected = item.correctIndices.map((i) => q.options[i].id).reverse()
      await act({
        type: 'ANSWER',
        question: q.id,
        option: selected.length === 1 ? selected[0] : selected,
      })
      evidence.slots.push({
        c,
        w,
        tier,
        stt: item.stt,
        required: q.required,
        correct: state.feedback.correct,
        points: state.feedback.points,
        credits: state.feedback.credits,
      })
      assert.equal(state.feedback.correct, good)
      assert.equal(state.feedback.points, good ? [80, 120, 200][tier] : 0)
      assert.equal(state.feedback.credits, good ? [20, 30, 50][tier] : 0)
      await next()
    }
    for (const op of plan.ops.filter((op) => op.w === w)) {
      const action = { ...op }
      delete action.w
      await act(action)
    }
    await act({ type: 'START' })
    const starts = state.starts
    assert.equal(state.battle.phase, 'COUNTDOWN')
    assert.equal(starts - state.at, 3000)
    const initialRevision = state.revision
    const read = () => solo('READ', { run: state.id })
    await delay(Math.max(0, starts + 8200 - Date.now()))
    const mid = await read()
    assert.equal(mid.battle.phase, 'ACTIVE')
    assert.ok(mid.battle.tick > 0)
    assert.equal(mid.revision, initialRevision)
    await delay(Math.max(0, starts + schedule[w] * 100 - Date.now()))
    const [a, b] = await Promise.all([read(), read()])
    assert.equal(a.revision, initialRevision + 1)
    assert.equal(b.revision, a.revision)
    assert.deepEqual(a.battle, b.battle)
    assert.deepEqual(a.waves, b.waves)
    assert.equal(a.release, pin)
    assert.equal(a.battle.phase, w === 4 ? 'WON' : 'SETTLE')
    const result = a.waves[w]
    assert.ok(result.tick <= schedule[w] && result.tick > 0)
    assert.equal(result.total, result.prevented + result.leaked)
    assert.ok(result.combat)
    state = a
    evidence.waves ??= []
    evidence.waves.push({
      c,
      w,
      pin,
      starts,
      end: a.at,
      firstTick: mid.battle.tick,
      budget: schedule[w],
      result,
      revision: a.revision,
      parallelRevision: b.revision,
    })
    save()
    console.log('An Bình', c + 1, 'wave', w + 1, result.tick, state.battle.phase, state.battle.hp)
  }
  // defense-play.json retains V2.0 closing health. The same inputs on V2.1 follow the frozen C02 baseline.
  assert.equal(state.battle.hp, [53, 52, 20][c])
  assert.equal(state.wins.length, c + 1)
  assert.equal(state.wins[c].release, pin)
  const replay = await solo('REPLAY', { attempt: state.attempt })
  assert.deepEqual(replay.waves, state.waves)
  assert.deepEqual(replay.answers, state.answers)
  assert.equal(replay.record.phase, 'WON')
  assert.equal(replay.record.release, pin)
  evidence.replays ??= []
  evidence.replays.push({
    campaign: c,
    digest: replay.digest,
    waves: replay.waves.length,
    answers: replay.answers.length,
  })
  return state
}
export async function rank(solo, state, evidence) {
  assert.equal(evidence.waves.length, 15)
  const result = await solo('RANK', { run: state.id })
  const row = result.find((r) => r.id === state.id)
  assert.ok(row.rank >= 1)
  assert.deepEqual(row.score, state.score)
  const home = await solo('HOME')
  assert.equal(home.history.filter((r) => r.run === state.id && r.phase === 'WON').length, 3)
  assert.equal(home.history[0].total, row.score.total)
  const points = state.wins.reduce(
    (acc, w) => acc + w.correct.reduce((s, m, t) => s + m * [80, 120, 200][t], 0),
    0,
  )
  const hp = state.wins.reduce((s, w) => s + w.hp, 0)
  const defense = evidence.waves.reduce(
    (s, { result: r }) => s + Math.round((r.prevented * 200) / r.total),
    0,
  )
  const integrity = Math.round((hp * 1000) / 300)
  assert.equal(points, state.score.knowledge)
  assert.equal(defense, state.score.defense)
  assert.equal(integrity, state.score.integrity)
  assert.equal(points + defense + integrity, state.score.total)
  assert.equal(points, 6000)
  evidence.board = {
    pins: state.pins,
    release: state.release,
    rank: row.rank,
    score: row.score,
    expected: { points, hp, defense, integrity },
  }
}

const base = 'http://127.0.0.1:8774/api/v1'
assert.equal(fs.readFileSync('.qa-lab', 'utf8'), 'demo-ht-api22')
const user = await fetch(
  'http://127.0.0.1:11898/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo',
  {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ returnSecureToken: true }),
  },
)
assert.equal(user.status, 200)
const { idToken } = await user.json()
const { items, version } = JSON.parse(fs.readFileSync('.local/mln131/bank.json', 'utf8'))
items.sort((a, b) => a.campaign - b.campaign || a.wave - b.wave || a.tier - b.tier)
const evidence = { at: new Date(), base, version, slots: [], requests: [] }
const save = () => fs.writeFileSync(process.env.QA_DIR + '/rank.json', JSON.stringify(evidence, null, 2))
async function solo(op, input = {}) {
  const now = performance.now()
  const response = await fetch(base + '/defense', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
      Authorization: 'Bearer ' + idToken,
    },
    body: JSON.stringify({ op, ...input }),
  })
  const { data, requestId } = await response.json()
  evidence.requests.push({
    op: input.action?.type ?? op,
    method: 'POST',
    path: '/defense',
    actor: 'guest',
    fields: Object.keys(input.action ?? input),
    expected: 200,
    status: response.status,
    requestId,
    ms: performance.now() - now,
    phase: data?.battle?.phase,
  })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-request-id'), requestId)
  return data
}
try {
  let r = await solo('CREATE', { mode: 'solo', campaign: 0 })
  assert.equal(r.release, version)
  for (let c = 0; c < 3; c++) {
    if (c) r = await solo('DO', { revision: r.revision, run: r.id, action: { type: 'NEXT' } })
    r = await campaign(solo, r, items, evidence, save)
  }
  await rank(solo, r, evidence)
  assert.equal(new Set(evidence.slots.map((s) => s.stt)).size, 45)
  evidence.pass = true
  console.log('PASS', evidence.board)
} finally {
  evidence.end = new Date()
  save()
}
