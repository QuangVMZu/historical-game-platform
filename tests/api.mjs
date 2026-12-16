import fs from 'node:fs'
import { items } from './quiz-helper.mjs'
import assert from 'node:assert/strict'
import { initializeApp } from 'firebase/app'
import {
  initializeAuth,
  connectAuthEmulator,
  signInAnonymously,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
} from 'firebase/auth'
import { initializeApp as admin } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { routes, profile, project } from '../packages/contracts/src/index.ts'
const folder = (process.env.QA_DIR || '.local/qa') + '/api/'
const url = 'http://127.0.0.1:5001/demo-hanh-trinh/us-central1/api/api/v1'
const observations = []
const auth = initializeAuth(initializeApp({ projectId: project, apiKey: 'local-emulator' }))
connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
Object.assign(process.env, {
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8088',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
})
const local = admin({ projectId: project }),
  db = getFirestore(local),
  accounts = getAuth(local)
const staff = JSON.parse(fs.readFileSync('.local/accounts.json'))
async function sdk(id, action, expected = 'success') {
  const t = performance.now()
  let observed = 'success'
  try {
    await action()
  } catch (e) {
    observed = e.code
  }
  assert.equal(observed, expected)
  observations.push({
    operationId: 'API-AUTH-' + id,
    correlationId: 'SDK-' + crypto.randomUUID(),
    actor: id === 'logout' ? 'signed-in' : 'anonymous',
    method: 'SDK',
    caseId: id + '-' + expected,
    expected,
    observed,
    elapsed: performance.now() - t,
    at: new Date(),
    headers: 'redacted',
    body: 'redacted',
  })
}
import { roomDefaults } from '../packages/contracts/src/room.ts'
let sessionId = 'aaaaaaaaaaaaaaaaaaaa'
const actors = new Map()
async function send(index, caseId, expected, jwt, body, key, query = '') {
  const route = routes[index]
  const method = route?.method ?? 'GET',
    path = (route?.path ?? '/missing').replace('{id}', sessionId) + query
  const start = performance.now(),
    headers = {
      ...(jwt ? { Authorization: 'Bearer ' + jwt } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    }
  const r = await fetch(url + path, { method, headers, body: body ? JSON.stringify(body) : undefined })
  const data = await r.json()
  const event = {
    caseId,
    operationId: route?.id ?? 'unknown',
    actor: jwt ? (actors.get(jwt) ?? 'invalid') : 'none',
    intent:
      body?.command?.type ??
      body?.op ??
      body?.type ??
      (body?.next
        ? 'next'
        : body?.submit
          ? 'submit'
          : body?.select
            ? 'select'
            : body?.checkpoint
              ? 'checkpoint'
              : undefined),
    at: new Date(),
    method,
    path,
    expected,
    status: r.status,
    elapsedMs: performance.now() - start,
    headers: Object.keys(headers),
    body: body ? Object.keys(body) : null,
    correlationId: r.headers.get('x-request-id'),
    response: process.env.COMBAT_API
      ? {
          requestId: data.requestId,
          code: data.code,
          fields: Object.keys(data.data ?? data),
          revision: data.data?.revision,
          phase: data.data?.state?.phase,
          rules: data.data?.rules,
        }
      : data,
  }
  observations.push(event)
  assert.equal(r.status, expected, caseId + ' ' + JSON.stringify(event.response))
  assert.equal(data.requestId, event.correlationId)
  assert.match(data.requestId, /^[a-f0-9-]{36}$/)
  assert.doesNotMatch(JSON.stringify(data), /password|token|secret|stack|answer|@local|uid/i)
  if (expected !== 200) {
    assert.deepEqual(Object.keys(data).sort(), ['code', 'message', 'requestId'])
    assert.equal(data.code, 'HT_' + expected)
    assert.ok(data.message)
  } else if (index === 0) assert.deepEqual(data.data, { ready: true })
  else if (index === 3) {
    assert.deepEqual(Object.keys(data.data).sort(), ['roles', 'rooms', 'users'])
    assert.equal(data.data.roles, (await db.collection('roles').count().get()).data().count)
    for (const a of staff) assert.equal((await db.doc('roles/' + a.uid).get()).get('role'), a.role)
    assert.ok(data.data.rooms >= 1)
  } else if (index === 4) {
    assert.equal(data.data.stars.length, 3)
    assert.deepEqual(Object.keys(data.data).sort(), ['active', 'practice', 'stars'])
  } else if (index === 13) {
    assert.equal(data.data.rules, '1')
    assert.ok(data.data.events.length)
    assert.doesNotMatch(
      JSON.stringify(data.data),
      /response|rubric|attemptId|prompt|solution|explanation/,
    )
  } else if (index === 12) {
    assert.equal(data.data.catalog.length >= 3, true)
    assert.equal(data.data.page, 0)
    assert.ok(data.data.version)
    assert.doesNotMatch(JSON.stringify(data.data), /rubric|explanation|solution/)
  } else if (index === 14) {
    assert.deepEqual(data.data, { solo: null, practice: null, tutorial: null, history: [] })
  } else if (index === 15) {
    assert.deepEqual(data.data, { rooms: [] })
  } else if (index >= 8) {
    assert.deepEqual(Object.keys(data.data).sort(), ['now', 'owner', 'pid', 'room', 'rows', 'sessionId'])
    assert.match(data.data.room.id, /^[A-Za-z0-9]{20}$/)
    assert.match(data.data.room.code, /^[A-Z0-9]{6}$/)
    assert.ok(Number.isInteger(data.data.room.revision))
    assert.ok(Array.isArray(data.data.rows))
    assert.doesNotMatch(JSON.stringify(data.data), /verifier|salt|phrase|members|seed|banned/)
  } else if (index >= 5) {
    assert.match(data.data.id, /^[A-Za-z0-9]{20}$/)
    assert.ok(Number.isSafeInteger(data.data.revision))
    assert.ok(data.data.state.hp >= 0 && data.data.state.supplies >= 0)
    assert.deepEqual(Object.keys(data.data).sort(), ['id', 'learning', 'preset', 'revision', 'state'])
  } else profile.parse(data.data)
  event.schema = true
  return data.data
}
try {
  await send(0, 'ready', 200)
  await send(0, 'unexpected-query', 400, null, null, null, '?x=1')
  await send(-1, 'unknown', 404)
  for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]) {
    await send(i, 'anonymous-missing', 401)
    await send(i, 'invalid', 401, 'invalid')
    await send(i, 'bad-filter', 400, null, null, null, '?x=1')
  }
  const user = 'test' + crypto.randomUUID() + '@local.test',
    password = crypto.randomUUID()
  await sdk('register', () => createUserWithEmailAndPassword(auth, user, password))
  await sdk('logout', () => signOut(auth))
  assert.equal(auth.currentUser, null)
  await sdk(
    'register',
    () => createUserWithEmailAndPassword(auth, user, password),
    'auth/email-already-in-use',
  )
  await sdk(
    'login',
    () => signInWithEmailAndPassword(auth, user, crypto.randomUUID()),
    'auth/wrong-password',
  )
  await sdk('login', () => signInWithEmailAndPassword(auth, user, password))
  assert.equal(auth.currentUser.email, user)
  await sdk('logout', () => signOut(auth))
  await sdk('guest', () => signInAnonymously(auth))
  assert.equal(auth.currentUser.isAnonymous, true)
  const guest = await auth.currentUser.getIdToken(),
    uid = auth.currentUser.uid
  actors.set(guest, 'guest')
  assert.equal((await send(1, 'fresh', 200, guest)).role, 'player')
  await send(3, 'no-privilege', 403, guest)
  await send(14, 'defense home', 200, guest, { op: 'HOME' }, crypto.randomUUID())
  await send(15, 'defense history', 200, guest, { type: 'HISTORY' }, crypto.randomUUID())
  await send(12, 'catalog', 200, guest, { op: 'catalog' }, crypto.randomUUID())
  await send(12, 'foreign-admin', 403, guest, { op: 'audit' }, crypto.randomUUID())
  const name = { name: 'Đồi Thông', reduceMotion: true },
    key = crypto.randomUUID()
  for (const invalid of [
    {},
    { score: 999 },
    { role: 'admin' },
    { name: '<' },
    { name: '<script>' },
    { name: 'á'.repeat(33) },
    { reduceMotion: 1 },
    { name: 'x'.repeat(4097) },
  ])
    await send(2, 'invalid-shape', 400, guest, invalid, key)
  await send(2, 'missing-key', 400, guest, name)
  await send(2, 'bad-key', 400, guest, name, 'x')
  const pair = await Promise.all([1, 2].map((i) => send(2, 'concurrent-' + i, 200, guest, name, key)))
  assert.deepEqual(pair[0], pair[1])
  assert.equal(pair[0].revision, 1)
  await send(2, 'key-conflict', 409, guest, { name: 'Khác' }, key)
  assert.deepEqual(await send(1, 'read-back', 200, guest), pair[0])
  assert.deepEqual((await db.doc('users/' + uid).get()).data(), { ...name, revision: 1 })
  assert.equal((await db.collection('audit').where('actor', '==', uid).get()).size, 1)
  let teacher
  for (const a of staff) {
    await sdk('login', () => signInWithEmailAndPassword(auth, a.email, a.password))
    const ticket = await auth.currentUser.getIdToken()
    actors.set(ticket, a.role)
    if (a.role === 'host') teacher = ticket
    assert.equal((await send(1, 'own-' + a.role, 200, ticket)).role, a.role)
    await send(3, 'guard-' + a.role, a.role === 'admin' ? 200 : 403, ticket)
  }
  const other = await auth.currentUser.getIdToken()
  const classroom = await send(8, 'create room', 200, teacher, roomDefaults, crypto.randomUUID())
  sessionId = classroom.room.id
  await send(10, 'not enrolled', 404, guest)
  const enrolled = await send(
    9,
    'join competition',
    200,
    guest,
    { code: classroom.room.code, watch: false },
    crypto.randomUUID(),
  )
  assert.equal(enrolled.room.id, sessionId)
  assert.equal((await send(10, 'roster', 200, guest)).pid, enrolled.pid)
  assert.ok(
    (await send(11, 'ready', 200, guest, { type: 'READY', ready: true }, crypto.randomUUID())).room
      .roster[0].ready,
  )
  assert.equal((await db.doc('rooms/' + sessionId).get()).get('members.' + uid), enrolled.pid)
  const p = { chapter: 0, difficulty: 'standard', pace: 'short', mode: 'campaign' }
  const sessionKey = crypto.randomUUID()
  await send(5, 'missing key', 400, guest, p)
  await send(5, 'locked chapter', 403, guest, { ...p, chapter: 1 }, sessionKey)
  await send(5, 'invalid mode', 400, guest, { ...p, mode: 'ranked' }, sessionKey)
  await send(5, 'score injection', 400, guest, { ...p, score: 100 }, sessionKey)
  const first = await send(5, 'create', 200, guest, p, sessionKey)
  sessionId = first.id
  assert.deepEqual(await send(5, 'repeat create', 200, guest, p, sessionKey), first)
  assert.equal((await send(4, 'read progress', 200, guest)).active, sessionId)
  assert.equal((await send(4, 'other progress', 200, other)).active, null)
  assert.deepEqual(await send(6, 'owned', 200, guest), first)
  await send(6, 'foreign', 404, other)
  const place = { revision: 0, command: { type: 'PLACE_SUPPORT', slot: 1, kind: 'LOGISTICS' } }
  await send(7, 'foreign', 404, other, place, sessionKey)
  await send(7, 'bad intent', 400, guest, { ...place, ticks: 2000 }, sessionKey)
  await send(7, 'late sequence', 409, guest, { ...place, revision: 1 }, sessionKey)
  const placed = await Promise.all(
    [1, 2].map((i) => send(7, 'repeat-' + i, 200, guest, place, sessionKey)),
  )
  assert.deepEqual(placed[0], placed[1])
  assert.equal(placed[0].state.supplies, 90)
  await send(7, 'change key payload', 409, guest, { revision: 1, checkpoint: true }, sessionKey)
  await send(7, 'stale', 409, guest, place, crypto.randomUUID())
  await send(7, 'duplicate cell', 409, guest, { ...place, revision: 1 }, crypto.randomUUID())
  const event = (command, revision, expected = 200) =>
    send(7, command.type, expected, guest, { command, revision }, crypto.randomUUID())
  await event({ type: 'START_SEGMENT' }, 1)
  await event({ type: 'PAUSE' }, 2)
  await event({ type: 'RESUME' }, 3)
  const snap = await send(
    7,
    'checkpoint',
    200,
    guest,
    { revision: 4, checkpoint: true },
    crypto.randomUUID(),
  )
  assert.deepEqual(await send(6, 'restored', 200, guest), snap)
  await send(13, 'running replay', 409, guest)
  await event({ type: 'ABANDON' }, 5)
  await send(13, 'finished replay', 200, guest)
  await send(13, 'foreign replay', 404, other)
  await event({ type: 'START_SEGMENT' }, 6, 409)
  assert.equal((await db.doc('results/' + sessionId).get()).get('state.phase'), 'ABANDONED')
  assert.equal((await db.collection('sessions/' + sessionId + '/events').get()).size, 7)
  const uuid = () => crypto.randomUUID()
  const startStudy = { ...p, mode: 'practice', study: 3 }
  await send(5, 'cannot study ranked', 400, guest, { ...p, study: 1 }, uuid())
  let lesson = await send(5, 'issue practice', 200, guest, startStudy, uuid())
  sessionId = lesson.id
  const seen = new Set()
  for (let n = 0; n < 30; n++) {
    const q = lesson.learning.current
    assert.equal(q.expiresAt, null)
    assert.doesNotMatch(JSON.stringify(q), /solution|correct|explanation|rubric/)
    const row = items.find((r) => r.id === q.id)
    assert.equal(row.pool, 'practice')
    seen.add(row.type)
    const values = row.rubric.answers
    const response = ['short', 'fill'].includes(row.type)
      ? values[0]
      : values.map((v) => q.options.find((o) => o.label === v).id)
    const submit = { attemptId: q.attemptId, response }
    const intent = { revision: lesson.revision, submit }
    const key = uuid()
    if (n === 0) {
      await send(7, 'foreign quiz', 404, other, intent, key)
      await send(7, 'forged points', 400, guest, { ...intent, points: 9000 }, key)
      await send(
        7,
        'foreign option',
        400,
        guest,
        { ...intent, submit: { ...submit, response: ['unknown'] } },
        key,
      )
      await send(
        7,
        'wrong attempt',
        409,
        guest,
        { ...intent, submit: { ...submit, attemptId: uuid() } },
        key,
      )
      await send(
        7,
        'illegal start in study',
        409,
        guest,
        { revision: 0, command: { type: 'START_SEGMENT' } },
        key,
      )
    }
    const graded = await send(7, 'grade ' + row.type, 200, guest, intent, key)
    const outcome = graded.learning.history.at(-1)
    assert.equal(outcome.outcome, 'correct')
    assert.equal(outcome.explanation, row.rubric.explanation)
    assert.deepEqual(outcome.cards, [])
    if (n === 0) {
      assert.deepEqual(await send(7, 'quiz repeat', 200, guest, intent, key), graded)
      await send(7, 'quiz stale', 409, guest, intent, uuid())
      await send(7, 'quiz immutable', 409, guest, { ...intent, revision: graded.revision }, uuid())
      await send(
        7,
        'study reward',
        409,
        guest,
        { revision: graded.revision, select: { attemptId: q.attemptId, card: 'BASE' } },
        uuid(),
      )
    }
    if (!n) await send(7, 'wrong-next', 409, guest, { revision: graded.revision, next: uuid() }, uuid())
    lesson = await send(
      7,
      'next ' + row.type,
      200,
      guest,
      { revision: graded.revision, next: q.attemptId },
      uuid(),
    )
  }
  assert.equal(seen.size, 10)
  assert.equal(lesson.learning.current, null)
  assert.equal(lesson.state.supplies, 120)
  const live = await send(5, 'campaign quiz', 200, guest, p, uuid())
  sessionId = live.id
  await event({ type: 'START_SEGMENT' }, 0)
  await new Promise((resolve) => setTimeout(resolve, 10100))
  await send(7, 'foreign conference', 404, other, { revision: 1, checkpoint: true }, uuid())
  const opened = await send(7, 'conference 1', 200, guest, { revision: 1, checkpoint: true }, uuid())
  const q = opened.learning.current
  assert.ok(q.expiresAt)
  const options = q.options
  const rubric = items.find((r) => r.id === q.id).rubric
  const response = ['short', 'fill'].includes(q.type)
    ? rubric.answers[0]
    : rubric.answers.map((k) => options.find((o) => o.label === k).id)
  const payload = { revision: 2, submit: { attemptId: q.attemptId, response } }
  const answerKey = uuid()
  await send(
    7,
    'skip required conference',
    409,
    guest,
    { revision: 2, command: { type: 'START_SEGMENT' } },
    uuid(),
  )
  const both = await Promise.all(
    [1, 2].map((i) => send(7, 'credit duplicate ' + i, 200, guest, payload, answerKey)),
  )
  assert.deepEqual(both[0], both[1])
  assert.equal(both[0].state.supplies, opened.state.supplies + 10)
  const select = { attemptId: q.attemptId, card: 'LOGISTICS' },
    cardKey = uuid()
  await send(7, 'illegal card', 409, guest, { revision: 3, select: { ...select, card: 'BASE' } }, uuid())
  await send(7, 'foreign card', 404, other, { revision: 3, select }, uuid())
  const cards = await Promise.all(
    [1, 2].map((i) => send(7, 'card duplicate ' + i, 200, guest, { revision: 3, select }, cardKey)),
  )
  assert.deepEqual(cards[0], cards[1])
  assert.equal(cards[0].state.supplies, opened.state.supplies + 30)
  assert.equal(cards[0].state.tick, opened.state.tick)
  await send(7, 'reapply', 409, guest, { revision: 4, select }, uuid())
  await send(
    7,
    'changed receipt',
    409,
    guest,
    { revision: 3, select: { ...select, card: 'SHIELD' } },
    cardKey,
  )
  const persisted = await send(6, 'verify receipt', 200, guest)
  assert.deepEqual(persisted, cards[0])
  await db.doc('sessionLimits/' + uid).set({ start: Date.now(), count: 120 })
  await send(5, 'limit', 429, guest, p, crypto.randomUUID())
  await send(7, 'limit', 429, guest, place, crypto.randomUUID())
  await db.doc('limits/' + uid).set({ count: 30, start: Date.now() })
  await send(2, 'throttle', 429, guest, name, crypto.randomUUID())
  await accounts.updateUser(uid, { disabled: true })
  actors.set(guest, 'disabled')
  for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
    await send(i, 'disabled', 401, guest)
  assert.equal((await db.doc('users/' + uid).get()).get('revision'), 1)
  const open = JSON.parse(fs.readFileSync('docs/api/openapi.yaml'))
  const matrix = new Set(
    ['docs/qa/API_TEST_MATRIX.csv', 'docs/defense-v2/qa/API_TEST_MATRIX.csv'].flatMap((file) =>
      fs
        .readFileSync(file, 'utf8')
        .trim()
        .split(/\r?\n/)
        .slice(1)
        .map((line) => line.split(',')[0].replace(/^"|"$/g, '')),
    ),
  )
  assert.equal(Object.values(open.paths).flatMap(Object.keys).length, routes.length)
  for (const r of routes) {
    assert.equal(open.paths[r.path][r.method.toLowerCase()].operationId, r.id)
    assert.ok(matrix.has(r.id), r.id)
    assert.ok(observations.some((o) => o.operationId === r.id && o.status === 200))
  }
  console.log(
    'PASS',
    observations.length,
    'observations, receipt concurrency, persisted once, one audit record, disabled account refused, contract inventory verified',
  )
} finally {
  for (const path of ['requests', 'responses', 'results'])
    fs.mkdirSync(folder + path, { recursive: true })
  fs.writeFileSync(folder + 'results/observations.json', JSON.stringify(observations, null, 2))
  fs.writeFileSync(
    folder + 'requests/redacted.json',
    JSON.stringify(
      observations.map(({ method, path, caseId, headers, body }) => ({
        method,
        path,
        caseId,
        headers,
        body,
      })),
      null,
      2,
    ),
  )
  fs.writeFileSync(
    folder + 'responses/safe.json',
    JSON.stringify(
      observations.map(({ caseId, response, observed }) => ({ caseId, response, observed })),
      null,
      2,
    ),
  )
  await db.terminate()
}
