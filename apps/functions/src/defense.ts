import { createHash } from 'node:crypto'
import type { Firestore } from 'firebase-admin/firestore'
import {
  defenseRequest,
  type Action,
  type Run,
  type Mode,
  type HistoryRow,
  type Ranking,
  type ReplayData,
} from '../../../packages/contracts/src/defense'
import {
  advance,
  award,
  begin,
  compareScores,
  credits,
  finalScore,
  initial,
  nextWave,
  order,
  payouts,
  versions,
  legacyVersions,
  regroup,
  waveTicks,
  tickMs,
  waveRecord,
  type Battle,
} from '../../../packages/game-rules/src/defense'
import { Failure } from './errors'
import { readDefenseRelease, issueDefense, gradeDefense } from './defense-content'
import type { DefenseRelease } from '../../../packages/contracts/src/defense-content'
import { consume } from './policy'
type Stored = { uid: string; run: Run; boards: Battle[] }
const hash = (v: unknown) =>
  createHash('sha256')
    .update(
      JSON.stringify(v, (_, x) =>
        x && typeof x === 'object' && !Array.isArray(x)
          ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
          : x,
      ),
    )
    .digest('hex')
function guard(ok: unknown, code: 400 | 403 | 404 | 409 = 409): asserts ok {
  if (!ok) throw new Failure(code)
}
function fresh(campaign: number, attempt: string, rules = versions.rules) {
  return {
    attempt,
    answers: [],
    waves: [],
    battle: initial(campaign, rules, attempt),
    question: null,
    feedback: null,
    paused: false,
    starts: 0,
  }
}
function create(
  id: string,
  attempt: string,
  mode: Mode,
  campaign: number,
  release: string,
  at: number,
): Run {
  guard(mode === 'practice' || campaign === 0, 400)
  return {
    ...fresh(campaign, attempt),
    id,
    mode,
    release,
    revision: 0,
    at,
    closed: false,
    pins: versions,
    wins: [],
    score: null,
  }
}
function issue(r: Run, release: DefenseRelease) {
  const b = r.battle
  r.question = issueDefense(
    release,
    r.mode === 'tutorial' ? 'tutorial' : 'solo',
    b.campaign,
    b.wave,
    r.answers.length % 3,
    r.attempt,
  )
  b.phase = 'QUESTION'
}
function decide(r: Run, action: Action, release: DefenseRelease, at: number) {
  const b = r.battle
  if (action.type === 'ANSWER') {
    const q = r.question
    guard(b.phase === 'QUESTION' && q && q.id === action.question && !r.feedback)
    const result = gradeDefense(release, q, action.option)
    const mark = {
      correct: result.correct,
      wave: b.wave,
      tier: q.tier,
      skipped: action.option === null,
      points: result.correct ? payouts[q.tier] : 0,
      credits: result.correct ? credits[q.tier] : 0,
    }
    r.feedback = { ...result, ...mark }
    r.answers.push(mark)
    r.battle = award(b, q.tier, result.correct)
  } else if (action.type === 'NEXT') {
    if (b.phase === 'INTRO') b.phase = 'PREVIEW'
    else if (b.phase === 'PREVIEW') issue(r, release)
    else if (b.phase === 'QUESTION') {
      guard(r.feedback)
      r.feedback = null
      if (r.answers.length % 3 === 0) {
        r.question = null
        b.phase = 'PREPARE'
        r.battle = regroup(b)
      } else issue(r, release)
    } else {
      guard(b.phase === 'SETTLE')
      r.battle = nextWave(b)
    }
  } else if (action.type === 'START') {
    guard(b.phase === 'PREPARE')
    b.phase = 'COUNTDOWN'
    r.starts = at + 3000
  } else {
    guard(action.type === 'BUY' || action.type === 'UPGRADE' || action.type === 'SELL')
    try {
      r.battle = order(b, action)
    } catch {
      throw new Failure(409)
    }
  }
}
const terminal = (b: Battle) => b.phase === 'WON' || b.phase === 'LOST'
function clock(r: Run, at: number) {
  const b = r.battle
  if (r.closed || r.paused || at < r.starts || !(b.phase === 'COUNTDOWN' || b.phase === 'ACTIVE'))
    return false
  const ticks = Math.min(waveTicks(b), Math.floor((at - r.starts) / tickMs))
  const projected = advance(b.phase === 'COUNTDOWN' ? begin(b) : b, Math.max(0, ticks - b.tick))
  r.battle = projected
  if (projected.phase === 'ACTIVE') return false
  r.waves.push(waveRecord(projected, r.attempt))
  if (projected.phase === 'SETTLE' && (projected.wave === 4 || r.mode === 'tutorial')) {
    projected.phase = 'WON'
    if (r.mode === 'solo') {
      guard(r.answers.length === 15 && r.wins.length === projected.campaign)
      r.wins.push({
        run: r.id,
        attempt: r.attempt,
        campaign: projected.campaign,
        release: r.release,
        hp: projected.hp,
        waves: r.waves,
        correct: [0, 1, 2].map((tier) => r.answers.filter((m) => m.correct && m.tier === tier).length),
      })
      if (r.wins.length === 3) r.score = finalScore(r.wins)
    }
    r.closed = r.mode !== 'solo' || !!r.score
  }
  return true
}
function summary(r: Run): HistoryRow {
  const b = r.battle
  return {
    run: r.id,
    attempt: r.attempt,
    campaign: b.campaign,
    mode: r.mode,
    hp: b.hp,
    wave: b.wave,
    phase: terminal(b) ? b.phase : 'ABANDONED',
    at: r.at,
    release: r.release,
    total: r.score?.total ?? null,
    correct: r.answers.filter((m) => m.correct).length,
  }
}
export function verifyPlayback(replay: ReplayData) {
  const actual = replay.boards.map((b) => waveRecord(advance(b, waveTicks(b)), replay.record.attempt))
  guard(
    hash(actual) === hash(replay.waves) &&
      hash([replay.record, replay.boards, actual, replay.answers]) === replay.digest,
  )
  return replay
}
export function ranked(rows: Ranking[]) {
  rows.sort((a, b) => compareScores(a.score, b.score) || a.id.localeCompare(b.id))
  for (const [i, row] of rows.entries())
    row.rank = i && compareScores(rows[i - 1].score, row.score) === 0 ? rows[i - 1].rank : i + 1
  return rows
}
function checkBundle(run: Run) {
  guard(hash(run.pins) === hash(run.battle.combat ? versions : legacyVersions))
}
function move(stored: Stored, a: Action, release: DefenseRelease, at: number, newAttempt: string) {
  const r = stored.run,
    b = r.battle
  if (a.type === 'ABANDON') {
    r.closed = true
    return
  }
  if (a.type === 'RESUME') {
    guard(r.paused)
    if (r.starts) r.starts += at - r.at
    r.paused = false
    return
  }
  guard(!r.paused)
  if (a.type === 'PAUSE') {
    guard(!terminal(b))
    r.paused = true
  } else if (a.type === 'RETRY' || b.phase === 'WON') {
    const lost = b.phase === 'LOST'
    guard(lost ? a.type === 'RETRY' : b.phase === 'WON' && a.type === 'NEXT')
    Object.assign(r, fresh(b.campaign + Number(!lost), newAttempt, r.pins.rules))
    stored.boards = []
  } else {
    decide(r, a, release, at)
    if (a.type === 'START') stored.boards.push(begin(r.battle))
  }
}
export async function defense(
  db: Firestore,
  uid: string,
  input: unknown,
  key: string | undefined,
  now: () => number,
) {
  const parsed = defenseRequest.safeParse(input)
  if (!parsed.success || !key || !/^[-a-zA-Z0-9]{12,80}$/.test(key)) throw new Failure(400)
  const cmd = parsed.data,
    home = db.doc('defenseHomes/' + uid),
    runs = db.collection('defenseRuns')
  if (cmd.op === 'HOME') {
    const events = home.collection('history')
    let page = events.orderBy('at', 'desc')
    if (cmd.after) {
      const cursor = await events.doc(cmd.after).get()
      guard(cursor.exists, 404)
      page = page.startAfter(cursor)
    }
    const [ptr, history] = await Promise.all([home.get(), page.limit(21).get()])
    async function current(mode: Mode) {
      const id = ptr.get(mode)
      if (!id) return null
      const v = (await runs.doc(id).get()).data() as Stored
      guard(v?.uid === uid, 404)
      checkBundle(v.run)
      return v.run
    }
    const [solo, tutorial, practice] = await Promise.all([
      current('solo'),
      current('tutorial'),
      current('practice'),
    ])
    return {
      solo,
      tutorial,
      practice,
      history: history.docs.slice(0, 20).map((d) => d.data()),
      ...(history.size > 20 ? { after: history.docs[19].id } : {}),
    }
  }
  if (cmd.op === 'REPLAY') {
    const snap = await db.doc('defenseReplays/' + cmd.attempt).get()
    guard(snap.get('uid') === uid, 404)
    guard(
      snap.get('rules') === (snap.get('data').boards[0]?.combat ? versions.rules : legacyVersions.rules),
    )
    return verifyPlayback(snap.get('data'))
  }
  if (cmd.op === 'RANK') {
    const saved = (await runs.doc(cmd.run).get()).data() as Stored
    guard(saved?.uid === uid, 404)
    checkBundle(saved.run)
    guard(saved.run.score)
    const board = await db
      .collection('defenseResults')
      .where('group', '==', hash([saved.run.pins, saved.run.release]))
      .get()
    return ranked(board.docs.map((d) => d.get('row')))
  }
  const write = cmd.op !== 'READ'
  const receipt = db.doc('defenseReceipts/' + hash([uid, key])),
    fingerprint = hash(cmd)
  const ref = cmd.op === 'CREATE' ? runs.doc() : runs.doc(cmd.run)
  const attempt = db.collection('defenseReplays').doc().id
  return db.runTransaction(async (tx) => {
    if (write) {
      const old = await tx.get(receipt)
      if (old.exists) {
        guard(old.get('hash') === fingerprint)
        return old.get('result') as Run
      }
    }
    const ptr = await tx.get(home)
    const stored = cmd.op === 'CREATE' ? null : ((await tx.get(ref)).data() as Stored)
    const at = now()
    let settled = false
    let s: Stored
    if (cmd.op === 'CREATE') {
      const active = ptr.get(cmd.mode)
      if (active) guard((await tx.get(runs.doc(active))).get('run.closed'))
      const release = await readDefenseRelease(db, tx)
      s = { uid, boards: [], run: create(ref.id, attempt, cmd.mode, cmd.campaign, release.version, at) }
    } else {
      guard(stored?.uid === uid, 404)
      s = stored
      const r = s.run
      checkBundle(r)
      if (cmd.op === 'DO') guard(!r.closed && ptr.get(r.mode) === r.id && r.revision === cmd.revision)
      settled = clock(r, at)
      if (!settled) {
        if (cmd.op === 'READ') return { ...r, at: r.paused ? r.at : at }
        const release = await readDefenseRelease(db, tx, r.release)
        move(s, cmd.action, release, at, attempt)
      }
      r.revision++
    }
    const r = s.run
    r.at = at
    const next = consume(at, ptr.get('rate'), 180)
    if (!next) throw new Failure(429)
    if (r.score) {
      const user = await tx.get(db.doc('users/' + uid))
      tx.create(db.doc('defenseResults/' + r.id), {
        group: hash([r.pins, r.release]),
        row: { id: r.id, name: user.get('name') ?? 'Lữ khách', score: r.score, rank: 0 },
      })
    }
    tx.set(home, { [r.mode]: r.id, rate: next }, { merge: true })
    tx.set(ref, s)
    const abandoned = !settled && cmd.op === 'DO' && cmd.action.type === 'ABANDON'
    if ((terminal(r.battle) && !abandoned) || (abandoned && !terminal(r.battle))) {
      const record = summary(r)
      tx.create(home.collection('history').doc(r.attempt), record)
      if (!abandoned) {
        const data = {
          record,
          boards: s.boards,
          waves: r.waves,
          answers: r.answers,
          digest: hash([record, s.boards, r.waves, r.answers]),
        }
        verifyPlayback(data)
        tx.create(db.doc('defenseReplays/' + r.attempt), { uid, rules: r.pins.rules, data })
      }
    }
    tx.create(ref.collection('events').doc(String(r.revision).padStart(8, '0')), {
      at,
      attempt: r.attempt,
      revision: r.revision,
      action: settled ? 'SETTLE' : cmd.op === 'DO' ? cmd.action.type : cmd.op,
      phase: r.battle.phase,
      wave: r.battle.wave,
      credits: r.battle.credits,
      score: r.battle.points,
      hp: r.battle.hp,
      ...(r.battle.combat
        ? {
            health: r.battle.units.map((u) => ({
              id: u.instanceId,
              hp: u.unitHp,
              disabled: u.disabled,
            })),
            ledger: r.battle.combat.ledger,
          }
        : {}),
      hash: hash(r.battle),
      ...(!settled && cmd.op === 'DO' && cmd.action.type === 'ANSWER'
        ? { answer: r.answers.at(-1) }
        : {}),
    })
    if (write) tx.create(receipt, { at, hash: fingerprint, result: r })
    return r
  })
}
