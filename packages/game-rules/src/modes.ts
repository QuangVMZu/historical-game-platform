import type { Aggregate, BoardRow, Member, Room, Team } from '../../contracts/src/room'
import type { QuizResult, Summary } from './education'
export const teams: Team[] = ['A', 'B']
export const groupName = (t: Team) => (t === 'A' ? 'Đội Sen' : 'Đội Trúc')
export function balanced(members: Member[]) {
  const sizes = teams.map((t) => members.filter((m) => m.team === t).length)
  return (
    sizes[0] + sizes[1] === members.length &&
    Math.min(...sizes) > 0 &&
    Math.abs(sizes[0] - sizes[1]) <= 1
  )
}
export const credit = (row?: Pick<BoardRow, 'phase' | 'score'>) =>
  row && (row.phase === 'WON' || row.phase === 'LOST') ? row.score.total : 0
export function aggregate(
  room: Room,
  rows: Pick<BoardRow, 'id' | 'phase' | 'round' | 'score'>[],
): Aggregate[] {
  const players = room.roster.filter((m) => !m.watch)
  const lookup = new Map(rows.map((r) => [r.id, r]))
  if (room.settings.game === 'team')
    return teams
      .map((t) => {
        const group = players.filter((m) => m.team === t)
        const points = group.map((m) => credit(lookup.get(m.id)))
        return {
          label: groupName(t),
          value: group.length ? Math.round(points.reduce((a, b) => a + b, 0) / group.length) : 0,
          cap: 10000,
          detail: group.length + ' người · ' + points.join(' + '),
        }
      })
      .sort((a, b) => b.value - a.value)
  if (room.settings.game === 'coop') {
    const progress = players.map((m) => Math.max(0, Math.min(6, lookup.get(m.id)?.round ?? 0)))
    const value = progress.reduce((a, b) => a + b, 0),
      cap = players.length * 5
    return [
      {
        label: cap > 0 && value >= cap ? 'Đã đạt mục tiêu chung' : 'Chặng chung',
        value,
        cap,
        detail: 'Mỗi người tối đa 6 · ' + progress.join(' + '),
      },
    ]
  }
  if (room.settings.game === 'tournament')
    return players
      .map((m) => {
        const values = [...(room.history ?? []).map((v) => v.points[m.id]), credit(lookup.get(m.id))]
        return {
          label: m.name,
          detail: values.join(' + '),
          value: values.reduce((a, b) => a + b, 0),
          cap: (room.settings.rounds ?? 2) * 10000,
        }
      })
      .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, 'vi'))
  return []
}
export function rushScore(history: Pick<QuizResult, 'outcome'>[], ticks: number): Summary {
  const correct = history.filter((h) => h.outcome === 'correct').length,
    wrong = history.filter((h) => h.outcome === 'wrong').length
  const total = Math.round((correct * 10000) / 3)
  return {
    correct,
    wrong,
    missed: 3 - correct - wrong,
    total,
    completed: history.length === 3,
    ticks,
    chapters: [],
    K: total / 100,
    M: 0,
    R: 0,
    T: 0,
    A: 0,
    achievements: correct === 3 ? ['Ba câu trọn vẹn'] : [],
  }
}
export const conferenceRounds = (waves?: number) => (waves ? [1, 2, 3] : [1, 3, 5])
