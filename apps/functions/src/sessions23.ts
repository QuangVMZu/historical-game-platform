import { createHmac, randomBytes } from 'node:crypto'
import type { Firestore } from 'firebase-admin/firestore'
import type { Auth } from 'firebase-admin/auth'
import { z } from 'zod'
import { Failure } from './errors'
import { authenticate, checkIdentity, type Principal, type ServiceConfig } from './provider23'
import { consume } from './policy'

const credentials = z.strictObject({ email: z.email().max(254), password: z.string().min(1).max(256) })
const empty = z.strictObject({})
const day = 86400
const minute = 60000
export function limiter(clock: () => number) {
  const requests = new Map<string, { start: number; count: number }>()
  let sweep = clock() + minute
  return (key: string, max: number) => {
    if (max === 0) {
      requests.delete(key)
      return
    }
    const now = clock()
    if (now >= sweep) {
      for (const [id, entry] of requests) if (now - entry.start >= minute) requests.delete(id)
      sweep = now + minute
    }
    const next = consume(now, requests.get(key), max)
    if (!next) throw new Failure(429)
    requests.set(key, next)
  }
}
type StoredSession = Principal & { expiresAt: number; projectId: string; profile: string; kind: string }
export const authPaths = ['session', 'login', 'register', 'guest', 'logout'] as const
export type AuthAction = (typeof authPaths)[number]
export function sessionManager(config: ServiceConfig, auth: Auth, db: Firestore, clock = Date.now) {
  const { projectId, profile, origin, sessionKey } = config
  const collection = db.collection('browserSessions23')
  const limit = limiter(clock)
  const secure = origin.startsWith('https://')
  const namespace = (secure ? '__Host-' : '') + 'ab23_' + profile + '_' + projectId + '_'
  const cookie = (kind: string, proof: string, age: number) =>
    namespace +
    kind +
    '=' +
    proof +
    '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
    age +
    (secure ? '; Secure' : '')
  function reference(kind: string, proof: string) {
    const key = createHmac('sha256', Buffer.from(sessionKey, 'hex'))
      .update([profile, projectId, kind, proof].join('/'))
      .digest('hex')
    return collection.doc(key)
  }
  function current(cookies: string, kind: string) {
    const name = namespace + kind + '='
    const matches = cookies
      .split(';')
      .map((v) => v.trim())
      .filter((c) => c.startsWith(name))
    if (!matches.length) return
    const proof = matches[0].slice(name.length)
    if (matches.length !== 1 || !/^[\w-]{43}$/.test(proof)) throw new Failure(401)
    return reference(kind, proof)
  }
  const read = async (cookies: string, kind: string) => {
    const ref = current(cookies, kind)
    if (!ref) return
    const record = (await ref.get()).data() as StoredSession | undefined
    if (
      !record ||
      record.kind !== kind ||
      record.profile !== profile ||
      record.projectId !== projectId ||
      !(record.expiresAt > clock()) ||
      (kind === 'resume' && !record.guest)
    )
      throw new Failure(401)
    await checkIdentity(auth, record)
    return record
  }
  const state = (session?: StoredSession) => ({
    authenticated: !!session,
    guest: !!session?.guest,
    expiresAt: session?.expiresAt ?? 0,
    browserOrigin: origin,
    projectId,
    profile,
  })
  return {
    async requireSession(cookies: string) {
      const record = await read(cookies, 'session')
      if (!record) throw new Failure(401)
      limit('api/' + record.uid, 480)
      return record
    },
    async handle(
      action: AuthAction,
      cookies: string,
      body: unknown,
      setCookies: (values: string[]) => void,
    ) {
      if (action === 'session') return state(await read(cookies, 'session'))
      limit('entrance', 360)
      let login
      if (action === 'register' || action === 'login') {
        const parsed = credentials.safeParse(body)
        if (!parsed.success || (action === 'register' && parsed.data.password.length < 6))
          throw new Failure(400)
        login = parsed.data
        limit('account/' + login.email.toLowerCase(), 8)
      } else if (!empty.safeParse(body).success) throw new Failure(400)
      const prior = current(cookies, 'session')
      if (action === 'logout') {
        const clear = [cookie('session', '', 0)]
        if (prior) {
          const batch = db.batch()
          if ((await prior.get()).get('guest') === true) {
            const proof = current(cookies, 'resume')
            if (proof) batch.delete(proof)
            clear.push(cookie('resume', '', 0))
          }
          batch.delete(prior)
          await batch.commit()
        }
        setCookies(clear)
        return state()
      }
      // A separate proof keeps guest progress when a teacher switches profiles.
      // It is never accepted as a session, and can only restore a guest identity.
      const resume = action === 'guest' ? current(cookies, 'resume') : undefined
      const guest = resume
        ? await read(cookies, 'resume').catch((e: unknown) => {
            if (e instanceof Failure && e.status === 401) setCookies([cookie('resume', '', 0)])
            throw e
          })
        : undefined
      const { uid, authTime } = guest ?? (await authenticate(auth, config, action, login))
      if (login) limit('account/' + login.email.toLowerCase(), 0)
      const batch = db.batch()
      if (prior) batch.delete(prior)
      if (resume) batch.delete(resume, { exists: true })
      const values: string[] = []
      function issue(kind: string, age: number) {
        const proof = randomBytes(32).toString('base64url')
        const record: StoredSession = {
          uid,
          guest: action === 'guest',
          authTime,
          projectId,
          profile,
          kind,
          expiresAt: clock() + age * 1000,
        }
        batch.create(reference(kind, proof), record)
        values.push(cookie(kind, proof, age))
        return record
      }
      const session = issue('session', action === 'guest' ? day : 8 * 3600)
      if (action === 'guest') issue('resume', 30 * day)
      await batch.commit()
      setCookies(values)
      return state(session)
    },
    async prune() {
      const expired = await collection.where('expiresAt', '<=', clock()).limit(200).get()
      if (expired.empty) return
      const batch = db.batch()
      for (const doc of expired.docs) batch.delete(doc.ref)
      await batch.commit()
    },
  }
}
