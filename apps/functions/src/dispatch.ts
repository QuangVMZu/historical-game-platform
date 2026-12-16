import type { Firestore, DocumentSnapshot, DocumentReference } from 'firebase-admin/firestore'
import { randomInt } from 'node:crypto'
import { Failure } from './errors'
export type RoomWrite = {
  get: (ref: DocumentReference) => Promise<DocumentSnapshot>
  getAll: (...refs: DocumentReference[]) => Promise<DocumentSnapshot[]>
  create: (ref: DocumentReference, value: object) => void
  set: (ref: DocumentReference, value: object) => void
}
// The emulator can hold simultaneous shared locks on the roster. For single-room
// changes use a compare-and-set batch. A failed version check rolls back the
// roster, receipt and audit record together, before the next fresh read.
export async function dispatch<T>(
  db: Firestore,
  roster: boolean,
  work: (writer: RoomWrite) => Promise<T>,
) {
  if (!roster) return db.runTransaction((tx) => work(tx), { maxAttempts: 16 })
  for (let i = 0; i < 24; i++) {
    const batch = db.batch()
    const observed = new Map<string, DocumentSnapshot>()
    const result = await work({
      get: async (ref) => {
        const snap = await ref.get()
        observed.set(ref.path, snap)
        return snap
      },
      getAll: (...refs) => db.getAll(...refs),
      create: (ref, value) => batch.create(ref, value),
      set: (ref, value) => {
        const version = observed.get(ref.path)?.updateTime
        if (version) batch.update(ref, { ...value }, { lastUpdateTime: version })
        else batch.create(ref, value)
      },
    })
    try {
      await batch.commit()
      return result
    } catch (err) {
      if (![6, 9, 10].includes(Number((err as { code?: number }).code))) throw err
    }
    await new Promise((r) => setTimeout(r, randomInt(4, 24)))
  }
  throw new Failure(409)
}
