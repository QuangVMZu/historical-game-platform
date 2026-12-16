import { resolvePace } from '../../../packages/contracts/src/pacing24'
import { handle24, known24, visibleRoom } from './event-store24'
import { randomInt } from 'node:crypto'
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore'
import type { Role } from '../../../packages/contracts/src'
import { roomDefaults } from '../../../packages/contracts/src/room'
import { isAnBinh } from '../../../packages/contracts/src/defense-content'
import { versions, legacyVersions } from '../../../packages/game-rules/src/defense'
import {
  classroomIntent,
  schoolClock,
  pauseLimit,
  schoolSchedule,
  liveRoomPath,
  statuses,
  type Classroom,
  type ClassResult,
  type ClassIndex,
  type ClassView,
  type LiveClassRow,
  type TeacherRow,
  type ClassLookup,
  type ClassPulse,
} from '../../../packages/contracts/src/defense-room'
import { accepted, official, summary, type Accepted } from './defense-room-stats'
import { readDefenseRelease, assertDefensePublished, listDefenseReleases } from './defense-content'
import { control, join, fresh } from './room-core'
import { dispatch } from './dispatch'
import { mirror, reconcile, deferred, type PrivateRoom } from './projection'
import { consume } from './policy'
import { Failure } from './errors'
import { csv, workbook } from './report'
import {
  catchClock,
  createAttempt,
  ensure,
  move,
  play,
  personal,
  stop,
  progress,
  digest,
  rank,
  replay,
  type Attempt,
  type Deck,
} from './defense-room-state'

type School = PrivateRoom & { room: Classroom; results?: ClassResult[] }
const host = (role: Role) => role === 'host' || role === 'admin'
const member = (p: School, uid: string) => (Object.hasOwn(p.members, uid) ? p.members[uid] : undefined)
const pin = (content: string, rules = versions.rules) => ({
  ...(rules === legacyVersions.rules ? legacyVersions : versions),
  scoring: 'class-v2',
  content,
})
const pack = (a: Attempt, r: Classroom, at: number, prior: Accepted[] = []) => ({
  json: JSON.stringify(a),
  live: progress(a),
  index: a.index,
  lastSync: at,
  submitted: ['correct', 'wrong'].includes(a.slots.at(-1)?.outcome ?? ''),
  prior: JSON.stringify(prior),
  teacher: JSON.stringify(summary(a, r, at, prior)),
})
const previousChapters = (s?: DocumentSnapshot): Accepted[] => JSON.parse(s?.get('prior') ?? '[]')
const unpack = (s: DocumentSnapshot) => JSON.parse(s.get('json')) as Attempt
const board = (p: School) => ({ revision: p.room.revision, access: p.members, state: p.room })
const history = (db: Firestore, uid: string) => db.collection('defenseHistory/' + uid + '/rooms')
// Only the room's sealed grid is immutable. Never cache a role, submission, attempt,
// membership, or public projection. Bound memory per Firestore client and worker.
const immutable = new WeakMap<Firestore, Map<string, Deck>>()
async function sealed(db: Firestore, r: Classroom, load: () => Promise<DocumentSnapshot>) {
  let grids = immutable.get(db)
  if (!grids) {
    grids = new Map()
    immutable.set(db, grids)
  }
  const key = r.id + '/' + r.version
  const cached = grids.get(key)
  if (cached) return cached
  const data = (await load()).data() as Deck
  ensure(data?.version === r.version && data.items.length === (r.linked ? 45 : 15))
  if (grids.size >= 24) grids.delete(grids.keys().next().value!)
  grids.set(key, data)
  return data
}
async function records(
  db: Firestore,
  uid: string,
  role: Role,
  at: number,
  cursor?: string,
): Promise<ClassIndex> {
  let query = history(db, uid).orderBy('joined', 'desc')
  if (cursor) {
    const doc = await history(db, uid).doc(cursor).get()
    ensure(doc.exists, 404)
    query = query.startAfter(doc)
  }
  const { docs } = await query.limit(21).get()
  if (!docs.length) return { rooms: [] }
  const batch = await db.getAll(...docs.slice(0, 20).map((s) => db.doc('defenseRooms/' + s.id)))
  const rooms = batch.flatMap((d) => {
    const p = d.data() as School
    if (!member(p, uid) || (p.owner === uid && !host(role))) return []
    if (p.room.pacing) return [visibleRoom(p, uid)]
    catchClock(p.room, at)
    return [p.room]
  })
  return { rooms, ...(docs.length > 20 ? { cursor: docs[19].id } : {}) }
}
export function classRows(r: Classroom, rows: ClassResult[]) {
  return [
    [
      r.pacing ? 'Điểm cuối' : 'Điểm trận phòng',
      r.settings.title,
      r.code,
      'Phạm vi',
      r.linked ? 'Cả 3 chương' : r.settings.chapter + 1,
      r.versions.schema,
      r.versions.scoring,
      r.version,
      'Mã phòng',
      r.id,
      'Lần chốt',
      r.resultRevision ?? r.revision,
      'Bắt đầu',
      new Date(r.eventStarts ?? r.starts).toISOString(),
      'Kết thúc',
      new Date(r.finalizedAt ?? r.closedAt ?? r.ends).toISOString(),
    ],
    [
      'Sĩ số',
      rows.length,
      'Hoàn thành',
      rows.filter((x) => x.status === 'WON').length,
      'Thất bại',
      rows.filter((x) => x.status === 'LOST').length,
      'Đã dừng',
      rows.filter((x) => x.status === 'ABANDONED').length,
    ],
    [
      r.pacing ? 'Hạng cuối' : 'Hạng',
      'Biệt danh',
      'Kết quả',
      r.pacing ? 'Điểm cuối' : 'Điểm trận phòng',
      'Kiến thức',
      'Phòng thủ',
      'HP',
      'Đợt / 5',
      'Đúng',
      'Sai',
      'Bỏ qua',
      'Hết giờ',
      'Chưa trả lời',
      'Chưa phát',
      'Tổng số câu',
      'Ngăn được',
      'Lọt qua',
      'Mã kết quả',
      'Điểm đã tích lũy',
      'Đã nộp',
      'Đã xử lý',
      ...(r.pacing ? ['Đạt điểm lúc (UTC)', 'Lý do chốt'] : []),
      ...[1, 2, 3].map((n) => 'Chương ' + n + ' (K / D / HP / Kết quả)'),
    ],
    ...rows.map((x) => [
      x.rank ?? '—',
      x.name,
      statuses[x.status],
      x.score ?? '—',
      x.knowledge,
      x.defense,
      x.hp,
      x.wave + 1,
      x.correct,
      x.wrong,
      x.skipped,
      x.expired,
      x.unanswered,
      x.unissued,
      r.linked ? 45 : 15,
      x.prevented,
      x.leaked,
      x.digest,
      x.subtotal ?? 3 * (x.knowledge + x.defense),
      x.correct + x.wrong,
      (r.linked ? 45 : 15) - x.unissued,
      ...(r.pacing
        ? [
            new Date(x.scoreReachedAt!).toISOString(),
            r.stopReason === 'END' ? 'Đã dừng sớm' : 'Đã hoàn thành',
          ]
        : []),
      ...[0, 1, 2].map((n) => {
        const s =
          x.chapters?.find((c) => c.chapter === n) ?? (!r.linked && n === r.settings.chapter ? x : null)
        return s ? [s.knowledge, s.defense, s.hp, statuses[s.status]].join(' / ') : '—'
      }),
    ]),
  ]
}
async function throttle(db: Firestore, uid: string, now: number) {
  const ref = db.doc('defenseLimits/' + uid)
  await db.runTransaction(async (tx) => {
    const old = await tx.get(ref)
    const limit = consume(now, old.data() as Parameters<typeof consume>[1], 15)
    ensure(limit, 429)
    tx.set(ref, limit)
  })
}
type Outcome = {
  p: School
  output: ClassView
  changed: boolean
  rows: LiveClassRow[]
  replay?: ReturnType<typeof replay>
}
export async function defenseRoom(
  db: Firestore,
  uid: string,
  role: Role,
  body: unknown,
  key: string | undefined,
  now: () => number,
) {
  const parse = classroomIntent.safeParse(body)
  ensure(parse.success, 400)
  const cmd = parse.data,
    at = now()
  if (cmd.type === 'HISTORY') return records(db, uid, role, at, cmd.cursor)
  if (cmd.type === 'RELEASES') {
    ensure(host(role), 403)
    return listDefenseReleases(db)
  }
  const read = ['VIEW', 'REPLAY', 'EXPORT', 'MONITOR', 'PULSE', 'LOOKUP', 'PROJECT'].includes(cmd.type)
  ensure(read || (key && /^[-a-zA-Z0-9]{12,80}$/.test(key)), 400)
  const receipt = db.doc('defenseReceipts/' + digest([uid, key])),
    hash = digest(cmd)
  const collection = db.collection('defenseRooms')
  const index = db.collection('defenseCodes')
  if (cmd.type === 'LOOKUP') {
    await throttle(db, uid, at)
    const id = (await index.doc(cmd.code).get()).get('id')
    if (!id) throw new Failure(404, 'room')
    const r = (await collection.doc(id).get()).get('room') as Classroom
    if (!r.pacing) catchClock(r, at)
    const { title, chapter, capacity, allowSpectators } = r.settings
    return {
      title,
      pacing: r.pacing,
      chapter,
      capacity,
      allowSpectators,
      version: r.version,
      protected: r.protected,
      state: r.state,
      locked: r.locked,
      occupied: r.roster.filter((m) => !m.watch).length,
      linked: !!r.linked,
    } satisfies ClassLookup
  }
  if (cmd.type === 'CREATE') {
    ensure(host(role), 403)
    const p = await db.runTransaction(async (tx) => {
      const old = await tx.get(receipt)
      if (old.exists) {
        ensure(old.get('hash') === hash)
        return (await tx.get(collection.doc(old.get('id')))).data() as School
      }
      const config = await tx.get(db.doc('system/config'))
      ensure(cmd.capacity <= (config.get('capacity') ?? 50), 400)
      if (cmd.version) await assertDefensePublished(db, tx, cmd.version)
      const release = await readDefenseRelease(db, tx, cmd.version)
      const shared = isAnBinh(release.version)
      ensure(!cmd.linked || (shared && cmd.chapter === 0), 400)
      const items = release.items.filter(
        (i) => i.pool === (shared ? 'solo' : 'room') && (cmd.linked || i.campaign === cmd.chapter),
      )
      ensure(
        items.length === (cmd.linked ? 45 : 15) &&
          new Set(items.map((i) => i.campaign * 15 + i.wave * 3 + i.tier)).size === items.length,
      )
      const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
      const ref = collection.doc(),
        code = cmd.code ?? Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')
      ensure(!(await tx.get(index.doc(code))).exists)
      ensure(!(await tx.get(db.doc('roomCodes/' + code))).exists)
      const p = fresh(
        ref.id,
        code,
        uid,
        at,
        {
          ...roomDefaults,
          game: 'class',
          pace: 'full',
          title: cmd.title,
          chapter: cmd.chapter,
          capacity: cmd.capacity,
          allowSpectators: cmd.allowSpectators,
          difficulty: cmd.chapter === 0 ? 'easy' : cmd.chapter === 1 ? 'standard' : 'hard',
        },
        cmd.phrase,
      ) as School
      p.room.version = release.version
      p.room.locked = !!cmd.locked
      if (cmd.linked) {
        p.room.linked = true
        p.room.matchIds = Array.from({ length: 3 }, () => ref.collection('matches').doc().id)
      }
      p.room.versions = { ...pin(release.version), scoring: 'class-v2.4' }
      p.room.pacing = resolvePace(cmd.timing)
      p.room.standing = 0
      p.room.cuts = []
      p.room.pauseLog = []
      tx.create(ref, p)
      tx.create(ref.collection('sealed').doc('grid'), { version: release.version, items })
      tx.create(index.doc(code), { id: ref.id })
      tx.create(history(db, uid).doc(ref.id), { joined: at })
      tx.create(receipt, { hash, id: ref.id, at, type: cmd.type, revision: 1 })
      tx.create(ref.collection('changes').doc('1'), { actor: uid, at, type: cmd.type })
      return p
    })
    if (!p.room.pacing) await mirror(liveRoomPath(p.room.id) + '/snapshot', board(p)).catch(deferred)
    return {
      owner: true,
      room: p.room,
      pid: 'host',
      clock: schoolClock(p.room, at),
      now: at,
      receipt: { type: cmd.type, revision: 1 },
    }
  }
  let id: string,
    name = ''
  if (cmd.type === 'JOIN') {
    ensure(role !== 'spectator' || cmd.watch, 403)
    const [lookup, profile, old] = await db.getAll(index.doc(cmd.code), db.doc('users/' + uid), receipt)
    if (!old.exists) await throttle(db, uid, at)
    id = lookup.get('id')
    if (!id) throw new Failure(404, 'room')
    name = profile.get('name') ?? 'Lữ khách'
  } else id = cmd.id
  const ref = collection.doc(id),
    attempts = ref.collection('attempts'),
    match = (r: Classroom, chapter = r.settings.chapter) =>
      ref.collection('matches').doc(r.matchIds![chapter]),
    active = (r: Classroom) => (r.linked ? match(r).collection('attempts') : attempts),
    grid = ref.collection('sealed').doc('grid')
  const currentRoom = known24(db, id) ? undefined : await ref.get()
  if (currentRoom && !currentRoom.exists) throw new Failure(404, 'room')
  if (!currentRoom || currentRoom.get('room.pacing.version') === '2.4')
    return handle24(
      db,
      id,
      { uid, role, cmd, now, name, hash, key: read ? undefined : receipt.id },
      classRows,
    )
  ensure(cmd.type !== 'PROJECT' && cmd.type !== 'HOLD' && cmd.type !== 'BATTLE_READY', 400)
  const action = 'wave' in cmd
  const hot = cmd.type === 'JOIN' || cmd.type === 'READY'
  const {
    p,
    output,
    changed,
    rows,
    replay: recording,
  } = await dispatch<Outcome>(db, hot, async (tx) => {
    // The roster CAS writer records versions on individual reads. Keep the room
    // in that read set even when the authoritative grid is not needed.
    const [doc, mine, prior] = hot
      ? await Promise.all([tx.get(ref), undefined, tx.get(receipt)])
      : await tx.getAll(ref, attempts.doc(uid), ...(read ? [] : [receipt]))
    ensure(doc.exists, 404)
    const p = doc.data() as School,
      r = p.room,
      owner = p.owner === uid,
      before = member(p, uid)
    const expected = pin(r.version, r.versions.rules)
    ensure(
      Object.keys(expected).length === Object.keys(r.versions).length &&
        Object.entries(expected).every(([k, v]) => r.versions[k as keyof Classroom['versions']] === v),
    )
    if (owner) ensure(host(role), 403)
    const repeated = !read && prior!.exists
    if (repeated) ensure(prior!.get('hash') === hash)
    const leaving = cmd.type === 'LEAVE'
    if (cmd.type !== 'JOIN' && !(leaving && repeated)) ensure(before, 404)
    const previous = r.state
    catchClock(r, at)
    let carry: Record<string, Accepted[]> = {}
    const roster = !read && !repeated && !action
    let changed =
      r.state !== previous && (owner || r.state !== 'IN_PROGRESS' || previous !== 'COUNTDOWN')
    if (roster) {
      if (cmd.type === 'JOIN') {
        if (!before && !cmd.watch && isAnBinh(r.version)) ensure(cmd.nickname, 400)
        // Check the password and eligibility before testing a private roster name.
        // This in-memory change is only published after the transaction commits.
        join(p, uid, cmd.watch, cmd.phrase ?? '', name)
        if (!before && cmd.nickname && !cmd.watch) {
          const folded = cmd.nickname.toLocaleLowerCase('vi')
          if (r.roster.slice(0, -1).some((m) => m.name.toLocaleLowerCase('vi') === folded))
            throw new Failure(409, 'duplicate')
          r.roster.at(-1)!.name = cmd.nickname
        }
        if (!before) await tx.get(history(db, uid).doc(id))
      } else if (cmd.type === 'NEXT' || (cmd.type === 'END' && r.between)) {
        ensure(owner, 403)
        ensure(r.revision === cmd.revision && r.between && !p.results)
        if (cmd.type === 'NEXT') {
          carry = JSON.parse((await tx.get(match(r))).get('ledger'))
          r.settings.chapter++
          r.settings.difficulty = r.settings.chapter === 1 ? 'standard' : 'hard'
          r.starts = at + 3000
          r.ends = r.starts + schoolSchedule(r).duration
          r.frozen = r.pauseAt = 0
          r.pauseLog = []
          r.state = 'COUNTDOWN'
          delete r.closedAt
        }
        r.between = false
      } else {
        if (cmd.type === 'ARCHIVE') ensure(!r.between)
        if (cmd.type === 'CANCEL') ensure(!r.linked || !r.settings.chapter)
        if (cmd.type === 'READY') ensure(role !== 'spectator', 403)
        if (cmd.type === 'PAUSE') ensure(r.frozen < pauseLimit)
        if (cmd.type === 'RESUME' && r.pauseAt)
          r.pauseLog.push({ offset: r.pauseAt - r.starts - r.frozen, ms: at - r.pauseAt })
        if (cmd.type === 'END') r.closedAt = r.pauseAt || at
        if (
          cmd.type === 'VIEW' ||
          cmd.type === 'REPLAY' ||
          cmd.type === 'EXPORT' ||
          cmd.type === 'MONITOR' ||
          cmd.type === 'PULSE'
        )
          throw Error('Read command')
        control(p, uid, role, cmd, at)
        if (cmd.type === 'START') {
          r.eventStarts = r.starts
          r.ends = r.starts + schoolSchedule(r).duration
          for (const [actor, pid] of Object.entries(p.members)) {
            if (!r.roster.some((m) => m.id === pid && !m.watch)) continue
            p.sessions[actor] = pid
          }
        }
      }
      changed = changed || cmd.type !== 'JOIN' || !before
    }
    const pid = leaving ? 'left' : member(p, uid)
    ensure(pid, 404)
    if (cmd.type === 'EXPORT' || cmd.type === 'MONITOR') ensure(owner, 403)
    const current = active(r)
    const saved = (hot || r.linked) && p.sessions[uid] ? await tx.get(current.doc(uid)) : mine
    const historyRows = previousChapters(saved)
    const clock = schoolClock(r, at)
    const output: ClassView = { room: r, now: at, pid, owner, clock }
    const rows: LiveClassRow[] = []
    const closed = r.closedAt !== undefined
    let a = saved?.exists ? unpack(saved) : undefined
    const finalize = closed && !p.results && !r.between
    const deck = a || finalize ? await sealed(db, r, () => tx.get(grid)) : undefined
    if (action) {
      ensure(role !== 'spectator' && a, 403)
      if (!repeated) ensure(r.state === 'IN_PROGRESS')
    }
    if (finalize) {
      const targets = Object.keys(p.sessions).map((actor) => current.doc(actor))
      // A reconnect may be the first observer of a deadline. The roster CAS
      // writer requires individual reads before applying conditional updates.
      const all = hot
        ? await Promise.all(targets.map((target) => tx.get(target)))
        : await tx.getAll(...targets)
      const ledger: Record<string, Accepted[]> = {}
      const final = all.map((s) => {
        const next = unpack(s)
        move(next, r, deck!, clock.elapsed)
        stop(next, clock.elapsed)
        if (s.id === uid) a = next
        const previous = previousChapters(s)
        ledger[next.pid] = [...previous, accepted(next, r)]
        tx.set(s.ref, pack(next, r, at, previous))
        rows.push(progress(next))
        return official(next, r, ledger[next.pid])
      })
      if (r.linked) {
        if (cmd.type !== 'END' || previous !== 'FINISHED')
          tx.create(match(r), {
            parent: r.id,
            chapter: r.settings.chapter,
            starts: r.starts,
            ends: r.ends,
            closedAt: r.closedAt,
            frozen: r.frozen,
            pauseLog: r.pauseLog,
            ledger: JSON.stringify(ledger),
          })
        r.between = cmd.type !== 'END' && r.settings.chapter < 2
      }
      if (!r.between) {
        p.results = rank(final)
        r.resultRevision = r.revision + 1
        r.finalizedAt = at
      }
      changed = true
    }
    if ((cmd.type === 'START' || cmd.type === 'NEXT') && !repeated) {
      for (const [actor, player] of Object.entries(p.sessions)) {
        const start = createAttempt(r, player)
        tx.create(current.doc(actor), pack(start, r, at, carry[player]))
        rows.push(progress(start))
      }
    }
    if (a && !closed && r.state !== 'CANCELLED' && r.state !== 'ARCHIVED') {
      const revision = a.revision
      move(a, r, deck!, clock.elapsed)
      if (action && !repeated) {
        const delta = play(a, r, deck!, cmd, at)
        output.receipt = { type: cmd.type, revision: a.revision, ...(delta ? { delta } : {}) }
      }
      if (revision !== a.revision) tx.set(current.doc(uid), pack(a, r, at, historyRows))
      rows.push(progress(a))
    }
    if (a && role !== 'spectator') {
      output.play = personal(a, deck!, !!p.results)
      output.mine = summary(a, r, at, historyRows)
    }
    if (p.results) output.results = p.results
    let recording
    if (cmd.type === 'REPLAY') {
      ensure(a && role !== 'spectator', 403)
      ensure(p.results)
      const expected = p.results.find((row) => row.id === pid)!
      const child = r.linked ? accepted(a, r).row : expected
      if (r.linked)
        ensure(digest([r.id, ...historyRows.map((i) => i.row.digest), child.digest]) === expected.digest)
      recording = replay(a, r, deck!, child)
      // The replay shows the current child, while the report and the UI's
      // integrity check identify the single immutable event result.
      if (r.linked) recording = { ...recording, digest: expected.digest, score: expected.score }
    }
    if (changed) {
      r.revision++
      r.updated = at
      tx.set(ref, p)
      tx.create(ref.collection('changes').doc(String(r.revision)), {
        actor: uid,
        at,
        type: roster ? cmd.type : 'CLOCK',
        state: r.state,
      })
    }
    if (cmd.type === 'JOIN' && !before) tx.set(history(db, uid).doc(id), { joined: at })
    if (!read) {
      if (repeated) output.receipt = prior!.get('ack')
      else {
        output.receipt ??= { type: cmd.type, revision: r.revision }
        // Retain the V2.2 actor/key index. The fingerprint also binds the canonical
        // command (including room, operation, revision and prompt) to this attempt.
        tx.create(receipt, {
          hash,
          id,
          at,
          type: cmd.type,
          ...(a ? { attempt: a.id } : {}),
          ack: output.receipt,
        })
      }
    }
    return { p, output, changed, rows, replay: recording }
  })
  const path = liveRoomPath(id)
  const publish =
    cmd.type === 'VIEW' || changed || cmd.type === 'JOIN'
      ? mirror(path + '/snapshot', board(p)).catch(deferred)
      : undefined
  const r = p.room,
    current = active(r)
  const monitor = output.owner && (cmd.type === 'MONITOR' || cmd.type === 'VIEW')
  const restoring =
    output.owner && cmd.type === 'VIEW' && Object.keys(p.sessions).length > 0 && !rows.length
  let pulse: ClassPulse | undefined
  if (cmd.type === 'PULSE') {
    const window = schoolSchedule(r).windows[output.clock.index]
    const total = Object.keys(p.sessions).length
    let submitted = 0
    if (!r.closedAt && window?.phase === 'QUESTION') {
      const { docs } = await current.select('index', 'submitted').get()
      submitted = docs.filter((d) => d.get('index') === output.clock.index && d.get('submitted')).length
    }
    pulse = { submitted, total, now: at, revision: r.revision }
  }
  if (monitor) {
    // Read the accepted projection in one query. A disconnected client need
    // not send another command for its timeouts and losses to become visible.
    const { docs } = await current.select('live', 'teacher', 'index', 'submitted').get()
    output.pulse = {
      submitted:
        !r.closedAt && schoolSchedule(r).windows[output.clock.index]?.phase === 'QUESTION'
          ? docs.filter((d) => d.get('index') === output.clock.index && d.get('submitted')).length
          : 0,
      total: Object.keys(p.sessions).length,
      now: at,
      revision: r.revision,
    }
    if (restoring) rows.push(...docs.map((d) => d.get('live') as LiveClassRow))
    const live = new Map<string, TeacherRow>()
    const stale = docs.filter((d) => {
      const row = d.get('live') as LiveClassRow
      if (!d.get('teacher') || (row.status === 'PLAYING' && d.get('index') < output.clock.index))
        return true
      live.set(row.id, JSON.parse(d.get('teacher')))
      return false
    })
    if (stale.length) {
      const deck = await sealed(db, r, () => grid.get())
      const missing = await db.getAll(...stale.map((d) => d.ref))
      for (const d of missing) {
        const a = unpack(d)
        move(a, r, deck, output.clock.elapsed)
        live.set(a.pid, summary(a, r, d.get('lastSync') ?? r.updated, previousChapters(d)))
      }
    }
    output.teacher = r.roster
      .filter((m) => !m.watch)
      .map((m) => live.get(m.id) ?? summary(createAttempt(r, m.id), r, r.updated))
      .filter((row) => cmd.type !== 'MONITOR' || cmd.known?.[row.id] !== row.revision)
  }
  if (rows.length) {
    if (output.owner) output.progress = rows
    if (restoring) await reconcile(path, rows).catch(deferred)
    else
      await Promise.all(rows.map((row) => mirror(path + '/liveProgress/' + row.id, row).catch(deferred)))
  }
  await publish
  if (pulse) return pulse
  if (r.linked && output.play?.review && r.settings.chapter > 0 && !recording) {
    const previous = await db.getAll(
      ...r
        .matchIds!.slice(0, r.settings.chapter)
        .map((id) => ref.collection('matches').doc(id).collection('attempts').doc(uid)),
    )
    const deck = await sealed(db, r, () => grid.get())
    output.play.review = [
      ...previous.flatMap((d) => personal(unpack(d), deck, true).review!),
      ...output.play.review,
    ]
  }
  if (cmd.type === 'EXPORT') {
    ensure(p.results)
    const format = cmd.format === 'csv' ? csv : workbook
    return {
      file: format(classRows(p.room, p.results)).toString('base64'),
      name: p.room.code + '.' + cmd.format,
    }
  }
  return recording ?? output
}
