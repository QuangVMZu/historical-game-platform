import type { Firestore, Transaction } from 'firebase-admin/firestore'
export async function deskTransaction<T>(db: Firestore, work: (tx: Transaction) => Promise<T>) {
  for (let n = 0; ; n++) {
    try {
      return await db.runTransaction(work)
    } catch (e) {
      if (
        n >= 2 ||
        !(e instanceof Error) ||
        !('code' in e) ||
        e.code !== 3 ||
        !e.message.includes('Transaction is invalid or closed')
      )
        throw e
    }
  }
}
