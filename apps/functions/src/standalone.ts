import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getAuth, type Auth } from 'firebase-admin/auth'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'
import { routes } from '../../../packages/contracts/src'
import { Failure, messages } from './errors'
import { createApi } from './api'
import { authPaths, sessionManager } from './sessions23'
import { classroomAdapter } from './classroom23'
import { ready, checkProvider, loopback, type ServiceConfig } from './provider23'

const legacy = '/demo-hanh-trinh/us-central1/api'
const studentPaths = ['/student/session', '/student/command', '/student/sync']
const internal = ['/readyz', '/livez', '/metrics']
type Metrics = () => object

async function payload(req: IncomingMessage, path: string) {
  const max = path === '/api/v1/desk' ? 240000 : 4096
  if (req.headers['content-encoding'] || Number(req.headers['content-length']) > max)
    throw new Failure(400)
  const data: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > max) throw new Failure(400)
    data.push(chunk)
  }
  const rawBody = Buffer.concat(data)
  if (req.method === 'GET') {
    if (size) throw new Failure(400)
    return { rawBody, body: undefined }
  }
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? ''))
    throw new Failure(400)
  try {
    return { rawBody, body: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody)) }
  } catch {
    throw new Failure(400)
  }
}
function routeFor(path: string, method: string) {
  const auth = authPaths.find((a) => path === '/api/v1/auth/' + a)
  const student = studentPaths.includes(path)
  const privateRoute = internal.includes(path)
  const supported = routes.filter((r) =>
    new RegExp('^/api/v1' + r.path.replace('{id}', '[a-zA-Z0-9]{20}') + '$').test(path),
  )
  if (!privateRoute && !student && !auth && !supported.length) throw new Failure(404)
  const valid =
    privateRoute || auth === 'session'
      ? method === 'GET'
      : student || auth
        ? method === 'POST'
        : supported.some((r) => r.method === method)
  if (!valid) throw new Failure(405)
  return { auth, student, privateRoute }
}

// No credentialed CORS, trust in forwarded hosts, or alternate browser sessions.
// Test-only bearer requests run through the same validated application handler.
export function transport(config: ServiceConfig, auth: Auth, db: Firestore, metrics: Metrics) {
  const sessions = sessionManager(config, auth, db)
  const classroom = classroomAdapter(db)
  const api = createApi(auth, db)
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const requestId = randomUUID()
    const at = performance.now()
    const send = (status: number, body: unknown) => {
      if (res.writableEnded || res.destroyed) return
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Request-Id': requestId,
        'X-An-Binh-Version': '2.3',
        'X-Build-Id': config.buildId,
        'Server-Timing': 'app;dur=' + (performance.now() - at).toFixed(2),
      })
      res.end(JSON.stringify(body))
    }
    const reply = (data: unknown) => send(200, { requestId, data })
    const fail = (error: unknown) => {
      const status = error instanceof Failure ? error.status : 503
      send(status, {
        requestId,
        code: 'HT_' + status,
        message: error instanceof Failure ? error.message : messages[503],
      })
    }
    const timeout = setTimeout(() => fail(new Failure(503)), 15000)
    try {
      const { headers } = req
      const method = req.method ?? ''
      const address = req.url ?? ''
      const localClient =
        headers.origin === undefined &&
        headers.cookie === undefined &&
        !headers['sec-fetch-site'] &&
        !headers['sec-fetch-dest'] &&
        !headers.referer
      if (headers.host !== loopback(config.port) && headers.host !== new URL(config.origin).host)
        throw new Failure(403)
      if (
        Object.keys(headers).some((h) => h === 'forwarded' || h.startsWith('x-forwarded-')) ||
        (headers.origin !== undefined && headers.origin !== config.origin) ||
        (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin')
      )
        throw new Failure(403)
      if (address.includes('?')) throw new Failure(400)
      let path = address
      const testClient = config.profile === 'test' && localClient
      if (testClient && path.startsWith(legacy + '/api/v1/')) path = path.slice(legacy.length)
      const route = routeFor(path, method)
      const bearer = testClient && !route.auth && !route.student && !route.privateRoute
      if (route.privateRoute && !localClient) throw new Failure(403)
      if (!bearer && headers.authorization !== undefined) throw new Failure(401)
      if (
        !bearer &&
        method !== 'GET' &&
        (headers.origin !== config.origin || headers['x-an-binh'] !== '2.3')
      )
        throw new Failure(403)
      const { rawBody, body } = await payload(req, path)
      if (path === '/metrics') return reply(metrics())
      if (path === '/livez') return reply({ live: true })
      if (path === '/readyz' || path === '/api/v1/health') {
        await ready(config)
        return reply(
          path === '/readyz'
            ? {
                ready: true,
                projectId: config.projectId,
                profile: config.profile,
                buildId: config.buildId,
              }
            : { ready: true },
        )
      }
      const cookies = headers.cookie ?? ''
      if (route.auth)
        return reply(
          await sessions.handle(route.auth, cookies, body, (values) => {
            if (!res.headersSent) res.setHeader('Set-Cookie', values)
          }),
        )
      const principal = bearer ? undefined : await sessions.requireSession(cookies)
      if (route.student && principal) {
        if (path === '/student/sync') return reply(await classroom.sync(principal.uid, body))
        if (!principal.guest) throw new Failure(403)
        if (path === '/student/session') return reply(await classroom.session(principal.uid, body))
        classroom.command(body)
        path = '/api/v1/rooms/defense'
      }
      await api(
        {
          method,
          path,
          body,
          query: {},
          rawBody,
          get: (key: string) => {
            const value = headers[key.toLowerCase()]
            return typeof value === 'string' ? value : undefined
          },
        },
        {
          statusCode: 200,
          set() {},
          status(code: number) {
            this.statusCode = code
            return this
          },
          json(data) {
            if (!bearer && this.statusCode === 200) return reply(classroom.attach(path, data.data))
            send(this.statusCode, data)
          },
        },
        { requestId, principal },
      )
    } catch (error) {
      fail(error)
    } finally {
      clearTimeout(timeout)
      if (res.statusCode >= 500) console.warn(JSON.stringify({ requestId, status: res.statusCode }))
    }
  }
  return { handle, prune: sessions.prune }
}

export async function startService(config: ServiceConfig) {
  checkProvider(config, process.env)
  await ready(config)
  const app = initializeApp({ projectId: config.projectId }, 'standalone-' + config.profile)
  const db = getFirestore(app)
  const delay = monitorEventLoopDelay({ resolution: 20 })
  let connections = 0,
    requests = 0,
    peakInFlight = 0
  const pending = new Set<Promise<void>>()
  const { handle, prune } = transport(config, getAuth(app), db, () => ({
    requests,
    connections,
    inFlight: pending.size,
    peakInFlight,
    eventLoopMs: delay.percentile(99) / 1e6,
    cpuUsage: process.cpuUsage(),
    memoryUsage: process.memoryUsage(),
  }))
  const track = (task: Promise<void>) => {
    pending.add(task)
    peakInFlight = Math.max(peakInFlight, pending.size)
    void task.finally(() => pending.delete(task))
  }
  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 8000, maxHeaderSize: 16384 },
    (req, res) => {
      requests++
      track(handle(req, res))
    },
  )
  server.on('connection', (socket) => {
    connections++
    socket.once('close', () => connections--)
  })
  const dispose = async () => {
    delay.disable()
    await db.terminate()
    await deleteApp(app)
  }
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(config.port, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
  } catch (err) {
    await dispose()
    throw err
  }
  delay.enable()
  const sweep = setInterval(
    () => track(prune().catch(() => console.warn('Session cleanup deferred'))),
    60000,
  )
  let closing: Promise<void> | undefined
  async function drain() {
    clearInterval(sweep)
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await Promise.allSettled(pending)
    await dispose()
  }
  return { close: () => (closing ??= drain()) }
}
