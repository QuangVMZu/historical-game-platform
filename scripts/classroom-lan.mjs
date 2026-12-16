// This process is strictly opt-in. It serves the compiled student entry and
// holds one unprivileged anonymous emulator identity per private browser cookie.
import { createServer } from 'node:http'
import { randomUUID, randomBytes } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { isIPv4 } from 'node:net'
import { readFileSync, readdirSync, createReadStream, existsSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { initializeApp, deleteApp } from 'firebase/app'
import {
  initializeAuth,
  connectAuthEmulator,
  signInAnonymously,
  inMemoryPersistence,
} from 'firebase/auth'
import {
  getDatabase,
  connectDatabaseEmulator,
  ref,
  set,
  onDisconnect,
  onValue,
  goOffline,
  goOnline,
  forceWebSockets,
} from 'firebase/database'

const project = 'demo-hanh-trinh'
const config = JSON.parse(readFileSync('firebase.json', 'utf8')).emulators
const preview = 'http://127.0.0.1:4173'
const dist = resolve('apps/web/dist')
const sendable = new Set([
  'LOOKUP',
  'JOIN',
  'VIEW',
  'READY',
  'LEAVE',
  'ANSWER',
  'BUY',
  'SELL',
  'UPGRADE',
  'ABANDON',
  'REPLAY',
  'PULSE',
])
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
}
const common = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; form-action 'self'",
}
const fail = (status = 403, message = 'Chỉ cho phép vào đúng phòng bằng liên kết của giảng viên.') => {
  throw Object.assign(new Error(message), { status })
}

export function privateV4(ip) {
  if (!isIPv4(ip)) return false
  const [a, b] = ip.split('.').map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}
function files() {
  const readable = new Map()
  const manifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8'))
  const students = new Set()
  function allow(relative) {
    const path = resolve(dist, relative)
    if (
      !path.startsWith(join(dist, 'assets') + (process.platform === 'win32' ? '\\' : '/')) ||
      !types[extname(path)]
    )
      throw Error('Tệp giao diện học viên không hợp lệ.')
    readable.set('/' + relative, path)
  }
  function collect(key) {
    if (students.has(key)) return
    students.add(key)
    const entry = manifest[key]
    if (!entry) throw Error('Thiếu giao diện học viên. Dựng lại bằng pnpm.cmd build trước khi mở lớp.')
    if (key !== 'student.html' || entry.file !== 'student.html') allow(entry.file)
    for (const item of [...(entry.css ?? []), ...(entry.assets ?? [])]) allow(item)
    for (const name of [...(entry.imports ?? []), ...(entry.dynamicImports ?? [])]) collect(name)
  }
  collect('student.html')
  for (const file of ['dau.svg', 'truong-son.png']) readable.set('/' + file, join(dist, file))
  for (const item of readdirSync(dist)) {
    if (/^(?:rung|pho|dong|truong-son)(?:-(?:low|medium|high))?\.(?:png|webp)$/.test(item))
      readable.set('/' + item, join(dist, item))
  }
  // The public sprite atlas is loaded by URL at runtime, not a Vite import.
  for (const item of readdirSync(join(dist, 'assets'), { recursive: true, withFileTypes: true })) {
    if (!item.isFile()) continue
    const file = join(item.parentPath, item.name)
      .slice(dist.length + 1)
      .replaceAll('\\', '/')
    if (
      /\.(?:webp|png|svg|wav|mp3|ogg|woff2?)$/i.test(file) ||
      /^assets\/manifests\/[\w-]+-manifest\.json$/.test(file)
    )
      allow(file)
  }
  return readable
}
async function localReady() {
  if (
    !project.startsWith('demo-') ||
    (existsSync('.qa-lab') && readFileSync('.qa-lab', 'utf8').trim() !== project)
  )
    throw Error('Sai cụm giả lập.')
  const response = await fetch('http://127.0.0.1:' + config.hub.port + '/emulators', {
    signal: AbortSignal.timeout(4000),
  })
  const hub = await response.json()
  for (const type of ['auth', 'database', 'firestore', 'functions', 'hub']) {
    if (config[type].host !== '127.0.0.1' || hub[type]?.port !== config[type].port)
      throw Error('Sai dịch vụ cục bộ.')
  }
  const page = await fetch(preview + '/student.html', { signal: AbortSignal.timeout(5000) })
  if (
    !page.ok ||
    !existsSync(join(dist, 'student.html')) ||
    !Buffer.from(await page.arrayBuffer()).equals(readFileSync(join(dist, 'student.html')))
  )
    throw Error('Chưa có bản dựng dành cho học viên.')
}
async function guest() {
  const app = initializeApp(
    { projectId: project, apiKey: 'local-emulator', appId: 'demo-local' },
    randomUUID(),
  )
  const auth = initializeAuth(app, { persistence: inMemoryPersistence })
  connectAuthEmulator(auth, 'http://127.0.0.1:' + config.auth.port, { disableWarnings: true })
  try {
    const { user } = await signInAnonymously(auth)
    const db = getDatabase(app, 'https://' + project + '-default-rtdb.firebaseio.com')
    connectDatabaseEmulator(db, '127.0.0.1', config.database.port)
    return { app, db, user, lastSeen: Date.now(), budget: [], online: [], revision: 0 }
  } catch (e) {
    await deleteApp(app)
    throw e
  }
}
async function call(seat, cmd, key = randomUUID()) {
  const res = await fetch(preview + '/api/v1/rooms/defense', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
      Authorization: 'Bearer ' + (await seat.user.getIdToken()),
    },
    body: JSON.stringify(cmd),
  })
  const result = await res.json()
  if (!res.ok) fail(res.status, result.message)
  if (result.data?.owner || result.data?.teacher) fail()
  return result
}
function release(seat) {
  seat.detach?.()
  seat.detach = undefined
  goOffline(seat.db)
}
function attach(seat) {
  if (seat.detach || !seat.room) return
  const path = 'rooms/v2_' + seat.room,
    db = seat.db
  let alive = true
  goOnline(db)
  const tab = ref(db, path + '/presence/' + seat.pid + '/' + randomUUID())
  const denied = () => {
    seat.revoked = true
  }
  const off = [
    onValue(ref(db, '.info/connected'), (s) => {
      if (s.val())
        void onDisconnect(tab)
          .remove()
          .then(() => (alive ? set(tab, true) : undefined))
          .catch(denied)
    }),
    onValue(
      ref(db, path + '/presence'),
      (s) => {
        seat.online = Object.keys(s.val() ?? {})
      },
      denied,
    ),
    onValue(
      ref(db, path + '/snapshot/state/revision'),
      (s) => {
        seat.revision = s.val() ?? 0
      },
      denied,
    ),
  ]
  seat.detach = () => {
    alive = false
    off.forEach((o) => o())
    // onDisconnect(tab).remove() is registered before set(). goOffline()
    // dispatches it without leaving pending writes on a closed connection.
  }
}
async function readBody(req) {
  if (req.headers['content-type'] !== 'application/json') fail(400)
  let value = ''
  req.setEncoding('utf8')
  for await (const part of req) {
    value += part
    if (Buffer.byteLength(value) > 4096) fail(413)
  }
  let cmd
  try {
    cmd = JSON.parse(value)
  } catch {
    fail(400)
  }
  if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) fail(400)
  return cmd
}
export async function openClassroom({
  code,
  address,
  port = 8765,
  simulate = false,
  duration = 2 * 60 * 60 * 1000,
  afterExpiry,
}) {
  if (!/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/.test(code) || code === 'VNR202')
    throw Error('Cần mã phòng 6 ký tự do giảng viên tạo trong lớp An Bình.')
  const networks = Object.values(networkInterfaces())
    .flat()
    .filter((n) => n.family === 'IPv4' && !n.internal && privateV4(n.address))
  const ip = simulate ? '127.0.0.1' : address || (networks.length === 1 && networks[0].address)
  if (!simulate && (!privateV4(ip) || !networks.some((n) => n.address === ip)))
    throw Error(
      networks.length
        ? 'Chọn đúng IPv4 của mạng lớp sau mã phòng. Các IPv4 riêng trên máy gồm ' +
            networks.map((n) => n.address).join(', ') +
            '.'
        : 'Không tìm thấy IPv4 riêng. Chỉ có thể chơi trên máy này tại ' +
            preview +
            '/classroom?code=' +
            code,
    )
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error('Chọn cổng riêng còn trống từ 1024 đến 65535.')
  const host = (simulate ? 'classroom.test' : ip) + ':' + port
  const origin = 'http://' + host
  const launch = origin + '/classroom?code=' + code
  await localReady()
  const assets = files()
  forceWebSockets()
  const probe = await guest()
  let info
  try {
    const lookup = await call(probe, { type: 'LOOKUP', code })
    info = lookup.data
    if (info.state !== 'LOBBY' || !info.version.startsWith('mln131-an-binh-ch5-'))
      throw Error('Hãy chọn phòng chờ An Bình đang mở.')
  } finally {
    await deleteApp(probe.app)
  }
  const seats = new Map()
  const limits = new Map()
  const cookieName = 'ab_' + port
  const expires = Date.now() + duration
  let issued = 0
  const server = createServer(async (req, res) => {
    const requestId = randomUUID()
    function send(status, body) {
      if (res.destroyed || res.headersSent) return
      res.writeHead(status, {
        ...common,
        'Content-Type': 'application/json; charset=utf-8',
        'X-Request-Id': body.requestId ?? requestId,
      })
      res.end(JSON.stringify(body))
    }
    try {
      const addr = req.socket.remoteAddress
      if (req.headers.host !== host || !req.url.startsWith('/') || (!simulate && !privateV4(addr)))
        fail()
      if (Date.now() > expires) fail(410, 'Phiên mạng lớp đã hết hạn.')
      const url = new URL(req.url, origin)
      if (url.origin !== origin) fail()
      const pathname = url.pathname
      if (req.method === 'GET') {
        const page = /^\/(?:classroom(?:\/[a-zA-Z0-9]{20})?)?$/.test(pathname)
        const file = page ? join(dist, 'student.html') : assets.get(pathname)
        if (!file || !existsSync(file)) fail(404)
        if (
          page &&
          ([...url.searchParams.keys()].some((k) => k !== 'code') ||
            (url.searchParams.has('code') && url.searchParams.get('code') !== code))
        )
          fail()
        res.writeHead(200, {
          ...common,
          'Content-Type': types[extname(file)],
          'Cache-Control': page ? 'no-store' : 'private, max-age=3600',
        })
        createReadStream(file)
          .on('error', () => res.destroy())
          .pipe(res)
        return
      }
      if (
        req.method !== 'POST' ||
        req.headers.origin !== origin ||
        url.search ||
        !['/student/session', '/student/command', '/student/sync'].includes(pathname)
      )
        fail()
      const cmd = await readBody(req)
      const now = Date.now()
      const token = (req.headers.cookie || '')
        .split(';')
        .map((s) => s.trim())
        .find((s) => s.startsWith(cookieName + '='))
        ?.slice(cookieName.length + 1)
      let seat = seats.get(token)
      if (pathname === '/student/session') {
        if (cmd.code && cmd.code !== code) fail()
        if (!seat) {
          if (cmd.code !== code) fail(401, 'Hãy dùng liên kết mới từ giảng viên.')
          if (issued >= 130) fail(429, 'Đã có nhiều lượt mở. Hãy báo cho giảng viên.')
          const recent = (limits.get(addr) ?? []).filter((t) => t > now - 60000)
          if (recent.length >= 60) fail(429)
          limits.set(addr, [...recent, now])
          issued++
          seat = await guest()
          const key = randomBytes(32).toString('hex')
          seats.set(key, seat)
          res.setHeader(
            'Set-Cookie',
            cookieName +
              '=' +
              key +
              '; Path=/student; HttpOnly; SameSite=Strict; Max-Age=' +
              Math.ceil((expires - Date.now()) / 1000),
          )
        }
        seat.lastSeen = now
        return send(200, { requestId, data: { code, room: seat.room, expires } })
      }
      if (!seat || seat.revoked) fail(401, 'Phiên đã hết hiệu lực. Hãy liên hệ giảng viên.')
      seat.budget = seat.budget.filter((t) => t > now - 10000)
      if (seat.budget.length >= 55) fail(429)
      seat.budget.push(now)
      seat.lastSeen = now
      if (pathname === '/student/sync') {
        if (!seat.room) fail()
        attach(seat)
        return send(200, { requestId, data: { revision: seat.revision, online: seat.online } })
      }
      if (!sendable.has(cmd.type)) fail()
      const key = req.headers['idempotency-key']
      if (!key || !/^[-a-zA-Z0-9]{12,80}$/.test(key)) fail(400)
      if (cmd.type === 'LOOKUP' || cmd.type === 'JOIN') {
        if (cmd.code !== code || cmd.watch || (cmd.type === 'JOIN' && !cmd.nickname)) fail()
      } else if (!seat.room || cmd.id !== seat.room) fail()
      const result = await call(seat, cmd, key)
      if (cmd.type === 'JOIN') {
        if (result.data.room.code !== code || result.data.pid === 'host') fail()
        seat.room = result.data.room.id
        seat.pid = result.data.pid
        attach(seat)
      }
      if (cmd.type === 'LEAVE') {
        release(seat)
        seat.room = undefined
        seat.pid = undefined
        seat.revoked = false
      }
      send(200, result)
    } catch (e) {
      const status = e.status || 503
      send(status, {
        requestId,
        message: e.status ? e.message : 'Mất kết nối với máy giảng viên. Hãy thử lại.',
      })
    }
  })
  await new Promise((accept, reject) => {
    server.once('error', reject)
    server.listen(port, ip, accept)
  })
  const heartbeat = setInterval(() => {
    for (const seat of seats.values())
      if (seat.detach && Date.now() - seat.lastSeen > 10000) release(seat)
  }, 2000)
  let closed = false
  async function stop() {
    if (closed) return
    closed = true
    clearInterval(heartbeat)
    clearTimeout(ttl)
    const complete = new Promise((resolve) => server.close(resolve))
    server.closeAllConnections()
    await complete
    await Promise.all(
      [...seats.values()].map((seat) => {
        release(seat)
        return deleteApp(seat.app)
      }),
    )
    seats.clear()
  }
  const ttl = setTimeout(() => {
    void stop().then(() => afterExpiry?.())
  }, duration)
  return { origin, launch, stop, info, expires }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [code, address, p] = process.argv.slice(2)
  try {
    const active = await openClassroom({
      code: code?.toUpperCase(),
      address,
      afterExpiry: () => process.exit(0),
      port: p ? Number(p) : 8765,
    })
    console.log('Wi-Fi lớp riêng ·', active.origin)
    console.log(
      'Phòng',
      active.info.title,
      code.toUpperCase(),
      '·',
      active.info.version,
      '·',
      active.info.linked ? '39 phút 45 giây' : '13 phút 15 giây',
    )
    console.log('Mời học viên', active.launch)
    console.log(
      'Chỉ dùng mạng riêng đáng tin cậy, HTTP chưa mã hóa. Đóng lúc',
      new Date(active.expires).toLocaleString('vi-VN'),
      'hoặc Ctrl+C để dừng.',
    )
    for (const signal of ['SIGINT', 'SIGTERM'])
      process.once(signal, async () => {
        await active.stop()
        process.exit(0)
      })
  } catch (e) {
    console.error(e.code === 'EADDRINUSE' ? 'Cổng đang dùng. Hãy chọn cổng khác.' : e.message)
    process.exit(1)
  }
}
