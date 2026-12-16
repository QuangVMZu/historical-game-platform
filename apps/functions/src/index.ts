import { onRequest } from 'firebase-functions/v2/https'
import { initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { checkLocal } from './policy'
import { createApi } from './api'
import { project } from '../../../packages/contracts/src'
let handler: ReturnType<typeof createApi> | undefined
export const api = onRequest({ region: 'us-central1', cors: false }, async (req, res) => {
  if (!checkLocal(process.env)) {
    res.status(503).end()
    return
  }
  if (!handler) {
    const app = initializeApp({ projectId: project })
    handler = createApi(getAuth(app), getFirestore(app))
  }
  await handler(req, res)
})
