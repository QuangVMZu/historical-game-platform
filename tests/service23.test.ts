import { afterEach, expect, it, vi } from 'vitest'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import type { Auth } from 'firebase-admin/auth'
import type { Firestore } from 'firebase-admin/firestore'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { profiles23, managedPublic23, publicOrigin23 } from '../packages/contracts/src/profiles23'
import {
  authenticate,
  checkProvider,
  checkIdentity,
  localProfile,
  ready,
  offlineManaged,
  type ServiceConfig,
} from '../apps/functions/src/provider23'
import { limiter, sessionManager } from '../apps/functions/src/sessions23'
import { classroomAdapter } from '../apps/functions/src/classroom23'
import { transport, startService } from '../apps/functions/src/standalone'
import { messages } from '../apps/functions/src/errors'

const stubs = vi.hoisted(() => ({
  app: vi.fn(),
  db: vi.fn(),
  auth: vi.fn(),
  destroy: vi.fn(),
  server: vi.fn(),
  room: vi.fn(),
}))
vi.mock('firebase-admin/app', () => ({ initializeApp: stubs.app, deleteApp: stubs.destroy }))
vi.mock('firebase-admin/firestore', () => ({ getFirestore: stubs.db }))
vi.mock('firebase-admin/auth', () => ({ getAuth: stubs.auth }))
vi.mock('node:http', async (get) => ({
  ...(await get<typeof import('node:http')>()),
  createServer: stubs.server,
}))
vi.mock('../apps/functions/src/defense-room', () => ({ defenseRoom: stubs.room }))
const target = profiles23.test
const config: ServiceConfig = { ...target, sessionKey: '42'.repeat(32), buildId: 'test-23' }
const env = {
  GCLOUD_PROJECT: target.projectId,
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8088',
  FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9000',
  FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
}
const now = 10000
const claims = {
  uid: 'fixture',
  exp: Date.now() / 1000 + 3600,
  auth_time: now / 1000,
  iss: 'https://securetoken.google.com/' + target.projectId,
  aud: target.projectId,
  firebase: { sign_in_provider: 'anonymous' },
}
const auth = { getUser: vi.fn(), verifyIdToken: vi.fn() }
const identity = auth as unknown as Auth
const authReply = () => Response.json({ idToken: 'fixture', localId: 'fixture' })
const provider = () => {
  auth.getUser.mockResolvedValue({ disabled: false })
  auth.verifyIdToken.mockResolvedValue(claims)
  const fetcher = vi.fn().mockImplementation(authReply)
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const okHub = {
  auth: { host: '127.0.0.1', port: 9099 },
  firestore: { host: '127.0.0.1', port: 8088 },
  database: { host: '127.0.0.1', port: 9000 },
  storage: { host: '127.0.0.1', port: 9199 },
}
const probes = (
  hub: unknown = okHub,
  content: unknown = { fields: { version: { stringValue: 'fixture' } } },
) =>
  vi.fn(async (url: string) =>
    Response.json(
      url.endsWith('/emulators') ? hub : url.endsWith('/system/defenseContent') ? content : {},
    ),
  )

it('accepts a fixture for offline rendering only and rejects invalid cross-profile inputs', () => {
  const candidate = {
    profile: 'production',
    origin: 'https://browser.example',
    projectId: 'offline-fixture',
  }
  expect(managedPublic23(candidate)).toEqual(candidate)
  for (const bad of [
    undefined,
    'http://site.example',
    'https://private.local',
    'https://localhost.example',
    'https://a.' + 'b'.repeat(260),
  ])
    expect(publicOrigin23(bad)).toBe(false)
  for (const change of [
    { profile: undefined },
    { origin: 'http://site.example' },
    { projectId: undefined },
    { projectId: 'demo-project' },
  ])
    expect(() => managedPublic23({ ...candidate, ...change })).toThrow('Inactive')
})
it('refuses inherited targets and non-loopback or mismatched profiles before SDK creation', () => {
  checkProvider(config, env)
  checkProvider(config, {
    ...env,
    GOOGLE_CLOUD_PROJECT: target.projectId,
    STORAGE_EMULATOR_HOST: 'http://127.0.0.1:9199',
  })
  expect(localProfile({})).toEqual(target)
  expect(localProfile({ GCLOUD_PROJECT: profiles23.local.projectId })).toEqual(profiles23.local)
  expect(() => localProfile({ GCLOUD_PROJECT: 'bad' })).toThrow()
  for (const key of [
    ...Object.keys(env),
    'GOOGLE_CLOUD_PROJECT',
    'STORAGE_EMULATOR_HOST',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'FIREBASE_CONFIG',
    'CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE',
    'GOOGLE_API_USE_MTLS_ENDPOINT',
    'FIRESTORE_HOST',
    'FIREBASE_DATABASE_URL',
  ]) {
    expect(() => checkProvider(config, { ...env, [key]: 'not-loopback' })).toThrow('Invalid local')
  }
  for (const field of Object.keys(config)) {
    expect(() => checkProvider({ ...config, [field]: 'invalid target' }, env)).toThrow()
  }
  for (const input of [{ profile: 'constructor' }, { buildId: undefined }])
    expect(() => checkProvider({ ...config, ...input } as ServiceConfig, env)).toThrow()
  expect(stubs.app).not.toHaveBeenCalled()
})
it('probes all dependencies without redirects and rejects incomplete readiness', async () => {
  const complete = probes()
  vi.stubGlobal('fetch', complete)
  await ready(config)
  expect(complete).toHaveBeenCalledTimes(5)
  for (const call of complete.mock.calls) {
    expect(call[0]).toMatch(/^http:\/\/127\.0\.0\.1:/)
    expect(call).toMatchObject([expect.any(String), expect.objectContaining({ redirect: 'error' })])
  }
  for (const broken of [
    probes({}),
    probes({ ...okHub, storage: { ...okHub.storage, port: 1 } }),
    probes(okHub, {}),
    vi.fn(async () => new Response(null, { status: 503 })),
  ]) {
    vi.stubGlobal('fetch', broken)
    await expect(ready(config)).rejects.toMatchObject({ status: 503 })
  }
})
it('requires identity agreement, expiry, provider, project and revocation status', async () => {
  const fetcher = provider()
  for (const [response, status] of [
    [400, 401],
    [503, 503],
  ]) {
    fetcher.mockResolvedValueOnce(new Response(null, { status: response }))
    await expect(authenticate(identity, config, 'login')).rejects.toMatchObject({ status })
  }
  for (const bad of [
    { uid: 'other' },
    { iss: 'other' },
    { aud: 'other' },
    { firebase: { sign_in_provider: 'password' } },
    { auth_time: null },
    { exp: 0 },
  ]) {
    auth.verifyIdToken.mockResolvedValueOnce({ ...claims, ...bad })
    await expect(authenticate(identity, config, 'guest')).rejects.toMatchObject({ status: 401 })
  }
  const user = await authenticate(identity, config, 'guest')
  expect(user).toEqual({ uid: 'fixture', guest: true, authTime: 10 })
  expect(auth.verifyIdToken).toHaveBeenCalledWith('fixture', true)
  for (const invalid of [
    { disabled: true },
    { tokensValidAfterTime: new Date(now + 1000).toUTCString() },
  ]) {
    auth.getUser.mockResolvedValueOnce(invalid)
    await expect(checkIdentity(identity, user)).rejects.toMatchObject({ status: 401 })
  }
  auth.getUser.mockResolvedValueOnce({ tokensValidAfterTime: new Date(now).toUTCString() })
  await checkIdentity(identity, user)
  auth.getUser.mockRejectedValueOnce({ code: 'auth/user-not-found' })
  await expect(checkIdentity(identity, user)).rejects.toMatchObject({ status: 401 })
  auth.getUser.mockRejectedValueOnce({})
  await expect(checkIdentity(identity, user)).rejects.toMatchObject({ status: 503 })
})
it('locks managed activation, emulator credentials and unsigned tokens without invoking any real provider', async () => {
  const fetcher = provider()
  const project = 'offline-fixture'
  const input = {
    profile: 'staging',
    projectId: project,
    credentialProject: project,
    audience: project,
    browserOrigin: 'https://site.example',
    activated: false,
  }
  const valid = { ...claims, aud: project, iss: 'https://securetoken.google.com/' + project }
  const verifier = { kind: 'offline-double' as const, verifyIdToken: vi.fn().mockResolvedValue(valid) }
  const sdk = offlineManaged(input, {}, verifier)
  expect(sdk.activated).toBe(false)
  for (const mismatch of [
    { profile: 'test' },
    { activated: true },
    { projectId: 'demo-test' },
    { credentialProject: 'wrong-target' },
    { audience: 'other-project' },
    { browserOrigin: 'https://127.0.0.1' },
    { browserOrigin: 'http://site.example' },
    { browserOrigin: 'https://site.local' },
    { staffFile: 'local' },
  ]) {
    expect(() => offlineManaged({ ...input, ...mismatch }, {}, verifier)).toThrow('locked')
  }
  for (const key of [
    'LOCAL_STAFF_FILE',
    'FIREBASE_AUTH_EMULATOR_HOST',
    'FIREBASE_CONFIG',
    'GOOGLE_APPLICATION_CREDENTIALS',
  ])
    expect(() => offlineManaged(input, { [key]: 'x' }, verifier)).toThrow()
  expect(() => offlineManaged(input, {}, {} as never)).toThrow()
  const frame = (alg: string, kid?: string) =>
    Buffer.from(JSON.stringify({ alg, kid })).toString('base64url')
  const header = frame('RS256', 'offline')
  const token = header + '.body.proof'
  for (const invalid of [
    'bad',
    frame('none', 'x') + '.body.x',
    frame('RS256') + '.body.proof',
    header + '..proof',
    header + '.body.',
    token + '.extra',
  ]) {
    await expect(sdk.verify(invalid, now)).rejects.toMatchObject({ status: 401 })
  }
  expect(verifier.verifyIdToken).not.toHaveBeenCalled()
  for (const mismatch of [{ uid: '' }, { aud: 'x' }, { iss: 'x' }, { exp: 10 }, { auth_time: 11 }]) {
    verifier.verifyIdToken.mockResolvedValueOnce({ ...valid, ...mismatch })
    await expect(sdk.verify(token, now)).rejects.toMatchObject({ status: 401 })
  }
  expect(await sdk.verify(token, now)).toBe('fixture')
  expect(verifier.verifyIdToken).toHaveBeenCalledWith(token, true)
  expect(fetcher).not.toHaveBeenCalled()
})

function store() {
  const rows = new Map<string, Record<string, unknown>>()
  const ref = (key: string) => ({
    key,
    get: async () => ({ data: () => rows.get(key), get: (f: string) => rows.get(key)?.[f] }),
    delete: async () => rows.delete(key),
  })
  const purge = vi.fn(async () => {
    const docs = [...rows.keys()].map((key) => ({ ref: ref(key) }))
    return { empty: !docs.length, docs }
  })
  const fake = {
    doc: ref,
    collection: () => ({ doc: ref, where: () => ({ limit: () => ({ get: purge }) }) }),
    batch: () => ({
      create: (r: { key: string }, data: Record<string, unknown>) => rows.set(r.key, data),
      delete: (r: { key: string }) => rows.delete(r.key),
      commit: async () => {},
    }),
    getAll: (...refs: ReturnType<typeof ref>[]) => Promise.all(refs.map((r) => r.get())),
    terminate: vi.fn(async () => {}),
  }
  return { rows, purge, fake, db: fake as unknown as Firestore }
}
const cookies = (values: string[]) => values.map((v) => v.split(';')[0]).join('; ')
const login = { email: 'fixture@example.test', password: 'fictional' }
it('isolates the cookie namespace and HMAC, parks only a guest, invalidates old sessions and prunes expiry', async () => {
  provider()
  let t = now
  const { db, rows } = store()
  const service = sessionManager(config, identity, db, () => t)
  const outputs: string[][] = []
  const set = (values: string[]) => outputs.push(values)
  await expect(service.requireSession('')).rejects.toMatchObject({ status: 401 })
  expect((await service.handle('session', '', undefined, set)).authenticated).toBe(false)
  const first = await service.handle('guest', '', {}, set)
  expect(first.guest).toBe(true)
  const jar = cookies(outputs[0])
  expect(outputs[0]).toHaveLength(2)
  for (const value of outputs[0]) expect(value).toContain('HttpOnly; SameSite=Strict; Max-Age=')
  expect((await service.requireSession(jar)).uid).toBe('fixture')
  expect((await service.handle('session', jar, undefined, set)).authenticated).toBe(true)
  const local = sessionManager({ ...config, ...profiles23.local }, identity, db)
  const rotated = sessionManager({ ...config, sessionKey: 'ef'.repeat(32) }, identity, db)
  for (const [adapter, proof] of [
    [local, jar],
    [rotated, jar],
    [service, jar + '; ' + jar],
    [service, jar.replace(/=[^;]+/, '=bad')],
  ] as const) {
    await expect(adapter.requireSession(proof)).rejects.toMatchObject({ status: 401 })
  }
  const record = [...rows.values()][0]
  for (const key of ['kind', 'profile', 'projectId']) {
    const prev = record[key]
    record[key] = 'wrong'
    await expect(service.requireSession(jar)).rejects.toMatchObject({ status: 401 })
    record[key] = prev
  }
  await expect(service.handle('register', '', { ...login, password: 'bad' }, set)).rejects.toMatchObject(
    { status: 400 },
  )
  await expect(service.handle('login', '', {}, set)).rejects.toMatchObject({ status: 400 })
  await expect(service.handle('guest', '', { email: 'bad' }, set)).rejects.toMatchObject({ status: 400 })
  auth.verifyIdToken.mockResolvedValueOnce({ ...claims, firebase: { sign_in_provider: 'password' } })
  const saved = await service.handle('login', jar, login, set)
  expect(saved.guest).toBe(false)
  await expect(service.requireSession(jar)).rejects.toMatchObject({ status: 401 })
  const staff = cookies(outputs[1])
  expect((await service.requireSession(staff)).guest).toBe(false)
  expect((await service.handle('logout', staff, {}, set)).authenticated).toBe(false)
  await expect(service.requireSession(staff)).rejects.toMatchObject({ status: 401 })
  await service.handle('logout', '', {}, set)
  const parked = outputs[0][1].split(';')[0]
  const resumed = await service.handle('guest', parked, {}, set)
  expect(resumed.guest).toBe(true)
  const active = cookies(outputs.at(-1)!)
  await expect(service.handle('guest', parked, {}, set)).rejects.toMatchObject({ status: 401 })
  expect(outputs.at(-1)?.[0]).toContain('Max-Age=0')
  const resume = [...rows.values()].find((v) => v.kind === 'resume')!
  resume.guest = false
  await expect(service.handle('guest', active, {}, set)).rejects.toMatchObject({ status: 401 })
  resume.guest = true
  auth.getUser.mockRejectedValueOnce({})
  await expect(service.handle('guest', active, {}, set)).rejects.toMatchObject({ status: 503 })
  t = resumed.expiresAt
  await expect(service.requireSession(active)).rejects.toMatchObject({ status: 401 })
  await service.handle('logout', active, {}, set)
  expect(outputs.at(-1)).toHaveLength(2)
  await expect(service.handle('guest', active, {}, set)).rejects.toMatchObject({ status: 401 })
  await service.handle('guest', '', {}, set)
  await service.handle('logout', outputs.at(-1)![0].split(';')[0], {}, set)
  await service.prune()
  await service.prune()
  expect(rows.size).toBe(0)
  const secure = sessionManager(
    { ...config, origin: 'https://site.example' } as unknown as ServiceConfig,
    identity,
    db,
  )
  auth.verifyIdToken.mockResolvedValueOnce({ ...claims, firebase: { sign_in_provider: 'password' } })
  await secure.handle('register', '', login, set)
  expect(outputs.at(-1)?.[0]).toMatch(/^__Host-.*; Secure$/)
})
it('counts bursts per identity with bounded windows at the exact rollover', () => {
  let t = now
  const consume = limiter(() => t)
  for (let i = 0; i < 50; i++) consume('class', 50)
  expect(() => consume('class', 50)).toThrow(messages[429])
  t += 59000
  consume('other', 1)
  t += 1000
  consume('class', 50)
  expect(() => consume('other', 1)).toThrow(messages[429])
  consume('other', 0)
  consume('other', 1)
})

const roomId = 'F'.repeat(20)
const code = 'ABCDEF'
const fixture = {
  id: roomId,
  revision: 2,
  roster: [
    { id: 'learner', watch: false },
    { id: 'viewer', watch: true },
  ],
}
const privateRoom = {
  owner: 'owner',
  room: fixture,
  members: { owner: 'host', guest: 'learner', spectator: 'viewer' },
  banned: ['removed'],
}
it('checks membership, recency, owner role and student command schemas without relying on presence', async () => {
  let t = now
  const { db, rows } = store()
  const adapter = classroomAdapter(db, () => t)
  const sync = (uid: string) => adapter.sync(uid, { id: roomId })
  await expect(adapter.sync('guest', {})).rejects.toMatchObject({ status: 400 })
  await expect(sync('guest')).rejects.toMatchObject({ status: 404 })
  rows.set('defenseRooms/' + roomId, privateRoom)
  rows.set('defenseCodes/' + code, { id: roomId })
  await expect(sync('outsider')).rejects.toMatchObject({ status: 404 })
  await expect(sync('removed')).rejects.toMatchObject({ status: 403 })
  await expect(sync('owner')).rejects.toMatchObject({ status: 403 })
  rows.set('roles/owner', { role: 'host' })
  expect((await sync('owner')).online).toEqual([])
  expect((await sync('spectator')).online).toEqual([])
  expect(await sync('guest')).toEqual({ revision: 2, online: ['learner'], serverAt: t, ttl: 15000 })
  t += 14999
  adapter.attach('/api/v1/rooms/' + roomId, { room: fixture, pid: 'learner' })
  await sync('owner')
  t += 1
  expect((await sync('owner')).online).toEqual([])
  for (const invalid of [
    null,
    0,
    {},
    { room: fixture },
    { room: fixture, pid: 1 },
    { room: fixture, pid: 'left' },
  ])
    expect(adapter.attach('', invalid)).toBe(invalid)
  expect(adapter.attach('/api/v1/rooms/' + roomId, { room: fixture, pid: 'learner' })).toMatchObject({
    online: ['learner'],
  })
  expect((await sync('owner')).online).toEqual([])
  expect(adapter.attach('/api/v1/rooms/defense', { room: fixture, pid: 'learner' })).toMatchObject({
    online: ['learner'],
  })
  t += 15000
  expect((await sync('owner')).online).toEqual([])
  await expect(adapter.session('guest', {})).rejects.toMatchObject({ status: 400 })
  await expect(adapter.session('removed', { code })).rejects.toMatchObject({ status: 403 })
  expect(await adapter.session('outsider', { code })).toEqual({ code })
  expect(await adapter.session('guest', { code })).toEqual({ code, room: roomId })
  expect(() => adapter.command({})).toThrow(messages[400])
  expect(() => adapter.command({ type: 'JOIN', code, watch: true })).toThrow(messages[403])
  expect(() => adapter.command({ type: 'LOCK', id: roomId, revision: 2 })).toThrow(messages[403])
  expect(adapter.command({ type: 'JOIN', code, watch: false })).toMatchObject({ code })
})

type Headers = Record<string, string>
function request(url: string, method: string, headers: Headers, body?: string) {
  return Object.assign(Readable.from(body ? [Buffer.from(body)] : []), {
    headers: { host: '127.0.0.1:5001', ...headers },
    url,
    method,
  }) as unknown as IncomingMessage
}
function response() {
  return {
    statusCode: 0,
    writableEnded: false,
    destroyed: false,
    headersSent: false,
    body: { requestId: '', data: {} },
    headers: {} as Headers,
    jar: '',
    writeHead(code: number, headers: Headers) {
      this.statusCode = code
      this.headersSent = true
      this.headers = headers
    },
    setHeader(_name: string, values: string[]) {
      this.jar = cookies(values)
    },
    end(text: string) {
      this.writableEnded = true
      this.body = JSON.parse(text)
    },
  }
}
const headers = { origin: config.origin, 'x-an-binh': '2.3', 'content-type': 'application/json' }
it('validates HTTP routes, browser origins, CSRF, private operations and backend-only bearer flow', async () => {
  provider()
  const { db, rows } = store()
  const service = transport(config, identity, db, () => ({ requests: 1 }))
  async function send(status: number, url: string, method = 'GET', extra: Headers = {}, body?: string) {
    const res = response()
    await service.handle(request(url, method, extra, body), res as unknown as ServerResponse)
    expect(res.statusCode, url + ' ' + JSON.stringify(res.body)).toBe(status)
    expect(res.headers['Cache-Control']).toContain('no-store')
    expect(res.body.requestId).toEqual(res.headers['X-Request-Id'])
    return res
  }
  const enter = '/api/v1/auth/guest',
    me = '/api/v1/me'
  const invalidHeaders: Headers[] = [
    { host: 'wrong' },
    { forwarded: 'wrong' },
    { 'x-forwarded-host': 'wrong' },
    { origin: 'null' },
    { 'sec-fetch-site': 'cross-site' },
  ]
  for (const invalid of invalidHeaders) await send(403, me, 'GET', invalid)
  await send(405, me, 'PUT')
  const incomplete = request(me, 'GET', {})
  delete incomplete.url
  delete incomplete.method
  const rejected = response()
  await service.handle(incomplete, rejected as unknown as ServerResponse)
  expect(rejected.statusCode).toBe(404)
  await send(404, '/x')
  await send(400, me + '?bad')
  await send(403, '/metrics', 'GET', headers)
  await send(403, '/metrics', 'GET', { 'sec-fetch-dest': 'document' })
  await send(403, '/metrics', 'GET', { referer: config.origin })
  await send(200, '/metrics')
  await send(200, '/livez')
  await send(401, me, 'GET', { ...headers, authorization: 'Bearer fixture' })
  await send(403, enter, 'POST', {})
  await send(403, enter, 'POST', { origin: config.origin })
  await send(400, enter, 'POST', { ...headers, 'content-encoding': 'gzip' })
  await send(400, enter, 'POST', { ...headers, 'content-length': '5000' })
  await send(400, enter, 'POST', headers, 'x'.repeat(5000))
  await send(400, enter, 'POST', headers, 'bad')
  await send(400, enter, 'POST', { ...headers, 'content-type': 'text/plain' }, '{}')
  await send(400, enter, 'POST', { origin: config.origin, 'x-an-binh': '2.3' }, '{}')
  await send(400, me, 'GET', {}, '{}')
  await send(401, me)
  await send(200, '/demo-hanh-trinh/us-central1/api' + me, 'GET', { authorization: 'Bearer test' })
  const guest = (await send(200, enter, 'POST', headers, '{}')).jar
  const user = { ...headers, cookie: guest }
  await send(200, me, 'GET', user)
  await send(400, '/api/v1/desk', 'POST', user, '{}')
  rows.set('roles/fixture', { role: 'host' })
  await send(403, me, 'GET', user)
  rows.delete('roles/fixture')
  await send(404, '/student/sync', 'POST', user, JSON.stringify({ id: roomId }))
  rows.set('defenseRooms/' + roomId, privateRoom)
  rows.set('defenseCodes/' + code, { id: roomId })
  await send(200, '/student/session', 'POST', user, JSON.stringify({ code }))
  stubs.room.mockResolvedValueOnce({ room: fixture, pid: 'learner' })
  await send(200, '/student/command', 'POST', user, JSON.stringify({ type: 'VIEW', id: roomId }))
  auth.verifyIdToken.mockResolvedValueOnce({ ...claims, firebase: { sign_in_provider: 'password' } })
  const staff = (await send(200, '/api/v1/auth/login', 'POST', headers, JSON.stringify(login))).jar
  await send(403, '/student/command', 'POST', { ...headers, cookie: staff }, '{}')
  vi.stubGlobal('fetch', probes())
  await send(200, '/readyz')
  await send(200, '/api/v1/health')
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('NOT EXPOSED')))
  await send(503, '/readyz')
  const other = transport({ ...config, ...profiles23.local }, identity, db, () => ({}))
  const res = response()
  await other.handle(
    request(me, 'GET', { host: '127.0.0.1:8873', authorization: 'Bearer fixture' }),
    res as unknown as ServerResponse,
  )
  expect(res.statusCode).toBe(401)
})
it('times out slow dependencies, suppresses late data, disposes failed starts and closes once without opening sockets', async () => {
  vi.useFakeTimers()
  provider()
  const { db, fake, purge } = store()
  let enter!: () => void, release!: () => void
  const pending = new Promise<void>((resolve) => {
    enter = resolve
  })
  const stalled = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      enter()
      await stalled
      return authReply()
    }),
  )
  const service = transport(config, identity, db, () => ({}))
  const res = response()
  const task = service.handle(
    request('/api/v1/auth/guest', 'POST', headers, '{}'),
    res as unknown as ServerResponse,
  )
  await pending
  vi.advanceTimersByTime(15000)
  expect(res.statusCode).toBe(503)
  release()
  await task
  expect(res.jar).toBe('')
  const aborted = response()
  aborted.destroyed = true
  await service.handle(request('/livez', 'GET', {}), aborted as unknown as ServerResponse)
  expect(aborted.headersSent).toBe(false)
  vi.stubGlobal('fetch', probes())
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  for (const k of [
    'STORAGE_EMULATOR_HOST',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'FIREBASE_CONFIG',
    'GOOGLE_CLOUD_PROJECT',
  ])
    vi.stubEnv(k, undefined)
  stubs.db.mockReturnValue(db)
  stubs.auth.mockReturnValue(identity)
  const server = Object.assign(new EventEmitter(), {
    listen: vi.fn(),
    close: vi.fn((cb: () => void) => cb()),
  })
  stubs.server.mockReturnValue(server)
  server.listen.mockImplementationOnce(() => server.emit('error', Error('occupied')))
  await expect(startService(config)).rejects.toThrow('occupied')
  expect(fake.terminate).toHaveBeenCalledOnce()
  server.listen.mockImplementationOnce((_port: number, _host: string, cb: () => void) => cb())
  const manager = await startService(config)
  const socket = new EventEmitter()
  server.emit('connection', socket)
  const stats = response()
  stubs.server.mock.calls.at(-1)![1](request('/metrics', 'GET', {}), stats)
  purge.mockRejectedValueOnce(Error('unavailable'))
  await vi.advanceTimersByTimeAsync(60000)
  expect(stats.body.data).toMatchObject({ connections: 1, requests: 1 })
  socket.emit('close')
  await Promise.all([manager.close(), manager.close()])
  expect(server.close).toHaveBeenCalledOnce()
  expect(fake.terminate).toHaveBeenCalledTimes(2)
  expect(stubs.destroy).toHaveBeenCalledTimes(2)
})
