import type { Firestore, DocumentReference } from 'firebase-admin/firestore'
import { randomInt, createHash } from 'node:crypto'
import {
  type Room,
  type RoomView,
  roomIntent,
  makeRoom,
  enterRoom,
  expired,
} from '../../../packages/contracts/src/room'
import { type Role } from '../../../packages/contracts/src'
import { begin, type Save, type Preset } from '../../../packages/game-rules/src/campaign'
import { advance, terminal } from '../../../packages/game-rules/src/simulation'
import { summarize, chapterScore } from '../../../packages/game-rules/src/education'
import { aggregate, credit, rushScore } from '../../../packages/game-rules/src/modes'
import { issue } from './questions'
import { decorate, demo, selected } from './content'
import { consume } from './policy'
import { encode, restore, type Stored, emptyLearning } from './session'
import { reconcile, deferred, pushRoom, pushRow, row, roomRows, type PrivateRoom } from './projection'

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const stamp = (r: Room, now: number) => {
  r.updated = now
  r.revision++
}
import { check, fresh, join, control, code, account } from './room-core'
export { fresh, join, control }
export function syncClock(r: Room, now: number) {
  if (r.state === 'COUNTDOWN' && now >= r.starts) r.state = 'IN_PROGRESS'
  if (expired(r, now)) {
    if (r.state === 'LOBBY') r.state = 'CANCELLED'
    else if (r.state === 'IN_PROGRESS' || r.state === 'PAUSED') r.state = 'FINISHED'
  }
}
async function createSessions(p: PrivateRoom, db: Firestore, tx: RoomWrite) {
  const { room: r } = p,
    { chapter, pace, difficulty } = r.settings
  const bundle =
    r.version === 'demo-1'
      ? demo
      : ((await tx.get(db.doc('releases/' + r.version))).get('bundle') as typeof demo)
  check(bundle, 404)
  const draw = p.draw ?? randomInt(0, 2147483647)
  const preset: Preset = { chapter, pace, difficulty, mode: 'campaign' }
  for (const [uid, pid] of Object.entries(p.members)) {
    if (!r.roster.some((m) => m.id === pid && !m.watch)) continue
    const ref = db.collection('sessions').doc()
    const save: Save = {
      id: ref.id,
      pid,
      roomId: r.id,
      preset,
      revision: 0,
      state: begin(preset, p.seed),
      learning: emptyLearning(),
    }
    if (r.settings.game === 'survival') save.state.waves = r.settings.waves ?? 6
    if (r.settings.game === 'rush') {
      const pool = selected(bundle, chapter, true)
      save.learning!.rush = true
      save.learning!.current = issue(
        { ...pool[(draw * 3) % pool.length], timeLimitSeconds: 15 },
        r.starts,
        true,
      )
    }
    save.learning!.version = r.version
    if (r.version !== 'demo-1') decorate(save.learning!, bundle, chapter)
    p.sessions[uid] = ref.id
    tx.create(ref, { ...encode(save, uid, r.starts), draw })
    tx.create(ref.collection('events').doc('00000000'), {
      input: preset,
      ticks: 0,
      at: r.starts,
      seed: p.seed,
      rules: '1',
    })
    tx.create(db.doc('rooms/' + r.id + '/progress/' + pid), row(save, r.starts))
  }
}
async function finish(p: PrivateRoom, db: Firestore, tx: RoomWrite, now: number) {
  const r = p.room,
    at = Math.min(r.pauseAt || now, r.ends) - r.frozen
  const pairs = Object.entries(p.sessions)
  if (!pairs.length) return
  const docs = await tx.getAll(...pairs.map(([, id]) => db.doc('sessions/' + id)))
  for (const [i, doc] of docs.entries()) {
    const stored = doc.data() as Stored
    const s = restore(doc.id, stored, pairs[i][0])
    if (terminal(s.state)) continue
    const ticks = Math.max(0, Math.min(6000, Math.floor((at - stored.at) / 100)))
    s.state = advance(s.state, ticks)
    if (!terminal(s.state)) {
      s.state.phase = 'ABANDONED'
      s.state.notice = 'Phòng đã đóng.'
    }
    s.revision++
    s.learning!.current = null
    if (s.learning!.rush) s.state.tick = Math.max(0, Math.floor((at - r.starts) / 100))
    s.learning!.score = s.learning!.rush
      ? rushScore(s.learning!.history, s.state.tick)
      : summarize([chapterScore(s.state, s.learning!.history, s.preset.chapter)], 1)
    const saved = encode(s, stored.uid, at)
    tx.set(doc.ref, saved)
    tx.create(doc.ref.collection('events').doc(String(s.revision).padStart(8, '0')), {
      input: { type: 'END' },
      at,
      ticks,
    })
    tx.create(db.doc('results/' + s.id), { ...saved, completedAt: now })
    tx.set(db.doc('rooms/' + r.id + '/progress/' + s.pid), row(s, now))
  }
}
type View = Omit<RoomView, 'rows'>
function view(p: PrivateRoom, uid: string, now: number): View {
  const pid = account(p, uid)
  check(pid, 404)
  return { room: p.room, owner: p.owner === uid, pid, sessionId: p.sessions[uid] ?? null, now }
}
async function throttle(db: Firestore, uid: string, now: number) {
  const ref = db.doc('joinLimits/' + uid)
  await db.runTransaction(async (tx) => {
    const old = await tx.get(ref),
      limit = consume(now, old.data() as Parameters<typeof consume>[1], 12)
    check(limit, 429)
    tx.set(ref, limit)
  })
}
import { dispatch, type RoomWrite } from './dispatch'
export { dispatch }
async function nextRound(p: PrivateRoom, db: Firestore, tx: RoomWrite, now: number) {
  const r = p.room
  const refs = Object.values(p.sessions).map((id) => db.doc('results/' + id))
  const results = await tx.getAll(...refs)
  const points: Record<string, number> = {}
  for (const d of results) {
    const s = d.data() as Stored
    check(s.roomId === r.id)
    points[s.pid!] = credit({ phase: s.state.phase, score: s.learning.score! })
  }
  const ref = db.collection('rooms').doc()
  let c = code()
  for (let i = 0; (await tx.get(db.doc('roomCodes/' + c))).exists; i++) {
    check(i < 5)
    c = code()
  }
  const child = fresh(ref.id, c, p.owner, now, { ...r.settings, chapter: (r.settings.chapter + 1) % 3 })
  child.verifier = p.verifier
  child.salt = p.salt
  child.room.protected = r.protected
  child.members = { ...p.members }
  child.banned = [...p.banned]
  child.room.history = [...(r.history ?? []), { roomId: r.id, points }]
  child.room.version = r.version
  child.room.roster = structuredClone(r.roster)
  child.room.locked = true
  tx.create(db.doc('roomCodes/' + c), { id: ref.id })
  tx.create(ref, child)
  tx.create(ref.collection('changes').doc('1'), {
    actor: p.owner,
    at: now,
    state: 'LOBBY',
    type: 'ADVANCE',
  })
  r.next = ref.id
}
export async function rooms(
  db: Firestore,
  uid: string,
  role: Role,
  path: string,
  body: unknown,
  key: string | undefined,
  clock: () => number,
): Promise<RoomView> {
  const create = path === '/rooms',
    enter = path === '/rooms/join',
    read = !create && !enter && !path.endsWith('/commands')
  if (!read) check(key && /^[-a-zA-Z0-9]{12,80}$/.test(key), 400)
  const parsed = read ? null : (create ? makeRoom : enter ? enterRoom : roomIntent).safeParse(body)
  if (parsed) check(parsed.success, 400)
  if (create) check(role === 'host' || role === 'admin', 403)
  const hash = digest(parsed?.data ?? {}),
    receipt = db.doc('receipts/' + digest([uid, path, key]))
  if (enter && !(await receipt.get()).exists) await throttle(db, uid, clock())
  const hot = enter || !!(parsed?.data && 'type' in parsed.data && parsed.data.type === 'READY')
  const resolved = await dispatch(db, hot, async (tx) => {
    const old = read ? null : await tx.get(receipt)
    if (old?.exists) {
      check(old.get('hash') === hash)
      const cached = old.get('response') as View
      const p = (await tx.get(db.doc('rooms/' + cached.room.id))).data() as PrivateRoom
      if (p.owner === uid) check(role === 'host' || role === 'admin', 403)
      check(account(p, uid) || cached.pid === 'left', 404)
      return { p, output: cached, changed: false }
    }
    const now = clock()
    let ref: DocumentReference
    const input = parsed?.data
    if (enter && input && 'code' in input) {
      const codeRef = db.doc('roomCodes/' + input.code),
        lookup = await tx.get(codeRef)
      const refId = lookup.get('id') ?? (input.code === 'VNR202' ? 'VNR202SampleRoom0001' : null)
      check(refId, 404)
      ref = db.doc('rooms/' + refId)
    } else ref = create ? db.collection('rooms').doc() : db.doc('rooms/' + path.split('/')[2])
    let p: PrivateRoom,
      changed = true
    if (input && 'capacity' in input) {
      let candidate = code()
      for (let i = 0; i < 6 && (await tx.get(db.doc('roomCodes/' + candidate))).exists; i++) {
        check(i < 5)
        candidate = code()
      }
      const { phrase, ...settings } = input
      p = fresh(ref.id, candidate, uid, now, settings, phrase)
      const settingsDoc = await tx.get(db.doc('system/config'))
      check(settings.capacity <= (settingsDoc.get('capacity') ?? 50), 400)
      p.room.version = (await tx.get(db.doc('system/live'))).get('version') ?? 'demo-1'
      tx.create(db.doc('roomCodes/' + candidate), { id: ref.id })
    } else {
      const doc = await tx.get(ref)
      if (!doc.exists && enter && ref.id === 'VNR202SampleRoom0001')
        p = fresh(ref.id, 'VNR202', 'demo-host', now)
      else {
        check(doc.exists, 404)
        p = doc.data() as PrivateRoom
      }
      const prior = p.room.state
      if (p.owner === uid) check(role === 'host' || role === 'admin', 403)
      syncClock(p.room, now)
      const before = account(p, uid)
      if (input && 'code' in input) {
        check(role !== 'spectator' || input.watch, 403)
        const name = (await tx.get(db.doc('users/' + uid))).get('name') ?? 'Lữ khách'
        join(p, uid, input.watch, input.phrase ?? '', name)
      } else if (input && 'type' in input) {
        if (input.type === 'CONFIGURE')
          check(
            input.settings.capacity <= ((await tx.get(db.doc('system/config'))).get('capacity') ?? 50),
            400,
          )
        control(p, uid, role, input, now)
        if (input.type === 'NEXT') await nextRound(p, db, tx, now)
        if (input.type === 'START') await createSessions(p, db, tx)
      } else check(before, 404)
      changed = prior !== p.room.state || (!read && !(enter && before))
      if (changed) {
        if (['FINISHED', 'CANCELLED'].includes(p.room.state) && prior !== p.room.state)
          await finish(p, db, tx, now)
        stamp(p.room, now)
      }
    }
    const output =
      input && 'type' in input && input.type === 'LEAVE'
        ? { room: p.room, owner: false, pid: 'left', sessionId: null, now }
        : view(p, uid, now)
    if (changed) {
      tx.set(ref, p)
      tx.create(ref.collection('changes').doc(String(p.room.revision)), {
        actor: uid,
        at: now,
        state: p.room.state,
        type: create ? 'CREATE' : enter ? 'JOIN' : input && 'type' in input ? input.type : 'CLOCK',
      })
    }
    if (!read) tx.create(receipt, { hash, response: output })
    return { p, output, changed }
  })
  const { p, output, changed } = resolved
  if (changed || read || enter) await pushRoom(p).catch(deferred)
  const rows =
    output.pid !== 'left' && (read || p.room.state === 'FINISHED') ? await roomRows(db, p.room.id) : []
  if (read && output.owner && rows.length) await reconcile(p.room.id, rows).catch(deferred)
  else if (changed && p.room.state === 'FINISHED')
    await Promise.all(rows.map((r) => pushRow(p.room.id, r).catch(deferred)))
  const board = aggregate(output.room, rows)
  return { ...output, rows, ...(board.length ? { aggregate: board } : {}) }
}
