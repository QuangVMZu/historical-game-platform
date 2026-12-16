import { act, advance, terminal, type State, type Command } from './simulation'
import { reward, type Card, type QuizResult, type Summary } from './education'
import { begin, type Preset } from './campaign'
export type Step = {
  ticks: number
  command?: Command
  card?: Card
  outcome?: QuizResult['outcome']
  end?: true
  time?: number
}
export type Tape = {
  rules: string
  version: string
  seed: number
  preset: Preset
  solo: boolean
  waves?: 4 | 5 | 6
  stock: number
  goal: number
  rush: boolean
  events: Step[]
  score: Summary
}
function apply(s: State, e: Step, rush: boolean) {
  if (rush) {
    if (e.time !== undefined) s = { ...s, tick: e.time }
    if (e.outcome) {
      s = { ...s, round: s.round + 1 }
      if (s.round === 3) return { ...s, phase: 'WON' as const, notice: 'Đã hoàn thành ba câu đố nhanh.' }
    }
  } else {
    if (e.outcome === 'correct') s = reward(s, 'CREDIT')
    if (e.card) s = reward(s, e.card)
    s = advance(s, e.ticks)
  }
  if (e.end && !terminal(s)) return { ...s, phase: 'ABANDONED' as const, notice: 'Phòng đã đóng.' }
  return e.command && !terminal(s) ? act(s, e.command) : s
}
export function playback(tape: Tape) {
  if (tape.rules !== '1') throw Error('Chưa hỗ trợ phiên bản luật của bản ghi.')
  const s = begin(tape.preset, tape.seed, tape.solo)
  s.config.goal = tape.goal
  s.supplies = tape.stock
  if (tape.waves) s.waves = tape.waves
  const points = [{ at: 0, state: s }]
  let duration = 0,
    last = s
  for (const e of tape.events) {
    const after = apply(last, e, tape.rush)
    duration += Math.max(e.outcome || e.card || e.command ? 4 : 1, after.tick - last.tick)
    points.push({ at: duration, state: after })
    last = after
  }
  function seek(tick: number) {
    const i = points.findLastIndex((p) => p.at <= Math.max(0, tick))
    const current = points[i]
    const e = tape.events[i]
    const state =
      !e || current.state.phase !== 'RUNNING'
        ? current.state
        : advance(current.state, Math.min(e.ticks, Math.floor(tick - current.at)))
    return { state, index: i }
  }
  return { duration, points, seek, last }
}
