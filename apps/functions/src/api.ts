import { createHash, randomUUID } from 'node:crypto'
import type { Firestore } from 'firebase-admin/firestore'
import type { Auth } from 'firebase-admin/auth'
import type { Principal } from './provider23'
import { changes, profile, roles, routes } from '../../../packages/contracts/src'
import { allowed, consume, token } from './policy'
import { Failure, messages } from './errors'
import { replayData } from './replay'
import { desk } from './desk'
import { hydrate } from './media'
import { rooms } from './room-service'
import { sessions } from './session'
import { defense } from './defense'
import { defenseContent } from './defense-content'
import { defenseRoom } from './defense-room'
const digest = (v: string) => createHash('sha256').update(v).digest('hex')
type ApiRequest = {
  method: string
  path: string
  rawBody: Buffer
  query: object
  body?: { op?: string }
  get(name: string): string | undefined
}
type ApiResponse = {
  statusCode: number
  set(headers: Record<string, string>): void
  status(code: number): ApiResponse
  json(value: { requestId: string; data?: unknown; code?: string; message?: string }): void
}
type VerifiedContext = { requestId: string; principal?: Principal }
export function createApi(auth: Auth, db: Firestore, now = Date.now) {
  return async (req: ApiRequest, res: ApiResponse, context?: VerifiedContext) => {
    const requestId = context?.requestId ?? randomUUID()
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Request-Id': requestId,
    })
    const route = routes.find(
      (r) =>
        req.method === r.method &&
        new RegExp('^/api/v1' + r.path.replace('{id}', '[a-zA-Z0-9]{20}') + '$').test(req.path),
    )
    const reply = (data: unknown) => {
      res.status(200).json({ requestId, data })
    }
    try {
      if (!route) throw new Failure(404)
      const size = req.rawBody?.length ?? 0
      if (
        Object.keys(req.query).length ||
        size > (route.id === 'API-ADMIN-desk' ? 240000 : 4096) ||
        (req.method === 'GET' && size)
      )
        throw new Failure(400)
      if (route.access === 'public') return reply({ ready: true })
      let uid = context?.principal?.uid
      if (!uid) {
        const jwt = token(req.get('Authorization') ?? '')
        if (!jwt) throw new Failure(401)
        uid = (
          await auth.verifyIdToken(jwt, true).catch(() => {
            throw new Failure(401)
          })
        ).uid
      }
      const raw = (await db.doc('roles/' + uid).get()).get('role') ?? 'player'
      if (context?.principal?.guest && raw !== 'player') throw new Failure(403)
      const role = roles.find((r) => r === raw)
      if (!allowed(route.access, role)) throw new Failure(403)
      if (route.id === 'API-DEF-solo')
        return reply(await defense(db, uid, req.body, req.get('Idempotency-Key'), now))
      if (route.id === 'API-DEF-class')
        return reply(await defenseRoom(db, uid, role!, req.body, req.get('Idempotency-Key'), now))
      if (route.id === 'API-REPLAY-view')
        return reply(await replayData(db, req.path.split('/')[4], uid, now()))
      if (route.id === 'API-ADMIN-desk' && req.body?.op === 'defenseContent')
        return reply(await defenseContent(db, uid, req.body, req.get('Idempotency-Key'), now()))
      if (route.id === 'API-ADMIN-desk')
        return reply(await desk(db, auth, uid, role!, req.body, req.get('Idempotency-Key'), now()))
      if (route.id.startsWith('API-ROOM-'))
        return reply(
          await rooms(
            db,
            uid,
            role!,
            req.path.slice('/api/v1'.length),
            req.body,
            req.get('Idempotency-Key'),
            now,
          ),
        )
      if (route.access === 'admin') {
        const counts = await Promise.all(
          ['users', 'rooms', 'roles'].map(
            async (key) => (await db.collection(key).count().get()).data().count,
          ),
        )
        return reply({ users: counts[0], rooms: counts[1], roles: counts[2] })
      }
      if (route.id.startsWith('API-SESSION-'))
        return reply(
          await hydrate(
            auth,
            await sessions(
              db,
              uid,
              req.method,
              req.path.slice('/api/v1'.length),
              req.body,
              req.get('Idempotency-Key'),
              now,
            ),
          ),
        )
      const ref = db.doc('users/' + uid)
      const read = (fields?: FirebaseFirestore.DocumentData) =>
        profile.parse({ name: 'Lữ khách', reduceMotion: false, revision: 0, ...fields, role })
      if (route.method === 'GET') return reply(read((await ref.get()).data()))
      const body = changes.safeParse(req.body),
        key = req.get('Idempotency-Key')
      if (!body.success || !key || !/^[-a-zA-Z0-9]{12,80}$/.test(key)) throw new Failure(400)
      const receipt = db.doc('receipts/' + digest(JSON.stringify([uid, route.id, route.path, key])))
      const hash = digest(JSON.stringify(body.data))
      const rate = db.doc('limits/' + uid)
      const result = await db.runTransaction(async (tx) => {
        const [previous, original, limit] = await tx.getAll(receipt, ref, rate)
        if (previous.exists) {
          if (previous.get('hash') !== hash) throw new Failure(409)
          return read(previous.get('data'))
        }
        const at = now(),
          next = consume(at, limit.data() as Parameters<typeof consume>[1])
        if (!next) throw new Failure(429)
        const current = read(original.data())
        const data = {
          name: current.name,
          reduceMotion: current.reduceMotion,
          revision: current.revision + 1,
          ...body.data,
        }
        tx.set(rate, next)
        tx.set(ref, data)
        tx.create(receipt, { hash, data, at })
        tx.create(db.doc('audit/' + requestId), {
          actor: uid,
          operation: route.id,
          revision: data.revision,
          at,
        })
        return read(data)
      })
      reply(result)
    } catch (e) {
      const status = e instanceof Failure ? e.status : context ? 503 : 500
      res.status(status).json({
        requestId,
        code: 'HT_' + status,
        message: e instanceof Failure ? e.message : messages[status],
      })
    } finally {
      if (!context)
        console.info(JSON.stringify({ requestId, operation: route?.id, status: res.statusCode }))
    }
  }
}
