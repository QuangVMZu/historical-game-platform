import type { Role } from '../../../packages/contracts/src'
import {
  schoolClock,
  schoolSchedule,
  pauseLimit,
  type Classroom,
  type ClassroomIntent,
  type TeacherRow,
  type ClassResult,
  type ClassView,
} from '../../../packages/contracts/src/defense-room'
import { toTime, type SharedRow } from '../../../packages/contracts/src/pacing24'
import { advance, waveTicks } from '../../../packages/game-rules/src/defense'
import { createAttempt, ensure, move, play, stop, type Deck, type Attempt } from './defense-room-state'
import { accepted, summary, official, type Accepted } from './defense-room-stats'
import { control, join } from './room-service'
import type { PrivateRoom } from './projection'
import { Failure } from './errors'

export type EventDoc = PrivateRoom & { room: Classroom; results?: ClassResult[]; podium?: SharedRow[] }
export type Seat = {
  a: Attempt
  prior: Accepted[]
  reached: number
  score: number
  ready: boolean
  last: number
}
export type Seats = Record<string, Seat>
export type Request24 = Exclude<ClassroomIntent, { type: 'CREATE' | 'RELEASES' | 'HISTORY' | 'LOOKUP' }>
export const controller = (p: EventDoc, uid: string, role: Role) =>
  p.owner === uid && (role === 'host' || role === 'admin')
export function authorize(p: EventDoc, uid: string, role: Role, cmd: Request24) {
  if (p.banned.includes(uid)) throw new Failure(403, 'removed')
  if (
    uid === p.owner ||
    [
      'PROJECT',
      'MONITOR',
      'EXPORT',
      'START',
      'CANCEL',
      'HOLD',
      'END',
      'PAUSE',
      'RESUME',
      'NEXT',
      'KICK',
      'LOCK',
      'UNLOCK',
      'ARCHIVE',
    ].includes(cmd.type)
  )
    ensure(controller(p, uid, role), 403)
  if (cmd.type !== 'JOIN') ensure(Object.hasOwn(p.members, uid), 404)
  if (role === 'spectator')
    ensure(
      cmd.type === 'JOIN' ? cmd.watch : !('wave' in cmd || ['REPLAY', 'READY'].includes(cmd.type)),
      403,
    )
}
type Criterion = {
  id: string
  provisional: number
  knowledge: number
  defense: number
  hp: number
  scoreReachedAt?: number
}
export function compare24(a: Criterion, b: Criterion) {
  return (
    b.provisional - a.provisional ||
    b.knowledge - a.knowledge ||
    b.defense - a.defense ||
    b.hp - a.hp ||
    (a.scoreReachedAt ?? 0) - (b.scoreReachedAt ?? 0) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  )
}
export function ordered(rows: TeacherRow[]) {
  rows.sort(compare24)
  const byId = new Map<string, TeacherRow>()
  const shared: SharedRow[] = []
  for (const [i, row] of rows.entries()) {
    row.rank = i + 1
    byId.set(row.id, row)
    shared.push({ rank: i + 1, name: row.name, score: row.provisional })
  }
  return { rows, byId, shared }
}
const wall = (r: Classroom, offset: number) =>
  r.starts + offset + r.pauseLog.reduce((v, x) => v + (x.offset < offset ? x.ms : 0), 0)
function freshSeat(room: Classroom, id: string, prev?: Seat): Seat {
  return {
    a: createAttempt(room, id),
    prior: prev ? [...prev.prior, accepted(prev.a, roomForPrevious(room, prev))] : [],
    reached: prev?.reached ?? room.eventStarts!,
    score: prev?.score ?? 0,
    last: prev?.last ?? room.updated,
    ready: false,
  }
}
function roomForPrevious(r: Classroom, s: Seat): Classroom {
  return { ...r, settings: { ...r.settings, chapter: s.a.battle.campaign } }
}
export function standings(p: EventDoc, seats: Seats) {
  const r = p.room
  const started =
    !!r.eventStarts &&
    r.state !== 'CANCELLED' &&
    !(r.phase24?.index === -1 && r.starts === r.eventStarts) &&
    !(r.state === 'ARCHIVED' && !p.results)
  const rows = Object.values(seats).map((s) => {
    const row = summary(s.a, r, s.last, s.prior)
    row.hp += s.prior.reduce((sum, v) => sum + v.row.hp, 0)
    row.battleReady = s.ready
    row.scoreReachedAt = s.reached
    row.provisional = s.score
    return row
  })
  if (!started) return { rows, byId: new Map(rows.map((x) => [x.id, x])), shared: [] as SharedRow[] }
  return ordered(rows)
}
// One reducer for catch-up, commands and deterministic boundary tests. The storage
// layer publishes this state only after the receipt and all dirty records commit.
export class Event24 {
  dirty = new Set<string>()
  changed = false
  finished: { room: Classroom; seats: Seats }[] = []
  constructor(
    readonly p: EventDoc,
    readonly seats: Seats,
    readonly deck: Deck,
  ) {}
  get r() {
    return this.p.room
  }
  touch(control = false) {
    this.changed = true
    this.r.standing = (this.r.standing ?? 0) + 1
    if (control) this.r.revision++
  }
  mark(uid: string, at: number) {
    const s = this.seats[uid],
      next = summary(s.a, this.r, s.last, s.prior).provisional
    if (next !== s.score) {
      s.score = next
      s.reached = at
    }
    this.dirty.add(uid)
  }
  start(at: number, first = false) {
    const r = this.r
    if (first) {
      r.eventStarts = r.starts
      for (const [uid, pid] of Object.entries(this.p.members))
        if (r.roster.some((m) => !m.watch && m.id === pid)) this.p.sessions[uid] = pid
    } else {
      r.settings.chapter++
      r.settings.difficulty = r.settings.chapter === 1 ? 'standard' : 'hard'
      r.starts = at + 3000
    }
    r.state = 'COUNTDOWN'
    r.frozen = r.pauseAt = 0
    r.between = false
    delete r.handoff
    delete r.held
    delete r.closedAt
    r.pauseLog = []
    r.cuts = []
    r.ends = r.starts + schoolSchedule(r).duration
    r.phase24 = {
      chapter: r.settings.chapter,
      index: -1,
      opened: at,
      deadline: r.starts,
      cause: first ? 'START' : 'NEXT',
    }
    for (const [uid, pid] of Object.entries(this.p.sessions)) {
      this.seats[uid] = freshSeat(r, pid, this.seats[uid])
      this.dirty.add(uid)
    }
  }
  // Persist a full child at its actual boundary before preparing the next.
  close(cutoff: number, early: boolean) {
    const r = this.r
    if (this.p.results) return
    const wasBetween = r.between
    const elapsed = schoolClock(r, cutoff).elapsed
    if (!wasBetween) {
      r.closedAt = r.pauseAt || cutoff
      for (const [uid, s] of Object.entries(this.seats)) {
        stop(s.a, elapsed)
        this.mark(uid, cutoff)
      }
    }
    r.state = 'FINISHED'
    r.pauseAt = 0
    r.between = !early && !!r.linked && r.settings.chapter < 2
    delete r.handoff
    if (!wasBetween) {
      this.finished.push({ room: structuredClone(r), seats: { ...this.seats } })
    }
    if (r.between) {
      if (r.pacing!.auto.next) r.handoff = cutoff + 5000
      r.phase24 = {
        chapter: r.settings.chapter,
        index: 40,
        opened: cutoff,
        deadline: r.handoff ?? 0,
        cause: 'BREAK',
      }
    } else {
      r.finalizedAt = cutoff
      r.stopReason = early ? 'END' : 'COMPLETE'
      const order = standings(this.p, this.seats)
      const byPid = new Map(Object.values(this.seats).map((s) => [s.a.pid, s]))
      this.p.results = order.rows.map((t) => {
        const s = byPid.get(t.id)!
        const row = official(s.a, r, [...s.prior, accepted(s.a, r)])
        ensure(row.score === s.score)
        return { ...row, rank: t.rank!, scoreReachedAt: s.reached }
      })
      this.p.podium = order.shared.slice(0, 3)
      r.resultRevision = r.revision + 1
      r.phase24 = {
        chapter: r.settings.chapter,
        index: schoolClock(r, cutoff).index,
        opened: cutoff,
        deadline: cutoff,
        cause: r.stopReason,
      }
    }
    this.touch(true)
  }
  refreshDeadline() {
    const r = this.r,
      step = r.phase24!
    if (schoolSchedule(r).windows[step.index]?.phase !== 'QUESTION') return
    for (const [uid, s] of Object.entries(this.seats)) {
      if (s.a.index !== step.index) continue
      s.a.slots.at(-1)!.deadline = step.deadline
      this.dirty.add(uid)
    }
  }
  cut(elapsed: number, cause: 'ready' | 'answers' | 'resolved') {
    const r = this.r,
      index = r.phase24!.index
    const w = schoolSchedule(r).windows[index]
    if (elapsed >= w.end || r.cuts!.some((c) => c.index === index)) return
    r.cuts!.push({ index, end: elapsed, cause })
    r.ends -= w.end - elapsed
    r.phase24!.deadline = wall(r, elapsed)
    r.phase24!.cause = cause
    this.refreshDeadline()
    this.touch()
  }
  checkQuorum(at: number) {
    const r = this.r
    if (r.state !== 'IN_PROGRESS') return
    const clock = schoolClock(r, at),
      w = schoolSchedule(r).windows[clock.index]
    const eligible = Object.values(this.seats).filter((s) => s.a.status === 'PLAYING')
    if (!w || !eligible.length) return
    const auto = r.pacing!.auto
    if (
      w.phase === 'QUESTION' &&
      auto.answers &&
      eligible.every((s) => s.a.index === clock.index && s.a.slots.at(-1)?.delta)
    )
      this.cut(clock.elapsed + 2000, 'answers')
    if (w.phase === 'PREPARE' && auto.ready && eligible.every((s) => s.ready)) {
      this.cut(clock.elapsed, 'ready')
      this.due(at)
    }
  }
  // Only a canonical terminal tick may shorten action. The reducer waits for
  // all scheduled arrivals and outstanding effects before SETTLE.
  resolution() {
    const r = this.r,
      w = schoolSchedule(r).windows[r.phase24!.index]
    if (!w || w.phase !== 'ACTIVE' || !r.pacing!.auto.resolved) return
    const eligible = Object.values(this.seats).filter((s) => s.a.status === 'PLAYING')
    if (!eligible.length) return
    const ends = eligible.map((s) => {
      const b = s.a.waves[w.wave].frame
      const final = advance(b, waveTicks(b))
      ensure(
        final.phase === 'LOST' ||
          (final.phase === 'SETTLE' &&
            final.prevented + final.leaked === b.total &&
            !final.combat?.events.some((e) => e.outcome === 'PENDING')),
      )
      return final.phase === 'LOST' && final.prevented + final.leaked !== b.total
        ? r.pacing!.actionsMs[w.wave]
        : toTime(r.pacing!, w.wave, final.tick)
    })
    this.cut(w.start + Math.max(...ends), 'resolved')
  }
  // Use scheduled wall time for D and Hwon. A late read must never win a tie.
  moveAll(offset: number, at: number) {
    const r = this.r
    for (const [uid, s] of Object.entries(this.seats)) {
      const a = s.a
      if (a.status !== 'PLAYING') continue
      const old = a.revision,
        hp = a.battle.hp,
        n = a.waves.length
      const wasSettled = a.waves.at(-1)?.after
      move(a, r, this.deck, offset)
      const turn = a.waves.at(-1)
      const settled = n === a.waves.length && turn?.after && !wasSettled
      if (old === a.revision && hp === a.battle.hp && !settled) continue
      if (a.index % 8 !== 4) s.ready = false
      const reached = settled
        ? wall(
            r,
            schoolSchedule(r).windows[turn!.frame.wave * 8 + 6].start +
              toTime(r.pacing!, turn!.frame.wave, turn!.after!.tick),
          )
        : at
      this.mark(uid, reached)
      this.touch()
    }
  }
  resume(at: number) {
    const r = this.r,
      ms = at - r.pauseAt
    ensure(ms >= 0)
    if (r.between) {
      if (r.handoff) r.handoff += ms
      r.state = 'FINISHED'
    } else {
      const offset = r.pauseAt - r.starts - r.frozen
      r.pauseLog.push({ offset, ms })
      r.ends += ms
      r.state = offset < 0 ? 'COUNTDOWN' : 'IN_PROGRESS'
    }
    if (r.phase24!.deadline) r.phase24!.deadline += ms
    r.frozen += ms
    this.refreshDeadline()
    r.pauseAt = 0
    this.touch(true)
  }
  due(at: number) {
    const r = this.r
    if (r.state === 'LOBBY' && at >= r.ends) {
      r.state = 'CANCELLED'
      this.touch(true)
    }
    for (let i = 0; i < 132; i++) {
      if (r.state === 'PAUSED') {
        const until = r.pauseAt + pauseLimit - r.frozen
        if (at < until) return
        this.resume(until)
        continue
      }
      if (r.between) {
        if (!r.handoff || at < r.handoff) return
        this.start(r.handoff)
        this.touch(true)
        continue
      }
      if (r.state !== 'COUNTDOWN' && r.state !== 'IN_PROGRESS') return
      const step = r.phase24!
      if (at < step.deadline) {
        if (step.index % 8 === 6) this.moveAll(at - r.starts - r.frozen, at)
        return
      }
      const edge = step.deadline,
        elapsed = edge - r.starts - r.frozen
      const wasCountdown = r.state === 'COUNTDOWN'
      r.state = 'IN_PROGRESS'
      const next = step.index + 1
      this.moveAll(elapsed, edge)
      const w = schoolSchedule(r).windows[next]
      if (!w) {
        this.close(edge, false)
        continue
      }
      r.phase24 = {
        chapter: r.settings.chapter,
        index: next,
        opened: edge,
        deadline: wall(r, w.end),
        cause: 'scheduled',
      }
      this.touch(wasCountdown)
      this.resolution()
    }
    throw Error('Invalid classroom timeline')
  }
  apply(
    uid: string,
    role: Role,
    cmd: Request24,
    at: number,
    name = 'Lữ khách',
  ): NonNullable<ClassView['receipt']> {
    const r = this.r,
      p = this.p
    authorize(p, uid, role, cmd)
    if ('wave' in cmd) {
      const s = this.seats[uid]
      ensure(s, 403)
      ensure(r.state === 'IN_PROGRESS' && (!s.ready || cmd.type === 'ABANDON'))
      const a = s.a,
        index = a.index
      const delta = play(a, r, this.deck, cmd, at)
      if (cmd.type === 'BATTLE_READY') s.ready = true
      s.last = at
      this.mark(uid, at)
      this.touch()
      const revision = a.revision
      this.checkQuorum(at)
      return {
        type: cmd.type,
        at,
        revision,
        standing: r.standing,
        attemptId: a.id,
        chapter: r.settings.chapter,
        wave: cmd.wave,
        tier: schoolSchedule(r).windows[index]?.tier,
        ...(delta ? { delta } : {}),
      }
    }
    if (cmd.type === 'JOIN') {
      if (!Object.hasOwn(p.members, uid)) {
        ensure(cmd.watch || cmd.nickname, 400)
        const copy = { ...p, room: { ...r, roster: [...r.roster] }, members: { ...p.members } }
        join(copy, uid, cmd.watch, cmd.phrase ?? '', name)
        if (
          !cmd.watch &&
          r.roster.some((m) => m.name.toLocaleLowerCase('vi') === cmd.nickname!.toLocaleLowerCase('vi'))
        )
          throw new Failure(409, 'duplicate')
        p.members = copy.members
        r.roster = copy.room.roster
        if (!cmd.watch) r.roster.at(-1)!.name = cmd.nickname!
        this.touch(true)
      }
    } else if (
      cmd.type === 'END' ||
      cmd.type === 'NEXT' ||
      cmd.type === 'HOLD' ||
      cmd.type === 'PAUSE' ||
      cmd.type === 'RESUME'
    ) {
      if (cmd.type === 'END' && p.results)
        return { type: 'END', revision: r.resultRevision!, at: r.finalizedAt }
      ensure(cmd.revision === r.revision)
      if (cmd.type === 'END') {
        ensure(r.state === 'IN_PROGRESS' || r.state === 'PAUSED' || r.between || r.state === 'COUNTDOWN')
        if (!r.between && r.starts === r.eventStarts && r.phase24?.index === -1) {
          r.state = 'CANCELLED'
          r.pauseAt = 0
          this.touch(true)
        } else this.close(at, true)
      } else if (cmd.type === 'NEXT') {
        ensure(r.between && r.state !== 'PAUSED')
        this.start(at)
        this.touch(true)
      } else if (cmd.type === 'HOLD') {
        ensure(r.between && r.handoff)
        delete r.handoff
        r.held = true
        r.phase24!.deadline = 0
        this.touch(true)
      } else if (cmd.type === 'PAUSE') {
        ensure(
          (r.state === 'IN_PROGRESS' || r.state === 'COUNTDOWN' || (r.between && r.handoff)) &&
            r.state !== 'PAUSED' &&
            r.frozen < pauseLimit,
        )
        r.pauseAt = at
        r.state = 'PAUSED'
        this.touch(true)
      } else {
        ensure(r.state === 'PAUSED')
        this.resume(at)
      }
    } else if (
      cmd.type === 'VIEW' ||
      cmd.type === 'MONITOR' ||
      cmd.type === 'REPLAY' ||
      cmd.type === 'EXPORT' ||
      cmd.type === 'PROJECT' ||
      cmd.type === 'PULSE'
    ) {
      throw new Failure(400)
    } else {
      if (cmd.type === 'CANCEL') ensure(!r.linked || !r.settings.chapter)
      if (cmd.type === 'ARCHIVE') ensure(!r.between)
      control(p, uid, role, cmd, at)
      if (cmd.type === 'START') this.start(at, true)
      this.touch(true)
    }
    return { type: cmd.type, revision: r.revision, at, standing: r.standing }
  }
}
