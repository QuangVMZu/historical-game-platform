import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { profiles23 } from '../../packages/contracts/src/profiles23.ts'
export const root = fileURLToPath(new URL('../../', import.meta.url)).slice(0, -1)
export const abs = (...names) => path.resolve(root, ...names)
export const base = abs('.local/v23')
export const privateRoot = path.join(base, 'private')
export const roles = ['host', 'editor', 'reviewer', 'admin', 'spectator']
export const ip = '127.0.0.1'
export const get = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
export const sha = (x) => createHash('sha256').update(x).digest('hex')
export const random = () => randomBytes(32).toString('hex')
export class SafeError extends Error {}
export function requireOk(b, msg) {
  if (!b) throw new SafeError(msg)
}
export const issue = (e) =>
  e instanceof SafeError
    ? e.message
    : 'Lỗi nội bộ ' + (e?.code || e?.name || 'không rõ') + ' (đã ẩn dữ liệu riêng).'
export function write(file, obj, exclusive = false) {
  const t = file + '.' + randomBytes(8).toString('hex') + '.tmp'
  fs.writeFileSync(t, typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
    flush: true,
  })
  if (exclusive) {
    fs.linkSync(t, file)
    fs.unlinkSync(t)
  } else fs.renameSync(t, file)
}
export function secure(p) {
  fs.mkdirSync(p, { recursive: true, mode: 0o700 })
  requireOk(
    fs.realpathSync.native(p).toLowerCase() === path.resolve(p).toLowerCase(),
    'Không sử dụng thư mục chuyển hướng.',
  )
  if (process.platform !== 'win32') {
    fs.chmodSync(p, 0o700)
    return
  }
  const sid = /S-1-[\d-]+/.exec(
    spawnSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true })
      .stdout,
  )?.[0]
  requireOk(
    sid &&
      spawnSync('icacls.exe', [p, '/inheritance:r', '/grant:r', '*' + sid + ':(OI)(CI)F', '/Q'], {
        windowsHide: true,
      }).status === 0,
    'Không giới hạn được quyền Windows.',
  )
}
export function cfg(profile = 'local') {
  requireOk(
    Object.hasOwn(profiles23, profile),
    'Cấu hình không cục bộ hoặc chưa hỗ trợ. DISABLED. Không kết nối.',
  )
  const c = profiles23[profile],
    runtime = path.join(base, 'runtime', profile),
    priv = path.join(privateRoot, profile)
  const front = Number(new URL(c.origin).port),
    ws = profile === 'test' ? 9150 : c.hubPort + 2,
    logging = profile === 'test' ? 4500 : c.hubPort + 3
  const ports = [
    front,
    c.port,
    c.hubPort,
    c.databasePort,
    c.firestorePort,
    c.storagePort,
    c.authPort,
    logging,
    ws,
  ]
  requireOk(
    c.profile === profile &&
      c.origin === 'http://127.0.0.1:' + front &&
      new Set(ports).size === ports.length &&
      ports.every((n) => Number.isInteger(n) && n > 1024 && n < 65536) &&
      /^demo-[a-z0-9-]+$/.test(c.projectId),
    'Từ chối cấu hình máy chủ.',
  )
  return {
    ...c,
    front,
    ports,
    ws,
    logging,
    runtime,
    priv,
    accounts: priv + '/accounts.json',
    state: runtime + '/instance.json',
    current: priv + '/current.json',
    lock: runtime + '/running.lock',
    material: priv + '/session.key',
    control: priv + '/controller.key',
    pipe:
      process.platform === 'win32'
        ? '\\\\.\\pipe\\AnBinh-' + sha(runtime.toLowerCase()).slice(0, 28)
        : priv + '/controller.sock',
    endpoints: {
      GCLOUD_PROJECT: c.projectId,
      FIREBASE_AUTH_EMULATOR_HOST: ip + ':' + c.authPort,
      FIRESTORE_EMULATOR_HOST: ip + ':' + c.firestorePort,
      FIREBASE_DATABASE_EMULATOR_HOST: ip + ':' + c.databasePort,
      FIREBASE_STORAGE_EMULATOR_HOST: ip + ':' + c.storagePort,
    },
  }
}
export function guard() {
  for (const k of Object.keys(process.env)) {
    if (
      /^(VITE_|GCLOUD_PROJECT$|GOOGLE_CLOUD_PROJECT$|GOOGLE_APPLICATION_CREDENTIALS$|CLOUDSDK_CORE_PROJECT$|FIREBASE_(?:CONFIG|TOKEN|PROJECT|EMULATOR_HUB|.*EMULATOR_HOST)|FIRESTORE_HOST$|FIREBASE_DATABASE_URL$|STORAGE_EMULATOR_HOST$|FIRESTORE_EMULATOR_HOST$|FUNCTIONS_EMULATOR$|DATABASE_EMULATOR_HOST$|V23_(?:PROJECT|API|ORIGIN|PROFILE)|GCP_PROJECT$)/i.test(
        k,
      ) &&
      process.env[k]
    )
      throw new SafeError('Xung đột biến môi trường ' + k + '. Mở cửa sổ PowerShell sạch.')
    if (/^(GOOGLE_|FIREBASE_|GCLOUD_|GCP_|CLOUDSDK_|VERCEL_|AWS_|AZURE_)/i.test(k)) delete process.env[k]
  }
}
export function configFile(c) {
  const conf = get(abs('firebase.json'))
  delete conf.functions
  const e = (conf.emulators = { ui: { enabled: false }, singleProjectMode: true })
  for (const role of ['auth', 'firestore', 'storage', 'database', 'hub'])
    e[role] = { host: ip, port: c[role + 'Port'] }
  e.firestore.websocketPort = c.ws
  e.logging = { host: ip, port: c.logging }
  for (const f of ['firestore.rules', 'storage.rules', 'database.rules.json', 'firestore.indexes.json'])
    fs.copyFileSync(abs(f), c.runtime + '/' + f)
  write(c.runtime + '/firebase.json', conf)
}
export function readPrivate(c) {
  try {
    const a = get(c.accounts)
    requireOk(
      Array.isArray(a) &&
        a.length === 5 &&
        roles.every((role) =>
          a.some(
            (v) =>
              v.uid === 'demo-' + role &&
              v.role === role &&
              v.email === role + '@local.test' &&
              /^[\w-]{40,64}$/.test(v.password),
          ),
        ) &&
        new Set(a.map((v) => v.password)).size === 5,
      'Tệp danh tính không hợp lệ.',
    )
    for (const p of [c.material, c.control])
      requireOk(/^[a-f0-9]{64}$/.test(fs.readFileSync(p, 'utf8')), 'Khóa không hợp lệ.')
    const ident = get(c.priv + '/identity.json')
    requireOk(ident.project === c.projectId && ident.profile === c.profile, 'Sai tệp dự án.')
    return a
  } catch {
    throw new SafeError(
      'Tệp riêng không đồng bộ tại ' + c.priv + '. Khôi phục đúng bộ sao lưu. Không tự tạo lại.',
    )
  }
}
export function provision(c) {
  secure(privateRoot)
  fs.mkdirSync(c.runtime, { recursive: true })
  const future = privateRoot + '/hybrid.disabled.env'
  if (!fs.existsSync(future))
    write(future, fs.readFileSync(abs('config/profiles/production.example.env'), 'utf8'), true)
  if (!fs.existsSync(c.priv)) {
    const stage = c.priv + '-' + random().slice(0, 16)
    fs.mkdirSync(stage, { mode: 0o700 })
    write(stage + '/identity.json', { profile: c.profile, project: c.projectId })
    write(
      stage + '/accounts.json',
      roles.map((role) => ({
        uid: 'demo-' + role,
        email: role + '@local.test',
        role,
        password: randomBytes(32).toString('base64url'),
      })),
    )
    for (const name of ['controller', 'session']) write(stage + '/' + name + '.key', random())
    fs.renameSync(stage, c.priv)
  }
  readPrivate(c)
  configFile(c)
}
export function files(dir) {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => path.relative(root, path.join(f.parentPath, f.name)).replaceAll('\\', '/'))
    .sort()
}
export const dist = abs('apps/web/dist')
export function fingerprint() {
  const names = [
    'pnpm-lock.yaml',
    'apps/functions/lib/standalone.js',
    'apps/functions/lib/index.js',
    'firebase.json',
    'firestore.rules',
    'database.rules.json',
    'storage.rules',
    'firestore.indexes.json',
    'scripts/an-binh-seed.mjs',
    'apps/web/index.html',
    'apps/web/student.html',
    'apps/web/vite.config.ts',
    'package.json',
    ...[
      'scripts/v23',
      'config',
      'content',
      'apps/functions/src',
      'apps/web/src',
      'apps/web/public',
      'packages/contracts/src',
      'packages/game-engine/src',
      'packages/game-rules/src',
      'apps/web/dist',
    ].flatMap((d) => files(abs(d))),
  ]
  const items = Object.fromEntries(names.sort().map((n) => [n, sha(fs.readFileSync(abs(n)))]))
  return { buildId: sha(JSON.stringify(items)), items }
}
export function built() {
  const b = fingerprint()
  requireOk(
    get(base + '/runtime/build.json').buildId === b.buildId,
    'Mã và bản dựng không khớp. Dừng rồi chạy pnpm.cmd v23:prepare.',
  )
  return b.buildId
}
export function environment(c) {
  const temp = path.resolve(c.priv, 'tmp')
  fs.mkdirSync(temp, { recursive: true })
  return {
    ...process.env,
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
    NO_UPDATE_NOTIFIER: '1',
    FIREBASE_CLI_DISABLE_USAGE: 'true',
    FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true',
    FIREBASE_EMULATORS_PATH: abs('.local/emulators'),
    XDG_CONFIG_HOME: c.priv + '/config',
    JAVA_TOOL_OPTIONS: '-XX:ActiveProcessorCount=4 -Xmx1100m -Djava.net.preferIPv4Stack=true',
  }
}
