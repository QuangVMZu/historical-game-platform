import { isDeepStrictEqual } from 'node:util'
import type { Firestore } from 'firebase-admin/firestore'
import { type Step, type Tape, playback } from '../../../packages/game-rules/src/playback'
import { chapterScore, summarize } from '../../../packages/game-rules/src/education'
import { rushScore } from '../../../packages/game-rules/src/modes'
import { terminal } from '../../../packages/game-rules/src/simulation'
import { Failure } from './errors'
import { consume } from './policy'
import type { Stored } from './session'
export async function replayData(db: Firestore, id: string, uid: string, now: number) {
  const ref = db.doc('sessions/' + id)
  const source = (await ref.get()).data() as Stored | undefined
  if (!source || source.uid !== uid) throw new Failure(404)
  if (!terminal(source.state) || !source.learning.score || source.preset.study !== undefined)
    throw new Failure(409)
  if (source.roomId) {
    const room = await db.doc('rooms/' + source.roomId).get()
    if (!['FINISHED', 'ARCHIVED', 'CANCELLED'].includes(room.get('room.state'))) throw new Failure(409)
  }
  const limit = db.doc('sessionLimits/' + uid)
  await db.runTransaction(async (tx) => {
    const prev = await tx.get(limit)
    const next = consume(now, prev.data() as Parameters<typeof consume>[1], 120)
    if (!next) throw new Failure(429)
    tx.set(limit, next)
  })
  const docs = (await ref.collection('events').orderBy('__name__').limit(4097).get()).docs
  const start = docs[0]?.data()
  if (
    start?.rules !== '1' ||
    !Number.isInteger(start.seed) ||
    docs.length > 4096 ||
    docs.length !== source.revision + 1
  )
    throw new Failure(409)
  const { learning: l, preset } = source
  let n = 0
  const events: Step[] = docs.slice(1).map((doc, i) => {
    if (Number(doc.id) !== i + 1) throw new Failure(409)
    const { input, ticks, at } = doc.data()
    const e: Step = { ticks }
    if (input.command) e.command = input.command
    if (input.select) e.card = input.select.card
    if (input.submit) e.outcome = l.history[n++].outcome
    if (input.type === 'END') e.end = true
    if (l.rush && (e.outcome || e.end)) e.time = Math.max(0, Math.floor((at - start.at) / 100))
    return e
  })
  const tape: Tape = {
    seed: start.seed,
    rules: start.rules,
    version: l.version,
    preset,
    solo: !source.roomId,
    stock: start.stock ?? 120,
    goal: source.state.config.goal,
    rush: !!l.rush,
    events,
    score: l.score!,
    ...(source.state.waves ? { waves: source.state.waves } : {}),
  }
  const { last } = playback(tape)
  const { map, ...final } = last
  const answers = events.flatMap((e) => (e.outcome ? [{ outcome: e.outcome }] : []))
  const score = l.rush
    ? rushScore(answers, last.tick)
    : summarize(
        [...l.previous, chapterScore(last, answers, preset.chapter)],
        !source.roomId && preset.mode === 'campaign' ? 3 : 1,
      )
  if (
    map.id !== ['forest', 'city', 'delta'][preset.chapter] ||
    !isDeepStrictEqual(final, source.state) ||
    !isDeepStrictEqual(score, l.score)
  )
    throw new Failure(409)
  return tape
}
