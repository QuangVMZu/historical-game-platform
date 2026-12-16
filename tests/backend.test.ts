import { afterAll, expect, it } from 'vitest'
import { initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'
import { allowed, checkLocal, consume, token } from '../apps/functions/src/policy'
import { createApi } from '../apps/functions/src/api'
import { project, roles } from '../packages/contracts/src'
const env = {
  GCLOUD_PROJECT: project,
  FUNCTIONS_EMULATOR: 'true',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8088',
  FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9000',
}
it('requires every emulator guard and validates bearer syntax', () => {
  expect(checkLocal(env)).toBe(true)
  for (const key in env) expect(checkLocal({ ...env, [key]: 'wrong' })).toBe(false)
  expect(token('Bearer good')).toBe('good')
  for (const value of ['bearer', 'Bearer ', 'Bearer first second']) expect(token(value)).toBeUndefined()
})
it('checks role decisions for every role', () => {
  for (const role of [...roles, undefined]) {
    expect(allowed('public', role)).toBe(true)
    expect(allowed('self', role)).toBe(!!role)
    expect(allowed('admin', role)).toBe(role === 'admin')
  }
})
it('has a bounded limit with an inclusive rollover', () => {
  expect(consume(1)).toEqual({ start: 1, count: 1 })
  expect(consume(60000, { start: 1, count: 29 })).toEqual({ start: 1, count: 30 })
  expect(consume(60000, { start: 1, count: 30 })).toBeNull()
  expect(consume(60001, { start: 1, count: 30 })).toEqual({ start: 60001, count: 1 })
})
it('maps internal errors to a safe failure', async () => {
  const api = createApi(
    {
      verifyIdToken() {
        throw Error('PRIVATE')
      },
    } as never,
    {} as never,
  )
  const r = await invoke(api, '/me', 'GET', 'invalid')
  expect(r.statusCode).toBe(500)
  expect(JSON.stringify(r.body)).not.toContain('PRIVATE')
})
type Handler = ReturnType<typeof createApi>
async function invoke(
  api: Handler,
  path: string,
  method: string,
  ticket?: string,
  body?: object,
  key?: string,
) {
  const request = {
    path: '/api/v1' + path,
    method,
    body,
    query: {},
    rawBody: body && Buffer.from(JSON.stringify(body)),
    get: (h: string) => (h === 'Authorization' ? (ticket ? 'Bearer ' + ticket : undefined) : key),
  }
  const res = {
    statusCode: 0,
    body: {} as { data?: { revision: number; role: string } },
    set() {},
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(data: object) {
      this.body = data
    },
  }
  await api(request as never, res as never)
  return res
}
Object.assign(process.env, env)
const app = initializeApp({ projectId: project }),
  db = getFirestore(app),
  auth = getAuth(app)
afterAll(async () => {
  await db.terminate()
})
it('runs the handler against real Auth and Firestore and accounts for duplicate writes', async () => {
  const api = createApi(auth, db)
  const account = JSON.parse(
    readFileSync(process.env.V23_TEST_ACCOUNTS || '.local/accounts.json', 'utf8'),
  ).find((a: { role: string }) => a.role === 'admin')
  const login = async (method: string, credentials: object) => {
    const res = await fetch(
      'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:' +
        method +
        '?key=local-emulator',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...credentials, returnSecureToken: true }),
      },
    )
    return res.json()
  }
  const { idToken: t, localId: uid } = await login('signUp', {})
  const staff = await login('signInWithPassword', { email: account.email, password: account.password })
  expect((await invoke(api, '/health', 'GET')).statusCode).toBe(200)
  expect((await invoke(api, '/invalid', 'GET')).statusCode).toBe(404)
  expect((await invoke(api, '/sessions/' + '0'.repeat(20) + '/replay', 'GET', t)).statusCode).toBe(404)
  expect((await invoke(api, '/admin/summary', 'GET', staff.idToken)).statusCode).toBe(200)
  expect((await invoke(api, '/admin/summary', 'GET', t)).statusCode).toBe(403)
  expect((await invoke(api, '/me', 'GET')).statusCode).toBe(401)
  expect((await invoke(api, '/me', 'GET', 'invalid')).statusCode).toBe(401)
  expect((await invoke(api, '/me', 'GET', t)).body.data?.role).toBe('player')
  const cmd = (path: string, input: object, token = t) =>
    invoke(api, path, 'POST', token, input, crypto.randomUUID())
  const solo = await cmd('/defense', { op: 'HOME' })
  expect(solo.statusCode).toBe(200)
  expect(solo.body.data).toMatchObject({ history: [], solo: null, tutorial: null, practice: null })
  const classroom = await cmd('/rooms/defense', { type: 'HISTORY' })
  expect(classroom.statusCode).toBe(200)
  const list = { op: 'defenseContent', action: 'list' }
  expect((await cmd('/desk', list, staff.idToken)).statusCode).toBe(200)
  expect((await cmd('/desk', list)).statusCode).toBe(403)
  expect((await cmd('/rooms', { unexpected: true })).statusCode).toBe(400)
  expect((await cmd('/sessions', { unexpected: true })).statusCode).toBe(400)
  expect(
    (await invoke(api, '/desk', 'POST', t, { op: 'catalog' }, crypto.randomUUID())).statusCode,
  ).toBe(200)
  expect((await invoke(api, '/desk', 'POST', t, { op: 'mine' })).statusCode).toBe(400)
  const key = crypto.randomUUID(),
    fields = { name: 'Hà Nội' }
  async function patch(body: object, k?: string) {
    return invoke(api, '/me', 'PATCH', t, body, k)
  }
  expect((await patch(fields)).statusCode).toBe(400)
  expect((await patch(fields, '1')).statusCode).toBe(400)
  expect((await patch({ role: 'admin' }, key)).statusCode).toBe(400)
  expect((await patch({ name: 'x'.repeat(5000) }, key)).statusCode).toBe(400)
  expect((await patch(fields, key)).body.data?.revision).toBe(1)
  expect((await patch(fields, key)).body.data?.revision).toBe(1)
  expect((await patch({ name: 'An' }, key)).statusCode).toBe(409)
  await db.doc('limits/' + uid).set({ start: Date.now(), count: 30 })
  expect((await patch(fields, crypto.randomUUID())).statusCode).toBe(429)
}, 30000)
