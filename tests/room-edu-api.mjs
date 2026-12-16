import fs from 'node:fs'
import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
process.env.QA_DIR ??= 'artifacts/qa/defense-v2_2/E07'
process.env.ROOM_PROXY = 'preview'
const { probe, uuid, identity, delay, windows } = await import('./room-v2-client.mjs')
const { call, finish, details, record, folder } = probe('class-edu-contract', 'E07')
const projectId = process.env.GCLOUD_PROJECT
assert.match(projectId, /^demo-[a-z0-9-]+$/)
assert.match(process.env.FIRESTORE_EMULATOR_HOST ?? '', /^127\.0\.0\.1:\d+$/)
const app = initializeApp({ projectId }),
  db = getFirestore(app)
const bank = JSON.parse(fs.readFileSync('.local/mln131/bank.json', 'utf8'))
const options = (q, good = true) => {
  const item = bank.items.find((i) => i.prompt === q.prompt)
  assert.ok(q.options.every((o, i) => o.text === item.options[i]))
  const ids = item.correctIndices.map((i) => q.options[i].id).reverse()
  if (!good) ids[0] = q.options.find((o) => !ids.includes(o.id)).id
  return ids.length === 1 ? ids[0] : ids
}
const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const unique = () => Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')
let roleRef
try {
  const [host, admin, a, b, c, viewer, intruder, ephemeral] = await Promise.all(
    ['host', 'admin', 'guest', 'guest', 'guest', 'spectator', 'guest', 'guest'].map(identity),
  )
  const create = {
    type: 'CREATE',
    chapter: 0,
    capacity: 2,
    allowSpectators: true,
    title: 'Lớp An Bình A',
    version: bank.version,
    linked: false,
    code: unique(),
    locked: true,
    phrase: uuid(),
  }
  const play = {
    type: 'JOIN',
    code: create.code,
    phrase: create.phrase,
    nickname: '  Hà    Nội  ',
    watch: false,
  }
  const lookup = { type: 'LOOKUP', code: create.code.toLowerCase() }
  await call(host, { ...create, code: 'VNR202' }, 400, 'reserved')
  await call(host, { ...create, code: 'ABIOZ1' }, 400, 'ambiguous-code')
  await call(host, { ...create, version: 'mln131-an-binh-ch5-aaaaaaaaaaaaaaaaaaaa' }, 409, 'unpublished')
  await call(host, { ...create, linked: true, chapter: 2 }, 400, 'wrong-first-chapter')
  await call(admin, { ...create, linked: true, version: 'defense-demo-1' }, 400, 'legacy-linked')
  const first = await call(host, create)
  await call(admin, create, 409, 'no-overwrite')
  const { id, code } = first.room
  const second = await call(admin, {
    ...create,
    title: 'Lớp An Bình B',
    code: unique(),
    linked: true,
    locked: false,
  })
  const other = second.room.id
  details.rooms = [id, other]
  const view = { type: 'VIEW', id },
    monitor = { type: 'MONITOR', id },
    pulse = { type: 'PULSE', id },
    next = { type: 'NEXT', id, revision: first.room.revision }
  for (const intent of [lookup, monitor, pulse, next]) {
    await call(null, intent, 401, 'missing')
    await call(a, { ...intent, correct: 45 }, 400, 'untrusted-field')
    if (intent === lookup) continue
    await call(intruder, intent, 404, 'wrong-room')
  }
  await call(host, next, 400, 'missing-key', null)
  await call(host, next, 409, 'not-between')
  await call(intruder, { ...lookup, code: unique() }, 404, 'unknown')
  const info = await call(intruder, lookup)
  assert.deepEqual(Object.keys(info).sort(), [
    'allowSpectators',
    'capacity',
    'chapter',
    'linked',
    'locked',
    'occupied',
    'protected',
    'state',
    'title',
    'version',
  ])
  assert.equal(info.protected, true)
  assert.equal(info.locked, true)
  assert.equal(info.occupied, 0)
  await call(a, play, 409, 'locked')
  await call(host, { type: 'UNLOCK', id, revision: 1 })
  await call(a, { ...play, phrase: uuid() }, 403, 'passphrase')
  for (const nickname of [
    '',
    ' ',
    'x',
    'x'.repeat(25),
    '\u200b',
    '\u3164\u3164',
    'x\ny',
    '\tMinh',
    undefined,
  ])
    await call(intruder, { ...play, nickname }, 400, 'nickname-format')
  const k = uuid()
  const joined = await call(a, play, 200, 'nfc', k)
  assert.equal(joined.room.roster[0].name, 'Hà Nội')
  assert.equal((await call(a, play, 200, 'retransmit', k)).pid, joined.pid)
  await call(b, { ...play, nickname: 'HÀ NỘI' }, 409, 'duplicate-nfc')
  await call(b, { ...play, nickname: 'Ha Noi' })
  await call(intruder, { ...play, nickname: 'Thử lại' }, 409, 'full')
  const secondA = await call(c, { ...play, code: second.room.code })
  assert.notEqual(secondA.pid, joined.pid)
  assert.equal(secondA.room.roster[0].name, joined.room.roster[0].name)
  await call(a, { type: 'VIEW', id: other }, 404, 'foreign-event')
  await call(c, view, 404, 'foreign-event')
  await call(viewer, { ...play, watch: true })
  const before = await call(host, monitor)
  for (const actor of [viewer, a]) {
    await call(actor, monitor, 403, 'not-owner')
    await call(actor, next, 403, 'not-owner')
    await call(actor, { type: 'EXPORT', id, format: 'csv' }, 403, 'not-owner')
  }
  await call(admin, monitor, 404, 'different-host')
  await call(a, pulse, 200, 'aggregate-only')
  await call(host, { ...monitor, known: { x: 42 } }, 400, 'bad-revision-map')
  assert.deepEqual((await call(host, monitor)).teacher, before.teacher)
  assert.equal(before.teacher.length, 2)
  for (const actor of [a, b]) await call(actor, { type: 'READY', id, ready: true })
  await call(c, { type: 'READY', id: other, ready: true })
  const begin = async (actor, id) => {
    const { room } = await call(actor, { type: 'VIEW', id })
    return call(actor, { type: 'START', id, revision: room.revision })
  }
  const [opened, parallel] = await Promise.all([begin(host, id), begin(admin, other)])
  const wait = async (t) =>
    delay(Math.max(0, Math.max(opened.room.starts, parallel.room.starts) + t - Date.now() + 180))
  await call(intruder, { ...play, nickname: 'Học sinh' }, 409, 'late')
  assert.equal((await call(a, { type: 'JOIN', code, watch: false })).pid, joined.pid)
  record()
  await wait(5000)
  const left = await call(a, view),
    right = await call(c, { type: 'VIEW', id: other })
  assert.equal(left.mine.pending, 1)
  assert.equal(left.mine.totalSlots, 15)
  assert.equal(right.mine.totalSlots, 45)
  assert.notEqual(left.play.question.id, right.play.question.id)
  const answer = (v, opt) => ({
    type: 'ANSWER',
    id: v.room.id,
    wave: v.play.battle.wave,
    revision: v.play.revision,
    prompt: v.play.question.id,
    option: opt,
  })
  await call(a, answer(left, options(right.play.question)), 400, 'cross-attempt')
  const q1 = answer(left, options(left.play.question)),
    key = uuid()
  const accepted = await call(a, q1, 200, 'accepted', key)
  assert.equal(accepted.mine.provisional, 240)
  assert.equal(accepted.mine.submitted, 1)
  assert.equal((await call(a, q1, 200, 'retry', key)).mine.submitted, 1)
  const otherDash = await call(admin, { type: 'MONITOR', id: other })
  assert.equal(otherDash.teacher.length, 1)
  assert.equal(otherDash.teacher[0].submitted, 0)
  const closed = await call(admin, { type: 'END', id: other, revision: otherDash.room.revision })
  assert.equal(closed.results[0].unanswered, 1)
  assert.equal(closed.results[0].unissued, 44)
  assert.equal(closed.results[0].rank, null)
  assert.equal(closed.results[0].score, null)
  await call(admin, { type: 'NEXT', id: other, revision: closed.room.revision }, 409, 'closed-event')
  const merged = await call(host, monitor)
  assert.equal(merged.pulse.submitted, 1)
  const known = Object.fromEntries(merged.teacher.map((r) => [r.id, r.revision]))
  assert.equal((await call(host, { ...monitor, known })).teacher.length, 0)
  assert.deepEqual(Object.keys(await call(viewer, pulse)).sort(), [
    'now',
    'revision',
    'submitted',
    'total',
  ])
  assert.equal((await call(viewer, view)).teacher, undefined)
  await call(a, monitor, 403, 'live-nonowner')
  await call(a, { type: 'REPLAY', id }, 409, 'no-review')
  // Only this isolated anonymous fixture receives temporary privileges.
  const disposable = db.doc('roles/' + ephemeral.uid)
  assert.equal((await disposable.get()).exists, false)
  await disposable.create({ role: 'host' })
  roleRef = disposable
  const temp = { ...ephemeral, role: 'host' }
  const own = await call(temp, { ...create, code: unique() })
  const privateWatch = { type: 'MONITOR', id: own.room.id }
  await call(temp, privateWatch, 200, 'before-revocation')
  await roleRef.update({ role: 'player' })
  await call(ephemeral, privateWatch, 403, 'revoked-monitor')
  await call(ephemeral, { type: 'VIEW', id: own.room.id }, 403, 'revoked-owner')
  await roleRef.update({ role: 'host' })
  await call(temp, { type: 'CANCEL', id: own.room.id, revision: own.room.revision })
  await roleRef.delete()
  roleRef = undefined
  details.isolation = {
    roomCount: 2,
    duplicateNicknameAcrossRooms: true,
    privateMonitorRevoked: true,
    closedWithoutVictory: true,
  }
  record()
  const both = [a, b]
  const arrivals = async (offset) => {
    await wait(offset)
    return Promise.all(both.map((p) => call(p, view)))
  }
  const medium = await arrivals(30000)
  const skipped = await call(a, answer(medium[0], null))
  assert.equal(skipped.mine.skipped, 1)
  assert.equal(medium[1].mine.expired, 1)
  await call(b, answer(medium[1], options(medium[1].play.question)))
  const hard = await arrivals(55000)
  const perfect = await Promise.all(
    hard.map((v, i) => call(both[i], answer(v, options(v.play.question)))),
  )
  assert.equal(perfect[0].mine.provisional, 840)
  assert.equal(perfect[0].play.battle.credits, 190)
  const prep = await arrivals(80000)
  for (const [i, p] of both.entries()) {
    let current = prep[i]
    for (const { w, ...op } of JSON.parse(
      fs.readFileSync('tests/fixtures/defense-play.json', 'utf8'),
    )[0].ops.filter((op) => op.w === 0)) {
      current = await call(p, { ...op, id, revision: current.play.revision, wave: w })
    }
  }
  record()
  const target = windows.find((w) => w.wave === 1 && w.phase === 'QUESTION' && w.tier === 2)
  const firstPair = await arrivals(158000)
  for (const [i, p] of both.entries()) {
    const chosen = options(firstPair[i].play.question)
    await call(p, answer(firstPair[i], chosen))
  }
  const multi = await arrivals(target.start)
  const q = multi[0].play.question
  assert.ok(q.required === 2 || q.required === 3)
  const ids = options(q)
  const input = answer(multi[0], ids)
  for (const invalid of [
    [],
    ids[0],
    ids.slice(1),
    [...ids, ids[0]],
    ids.map(() => ids[0]),
    options(multi[1].play.question),
    ['A', 'B'],
  ]) {
    await call(a, { ...input, option: invalid }, 400, 'invalid-multi')
  }
  const still = await call(a, view)
  assert.equal(still.play.revision, multi[0].play.revision)
  assert.equal(still.mine.pending, 1)
  const same = uuid()
  const attempts = await Promise.all([
    call(a, input, [200, 409], 'two-tab', same),
    call(a, input, [200, 409], 'two-tab', same),
  ])
  assert.ok(attempts.some(Boolean))
  const once = await call(a, input, 200, 'multi-retry', same)
  assert.equal(once.play.battle.points - still.play.battle.points, 200)
  assert.equal(once.play.battle.credits - still.play.battle.credits, 50)
  assert.equal(once.mine.provisional - still.mine.provisional, 600)
  assert.equal(once.mine.correct - still.mine.correct, 1)
  await call(a, input, 409, 'already-earned')
  await call(a, { ...input, option: null }, 409, 'different-receipt', same)
  const wrong = await call(b, answer(multi[1], options(multi[1].play.question, false)))
  assert.equal(wrong.play.feedback.correct, false)
  assert.equal(wrong.play.feedback.credits, 0)
  assert.equal(wrong.mine.wrong, 1)
  const status = await call(host, monitor)
  assert.equal(status.pulse.submitted, 2)
  const request = { type: 'END', id, revision: status.room.revision },
    endKey = uuid()
  const final = await call(host, request, 200, 'close-once', endKey)
  assert.deepEqual((await call(host, request, 200, 'idempotent-close', endKey)).results, final.results)
  assert.deepEqual((await call(viewer, view)).results, final.results)
  assert.equal((await call(a, view)).play.review.length, 6)
  await call(host, { ...request, revision: final.room.revision }, 409, 'closed')
  const persisted = await db.doc('defenseRooms/' + id).get()
  assert.deepEqual(persisted.get('results'), final.results)
  assert.equal(persisted.get('room.resultRevision'), final.room.resultRevision)
  assert.equal((await db.collection('defenseRooms/' + id + '/attempts').get()).size, 2)
  details.multi = {
    correctSets: 1,
    wrongSets: 1,
    invalidRejected: 7,
    singleDelta: 600,
    finalRevision: final.room.resultRevision,
  }
  fs.writeFileSync(folder + '/outcomes.json', JSON.stringify(final.results, null, 2))
  finish()
} catch (e) {
  finish(e)
} finally {
  if (roleRef) await roleRef.delete()
  await deleteApp(app)
}
