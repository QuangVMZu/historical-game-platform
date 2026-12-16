import { call, identity, uuid, saveRun } from './room-client.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const [phase, run] = process.argv.slice(2)
assert.match(run, /^[a-z0-9-]+$/)
assert.ok(['before', 'after'].includes(phase))
const file = '.local/' + run + '.json'
const original = phase === 'before'
const record = original
  ? { email: uuid() + '@local.test', password: uuid(), key: uuid() }
  : JSON.parse(fs.readFileSync(file))
const login = await fetch(
  'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:' +
    (original ? 'signUp' : 'signInWithPassword') +
    '?key=local-emulator',
  {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: record.email, password: record.password, returnSecureToken: true }),
  },
)
assert.equal(login.status, 200)
const user = { role: 'player', jwt: (await login.json()).idToken }
if (original) {
  const session = await call(user, '/sessions', {
    chapter: 0,
    difficulty: 'standard',
    pace: 'short',
    mode: 'practice',
  })
  record.id = session.id
}
const url = '/sessions/' + record.id
const data = { revision: 0, command: { type: 'PLACE_SUPPORT', slot: 1, kind: 'LOGISTICS' } }
// Firestore export/import can reorder map keys. Preserve array order and every value.
const digest = (v) =>
  createHash('sha256')
    .update(
      JSON.stringify(v, (_, item) =>
        item && typeof item === 'object' && !Array.isArray(item)
          ? Object.fromEntries(
              Object.keys(item)
                .sort()
                .map((k) => [k, item[k]]),
            )
          : item,
      ),
    )
    .digest('hex')
if (!original) {
  const restored = await call(user, url)
  assert.deepEqual(restored, record.original)
  assert.equal(digest(restored), record.hash)
}
const result = await call(user, url + '/events', data, 200, record.key, phase + '-restore')
assert.equal(result.revision, 1)
assert.equal(result.state.supplies, 90)
const check = await call(user, url)
assert.deepEqual(check, result)
const defense = {}
if (process.env.DEFENSE === 'yes') {
  const api = (intent, key = uuid()) =>
    call(user, '/defense', intent, 200, key, 'restore-' + (intent.action?.type ?? intent.op))
  let r
  const act = (action, key) => api({ op: 'DO', run: r.id, revision: r.revision, action }, key)
  if (original) {
    r = await api({ op: 'CREATE', mode: 'tutorial', campaign: 0 })
    r = await act({ type: 'NEXT' })
    r = await act({ type: 'NEXT' })
    for (let i = 0; i < 3; i++) {
      r = await act({ type: 'ANSWER', question: r.question.id, option: null })
      r = await act({ type: 'NEXT' })
    }
    r = await act({ type: 'BUY', kind: 'MILITIA', site: 0 })
    r = await act({ type: 'START' })
    await new Promise((done) =>
      setTimeout(done, Math.max(100, r.starts + (r.battle.combat ? 36150 : 16150) - Date.now())),
    )
    r = await api({ op: 'READ', run: r.id })
    assert.equal(r.battle.phase, 'WON')
    record.attempt = r.attempt
    r = await api({ op: 'CREATE', mode: 'solo', campaign: 0 })
    r = await act({ type: 'NEXT' })
    r = await act({ type: 'NEXT' })
    record.request = { op: 'DO', run: r.id, revision: r.revision, action: { type: 'PAUSE' } }
    record.key2 = uuid()
  }
  const saved = await api(record.request, record.key2)
  const current = await api({ op: 'READ', run: saved.id })
  assert.deepEqual(saved, current)
  assert.ok(current.paused && current.question)
  const replay = await api({ op: 'REPLAY', attempt: record.attempt })
  assert.equal(replay.record.phase, 'WON')
  const home = await api({ op: 'HOME' })
  assert.equal(home.history[0].attempt, replay.record.attempt)
  Object.assign(defense, {
    solo: digest(saved),
    replay: digest(replay),
    history: digest(home.history),
    hp: replay.record.hp,
    waves: replay.waves.length,
    revision: saved.revision,
  })
  if (original) record.defense = defense
  else {
    assert.deepEqual(defense, record.defense)
    r = current
    const resumed = await act({ type: 'RESUME' })
    assert.equal(resumed.question.id, current.question.id)
    assert.equal(resumed.battle.credits, current.battle.credits)
  }
}
if (original) {
  record.hash = digest(check)
  record.original = check
  fs.writeFileSync(file, JSON.stringify(record), { mode: 0o600, flag: 'wx' })
} else {
  assert.equal(digest(result), record.hash)
  await call(user, url + '/events', data, 409, uuid())
  await call(await identity('guest'), url, null, 404)
}
const summary = {
  phase,
  defense,
  hash: record.hash,
  supplies: check.state.supplies,
  revision: check.revision,
}
console.log('Verified checkpoint', summary)
saveRun('recovery', summary)
