import { toTick, toTime } from '../../../packages/contracts/src/pacing24'
import { createHash } from 'node:crypto'
import {
  initial,
  regroup,
  legacyVersions,
  tickMs,
  waveRecord,
  order,
  begin,
  advance,
  award,
  nextWave,
  defensePoints,
  type Battle,
} from '../../../packages/game-rules/src/defense'
import {
  schoolSchedule,
  schoolClock,
  pauseLimit,
  type Classroom,
  type PlayIntent,
  type Delta,
  type PlayView,
  type ClassResult,
  type LiveClassRow,
  type ClassReplay,
  type ClassState,
} from '../../../packages/contracts/src/defense-room'
import type { DefenseItem, DefensePrompt } from '../../../packages/contracts/src/defense-content'
import { gradeDefense, issueDefense } from './defense-content'
import { Failure } from './errors'

export function ensure(
  condition: unknown,
  status: 400 | 403 | 404 | 409 | 429 = 409,
): asserts condition {
  if (!condition) throw new Failure(status)
}
export const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
export type Deck = { version: string; items: DefenseItem[] }
type Mark = {
  question: DefensePrompt
  opened: number
  deadline: number
  option: string | string[] | null
  resolved?: number
  delta?: Delta
  outcome: 'correct' | 'wrong' | 'expired' | 'skipped' | 'unanswered'
}
type Turn = {
  frame: Battle
  after?: Battle
  cost: number
  income: number
  unresolved: number
  digest?: string
}
export type Attempt = {
  id: string
  pid: string
  revision: number
  index: number
  battle: Battle
  status: ClassState
  slots: Mark[]
  waves: Turn[]
  commands: { seq: number; at: number; elapsed: number; input: PlayIntent }[]
  end?: number
}
export function createAttempt(r: Classroom, pid: string): Attempt {
  const id = (r.matchIds?.[r.settings.chapter] ?? r.id) + '-' + pid
  return {
    id,
    pid,
    // Give each child its own revision range, even for commands without a prompt.
    revision: r.linked ? r.settings.chapter * 1000 : 0,
    index: -1,
    battle: initial(r.settings.chapter, r.versions.rules === legacyVersions.rules ? '2.0' : '2.1', id),
    status: 'PLAYING',
    slots: [],
    waves: [],
    commands: [],
  }
}
// Changing the wall-clock offset never changes a simulation tick or question coordinate.
export function catchClock(r: Classroom, now: number) {
  if (r.state === 'LOBBY' && now >= r.ends) r.state = 'CANCELLED'
  if (r.state === 'COUNTDOWN' && now >= r.starts) r.state = 'IN_PROGRESS'
  if (r.state === 'PAUSED' && now - r.pauseAt >= pauseLimit - r.frozen) {
    const ms = pauseLimit - r.frozen
    r.pauseLog.push({ offset: r.pauseAt - r.starts - r.frozen, ms })
    r.ends += ms
    r.frozen += ms
    r.pauseAt = 0
    r.state = 'IN_PROGRESS'
  }
  if (r.state === 'IN_PROGRESS' && now >= r.ends) {
    r.state = 'FINISHED'
    r.closedAt = r.ends
  }
}
function wall(r: Classroom, t: number) {
  return r.starts + t + r.pauseLog.reduce((total, p) => total + (p.offset < t ? p.ms : 0), 0)
}
export function move(a: Attempt, r: Classroom, deck: Deck, elapsed: number) {
  if (a.status !== 'PLAYING' || elapsed < 0) return
  const { duration, windows } = schoolSchedule(r)
  const enter = (i: number) => {
    a.index = i
    a.revision++
    if (i === windows.length) {
      a.battle = nextWave(a.battle)
      ensure(a.battle.phase === 'WON')
      a.status = 'WON'
      a.end = duration
      return
    }
    const w = windows[i]
    if (w.phase === 'PREVIEW' && w.wave > 0) a.battle = nextWave(a.battle)
    if (w.phase === 'ACTIVE') {
      a.battle = begin(a.battle)
      const cost = a.battle.spent - (a.waves.at(-1)?.frame.spent ?? 0)
      a.waves.push({ frame: a.battle, cost, income: 0, unresolved: a.battle.total })
    } else a.battle = { ...a.battle, phase: w.phase }
    if (w.phase === 'PREPARE' && a.battle.combat) a.battle = regroup(a.battle)
    if (w.phase === 'QUESTION') {
      a.slots.push({
        question: issueDefense(deck, 'room', r.settings.chapter, w.wave, w.tier, a.id),
        opened: wall(r, w.start),
        deadline: wall(r, w.end),
        outcome: 'unanswered',
        option: null,
      })
    }
  }
  if (a.index < 0) enter(0)
  while (a.index < windows.length) {
    const w = windows[a.index]
    if (w.phase === 'QUESTION') {
      const s = a.slots.at(-1)!
      s.deadline = wall(r, w.end)
      if (elapsed >= w.end && !s.delta) {
        s.outcome = 'expired'
        s.resolved = s.deadline
      }
    }
    if (w.phase === 'ACTIVE') {
      const t = a.waves.at(-1)!,
        ticks = r.pacing
          ? toTick(r.pacing, w.wave, Math.min(w.end, elapsed) - w.start)
          : Math.floor((Math.min(w.end, elapsed) - w.start) / tickMs)
      if (a.battle.phase === 'ACTIVE' && ticks > a.battle.tick)
        a.battle = advance(a.battle, ticks - a.battle.tick)
      const b = a.battle
      t.unresolved = b.total - b.prevented - b.leaked
      // Record a genuine early clearance exactly once. The shared index stays ACTIVE
      // until the prescribed deadline, even across a reconnect or host pause.
      if (!t.after && (b.phase !== 'ACTIVE' || elapsed >= w.end)) {
        t.after = b
        t.income = b.credits - t.frame.credits
        t.digest = digest(b)
        if (b.phase === 'LOST') {
          a.status = 'LOST'
          a.end = w.start + (r.pacing ? toTime(r.pacing, w.wave, b.tick) : b.tick * tickMs)
          a.revision++
          return
        }
        ensure(!t.unresolved && b.phase === 'SETTLE')
      }
    }
    if (elapsed < w.end) return
    enter(a.index + 1)
  }
}
export function stop(a: Attempt, elapsed: number) {
  if (a.status !== 'PLAYING') return
  a.end = elapsed
  a.status = 'ABANDONED'
  a.revision++
}
export function play(
  a: Attempt,
  r: Classroom,
  deck: Deck,
  input: PlayIntent,
  now: number,
  elapsed = schoolClock(r, now).elapsed,
) {
  ensure(a.status === 'PLAYING' && a.revision === input.revision && a.battle.wave === input.wave)
  let delta: Delta | undefined
  if (input.type === 'BATTLE_READY') {
    ensure(a.battle.phase === 'PREPARE' && input.attemptId === a.id)
    a.revision++
  } else if (input.type === 'ABANDON') stop(a, elapsed)
  else if (input.type === 'ANSWER') {
    const s = a.slots.at(-1)
    ensure(a.battle.phase === 'QUESTION' && s && !s.delta && input.prompt === s.question.id)
    const { correct } = gradeDefense(deck, s.question, input.option)
    const b = award(a.battle, s.question.tier, correct)
    delta = { correct, points: b.points - a.battle.points, credits: b.credits - a.battle.credits }
    s.option = input.option
    s.outcome = input.option === null ? 'skipped' : correct ? 'correct' : 'wrong'
    s.delta = delta
    s.resolved = now
    a.battle = b
    a.revision++
  } else {
    ensure(a.battle.phase === 'PREPARE')
    try {
      a.battle = order(a.battle, input)
    } catch {
      throw new Failure(409)
    }
    a.revision++
  }
  a.commands.push({ seq: a.commands.length + 1, at: now, elapsed, input })
  return delta
}
export function personal(a: Attempt, deck: Deck, closed: boolean): PlayView {
  const result: PlayView = { attemptId: a.id, battle: a.battle, revision: a.revision, status: a.status }
  result.settlements = a.waves.flatMap(({ after }) => {
    if (after?.phase !== 'SETTLE') return []
    const { wave, prevented, leaked, total, hp, tick } = after
    const { combat } = waveRecord(after, a.id)
    return [
      {
        wave,
        prevented,
        leaked,
        total,
        hp,
        tick,
        defense: defensePoints(prevented, total),
        ...(combat ? { combat } : {}),
      },
    ]
  })
  if (closed) {
    result.review = a.slots.map((s) => ({
      prompt: s.question.prompt,
      choice:
        s.question.options
          .filter((o) => (Array.isArray(s.option) ? s.option.includes(o.id) : o.id === s.option))
          .map((o) => o.text)
          .join(' · ') || '—',
      outcome: s.outcome,
      ...gradeDefense(deck, s.question, s.option),
    }))
  } else if (a.status === 'PLAYING' && a.battle.phase === 'QUESTION') {
    const s = a.slots.at(-1)!
    result.question = s.question
    if (s.delta) result.feedback = s.delta
  }
  return result
}
export function progress(a: Attempt): LiveClassRow {
  return { id: a.pid, revision: a.revision, status: a.status, wave: a.battle.wave, hp: a.battle.hp }
}
export function result(a: Attempt, r: Classroom): ClassResult {
  const count = (key: Mark['outcome']) => a.slots.filter((s) => s.outcome === key).length
  const knowledge = a.battle.points,
    win = a.status === 'WON'
  let defense = 0,
    prevented = 0,
    leaked = 0
  for (const t of a.waves) {
    const last = t.after ?? a.battle
    prevented += last.prevented
    leaked += last.leaked
    if (t.after?.phase === 'SETTLE') defense += defensePoints(t.after.prevented, t.after.total)
  }
  ensure(
    !win ||
      (a.slots.length === 15 &&
        a.waves.length === 5 &&
        a.battle.hp > 0 &&
        a.waves.every((t) => !t.unresolved)),
  )
  return {
    ...progress(a),
    name: r.roster.find((m) => m.id === a.pid)!.name,
    rank: null,
    knowledge,
    defense,
    score: win ? 3 * (knowledge + defense) + 10 * a.battle.hp : null,
    prevented,
    leaked,
    correct: count('correct'),
    wrong: count('wrong'),
    expired: count('expired'),
    skipped: count('skipped'),
    unanswered: count('unanswered'),
    unissued: 15 - a.slots.length,
    digest: digest([
      r.versions.rules,
      r.versions.maps,
      r.versions.content,
      r.versions.economy,
      r.versions.scoring,
      ...(r.versions.combat
        ? [r.versions.combat, r.versions.timing, r.versions.balance, r.versions.art]
        : []),
      a,
    ]),
  }
}
export function rank(rows: ClassResult[]) {
  const compare = (a: ClassResult, b: ClassResult) =>
    (b.score ?? -1) - (a.score ?? -1) ||
    b.knowledge - a.knowledge ||
    b.defense - a.defense ||
    b.hp - a.hp
  rows.sort((a, b) => compare(a, b) || a.id.localeCompare(b.id))
  rows.forEach((row, i) => {
    row.rank = row.status === 'WON' ? (i && !compare(row, rows[i - 1]) ? rows[i - 1].rank : i + 1) : null
  })
  return rows
}
export function replay(a: Attempt, r: Classroom, deck: Deck, expected: ClassResult): ClassReplay {
  const b = createAttempt(r, a.pid)
  for (const c of a.commands) {
    // A final ready signal can close placement at the same millisecond as the last order.
    const cut = r.cuts?.find(
      (x) => x.cause === 'ready' && x.end === c.elapsed && x.index === c.input.wave * 8 + 4,
    )
    move(
      b,
      cut && c.input.type !== 'ABANDON' ? { ...r, cuts: r.cuts!.filter((x) => x !== cut) } : r,
      deck,
      c.elapsed,
    )
    play(b, r, deck, c.input, c.at, c.elapsed)
  }
  move(b, r, deck, a.end!)
  stop(b, a.end!)
  ensure(result(b, r).digest === expected.digest)
  return {
    ...(r.pacing ? { pacing: r.pacing, cuts: r.cuts ?? [] } : {}),
    frames: b.waves.map((w) => w.frame),
    limits: b.waves.map((w) => (w.after ?? b.battle).tick),
    digest: expected.digest,
    score: expected.score,
  }
}
