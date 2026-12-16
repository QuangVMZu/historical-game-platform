import { z } from 'zod'
import { randomInt, createHash } from 'node:crypto'
import type { Firestore } from 'firebase-admin/firestore'
import {
  act,
  advance,
  terminal,
  commandSchema,
  type State,
} from '../../../packages/game-rules/src/simulation'
import {
  begin,
  maps,
  stars,
  startSchema,
  type Save,
  type Progress,
} from '../../../packages/game-rules/src/campaign'
import {
  submission,
  selection,
  reward,
  chapterScore,
  summarize,
  type Learning,
} from '../../../packages/game-rules/src/education'
import { rushScore, conferenceRounds } from '../../../packages/game-rules/src/modes'
import { decorate, selected, readRelease } from './content'
import { issue, grade } from './questions'
import { Failure } from './errors'
import { row, pushRow, deferred, type PrivateRoom } from './projection'
import { running } from '../../../packages/contracts/src/room'
import { consume } from './policy'

const rev = z.int().nonnegative()
const intent = z.union([
  z.strictObject({ revision: rev, submit: submission }),
  z.strictObject({ revision: rev, select: selection }),
  z.strictObject({ revision: rev, next: z.uuid() }),
  z.strictObject({ revision: rev, command: commandSchema }),
  z.strictObject({ revision: rev, checkpoint: z.literal(true) }),
])
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
export type Stored = {
  draw?: number
  roomId?: string
  pid?: string
  uid: string
  at: number
  revision: number
  preset: Save['preset']
  state: Omit<State, 'map'>
  learning: Learning
}
export function encode(save: Save, uid: string, at: number): Stored {
  const { map, ...state } = save.state
  if (maps[save.preset.chapter].id !== map.id) throw new Failure(409)
  return {
    ...(save.roomId ? { roomId: save.roomId, pid: save.pid! } : {}),
    uid,
    at,
    state,
    preset: save.preset,
    revision: save.revision,
    learning: save.learning!,
  }
}
export function restore(id: string, doc: Stored | undefined, uid: string): Save {
  if (!doc || doc.uid !== uid) throw new Failure(404)
  return {
    id,
    ...(doc.roomId ? { roomId: doc.roomId, pid: doc.pid } : {}),
    preset: doc.preset,
    state: { ...doc.state, map: maps[doc.preset.chapter] },
    revision: doc.revision,
    learning: doc.learning ?? emptyLearning(),
  }
}
export function emptyLearning(): Learning {
  return { version: 'demo-1', previous: [], current: null, history: [] }
}
function progress(data?: FirebaseFirestore.DocumentData): Progress {
  return {
    active: data?.active ?? null,
    practice: data?.practice ?? null,
    stars: data?.stars ?? [0, 0, 0],
  }
}
function conceal(save: Save) {
  if (save.roomId)
    for (const e of save.learning!.history) {
      e.explanation = 'Giải thích được mở sau khi phòng kết thúc.'
      e.solution = 'Đã ghi nhận'
    }
  return save
}
export async function sessions(
  db: Firestore,
  uid: string,
  method: string,
  path: string,
  body: unknown,
  key: string | undefined,
  clock: () => number,
) {
  const ptr = db.doc('campaignProgress/' + uid)
  if (path === '/me/campaign') return progress((await ptr.get()).data())
  const create = path === '/sessions'
  const ref = create ? db.collection('sessions').doc() : db.doc('sessions/' + path.split('/')[2])
  if (method === 'GET') {
    const doc = (await ref.get()).data() as Stored | undefined
    const s = restore(ref.id, doc, uid)
    if (s.roomId) {
      const r = (await db.doc('rooms/' + s.roomId).get()).data() as PrivateRoom
      if (r.sessions[uid] !== s.id) throw new Failure(404)
      if (!['FINISHED', 'ARCHIVED'].includes(r.room.state)) return conceal(s)
    }
    return s
  }
  if (!key || !/^[-a-zA-Z0-9]{12,80}$/.test(key)) throw new Failure(400)
  const payload = create ? startSchema.safeParse(body) : intent.safeParse(body)
  if (!payload.success) throw new Failure(400)
  const receipt = db.doc('receipts/' + hash([uid, method, path, key]))
  const limit = db.doc('sessionLimits/' + uid),
    fingerprint = hash(payload.data)
  const seed = randomInt(1, 2147483647)
  const saved = await db.runTransaction(async (tx) => {
    const [old, p, doc, rate] = await tx.getAll(receipt, ptr, ref, limit)
    if (old.exists) {
      if (old.get('hash') !== fingerprint) throw new Failure(409)
      return restore(old.get('session'), old.get('snapshot'), uid)
    }
    let at = clock()
    const next = consume(at, rate.data() as Parameters<typeof consume>[1], 120)
    if (!next) throw new Failure(429)
    const info = progress(p.data())
    const input = payload.data
    const archive: Record<string, Learning['previous']> = p.get('scoreArchive') ?? {}
    // The active release may change while a player is between chapters.
    const pinned: Record<string, string> = p.get('pinned') ?? {}
    const track = (s: Save['preset']) => s.difficulty + '_' + s.pace
    const group = (item: Save['preset'], version: string) =>
      item.difficulty + '_' + item.pace + (version === 'demo-1' ? '' : '_' + version)
    const draw = doc.get('draw') ?? randomInt(0, 2147483647)
    let rushStart = 0
    let save: Save
    let ticks = 0,
      anchor = at
    if ('chapter' in input) {
      if (input.mode === 'campaign' && input.chapter > 0 && !info.stars[input.chapter - 1])
        throw new Failure(403)
      const learning = emptyLearning()
      const continuing = input.mode === 'campaign' && input.chapter > 0
      learning.version =
        (continuing && pinned[track(input)]) ||
        (await tx.get(db.doc('system/live'))).get('version') ||
        'demo-1'
      if (input.mode === 'campaign') {
        const earlier = pinned[track(input)]
        if (earlier && earlier !== learning.version) delete archive[group(input, earlier)]
        pinned[track(input)] = learning.version
      }
      const bundle = await readRelease(db, tx, learning.version)
      if (learning.version !== 'demo-1') decorate(learning, bundle, input.chapter)
      if (input.study !== undefined) {
        if (input.mode !== 'practice' || input.chapter !== 0) throw new Failure(400)
        learning.current = issue(selected(bundle, input.study)[0], at, false)
      } else if (input.mode === 'campaign')
        learning.previous = (archive[group(input, learning.version)] ?? []).filter(
          (c) => c.chapter < input.chapter && c.won,
        )
      save = { id: ref.id, revision: 0, preset: input, state: begin(input, seed, true), learning }
      if (input.template) {
        const t = bundle.campaigns.find((c) => c.id === input.template && c.chapter === input.chapter)
        if (!t || input.mode !== 'practice' || input.study !== undefined) throw new Failure(400)
        learning.template = {
          title: t.name,
          pool: t.bank ?? t.chapter,
          cards:
            t.pack === 'care'
              ? ['RESTORE', 'SHIELD', 'SPIRIT']
              : t.pack === 'supply'
                ? ['LOGISTICS', 'COORDINATE', 'SHIELD']
                : [],
        }
        save.state.supplies = t.stock ?? 120
        save.state.config.goal = Math.ceil((save.state.config.goal * (t.target ?? 100)) / 100)
        decorate(learning, { ...bundle, campaigns: [t] }, t.chapter)
      }
    } else {
      const stored = doc.data() as Stored | undefined
      save = restore(ref.id, stored, uid)
      if (save.revision !== input.revision || terminal(save.state)) throw new Failure(409)
      const current = save.preset.mode === 'practice' ? info.practice : info.active
      const { study } = save.preset,
        learn = save.learning!
      if (save.roomId) {
        const r = (await tx.get(db.doc('rooms/' + save.roomId))).data() as PrivateRoom
        if (r.sessions[uid] !== save.id || !running(r.room, at)) throw new Failure(409)
        if ('command' in input && ['PAUSE', 'RESUME'].includes(input.command.type))
          throw new Failure(403)
        rushStart = r.room.starts
        at -= r.room.frozen
        anchor = at
      } else if (study === undefined && current !== ref.id) throw new Failure(409)
      const q = learn.current,
        last = learn.history.at(-1)
      const done = q && last?.attemptId === q.attemptId
      const abandon = 'command' in input && input.command.type === 'ABANDON'
      if ('submit' in input) {
        if (!q || done) throw new Failure(409)
        const source = await readRelease(db, tx, learn.version)
        const result = grade(q, input.submit, at, learn.history.length, source.questions)
        if (learn.cardLabels) result.labels = learn.cardLabels
        if (learn.template?.cards.length && result.outcome === 'correct')
          result.cards = learn.template.cards
        if (study !== undefined || learn.rush) result.cards = []
        else if (result.outcome === 'correct') save.state = reward(save.state, 'CREDIT')
        learn.history.push(result)
        if (learn.rush) {
          const n = learn.history.length
          save.state.round = n
          save.state.tick = Math.max(0, Math.floor((at - rushStart) / 100))
          if (n === 3) {
            learn.current = null
            save.state.phase = 'WON'
            save.state.notice = 'Đã hoàn thành ba câu đố nhanh.'
          } else {
            const pool = selected(source, save.preset.chapter, true)
            learn.current = issue(
              { ...pool[(draw * 3 + n) % pool.length], timeLimitSeconds: 15 },
              at,
              true,
            )
          }
        }
      } else if ('select' in input) {
        const { card, attemptId } = input.select
        if (!q || !done || !last || q.attemptId !== attemptId || !last.cards.includes(card))
          throw new Failure(409)
        last.selected = card
        save.state = reward(save.state, card)
        learn.current = null
      } else if ('next' in input) {
        if (study === undefined || !done || q?.attemptId !== input.next) throw new Failure(409)
        const row = selected(await readRelease(db, tx, learn.version), study)[learn.history.length]
        learn.current = row ? issue(row, at, false) : null
      } else if (study !== undefined || (q && !abandon)) throw new Failure(409)
      const before = save.state.round
      if (save.state.phase === 'RUNNING') {
        ticks = Math.max(0, Math.min(6000, Math.floor((at - stored!.at) / 100)))
        save.state = advance(save.state, ticks)
        if (save.state.phase === 'RUNNING') anchor = stored!.at + ticks * 100
      }
      if (
        save.state.round !== before &&
        save.state.phase === 'READY' &&
        conferenceRounds(save.state.waves).includes(save.state.round)
      ) {
        const available = selected(
          await readRelease(db, tx, learn.version),
          learn.template?.pool ?? save.preset.chapter,
          !!save.roomId,
        )
        const index =
          ((draw % Math.ceil(available.length / 3)) * 3 + learn.history.length) % available.length
        learn.current = issue(available[index], at, !!save.roomId || save.preset.mode === 'campaign')
      }
      if ('command' in input && learn.current && !abandon) throw new Failure(409)
      if ('command' in input && !terminal(save.state)) {
        try {
          save.state = act(save.state, input.command)
        } catch {
          throw new Failure(409)
        }
      }
      save.revision++
    }
    if (terminal(save.state)) {
      const learn = save.learning!
      learn.current = null
      const entry = chapterScore(save.state, learn.history, save.preset.chapter)
      const list = [...learn.previous, entry]
      learn.score = learn.rush
        ? rushScore(learn.history, save.state.tick)
        : summarize(list, !save.roomId && save.preset.mode === 'campaign' ? 3 : 1)
      if (save.preset.mode === 'campaign' && entry.won) archive[group(save.preset, learn.version)] = list
    }
    const snapshot = { ...encode(save, uid, anchor), draw }
    const slot = save.preset.mode === 'practice' ? 'practice' : 'active'
    if (create) info[slot] = ref.id
    if (terminal(save.state)) {
      if (slot === 'active') {
        const i = save.preset.chapter
        info.stars[i] = Math.max(info.stars[i], stars(save.state))
      }
      tx.create(db.doc('results/' + ref.id), { ...snapshot, completedAt: at })
    }
    if (save.roomId) tx.set(db.doc('rooms/' + save.roomId + '/progress/' + save.pid), row(save, anchor))
    else if ((create || terminal(save.state)) && save.preset.study === undefined)
      tx.set(ptr, { ...info, scoreArchive: archive, pinned })
    tx.set(ref, snapshot)
    tx.set(limit, next)
    tx.create(ref.collection('events').doc(String(save.revision).padStart(8, '0')), {
      input,
      ticks,
      at,
      ...(create ? { seed, rules: '1', stock: save.state.supplies } : {}),
    })
    tx.create(receipt, { hash: fingerprint, snapshot, session: ref.id })
    return save
  })
  if (saved.roomId) await pushRow(saved.roomId, row(saved, clock())).catch(deferred)
  return conceal(saved)
}
