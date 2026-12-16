import type { Firestore } from 'firebase-admin/firestore'
import type { Role } from '../../../packages/contracts/src'
import {
  schoolClock,
  schoolSchedule,
  type ClassView,
  type Classroom,
  type ClassResult,
} from '../../../packages/contracts/src/defense-room'
import type { Projection24 } from '../../../packages/contracts/src/pacing24'
import {
  Event24,
  authorize,
  controller,
  standings,
  type Seats,
  type EventDoc,
  type Request24,
} from './event24'
import {
  ensure,
  digest,
  replay,
  personal,
  createAttempt,
  type Deck,
  type Attempt,
  result,
} from './defense-room-state'
import { summary } from './defense-room-stats'
import { csv, workbook } from './report'
import { Failure } from './errors'

type Request = {
  uid: string
  role: Role
  cmd: Request24
  now: () => number
  name: string
  hash: string
  key?: string
}
type Job = Request & { resolve: (v: unknown) => void; reject: (e: unknown) => void }
type Board = ReturnType<typeof standings>
type Cache = { revision: number; seats: Seats; deck: Deck; board: Board }
type Format = (r: Classroom, rows: ClassResult[]) => (string | number)[][]
type Store = { hot: Map<string, Cache>; queues: Map<string, Job[]> }
const stores = new WeakMap<Firestore, Store>()
export function forget24(db: Firestore, id: string) {
  const store = stores.get(db)
  if (store?.queues.has(id)) return false
  store?.hot.delete(id)
  return true
}
export const known24 = (db: Firestore, id: string) => stores.get(db)?.hot.has(id)
export function visibleRoom(p: EventDoc, uid: string) {
  const r = p.room
  return p.owner === uid ? r : { ...r, roster: r.roster.filter((m) => m.id === p.members[uid]) }
}
// Coalesce simultaneous writes. One transaction clock and ordered receipts per batch.
// Never reuse authorization or publish a candidate snapshot from an aborted attempt.
export function handle24(db: Firestore, id: string, item: Request, format: Format) {
  if (!stores.has(db)) stores.set(db, { hot: new Map(), queues: new Map() })
  const store = stores.get(db)!
  return new Promise((resolve, reject) => {
    const job = { ...item, resolve, reject }
    const pending = store.queues.get(id)
    if (pending) {
      pending.push(job)
      return
    }
    const queue = [job]
    store.queues.set(id, queue)
    async function drain() {
      const group = queue.splice(0, 80)
      try {
        await run(db, id, group, store, format)
      } catch (err) {
        for (const job of group) job.reject(err)
      }
      if (queue.length) setTimeout(drain, 2)
      else store.queues.delete(id)
    }
    setTimeout(drain, 9)
  })
}
async function run(db: Firestore, id: string, jobs: Job[], store: Store, format: Format) {
  const ref = db.doc('defenseRooms/' + id),
    players = ref.collection('participants24')
  const keys = [...new Set(jobs.flatMap((j) => j.key ?? []))]
  const previous = store.hot.get(id)
  const batch = await db.runTransaction(async (tx) => {
    const [root, ...receipts] = await tx.getAll(ref, ...keys.map((k) => db.doc('defenseReceipts/' + k)))
    ensure(root.exists, 404)
    const p = root.data() as EventDoc,
      r = p.room
    ensure(r.pacing?.version === '2.4' && r.versions.scoring === 'class-v2.4')
    const cache = previous?.revision === r.standing ? previous : undefined
    const deck = cache?.deck ?? ((await tx.get(ref.collection('sealed').doc('grid'))).data() as Deck)
    ensure(deck.version === r.version && deck.items.length === (r.linked ? 45 : 15))
    const restored: Seats = cache?.seats ?? {}
    if (!cache && Object.keys(p.sessions).length) {
      for (const d of (await tx.get(players)).docs) restored[d.id] = JSON.parse(d.get('json'))
      ensure(Object.keys(restored).length === Object.keys(p.sessions).length)
    }
    const at = jobs[0].now()
    const step = r.phase24
    const moving =
      step && (at >= step.deadline || step.index % 8 === 6 || r.state === 'PAUSED') && !p.results
    const event = new Event24(
      p,
      cache && (moving || keys.length) ? structuredClone(restored) : restored,
      deck,
    )
    event.due(at)
    const seen = new Map(receipts.filter((d) => d.exists).map((d) => [d.id, d.data()!]))
    const answers = jobs.map((j) => {
      const { cmd, uid, role, key, hash, name } = j
      try {
        const old = key ? seen.get(key) : undefined
        if (!old || cmd.type !== 'LEAVE') authorize(p, uid, role, cmd)
        if (!key) return {}
        if (old) {
          ensure(old.hash === hash && old.id === id)
          return { ack: old.ack as ClassView['receipt'] }
        }
        const before = p.members[uid]
        const ack = event.apply(uid, role, cmd, at, name)
        const data = { id, hash, ack, at, type: cmd.type }
        seen.set(key, data)
        tx.create(db.doc('defenseReceipts/' + key), data)
        if (cmd.type === 'JOIN' && !before)
          tx.set(db.doc('defenseHistory/' + uid + '/rooms/' + id), { joined: at })
        if (cmd.type === 'LEAVE') tx.delete(db.doc('defenseHistory/' + uid + '/rooms/' + id))
        return { ack }
      } catch (error) {
        if (!(error instanceof Failure)) throw error
        return { error }
      }
    })
    if (event.changed) {
      r.updated = at
      tx.set(ref, p)
      for (const uid of event.dirty) tx.set(players.doc(uid), { json: JSON.stringify(event.seats[uid]) })
      for (const child of event.finished) {
        const match = ref.collection('matches').doc(r.matchIds?.[child.room.settings.chapter] ?? id)
        tx.set(match, { room: child.room })
        for (const [uid, s] of Object.entries(child.seats))
          tx.set(match.collection('attempts').doc(uid), { json: JSON.stringify(s.a) })
      }
    }
    return { p, at, answers, seats: event.seats, deck }
  })
  const { p, seats, deck, at } = batch,
    r = p.room
  const board = previous?.revision === r.standing ? previous!.board : standings(p, seats)
  if (!store.hot.has(id) && store.hot.size >= 8) store.hot.delete(store.hot.keys().next().value!)
  store.hot.set(id, { revision: r.standing!, board, seats, deck })
  const clock = schoolClock(r, at),
    phase = schoolSchedule(r).windows[clock.index]?.phase
  const count = r.roster.filter((m) => !m.watch).length
  const pulse = {
    total: count,
    now: at,
    revision: r.revision,
    submitted:
      phase === 'QUESTION' && !r.closedAt
        ? Object.values(seats).filter(
            (s) =>
              s.a.index === clock.index && s.a.slots.at(-1)?.delta && s.a.slots.at(-1)?.option !== null,
          ).length
        : 0,
  }
  async function view(j: Job, i: number) {
    const { uid, role, cmd } = j,
      reply = batch.answers[i]
    if (reply.error) throw reply.error
    if (cmd.type !== 'LEAVE') authorize(p, uid, role, cmd)
    const owner = controller(p, uid, role),
      pid = p.members[uid] ?? 'left'
    if (cmd.type === 'PULSE') return pulse
    if (cmd.type === 'PROJECT') {
      return {
        revision: r.standing!,
        title: r.settings.title,
        chapter: r.settings.chapter,
        phase: r.between ? 'BREAK' : r.state === 'IN_PROGRESS' ? (phase ?? r.state) : r.state,
        paused: r.state === 'PAUSED',
        cancelled: r.state === 'CANCELLED' || (r.state === 'ARCHIVED' && !p.results),
        final: !!p.results,
        early: r.stopReason === 'END',
        rows: p.results
          ? p.results.map((x) => ({ rank: x.rank!, name: x.name, score: x.score! }))
          : board.shared,
      } satisfies Projection24
    }
    if (cmd.type === 'EXPORT') {
      ensure(p.results)
      return {
        file: (cmd.format === 'csv' ? csv : workbook)(format(r, p.results)).toString('base64'),
        name: r.code + '.' + cmd.format,
      }
    }
    const s = seats[uid],
      mine = p.results?.find((x) => x.id === pid)
    if (cmd.type === 'REPLAY') {
      ensure(s && mine, 403)
      const current = result(s.a, r)
      const sealedHash = r.linked
        ? digest([r.id, ...s.prior.map((x) => x.row.digest), current.digest])
        : current.digest
      ensure(sealedHash === mine.digest)
      const recorded = replay(s.a, r, deck, current)
      return { ...recorded, score: mine.score, rank: mine.rank!, digest: mine.digest }
    }
    const output: ClassView = {
      room: visibleRoom(p, uid),
      pid,
      owner,
      now: at,
      clock,
      size: count,
      receipt: reply.ack,
    }
    if (owner) {
      output.teacher = board.rows.length
        ? board.rows
        : r.roster.filter((m) => !m.watch).map((m) => summary(createAttempt(r, m.id), r, r.updated))
      output.pulse = pulse
      output.results = p.results
    } else if (s && r.state !== 'CANCELLED' && (r.state !== 'ARCHIVED' || mine)) {
      output.mine = board.byId.get(pid)
      output.play = { ...personal(s.a, deck, !!mine), battleReady: s.ready }
      if (mine) {
        output.results = [mine]
        if (r.linked && r.settings.chapter) {
          const previous = await db.getAll(
            ...r
              .matchIds!.slice(0, r.settings.chapter)
              .map((id) => ref.collection('matches').doc(id).collection('attempts').doc(uid)),
          )
          output.play.review = [
            ...previous.flatMap(
              (d) => personal(JSON.parse(d.get('json')) as Attempt, deck, true).review!,
            ),
            ...output.play.review!,
          ]
        }
      }
    }
    return output
  }
  await Promise.all(jobs.map((j, i) => view(j, i).then(j.resolve, j.reject)))
}
