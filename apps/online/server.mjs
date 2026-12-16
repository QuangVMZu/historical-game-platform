import { createServer } from 'node:http'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { Memory, Staff, course, retention, random, loginId } from './store.mjs'

export const api = '2.4-pc1'
export const allowed = {
  '/api/v1/auth/session': ['GET'],
  '/api/v1/auth/login': ['POST'],
  '/api/v1/auth/guest': ['POST'],
  '/api/v1/auth/logout': ['POST'],
  '/api/v1/me': ['GET', 'PATCH'],
  '/api/v1/admin/summary': ['GET'],
  '/api/v1/desk': ['POST'],
  '/api/v1/defense': ['POST'],
  '/api/v1/rooms/defense': ['POST'],
  '/student/session': ['POST'],
  '/student/command': ['POST'],
  '/student/sync': ['POST'],
}
const trusted = (token, key) =>
  typeof token === 'string' &&
  /^[a-f0-9]{64}$/.test(token) &&
  timingSafeEqual(Buffer.from(token), Buffer.from(key))
const listen = (s, port) =>
  new Promise((ok, no) => s.once('error', no).listen(port, '127.0.0.1', () => ok(s.address().port)))
const close = (s) => new Promise((ok) => s.close(ok))
const cookie = '__Host-ab24'
const lifetime = 8 * 3600
export async function start(d, c, log = () => {}) {
  if (
    !/^https:\/\/[\w.-]+(?::\d+)?$/.test(c.origin) ||
    new URL(c.origin).origin !== c.origin ||
    new Set([c.proof, c.session, c.control]).size !== 3 ||
    ![c.proof, c.session, c.control].every((k) => trusted(k, k))
  )
    throw Error('Unsafe config')
  const db = new Memory(d, course(d, c.bank), c.dir),
    staff = new Staff(c.dir)
  const classroom = d.classroomAdapter(db),
    sessions = new Map(),
    limits = new Map()
  const check = (v, status = 400) => {
    if (!v) throw new d.Failure(status)
  }
  const clock = () => Date.now()
  let running = 0,
    logins = 0,
    draining = false,
    connected = false
  const base = { profile: 'online-pc', projectId: 'an-binh', browserOrigin: c.origin }
  const state = () => ({
    ...db.stats(),
    profile: base.profile,
    build: d.hash,
    api,
    connector: connected,
    sessions: sessions.size,
    rss: process.memoryUsage().rss,
  })
  const sweep = () => {
    const now = clock()
    for (const [k, row] of sessions) if (row.until <= now) sessions.delete(k)
    for (const [k, row] of limits) if (row.until <= now) limits.delete(k)
    db.sweep(now)
  }
  const count = (key, n) => {
    let v = limits.get(key)
    if (!v || v.until <= clock()) {
      check(limits.size < 8000, 429)
      v = { until: clock() + 60000, n: 0 }
      limits.set(key, v)
    }
    check(++v.n <= n, 429)
  }
  const sign = (key) => createHmac('sha256', c.session).update(key).digest('hex')
  async function handle(req, res, path, body) {
    const h = req.headers,
      key = h['idempotency-key']
    const list = (h.cookie || '').split(/;\s*/).filter((s) => s.startsWith(cookie + '='))
    check(list.length <= 1, 401)
    const value = list[0]?.slice(cookie.length + 1)
    const sid = value && sign(value)
    let user = sessions.get(sid)
    if (
      user &&
      (clock() >= user.until || (!user.guest && staff.check(user.uid)?.revision !== user.rev))
    ) {
      sessions.delete(sid)
      user = undefined
    }
    const info = () => ({ ...base, authenticated: !!user, guest: !!user?.guest })
    const issue = (value, ttl) =>
      res.setHeader(
        'Set-Cookie',
        cookie + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + ttl,
      )
    if (path === '/api/v1/auth/session') return info()
    if (path === '/api/v1/auth/logout') {
      sessions.delete(sid)
      issue('', 0)
      user = undefined
      return info()
    }
    if (path === '/api/v1/auth/login' || path === '/api/v1/auth/guest') {
      const guest = path.endsWith('guest')
      if (guest && user) return info()
      if (guest && value) throw new d.Failure(401)
      count(guest ? 'guest' : 'login', guest ? 300 : 60)
      check(sessions.size < 3000, 503)
      let auth
      if (!guest) {
        check(
          typeof body.email === 'string' &&
            body.email.length <= 254 &&
            typeof body.password === 'string' &&
            body.password.length <= 128,
        )
        count('login/' + sign(loginId(body.email)), 8)
        check(logins < 4, 429)
        logins++
        try {
          auth = await staff.login(body.email, body.password)
        } finally {
          logins--
        }
        check(auth, 401)
      } else auth = { uid: random(), role: 'player' }
      const token = random()
      user = { ...auth, guest, until: clock() + lifetime * 1000 }
      sessions.delete(sid)
      sessions.set(sign(token), user)
      db.data.set('roles/' + user.uid, { role: user.role })
      if (!db.data.has('users/' + user.uid))
        db.data.set('users/' + user.uid, {
          role: user.role,
          name: guest ? 'Lữ khách' : 'Nhân sự',
          reduceMotion: false,
          revision: 0,
        })
      issue(token, lifetime)
      return info()
    }
    check(user, 401)
    const { uid, role } = user
    count('all/' + sid, 500)
    if (path === '/api/v1/me') {
      const profile = db.data.get('users/' + uid)
      if (req.method === 'PATCH') {
        const changes = d.changes.safeParse(body)
        check(changes.success)
        Object.assign(profile, changes.data, { revision: profile.revision + 1 })
      }
      return profile
    }
    if (path === '/api/v1/admin/summary') {
      check(role === 'admin', 403)
      const roles = staff.roles()
      return {
        users: roles.reduce((n, r) => n + r.count, 0),
        roles: roles.length,
        rooms: db.stats().rooms,
      }
    }
    if (path === '/api/v1/desk') {
      check(['admin', 'editor', 'reviewer'].includes(role), 403)
      check(body.op === 'defenseContent' && ![body.version, body.id].includes('defense-demo-1'))
      if (body.action === 'save') check(body.items?.every?.((i) => i?.profile === 'an-binh'))
      const result = await d.defenseContent(db, uid, body, key, clock())
      if (result.versions) result.versions = result.versions.filter((r) => d.isAnBinh(r.version))
      return result
    }
    if (path === '/api/v1/defense') return d.defense(db, uid, body, key, clock)
    if (path === '/student/sync') return classroom.sync(uid, body)
    if (path === '/student/session') return classroom.session(uid, body)
    if (path === '/student/command') {
      check(user.guest, 403)
      classroom.command(body)
    }
    if (body.type === 'CREATE') {
      count('create/' + uid, 12)
      check(db.stats().rooms < 32, 429)
      check(!body.version || d.isAnBinh(body.version))
    }
    if (body.type === 'ANSWER') count('answer/' + uid, 100)
    if (['LOOKUP', 'JOIN'].includes(body.type)) count('join/' + uid, 30)
    const data = await d.defenseRoom(db, uid, role, body, key, clock)
    if (body.type === 'RELEASES') return data.filter((r) => d.isAnBinh(r.version))
    if (body.type === 'EXPORT') db.exported.add(body.id)
    if (body.type === 'ARCHIVE') {
      await new Promise((resolve) => setImmediate(resolve))
      db.purge(data.room)
    }
    if (data.room?.finalizedAt) data.expiresAt = data.room.finalizedAt + retention
    const output = classroom.attach('/api/v1/rooms/defense', data)
    if (output.room?.id && db.seen.has(output.room.id) && !output.room.finalizedAt)
      db.seen.set(output.room.id, clock())
    return output
  }
  const ingress = createServer(
    { maxHeaderSize: 16384, requestTimeout: 15000, headersTimeout: 10000 },
    async (req, res) => {
      const start = performance.now(),
        requestId = randomUUID(),
        h = req.headers
      res.setHeader('X-Request-Id', requestId)
      res.setHeader('X-An-Binh-Version', api)
      res.setHeader('Cache-Control', 'private, no-store, max-age=0')
      res.setHeader('CDN-Cache-Control', 'no-store')
      res.setHeader('Vercel-CDN-Cache-Control', 'no-store')
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Vary', 'Cookie, Origin')
      running++
      try {
        check(!draining && running <= 360, 503)
        check(trusted(h['x-an-binh-origin'], c.proof), 403)
        const path = req.url.split('?')[0]
        check(Object.hasOwn(allowed, path), 404)
        check(allowed[path].includes(req.method), 405)
        check(
          !h.authorization &&
            (!h.origin || h.origin === c.origin) &&
            (!h['sec-fetch-site'] || h['sec-fetch-site'] === 'same-origin'),
          403,
        )
        check(h['x-an-binh'] === api, 409)
        const size = path === '/api/v1/desk' ? 240000 : 24576
        let body = {}
        if (req.method !== 'GET') {
          check(h.origin === c.origin, 403)
          check(
            /^application\/json(?:;|$)/i.test(h['content-type'] || '') &&
              /^[a-zA-Z0-9_-]{12,80}$/.test(h['idempotency-key'] || ''),
          )
          const chunks = []
          let n = 0
          for await (const b of req) {
            n += b.length
            check(n <= size)
            chunks.push(b)
          }
          try {
            body = JSON.parse(Buffer.concat(chunks).toString())
          } catch {
            throw new d.Failure(400)
          }
          check(body && typeof body === 'object' && !Array.isArray(body))
        }
        const data = await handle(req, res, path, body)
        res.end(JSON.stringify({ requestId, data }))
      } catch (e) {
        if (!(e instanceof d.Failure) && c.diagnose) c.diagnose(e)
        const err = e instanceof d.Failure ? e : new d.Failure(503)
        res.statusCode = err.status
        res.end(JSON.stringify({ requestId, message: err.message }))
      } finally {
        running--
        log({ requestId, status: res.statusCode, ms: Math.ceil(performance.now() - start) })
      }
    },
  )
  ingress.setTimeout(20000, (s) => s.destroy())
  const admin = createServer(async (req, res) => {
    const send = (status, obj) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(obj))
    }
    if (!trusted(req.headers['x-local-control'], c.control)) return send(403, {})
    if (req.method === 'GET' && req.url === '/status') return send(200, state())
    if (req.method !== 'POST' || !['/stop', '/discard'].includes(req.url)) return send(404, {})
    await db.serial
    const status = state()
    if (draining || running || ((status.active || status.unexported) && req.url !== '/discard'))
      return send(409, status)
    draining = true
    send(200, { stopping: true })
    setImmediate(() => void stop())
  })
  let timer
  const stop = async () => {
    if (timer === null) return
    draining = true
    clearInterval(timer)
    timer = null
    await Promise.all([close(ingress), close(admin)])
    await db.serial
    sessions.clear()
    staff.close()
    await c.onStop?.()
  }
  try {
    const controlPort = await listen(admin, c.controlPort),
      port = await listen(ingress, c.port)
    timer = setInterval(sweep, 30000)
    return {
      port,
      controlPort,
      state,
      stop,
      sweep,
      setConnector: (v) => {
        connected = v
      },
    }
  } catch (e) {
    admin.close()
    ingress.close()
    staff.close()
    throw e
  }
}
