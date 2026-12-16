import type {
  Classroom,
  ClassResult,
  ClassSplit,
  Counts,
  TeacherRow,
} from '../../../packages/contracts/src/defense-room'
import {
  defensePoints,
  finalScore,
  waveRecord,
  type Victory,
} from '../../../packages/game-rules/src/defense'
import { ensure, result, digest, progress, type Attempt } from './defense-room-state'

// Only server-created data crosses a child boundary. Never include an answer, a
// prompt or a student's authentication ID in the teacher's summary or report.
export type Accepted = { row: ClassResult; split: ClassSplit; victory?: Victory }

export function split(a: Attempt): ClassSplit {
  const counts = (slots: Attempt['slots'], size: number): Counts => {
    const c = {
      correct: 0,
      wrong: 0,
      expired: 0,
      skipped: 0,
      unanswered: 0,
      unissued: size - slots.length,
    }
    ensure(c.unissued >= 0)
    for (const s of slots) if (s.outcome !== 'unanswered' || a.status !== 'PLAYING') c[s.outcome]++
    return c
  }
  const waves = Array.from({ length: 5 }, (_, wave) => {
    const slots = a.slots.slice(wave * 3, wave * 3 + 3)
    const b = a.waves[wave]?.after
    return {
      wave,
      ...counts(slots, 3),
      knowledge: slots.reduce((n, s) => n + (s.delta?.points ?? 0), 0),
      defense: b?.phase === 'SETTLE' ? defensePoints(b.prevented, b.total) : 0,
    }
  })
  return {
    ...counts(a.slots, 15),
    chapter: a.battle.campaign,
    status: a.status,
    hp: a.battle.hp,
    knowledge: a.battle.points,
    defense: waves.reduce((n, w) => n + w.defense, 0),
    waves,
  }
}

export function accepted(a: Attempt, r: Classroom): Accepted {
  ensure(a.status !== 'PLAYING')
  const item: Accepted = { row: result(a, r), split: split(a) }
  if (a.status === 'WON' && r.linked) {
    item.victory = {
      run: r.id,
      attempt: a.id,
      campaign: r.settings.chapter,
      release: r.version,
      hp: a.battle.hp,
      correct: [0, 1, 2].map(
        (tier) => a.slots.filter((s) => s.question.tier === tier && s.outcome === 'correct').length,
      ),
      waves: a.waves.map((w) => waveRecord(w.after!, a.id)),
    }
  }
  return item
}

export function provisional(linked: boolean, chapters: ClassSplit[]) {
  const base = chapters.reduce((n, s) => n + s.knowledge + s.defense, 0)
  if (!linked) return 3 * base
  const hp = chapters.reduce((n, s) => n + (s.status === 'WON' ? s.hp : 0), 0)
  return base + Math.floor((1000 * hp + 150) / 300)
}
export function summary(a: Attempt, r: Classroom, lastSync: number, prior: Accepted[] = []): TeacherRow {
  const chapters = [...prior.map((i) => i.split), split(a)]
  const totalSlots = r.linked ? 45 : 15
  ensure(chapters.length * 15 <= totalSlots)
  const sum = (key: keyof Counts | 'knowledge' | 'defense') => chapters.reduce((n, c) => n + c[key], 0)
  const correct = sum('correct'),
    wrong = sum('wrong'),
    skipped = sum('skipped'),
    unanswered = sum('unanswered'),
    expired = sum('expired'),
    unissued = sum('unissued') + totalSlots - chapters.length * 15
  const submitted = correct + wrong,
    resolved = submitted + expired + skipped + unanswered
  const pending = totalSlots - resolved - unissued
  ensure(pending === 0 || (pending === 1 && a.status === 'PLAYING'))
  return {
    ...progress(a),
    name: r.roster.find((m) => m.id === a.pid)!.name,
    chapters,
    correct,
    wrong,
    skipped,
    expired,
    unanswered,
    unissued,
    submitted,
    resolved,
    pending,
    totalSlots,
    lastSync,
    knowledge: sum('knowledge'),
    defense: sum('defense'),
    provisional:
      provisional(!!r.linked, chapters) +
      (r.pacing && !r.linked && a.status === 'WON' ? a.battle.hp * 10 : 0),
  }
}
export function official(a: Attempt, r: Classroom, history: Accepted[]): ClassResult {
  const current = history.at(-1)!.row
  const t = summary(a, r, 0, history.slice(0, -1))
  if (!r.linked)
    return { ...current, ...(r.pacing ? { score: t.provisional } : {}), subtotal: t.provisional }
  const wins = history.flatMap((i) => i.victory ?? [])
  const score = wins.length === 3 ? finalScore(wins).total : null
  ensure(score === null || score === t.provisional)
  const sum = (key: 'leaked' | 'prevented' | 'hp') => history.reduce((n, i) => n + i.row[key], 0)
  return {
    ...current,
    knowledge: t.knowledge,
    defense: t.defense,
    correct: t.correct,
    wrong: t.wrong,
    skipped: t.skipped,
    expired: t.expired,
    unanswered: t.unanswered,
    unissued: t.unissued,
    score: r.pacing ? t.provisional : score,
    subtotal: t.provisional,
    hp: sum('hp'),
    status: score !== null ? 'WON' : history.some((i) => i.row.status === 'LOST') ? 'LOST' : 'ABANDONED',
    leaked: sum('leaked'),
    prevented: sum('prevented'),
    digest: digest([r.id, ...history.map((i) => i.row.digest)]),
    chapters: t.chapters.map(({ waves, ...chapter }) => {
      ensure(waves.length === 5)
      return chapter
    }),
  }
}
