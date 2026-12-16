import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, signInAnonymously, connectAuthEmulator } from 'firebase/auth'
import {
  getDatabase,
  forceWebSockets,
  connectDatabaseEmulator,
  ref,
  set,
  get,
  goOffline,
  remove,
  onDisconnect,
  onValue,
} from 'firebase/database'
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  getDoc,
  setDoc,
  terminate,
  setLogLevel,
} from 'firebase/firestore'
import { initializeApp as admin, deleteApp as close } from 'firebase-admin/app'
import { getFirestore as records } from 'firebase-admin/firestore'
import { probe, identity, settings, uuid, delay, duration } from './room-v2-client.mjs'

const { call, details, folder, finish } = probe('class-sdk')
const projectId = 'demo-hanh-trinh',
  host = '127.0.0.1',
  port = 9000
const ns = projectId + '-default-rtdb'
const expected = host + ':8088'
assert.ok(projectId.startsWith('demo-'))
if (process.env.FIRESTORE_EMULATOR_HOST) assert.equal(process.env.FIRESTORE_EMULATOR_HOST, expected)
process.env.FIRESTORE_EMULATOR_HOST = expected
const privateApp = admin({ projectId })
const db = records(privateApp)
const sessions = [],
  checks = []
forceWebSockets()
setLogLevel('silent')
async function account() {
  const app = initializeApp(
    { projectId, apiKey: 'local-emulator', databaseURL: 'https://' + ns + '.firebaseio.com' },
    uuid(),
  )
  const auth = getAuth(app)
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  const { user } = await signInAnonymously(auth)
  const rtdb = getDatabase(app)
  connectDatabaseEmulator(rtdb, '127.0.0.1', port)
  const fsdb = getFirestore(app)
  connectFirestoreEmulator(fsdb, host, 8088)
  sessions.push({ app, auth, rtdb, fsdb })
  return { uid: user.uid, jwt: await user.getIdToken(), role: 'guest', rtdb, fsdb }
}
function verified(label, start, method, path, actor, dataAssertion, outcome = 'PASS') {
  checks.push({
    label,
    outcome,
    operationId: 'SDK-ROOM-' + label,
    caseId: label,
    setup: 'demo, two guest contexts and revocable teacher',
    input: label,
    dataAssertion,
    verdict: 'PASS',
    actor,
    path,
    method,
    expected: outcome,
    status: outcome,
    elapsed: performance.now() - start,
    requestId: 'local-sdk-' + uuid(),
  })
}
async function denied(label, promise) {
  const start = performance.now()
  await assert.rejects(
    promise,
    (e) => /permission[ _-]denied/i.test(String(e)) || e.code === 'permission-denied',
  )
  const write = /^write|write$|presence$|check$/.test(label) && !label.startsWith('unrelated-')
  verified(
    label,
    start,
    write ? 'SET' : 'GET',
    /^(read|write)/.test(label) ? 'Firestore/' + label.split('/')[1] : 'RTDB/rooms/v2_{id}',
    label.startsWith('unrelated') ? 'outsider' : 'member',
    'Permission denied, SDK error callback',
    'PERMISSION_DENIED',
  )
}
async function mirror(path, verb = 'GET') {
  const response = await fetch('http://127.0.0.1:' + port + '/' + path + '.json?ns=' + ns, {
    method: verb,
    headers: { Authorization: 'Bearer owner' },
  })
  assert.ok(response.ok)
  return response.json()
}
let off, failed
try {
  const [teacher, student, intruder] = await Promise.all([identity(), account(), account()])
  const role = db.doc('roles/' + teacher.uid)
  assert.equal((await role.get()).exists, false)
  await role.create({ role: 'host' })
  teacher.role = 'host'
  const start = await call(teacher, { ...settings, capacity: 1 })
  const { id, code } = start.room
  const view = { type: 'VIEW', id },
    join = { type: 'JOIN', code, watch: false }
  const root = 'rooms/v2_' + id
  const member = await call(student, join)
  const sid = ref(student.rtdb, root + '/snapshot/state')
  const snapAt = performance.now()
  assert.equal((await get(sid)).val().revision, member.room.revision)
  verified(
    'read-state',
    snapAt,
    'GET',
    'RTDB/rooms/v2_{id}/snapshot/state',
    'member',
    'Revision matches authenticated HTTP',
  )
  for (const path of ['snapshot/access', 'snapshot', 'liveProgress', 'presence']) {
    await denied('unrelated-' + path, get(ref(intruder.rtdb, root + '/' + path)))
  }
  await denied('member/access', get(ref(student.rtdb, root + '/snapshot/access')))
  await denied(
    'member/progress-write',
    set(ref(student.rtdb, root + '/liveProgress/' + member.pid), { score: 10000 }),
  )
  await denied('member/room-write', set(sid, { state: 'FINISHED' }))
  await denied('member/host-presence', set(ref(student.rtdb, root + '/presence/host/' + uuid()), true))
  await denied('member/tab-check', set(ref(student.rtdb, root + '/presence/' + member.pid + '/x'), true))
  const tab = ref(student.rtdb, root + '/presence/' + member.pid + '/' + uuid())
  const tabAt = performance.now()
  await onDisconnect(tab).remove()
  await set(tab, true)
  assert.equal((await get(tab)).val(), true)
  await remove(tab)
  verified(
    'own-presence',
    tabAt,
    'SET/REMOVE',
    'RTDB/rooms/v2_{id}/presence/{pid}/{tab}',
    'member',
    'Write and read own presence, register disconnect removal',
  )
  for (const key of [
    'defenseRooms/' + id,
    'defenseRooms/' + id + '/sealed/grid',
    'defenseRooms/' + id + '/attempts/' + student.uid,
    'defenseHistory/' + student.uid + '/rooms/' + id,
    'defenseCodes/' + code,
    'defenseReceipts/' + uuid(),
  ]) {
    const target = doc(student.fsdb, key)
    await denied('read/' + key.split('/')[0], getDoc(target))
    await denied('write/' + key.split('/')[0], setDoc(target, { state: 'FINISHED' }))
  }
  const sealAt = performance.now()
  const sealed = (await db.doc('defenseRooms/' + id + '/sealed/grid').get()).data()
  assert.equal(sealed.items.length, 15)
  assert.equal(new Set(sealed.items.map((q) => q.wave * 3 + q.tier)).size, 15)
  verified(
    'sealed-grid',
    sealAt,
    'GET',
    'Firestore/defenseRooms/{id}/sealed/grid',
    'fixture-reader',
    '15 distinct coordinates',
    '15 coordinates',
  )
  await role.set({ role: 'player' })
  await call(teacher, view, 403, 'revoked-role')
  await role.set({ role: 'host' })
  const prior = await call(teacher, view)
  const restoreAt = performance.now()
  await mirror(root + '/snapshot', 'DELETE')
  assert.equal(await mirror(root + '/snapshot'), null)
  await call(teacher, view)
  assert.equal((await mirror(root + '/snapshot')).state.revision, prior.room.revision)
  verified(
    'repaired-projection',
    restoreAt,
    'DELETE/VIEW/GET',
    'RTDB/rooms/v2_{id}/snapshot',
    'fixture-reader',
    'Deleted projection restored at original revision',
  )
  const followAt = performance.now()
  let revision = 0
  off = onValue(
    sid,
    (s) => {
      revision = s.val()?.revision
    },
    () => {},
  )
  const key = uuid()
  const action = { type: 'READY', id, ready: true }
  const first = await call(student, action, 200, 'ready-write', key)
  const duplicate = await call(student, action, 200, 'ready-retry', key)
  assert.deepEqual(first.receipt, duplicate.receipt)
  await call(student, { ...action, ready: false }, 409, 'ready-conflict', key)
  const receipt = db.doc(
    'defenseReceipts/' +
      createHash('sha256')
        .update(JSON.stringify([student.uid, key]))
        .digest('hex'),
  )
  assert.deepEqual((await receipt.get()).get('ack'), first.receipt)
  const changed = await db.collection('defenseRooms/' + id + '/changes').get()
  assert.equal(changed.docs.filter((d) => d.get('type') === 'READY').length, 1)
  assert.equal(changed.docs.length, first.room.revision)
  verified(
    'one-receipt',
    followAt,
    'GET',
    'Firestore/defenseReceipts/{hash}',
    'fixture-reader',
    'Database receipt and same-key ACK equal, exactly one READY revision',
  )
  await delay(350)
  assert.equal(revision, prior.room.revision + 1)
  off()
  await call(teacher, { type: 'KICK', id, pid: member.pid, revision })
  assert.equal(revision, prior.room.revision + 1)
  verified(
    'listener-disposal',
    followAt,
    'ON/OFF',
    'RTDB/rooms/v2_{id}/snapshot/state',
    'member',
    'Observed READY and detached before KICK',
  )
  await denied('revoked-member', get(sid))
  await call(student, view, 404, 'revoked-member')
  await call(teacher, { type: 'CANCEL', id, revision: revision + 1 })
  await role.set({ role: 'player' })
  const c = await call(await identity('host'), { ...settings, allowSpectators: false })
  const room = db.doc('defenseRooms/' + c.room.id)
  const expiryAt = performance.now()
  // Change only an isolated test fixture to exercise an already-expired lobby.
  await room.update({ 'room.ends': Date.now() - 1 })
  await call(intruder, { ...join, code: c.room.code }, 409, 'expired-lobby')
  const expired = await call(await identity('host'), { type: 'VIEW', id: c.room.id })
  assert.equal(expired.room.state, 'CANCELLED')
  verified(
    'expired-fixture',
    expiryAt,
    'UPDATE/GET',
    'Firestore/defenseRooms/{id}',
    'fixture-reader',
    'Late join denied and owner sees expired lobby',
    'CANCELLED',
  )

  // A fresh synthetic match close to the final boundary. This fixture verifies
  // transaction contention only and is excluded from 1x browser and load results.
  const official = await identity('host')
  const race = await call(official, { ...settings, capacity: 1, title: 'T12 - Đồng thời' })
  const raceId = race.room.id
  const page = { type: 'VIEW', id: raceId }
  await call(student, { ...join, code: race.room.code })
  await call(intruder, { ...join, code: race.room.code, watch: true })
  const ready = await call(student, { type: 'READY', id: raceId, ready: true })
  await call(official, { type: 'START', id: raceId, revision: ready.room.revision })
  const timer = performance.now()
  const match = db.doc('defenseRooms/' + raceId)
  const end = Date.now() + 3200
  await match.update({ 'room.starts': end - duration, 'room.ends': end })
  const justBefore = await call(official, page)
  assert.equal(justBefore.clock.index, 39)
  assert.equal(justBefore.results, undefined)
  await delay(Math.max(0, end - Date.now() + 75))
  const final = await Promise.all(
    [official, student, intruder].map((actor) => call(actor, page, 200, 'concurrent-close')),
  )
  const expected = final[0]
  assert.equal(expected.clock.elapsed, duration)
  assert.equal(expected.results.length, 1)
  assert.equal(expected.results[0].status, 'LOST')
  for (const x of final) {
    assert.equal(x.room.revision, justBefore.room.revision + 1)
    assert.deepEqual(x.results, expected.results)
  }
  const journal = await match.collection('changes').get()
  assert.equal(journal.docs.filter((d) => d.get('state') === 'FINISHED').length, 1)
  const playback = await call(student, { type: 'REPLAY', id: raceId })
  assert.equal(playback.digest, expected.results[0].digest)
  details.concurrentClose = {
    revisions: final.map((v) => v.room.revision),
    digest: playback.digest,
    clock: expected.clock,
  }
  verified(
    'concurrent-close',
    timer,
    'VIEW/GET',
    'Firestore/defenseRooms/{id}/changes',
    'fixture-reader',
    'Three concurrent authenticated callers, one final revision and verified replay',
  )
  const invalidAt = performance.now()
  await match.update({ 'room.versions.balance': 'mismatched' })
  await call(official, page, 409, 'wrong-balance')
  assert.equal((await match.get()).get('room.revision'), expected.room.revision)
  await match.update({ 'room.versions.balance': expected.room.versions.balance })
  const restored = await call(official, page, 200, 'restored-pin')
  assert.deepEqual(restored.results, expected.results)
  verified(
    'wrong-balance',
    invalidAt,
    'UPDATE/VIEW/GET',
    'Firestore/defenseRooms/{id}',
    'fixture-reader',
    'Modified fixture pin blocked without revision change, original pin restored',
  )
} catch (e) {
  failed = e
} finally {
  off?.()
  details.sdkCount = checks.length
  fs.writeFileSync(folder + '/checks.json', JSON.stringify(checks, null, 2))
  finish(failed)
  for (const { app, auth, rtdb, fsdb } of sessions) {
    goOffline(rtdb)
    await terminate(fsdb)
    await auth.signOut()
    await deleteApp(app)
  }
  await db.terminate()
  await close(privateApp)
}
