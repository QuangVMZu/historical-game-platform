// Generate the V2.3 HTTP contract and link each new label to verified local
// observations. The V2.2 source contract is intentionally left intact.
import fs from 'node:fs'
import path from 'node:path'
import { strict as assert } from 'node:assert'
import { abs, get, sha, root, write } from '../../../scripts/v23/config.mjs'
import { profiles23 } from '../../../packages/contracts/src/profiles23.ts'
import { routes } from '../../../packages/contracts/src/index.ts'
process.chdir(root)
const evidence = 'artifacts/qa/defense-v2_3'
const qa = 'docs/defense-v2_3/qa'
const source = 'apps/functions/src/'
const read = (file) => fs.readFileSync(file, 'utf8')
const literal = (file, symbol) => {
  const body = read(file).match(new RegExp('const ' + symbol + ' = (?:new Set\\()?\\[([^\\]]+)\\]'))
  assert.ok(body, 'No literal declaration for ' + symbol)
  return [...body[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
}
const actions = literal(source + 'classroom23.ts', 'permitted')
const gateway = literal('scripts/classroom-lan.mjs', 'sendable')
const entrances = literal(source + 'sessions23.ts', 'authPaths')
const probes = literal(source + 'standalone.ts', 'internal')
const student = literal(source + 'standalone.ts', 'studentPaths')
const allowedLegacy = read('scripts/classroom-lan.mjs').match(
  /!\[([^\]]*'\/student\/sync'[^\]]*)\]\.includes\(pathname\)/,
)
assert.deepEqual(
  [...allowedLegacy[1].matchAll(/'([^']+)'/g)].map((m) => m[1]),
  student,
)
const profiles = Object.values(profiles23)
const old = get('docs/api/openapi.yaml')
const ops = {}
for (const r of routes) assert.equal(old.paths[r.path][r.method.toLowerCase()].operationId, r.id)
const cookieSchemes = profiles.map((p) => ({ [p.profile + 'Session']: [] }))
const docs = {
  openapi: '3.1.0',
  info: {
    title: 'An Bình · V2.3 · API trình duyệt',
    version: '2.3.0',
    description:
      'Dùng đường dẫn tương đối cùng nguồn. Xác nhận phiên rồi đọc /api/v1/me. Cookie HttpOnly do máy chủ cấp riêng cho từng cấu hình. Các thao tác ghi cần Origin trùng tuyệt đối, X-An-Binh và JSON. Không gửi điểm hoặc thông tin xác thực qua URL. /livez, /readyz và /metrics chỉ đọc trực tiếp từ API nội bộ.',
  },
  servers: [{ url: '/' }],
  paths: ops,
  components: {
    schemas: old.components.schemas,
    securitySchemes: Object.fromEntries(
      profiles.map((p) => [
        p.profile + 'Session',
        {
          type: 'apiKey',
          in: 'cookie',
          name: 'ab23_' + p.profile + '_' + p.projectId + '_session',
          description: 'Cookie ngẫu nhiên do máy chủ cấp. Trình duyệt tự gửi khi truy cập cùng nguồn.',
        },
      ]),
    ),
  },
  'x-test-compatibility': {
    profile: 'test',
    description:
      'Chỉ máy khách CLI trên loopback có thể dùng Bearer ID token trình mô phỏng với các tuyến cũ nếu không có Origin, Cookie hoặc dấu hiệu trình duyệt.',
  },
  'x-legacy-gateway': {
    enabled: false,
    transport: 'simulate:true / loopback',
    methods: student.map((p) => 'POST ' + p),
    allowedCommands: gateway,
    description:
      'Giao diện cũ, một phòng. POST session cấp cookie trước JOIN. POST sync nhận {}. Lỗi cũ gồm requestId và message. Không định tuyến qua web V2.3.',
  },
}
const string = { type: 'string' }
const int = { type: 'integer', minimum: 0 }
const boolean = { type: 'boolean' }
const id = { type: 'string', pattern: '^[a-zA-Z0-9]{20}$' }
const roomCode = { type: 'string', pattern: '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$' }
const strict = (props, required = Object.keys(props)) => ({
  type: 'object',
  properties: props,
  required,
  additionalProperties: false,
})
const presence = {
  online: { type: 'array', items: { type: 'string', format: 'uuid' } },
  serverAt: int,
  ttl: { const: 15000 },
}
Object.assign(docs.components.schemas.RoomView.properties, presence)
const metadata = strict({
  authenticated: boolean,
  guest: boolean,
  expiresAt: int,
  browserOrigin: { type: 'string', format: 'uri' },
  profile: { enum: profiles.map((p) => p.profile) },
  projectId: { enum: profiles.map((p) => p.projectId) },
})
const success = (data) => strict({ requestId: { type: 'string', format: 'uuid' }, data })
const media = (schema) => ({ 'application/json': { schema } })
const errorResponse = {
  description:
    '400 dữ liệu · 401 đăng nhập · 403 quyền hoặc nguồn · 404 tài nguyên · 405 phương thức · 409 xung đột · 429 hạn mức · 500/503 dịch vụ',
  content: media(
    strict({
      requestId: { type: 'string', format: 'uuid' },
      code: { type: 'string', pattern: '^HT_[45][0-9]{2}$' },
      message: string,
    }),
  ),
}
const requestHeaders = [
  {
    name: 'Origin',
    in: 'header',
    required: true,
    schema: { type: 'string', format: 'uri' },
    description: 'Trùng nguồn web đã xác nhận.',
  },
  { name: 'X-An-Binh', in: 'header', required: true, schema: { type: 'string', const: '2.3' } },
]
const responseHeaders = {
  'X-Request-Id': { schema: { type: 'string', format: 'uuid' } },
  'X-Build-Id': { schema: string },
  'X-An-Binh-Version': { schema: { const: '2.3' } },
  'Cache-Control': { schema: { const: 'private, no-store' } },
}
function add(method, path, op, auth = true) {
  const result = structuredClone(op)
  result.security = auth ? cookieSchemes : []
  if (method !== 'GET') result.parameters = [...(result.parameters ?? []), ...requestHeaders]
  result.responses.default = structuredClone(errorResponse)
  for (const response of Object.values(result.responses))
    response.headers = structuredClone(responseHeaders)
  ;(ops[path] ??= {})[method.toLowerCase()] = result
  return result
}
function operation(operationId, description, data, body) {
  return {
    operationId,
    description,
    responses: { 200: { description: 'Thành công', content: media(success(data)) } },
    ...(body ? { requestBody: { required: true, content: media(body) } } : {}),
  }
}
for (const r of routes) {
  const op = add(
    r.method,
    '/api/v1' + r.path,
    old.paths[r.path][r.method.toLowerCase()],
    r.access !== 'public',
  )
  if (r.id === 'API-DEF-class') {
    op.parameters.find((p) => p.name === 'Idempotency-Key').required = false
    op.parameters.find((p) => p.name === 'Idempotency-Key').description =
      'Bắt buộc cho lệnh ghi. Khi gửi lại phải giữ nguyên nội dung và khóa.'
    op.responses[200].content['application/json'].schema.properties.data = {
      oneOf: [
        {
          type: 'object',
          properties: {
            room: { type: 'object' },
            owner: boolean,
            pid: string,
            now: int,
            teacher: { type: 'array', items: { type: 'object' } },
            play: { type: 'object' },
            results: { type: 'array', items: { type: 'object' } },
            ...presence,
          },
        },
        { type: 'array', items: { type: 'object' } },
      ],
    }
  }
}
for (const action of entrances) {
  const writeSession = action !== 'session'
  const credentials = ['login', 'register'].includes(action)
  const input = credentials
    ? strict({
        email: { type: 'string', format: 'email', maxLength: 254 },
        password: {
          type: 'string',
          format: 'password',
          minLength: action === 'register' ? 6 : 1,
          maxLength: 256,
        },
      })
    : strict({})
  const notes = {
    session: 'Trạng thái phiên và cấu hình công khai. Phiên cũ bị vô hiệu trả 401.',
    guest: 'Mở khách hoặc khôi phục bằng chứng khách hợp lệ.',
    login: 'Đăng nhập và thay phiên. Giữ bằng chứng khách riêng khi chuyển sang nhân sự.',
    register: 'Tạo tài khoản người chơi không đặc quyền.',
    logout: 'Vô hiệu hóa phiên. Thoát khách chủ động cũng bỏ bằng chứng nhận lại khách.',
  }
  const item = add(
    writeSession ? 'POST' : 'GET',
    '/api/v1/auth/' + action,
    operation('API-AUTH-' + action, notes[action], metadata, writeSession ? input : undefined),
    false,
  )
  if (writeSession)
    item.responses[200].headers['Set-Cookie'] = {
      schema: string,
      description: 'HttpOnly, SameSite=Strict, không có Domain. Có thể có nhiều trường riêng.',
    }
}
const base = ops['/api/v1/rooms/defense'].post
const playerCommands = structuredClone(
  base.requestBody.content['application/json'].schema.oneOf.filter((s) => {
    const kind = s.properties.type
    return (kind.enum ?? [kind.const]).every((k) => actions.includes(k))
  }),
)
const join = playerCommands.find((cmd) => cmd.properties.type.const === 'JOIN')
join.properties.watch = { const: false }
join.properties.nickname.description =
  'Bắt buộc khi tham gia mới học phần An Bình. Chuẩn hóa NFC và khoảng trắng, 2–24 ký tự, duy nhất trong phòng.'
assert.deepEqual(
  playerCommands.flatMap((cmd) => cmd.properties.type.enum ?? [cmd.properties.type.const]).sort(),
  [...actions].sort(),
)
add(
  'POST',
  '/student/session',
  operation(
    'API-STUDENT-session',
    'Khách có phiên. Kiểm tra mã trước khi tham gia. Chỉ trả mã định danh phòng nếu đã có chỗ.',
    strict({ code: roomCode, room: id }, ['code']),
    strict({ code: roomCode }),
  ),
)
add(
  'POST',
  '/student/sync',
  operation(
    'API-STUDENT-sync',
    'Thành viên hiện tại. Chỉ trả UUID học viên đang hoạt động. Dùng VIEW để đọc lại đầy đủ.',
    strict({ revision: int, ...presence }),
    strict({ id }),
  ),
)
const cmd = operation(
  'API-STUDENT-command',
  'Khách có phiên. Lệnh học viên dùng cùng giao dịch và biên nhận với /api/v1/rooms/defense.',
  { type: 'object', properties: { ...presence } },
  { oneOf: playerCommands },
)
cmd.parameters = [base.parameters.find((h) => h.name === 'Idempotency-Key')]
add('POST', '/student/command', cmd)
const privateTypes = {
  '/livez': strict({ live: { const: true } }),
  '/readyz': strict({ ready: { const: true }, profile: string, projectId: string, buildId: string }),
  '/metrics': strict({
    requests: int,
    connections: int,
    inFlight: int,
    peakInFlight: int,
    eventLoopMs: { type: 'number' },
    cpuUsage: { type: 'object' },
    memoryUsage: { type: 'object' },
  }),
}
for (const route of probes) {
  const op = add(
    'GET',
    route,
    operation(
      'API-OPS-' + route.slice(1),
      'Chỉ dùng để chẩn đoán cục bộ. Không chuyển tiếp ra trình duyệt.',
      privateTypes[route],
    ),
    false,
  )
  op['x-internal'] = true
  op.servers = profiles.map((p) => ({ url: 'http://127.0.0.1:' + p.port, description: p.profile }))
}
const expected = Object.entries(ops).flatMap(([path, methods]) =>
  Object.entries(methods).map(([m, o]) => ({
    path,
    method: m.toUpperCase(),
    operationId: o.operationId,
  })),
)
assert.equal(expected.length, routes.length + entrances.length + student.length + probes.length)
assert.equal(expected.length, new Set(expected.map((p) => p.operationId)).size)
const contract = 'docs/api/openapi-v23.yaml'
write(contract, docs)
function latest(group, start, file, qualifies) {
  const dir = evidence + '/' + group
  for (const item of fs
    .readdirSync(dir)
    .filter((v) => v.startsWith(start))
    .sort()
    .reverse()) {
    const name = path.join(dir, item, file)
    if (!fs.existsSync(name)) continue
    const obj = get(name)
    if (qualifies(obj)) return obj
  }
  throw Error('No passing observations: ' + start)
}
const direct = latest(
  'P07',
  'http-',
  'rows.json',
  (r) => r.length > 0 && r.every((o) => o.status === 'PASS'),
)
const buildId = direct[0].buildId
const legacy = latest(
  'P09',
  'gateway23-',
  'run.json',
  (r) => r.status === 'PASS' && r.closed && r.buildId === buildId,
)
const data = [...direct, ...legacy.rows]
assert.equal(new Set(data.map((r) => r.caseId)).size, data.length)
assert.equal(new Set(data.map((r) => r.requestId)).size, data.length)
const operations = [],
  rows = []
for (const entry of data) {
  assert.equal(entry.buildId, buildId)
  assert.equal(entry.status, 'PASS')
  assert.equal(entry.actual, entry.expected)
  assert.ok(fs.existsSync(entry.evidencePath.split('#')[0]))
  const listed = expected.some((e) => e.path === entry.path && e.method === entry.method)
  if (!listed) assert.ok([404, 405].includes(entry.actual))
}
function addLabel(id, path, method, action = '', oldGateway = false) {
  const source = data.filter(
    (row) =>
      row.path === path &&
      row.method === method &&
      (row.channel === 'legacy-loopback') === oldGateway &&
      (!action || row.action === action),
  )
  const operationId = action ? id + '-' + action : id
  const success = source.filter((r) => r.actual === 200).map((r) => r.caseId)
  const denied = source.filter((r) => r.actual >= 400).map((r) => r.caseId)
  assert.ok(success.length && denied.length, 'Missing success or denial: ' + operationId)
  if (!oldGateway && !probes.includes(path))
    assert.ok(source.some((r) => r.channel === 'HTTP-proxy' && r.actual === 200))
  rows.push(...source.map((row) => ({ ...row, operationId })))
  operations.push({
    operationId,
    method,
    path,
    action,
    channel: oldGateway ? 'legacy-loopback' : probes.includes(path) ? 'HTTP-direct' : 'HTTP-proxy',
    success,
    denied,
    status: 'PASS',
  })
}
for (const action of entrances)
  addLabel('API-AUTH-' + action, '/api/v1/auth/' + action, action === 'session' ? 'GET' : 'POST')
for (const p of probes) addLabel('API-OPS-' + p.slice(1), p, 'GET')
for (const legacyHost of [false, true]) {
  for (const path of student) {
    const id = (legacyHost ? 'LAN-' : 'API-STUDENT-') + path.split('/')[2]
    for (const action of path.endsWith('command') ? (legacyHost ? gateway : actions) : [''])
      addLabel(id, path, 'POST', action, legacyHost)
  }
}
assert.equal(operations.length, new Set(operations.map((o) => o.operationId)).size)
assert.equal(rows.length, new Set(rows.map((r) => r.requestId)).size)
const others = data.filter((d) => !rows.some((r) => r.caseId === d.caseId))
const result = {
  buildId,
  contract,
  sha256: sha(fs.readFileSync(abs(contract))),
  methodPaths: expected,
  commandSets: { actions, gateway },
  summary: {
    methodPaths: expected.length,
    legacyMethodPaths: student.length,
    observations: data.length,
    mapped: rows.length,
    otherChecks: others.length,
    operations: operations.length,
    denials: operations.filter((r) => r.denied.length).length,
    passed: rows.length,
  },
  operations,
  rows,
  otherChecks: others,
}
write(qa + '/service23.json', result)
console.log(result.summary)
