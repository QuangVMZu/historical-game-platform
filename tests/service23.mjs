// Exercise the standalone test process through the split proxy. Never log a body,
// cookie, identity, room identifier, e-mail, key or raw exception.
import { randomUUID } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { relative, join } from 'node:path'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'

const origin = 'http://127.0.0.1:4173'
const backend = 'http://127.0.0.1:5001'
const folder = process.env.QA_DIR || 'artifacts/qa/defense-v2_3/P07/service-' + Date.now()
const output = join(folder, 'rows.json')
const rows = []
const requests = new Set()
const actors = new Map()
const release = 'mln131-an-binh-ch5-r1'
let build = process.env.BUILD_ID
const actor = (name) => {
  if (!actors.has(name)) actors.set(name, new Map())
  return actors.get(name)
}
const lifecycle = '/api/v1/auth/'
const classroom = '/api/v1/rooms/defense'
const profile = '/api/v1/me'
const desk = '/api/v1/desk'
const student = '/student/'
const tag = (path, method) => {
  if (path.startsWith(lifecycle)) return 'API-AUTH-' + path.slice(lifecycle.length)
  if (path.startsWith(student)) return 'API-STUDENT-' + path.slice(student.length)
  if (path === classroom) return 'API-DEF-class'
  if (path === desk) return 'API-ADMIN-desk'
  if (path === profile) return method === 'GET' ? 'API-AUTH-readProfile' : 'API-AUTH-editProfile'
  if (path === '/api/v1/admin/summary') return 'API-ADMIN-summary'
  if (path === '/api/v1/health') return 'API-HEALTH-read'
  if (path === '/api/v1/defense') return 'API-DEF-solo'
  return 'API-OPS-' + path.slice(1)
}
function check(condition) {
  if (!condition) throw Error('unmet contract')
}
async function send(name, path, body, expected, postcondition, verify, options = {}) {
  const method = options.method ?? (body ? 'POST' : 'GET')
  const headers = {
    ...(body
      ? {
          'Content-Type': 'application/json',
          Origin: origin,
          'X-An-Binh': '2.3',
          'Idempotency-Key': options.key || randomUUID(),
        }
      : {}),
    ...options.headers,
  }
  const jar = actor(name)
  if (jar.size) headers.Cookie = [...jar].map(([n, v]) => n + '=' + v).join('; ')
  const record = {
    requirementId: 'R07',
    operationId: tag(path, method),
    method,
    path,
    action: body?.action ?? body?.type ?? body?.op ?? '',
    actor: name,
    fixture: 'test / demo-hanh-trinh',
    caseId: 'P07-HTTP-' + String(rows.length + 1).padStart(3, '0'),
    channel: options.direct ? 'HTTP-direct' : 'HTTP-proxy',
    expected,
    actual: 'NONE',
    postcondition,
    status: 'FAIL',
    durationMs: 0,
    requestId: '',
    buildId: build,
    evidencePath: relative(process.cwd(), output).replaceAll('\\', '/') + '#' + rows.length,
  }
  rows.push(record)
  const start = performance.now()
  try {
    const r = await fetch((options.direct ? backend : origin) + path, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
    })
    record.actual = r.status
    const reply = await r.json()
    const id = r.headers.get('x-request-id')
    check(typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id))
    record.requestId = id
    build ??= r.headers.get('x-build-id')
    record.buildId = build
    check(build && build === r.headers.get('x-build-id'))
    check(!requests.has(id) && id === reply.requestId)
    requests.add(id)
    check(r.headers.get('cache-control')?.includes('no-store'))
    check(!r.headers.has('access-control-allow-origin') && r.headers.get('x-an-binh-version') === '2.3')
    check(r.status === expected)
    if (!r.ok) {
      check(reply.code === 'HT_' + expected)
      check(Object.keys(reply).sort().join(',') === 'code,message,requestId')
      check(reply.message && !/password|stack|@|token|email|127\.0\.0\.1|Error:/.test(reply.message))
    }
    check(
      !/"(?:password|salt|verifier|refreshToken|idToken|secret|members|banned|phrase)"\s*:/.test(
        JSON.stringify(reply),
      ),
    )
    for (const cookie of r.headers.getSetCookie()) {
      check(
        cookie.includes('HttpOnly') && cookie.includes('SameSite=Strict') && !cookie.includes('Domain='),
      )
      check(cookie.includes('Path=/') && cookie.includes('Max-Age='))
      const [n, v] = cookie.split(';')[0].split('=')
      if (v) jar.set(n, v)
      else jar.delete(n)
    }
    if (verify) check(verify(reply.data))
    record.status = 'PASS'
    return reply.data
  } finally {
    record.durationMs = +(performance.now() - start).toFixed(2)
  }
}
async function run() {
  const none = 'anonymous'
  for (const operation of ['livez', 'readyz', 'metrics']) {
    await send(
      none,
      '/' + operation,
      undefined,
      200,
      'Chỉ truy cập nội bộ',
      (v) => v && typeof v === 'object',
      { direct: true },
    )
    await send(none, '/' + operation, undefined, 404, 'Không công bố chẩn đoán trên giao diện')
    await send(none, '/' + operation, undefined, 403, 'Từ chối yêu cầu trình duyệt trực tiếp', null, {
      direct: true,
      headers: { Origin: origin },
    })
  }
  await send(
    none,
    lifecycle + 'session',
    undefined,
    200,
    'Đúng bản thử, chưa có phiên',
    (v) =>
      !v.authenticated &&
      v.projectId === 'demo-hanh-trinh' &&
      v.profile === 'test' &&
      v.browserOrigin === origin,
  )
  await send(none, '/api/v1/health', undefined, 200, 'Sẵn sàng', (v) => v.ready === true)
  await send(none, '/api/v1/health', undefined, 200, 'Sẵn sàng trực tiếp', (v) => v.ready === true, {
    direct: true,
  })
  for (const direct of [true, false]) {
    await send(none, '/api/v1/missing', undefined, 404, 'Lỗi JSON thay vì HTML', null, { direct })
    await send(none, profile, {}, 405, 'Sai phương thức', null, { direct })
    await send(none, lifecycle + 'guest', {}, 403, 'Sai origin', null, {
      headers: { Origin: 'http://127.0.0.1:8874' },
      direct,
    })
    await send(none, lifecycle + 'guest', {}, 403, 'Thiếu kiểm tra phiên bản', null, {
      headers: { 'X-An-Binh': '' },
      direct,
    })
    await send(none, profile, undefined, 401, 'Bị từ chối trước đăng nhập', null, { direct })
    await send(none, lifecycle + 'guest', {}, 403, 'Từ chối tiêu đề proxy không tin cậy', null, {
      direct,
      headers: { 'X-Forwarded-Host': 'not-a-provider.invalid' },
    })
  }
  await send(none, lifecycle + 'guest', { extra: 'x' }, 400, 'Từ chối trường thừa')
  await send(none, lifecycle + 'logout', { unexpected: true }, 400, 'Không có thay đổi')
  await send(none, lifecycle + 'register', { email: 'x' }, 400, 'Từ chối biểu mẫu sai')
  await send(none, lifecycle + 'login', { email: 'x' }, 400, 'Từ chối biểu mẫu sai')
  const create = {
    type: 'CREATE',
    chapter: 0,
    capacity: 3,
    title: 'Lớp kiểm thử',
    allowSpectators: true,
    version: release,
  }
  const bank = { op: 'defenseContent', action: 'read', id: release }
  const fake = { email: 'case-' + randomUUID() + '@local.test', password: randomUUID() }
  const other = { email: 'case-' + randomUUID() + '@local.test', password: randomUUID() }
  await send(none, lifecycle + 'login', fake, 401, 'Không tiết lộ sự tồn tại của tài khoản')
  await send(
    'ordinary',
    lifecycle + 'register',
    fake,
    200,
    'Tạo người chơi',
    (v) => v.authenticated && !v.guest,
  )
  await send('ordinary', profile, undefined, 200, 'Không nhận quyền nhân sự', (v) => v.role === 'player')
  await send('ordinary', lifecycle + 'logout', {}, 200, 'Đăng xuất', (v) => !v.authenticated)
  await send(
    'ordinary',
    lifecycle + 'login',
    fake,
    200,
    'Đăng nhập thông thường',
    (v) => v.authenticated,
  )
  await send(
    'ordinary',
    lifecycle + 'session',
    undefined,
    200,
    'Tải lại vẫn giữ phiên',
    (v) => v.authenticated,
  )
  await send(
    'other-host',
    lifecycle + 'register',
    other,
    200,
    'Tài khoản thử riêng',
    (v) => v.authenticated,
  )
  const staff = JSON.parse(readFileSync('.local/v23/private/test/accounts.json', 'utf8'))
  const login = async (who, role) => {
    const { email, password } = staff.find((p) => p.role === role)
    await send(
      who,
      lifecycle + 'login',
      { email, password },
      200,
      'Xác thực nhân sự, không trả thông tin đăng nhập',
      (v) => v.authenticated && !v.guest && !v.email && !v.uid,
    )
    await send(who, profile, undefined, 200, 'Máy chủ xác nhận vai trò', (v) => v.role === role)
  }
  for (const role of ['host', 'editor', 'reviewer', 'admin', 'spectator']) await login(role, role)
  for (const who of ['guest', 'participant', 'removed', 'other-room']) {
    await send(
      who,
      lifecycle + 'guest',
      {},
      200,
      'Vào bằng phiên khách',
      (v) => v.guest && actor(who).size === 2,
    )
  }
  await send(
    'guest',
    profile,
    { name: 'Khách An Bình' },
    200,
    'Ghi biệt danh',
    (v) => v.name === 'Khách An Bình',
    { method: 'PATCH' },
  )
  actors.set('old-guest', new Map(actor('guest')))
  await login('guest', 'host')
  await send('old-guest', profile, undefined, 401, 'Phiên trước đã xoay')
  actors.set('old-host', new Map(actor('guest')))
  await send('guest', lifecycle + 'logout', {}, 200, 'Xóa phiên nhân sự')
  await send('old-host', profile, undefined, 401, 'Không dùng lại phiên đã đăng xuất')
  await send('guest', lifecycle + 'guest', {}, 200, 'Khôi phục hồ sơ khách', (v) => v.guest)
  await send(
    'guest',
    profile,
    undefined,
    200,
    'Giữ tên khách, không còn quyền nhân sự',
    (v) => v.name === 'Khách An Bình' && v.role === 'player',
  )
  await send('guest', profile, { name: 'x'.repeat(4400) }, 400, 'Từ chối tải lớn', null, {
    method: 'PATCH',
  })
  await send(
    'guest',
    profile,
    undefined,
    200,
    'Không ghi thay đổi sai',
    (v) => v.name === 'Khách An Bình',
  )
  Object.assign(process.env, {
    GCLOUD_PROJECT: 'demo-hanh-trinh',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8088',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  })
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS
  delete process.env.FIREBASE_CONFIG
  const app = initializeApp({ projectId: 'demo-hanh-trinh' })
  const db = getFirestore(app)
  try {
    const auth = getAuth(app)
    const regular = await auth.getUserByEmail(fake.email)
    const active = await db.collection('browserSessions23').where('uid', '==', regular.uid).get()
    check(active.size === 1)
    await active.docs[0].ref.update({ expiresAt: Date.now() - 1 })
    await send('ordinary', profile, undefined, 401, 'Phiên hết hạn không đọc được hồ sơ')
    await send('ordinary', lifecycle + 'session', undefined, 401, 'Không phục hồi phiên đã hết hạn')
    await send(
      'ordinary',
      lifecycle + 'login',
      fake,
      200,
      'Đăng nhập lại sau khi hết hạn',
      (v) => v.authenticated,
    )
    const disposable = await auth.getUserByEmail(other.email)
    const role = db.doc('roles/' + disposable.uid)
    await role.create({ role: 'host' })
    const hostRoom = (await send('host', classroom, create, 200, 'Tạo phòng riêng', (v) => v.owner)).room
    const otherRoom = (
      await send('other-host', classroom, create, 200, 'Chủ phòng độc lập', (v) => v.owner)
    ).room
    const { id, code } = hostRoom
    const enrollment = { type: 'JOIN', code, watch: false, nickname: 'Học viên' }
    for (const path of ['session', 'command', 'sync']) {
      await send(
        none,
        student + path,
        path === 'session' ? { code } : path === 'sync' ? { id } : enrollment,
        401,
        'Yêu cầu danh tính',
      )
    }
    await send(
      'participant',
      student + 'session',
      { code },
      200,
      'Chưa có chỗ trước JOIN',
      (v) => v.code === code && !v.room,
    )
    const key = randomUUID()
    const seat = await send(
      'participant',
      student + 'command',
      enrollment,
      200,
      'Chiếm một chỗ',
      (v) => v.pid && !v.owner,
      { key },
    )
    await send(
      'participant',
      student + 'command',
      enrollment,
      200,
      'Không nhân đôi chỗ',
      (v) => v.pid === seat.pid && v.room.roster.length === 1,
      { key },
    )
    await send(
      'participant',
      student + 'command',
      { ...enrollment, nickname: 'Khác' },
      409,
      'Không đổi nội dung khi phát lại',
      null,
      { key },
    )
    await send(
      'participant',
      student + 'session',
      { code },
      200,
      'Khôi phục đúng chỗ',
      (v) => v.room === id,
    )
    await send('participant', student + 'command', create, 403, 'Không cho tạo phòng qua tuyến học viên')
    await send(
      'other-room',
      classroom,
      { ...enrollment, code: otherRoom.code },
      200,
      'Cùng biệt danh ở phòng khác',
    )
    await send(
      'spectator',
      classroom,
      { type: 'JOIN', code, watch: true },
      200,
      'Khán giả không chiếm chỗ học viên',
    )
    const removed = await send(
      'removed',
      classroom,
      { ...enrollment, nickname: 'Sẽ rời lớp' },
      200,
      'Vào thử trước khi bị mời ra',
    )
    const kicked = await send(
      'host',
      classroom,
      { type: 'KICK', id, revision: removed.room.revision, pid: removed.pid },
      200,
      'Không còn tên sau khi bị mời ra',
      (v) => !v.room.roster.some((m) => m.id === removed.pid),
    )
    await send(
      'removed',
      classroom,
      { ...enrollment, nickname: 'Đổi tên' },
      403,
      'Đổi biệt danh không khôi phục quyền',
    )
    for (const who of [
      none,
      'guest',
      'participant',
      'other-room',
      'removed',
      'host',
      'other-host',
      'admin',
      'editor',
      'reviewer',
      'spectator',
    ]) {
      const member = ['host', 'participant', 'spectator'].includes(who)
      const access = who === none ? 401 : member ? 200 : 404
      const cms = ['admin', 'editor', 'reviewer'].includes(who)
      await send(
        who,
        desk,
        bank,
        who === none ? 401 : cms ? 200 : 403,
        'Chỉ ban biên soạn xem chỉ số đáp án',
        cms ? (v) => v.items.some((i) => Number.isInteger(i.correct)) : null,
      )
      await send(
        who,
        '/api/v1/admin/summary',
        undefined,
        who === none ? 401 : who === 'admin' ? 200 : 403,
        'Chỉ quản trị viên',
      )
      await send(
        who,
        classroom,
        { type: 'VIEW', id },
        access,
        'Phạm vi thành viên và dữ liệu riêng',
        member
          ? (v) => v.room.id === id && !!v.teacher === (who === 'host') && !v.play && !v.items
          : null,
      )
      await send(
        who,
        student + 'sync',
        { id },
        who === 'removed' ? 403 : access,
        'Nhịp kết nối chỉ có một học viên hợp lệ',
        member ? (v) => v.online.length === 1 && v.online[0] === seat.pid && v.ttl === 15000 : null,
      )
      await send(
        who,
        classroom,
        { type: 'MONITOR', id },
        member && who !== 'host' ? 403 : access,
        'Chỉ chủ phòng theo dõi lớp',
      )
      await send(
        who,
        classroom,
        { type: 'EXPORT', id, format: 'csv' },
        member ? (who === 'host' ? 409 : 403) : access,
        'Không tải trước khi chốt',
      )
      if (who !== 'host')
        await send(
          who,
          classroom,
          { type: 'LOCK', id, revision: kicked.room.revision },
          member ? 403 : access,
          'Cấm đổi khóa ngoài quyền',
        )
    }
    await send(
      'host',
      classroom,
      { type: 'VIEW', id },
      200,
      'Từ chối không đổi trạng thái',
      (v) => !v.room.locked && v.room.revision === kicked.room.revision,
    )
    await send(
      'host',
      classroom,
      { type: 'LOCK', id, revision: kicked.room.revision },
      200,
      'Đúng chủ phòng khóa thành công',
      (v) => v.room.locked,
    )
    await role.update({ role: 'player' })
    await send(
      'other-host',
      classroom,
      { type: 'VIEW', id: otherRoom.id },
      403,
      'Thu hồi vai trò có hiệu lực ở lần đọc kế tiếp',
    )
    await send(
      'other-host',
      student + 'sync',
      { id: otherRoom.id },
      403,
      'Không còn quyền đồng bộ của chủ phòng',
    )
    await auth.updateUser(disposable.uid, { disabled: true })
    await send('other-host', profile, undefined, 401, 'Chặn phiên của tài khoản bị khóa')
    await send(
      'other-host',
      lifecycle + 'session',
      undefined,
      401,
      'Phiên bị thu hồi không còn dùng được',
    )
    const bad = { email: 'throttle-' + randomUUID() + '@local.test', password: randomUUID() }
    for (let i = 0; i < 9; i++)
      await send('throttle', lifecycle + 'login', bad, i < 8 ? 401 : 429, 'Giới hạn theo tài khoản thử')
    await send(
      'host',
      profile,
      undefined,
      200,
      'Không khóa tài khoản khác cùng địa chỉ',
      (v) => v.role === 'host',
    )
    actors.set('former-guest', new Map(actor('guest')))
    await send(
      'guest',
      lifecycle + 'logout',
      {},
      200,
      'Thoát chủ động xóa cả mã nhận lại khách',
      (v) => !v.authenticated && !actor('guest').size,
    )
    await send('former-guest', profile, undefined, 401, 'Phiên khách cũ hết quyền')
    await send('former-guest', lifecycle + 'guest', {}, 401, 'Không dùng lại bằng chứng khách đã hủy')
  } finally {
    await db.terminate()
    await deleteApp(app)
  }
}
try {
  await run()
} catch {
  process.exitCode = 1
} finally {
  mkdirSync(folder, { recursive: true })
  writeFileSync(output, JSON.stringify(rows, null, 2) + '\n', { flag: 'wx' })
  console.log(
    JSON.stringify({
      passed: rows.filter((r) => r.status === 'PASS').length,
      executed: rows.length,
      last: rows.at(-1),
      exit: process.exitCode ?? 0,
    }),
  )
}
