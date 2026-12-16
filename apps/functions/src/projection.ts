import type { Firestore } from 'firebase-admin/firestore'
import { rushScore } from '../../../packages/game-rules/src/modes'
import { chapterScore, summarize } from '../../../packages/game-rules/src/education'
import type { Save } from '../../../packages/game-rules/src/campaign'
import type { BoardRow, Room } from '../../../packages/contracts/src/room'
import { terminal } from '../../../packages/game-rules/src/simulation'
import { localProfile, loopback } from './provider23'
export type PrivateRoom = {
  room: Room
  owner: string
  members: Record<string, string>
  sessions: Record<string, string>
  draw?: number
  banned: string[]
  salt: string
  verifier: string
  seed: number
}
export function row(save: Save, at: number): BoardRow {
  const s = save.state,
    learn = save.learning!
  const score =
    learn.score ??
    (learn.rush ? rushScore(learn.history, s.tick) : undefined) ??
    summarize(
      [chapterScore(terminal(s) ? s : { ...s, phase: 'ABANDONED' }, learn.history, save.preset.chapter)],
      1,
    )
  return { id: save.pid!, revision: save.revision, phase: s.phase, round: s.round, score, at }
}
// Emulator-only conditional writes keep an older completion from displacing a newer revision.
function destination(path: string) {
  const { databasePort, projectId } = localProfile(process.env)
  const host = loopback(databasePort)
  if (process.env.FIREBASE_DATABASE_EMULATOR_HOST !== host) throw Error('Local projection required')
  const uri = 'http://' + host + '/rooms/' + path + '.json?ns=' + projectId + '-default-rtdb'
  return uri
}
const local = { Authorization: 'Bearer owner' }
export async function reconcile<T extends { id: string; revision: number }>(id: string, rows: T[]) {
  const response = await fetch(destination(id + '/liveProgress'), {
    redirect: 'error',
    headers: local,
    signal: AbortSignal.timeout(2000),
  })
  if (!response.ok) throw Error('Cannot read progress')
  const mirrored = (await response.json()) as Record<string, T> | null
  await Promise.all(
    rows.filter((r) => (mirrored?.[r.id]?.revision ?? -1) < r.revision).map((r) => pushRow(id, r)),
  )
}
export async function mirror(path: string, data: { revision: number }) {
  const uri = destination(path)
  for (let i = 0; i < 8; i++) {
    const snapshot = await fetch(uri, {
      redirect: 'error',
      headers: { ...local, 'X-Firebase-ETag': 'true' },
      signal: AbortSignal.timeout(2000),
    })
    if (!snapshot.ok) throw Error('Projection read')
    const current = (await snapshot.json()) as { revision: number } | null
    if (current && current.revision >= data.revision) return
    const response = await fetch(uri, {
      redirect: 'error',
      method: 'PUT',
      headers: {
        ...local,
        'Content-Type': 'application/json',
        'if-match': snapshot.headers.get('etag')!,
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(2000),
    })
    await response.text()
    if (response.ok) return
    if (response.status !== 412) break
  }
  throw Error('Projection deferred')
}
export async function pushRoom(r: PrivateRoom) {
  const value = { revision: r.room.revision, access: r.members, state: r.room }
  await mirror(r.room.id + '/snapshot', value)
}
export const pushRow = <T extends { id: string; revision: number }>(roomId: string, r: T) =>
  mirror(roomId + '/liveProgress/' + r.id, r)
export async function roomRows(db: Firestore, id: string) {
  return (await db.collection('rooms/' + id + '/progress').get()).docs.map((d) => d.data() as BoardRow)
}
export function deferred() {
  console.warn('Realtime projection pending. Next authoritative read will reconcile.')
}
