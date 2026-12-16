import { seedAnBinh } from './an-binh-seed.mjs'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import { randomBytes } from 'node:crypto'
import { resolve, dirname } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'

const require = createRequire(import.meta.url)
const project = 'demo-hanh-trinh',
  host = '127.0.0.1'
const [task, confirm] = process.argv.slice(2)
const local = '.local',
  credentials = local + '/accounts.json'
const endpoints = {
  GCLOUD_PROJECT: project,
  FIREBASE_AUTH_EMULATOR_HOST: host + ':9099',
  FIRESTORE_EMULATOR_HOST: host + ':8088',
  FIREBASE_DATABASE_EMULATOR_HOST: host + ':9000',
  FIREBASE_STORAGE_EMULATOR_HOST: host + ':9199',
}
for (const [key, value] of Object.entries(endpoints)) {
  if (process.env[key] && process.env[key] !== value) throw Error('Conflicting local target: ' + key)
}
delete process.env.GOOGLE_APPLICATION_CREDENTIALS
delete process.env.FIREBASE_CONFIG
process.env.FIREBASE_EMULATORS_PATH = resolve(local, 'emulators')
process.env.FIREBASE_CLI_DISABLE_UPDATE_CHECK = 'true'
process.env.FIREBASE_CLI_DISABLE_USAGE = 'true'
fs.mkdirSync(local, { recursive: true })
const roster = ['host', 'editor', 'reviewer', 'admin', 'spectator']
function accounts() {
  const exists = fs.existsSync(credentials)
  const staff = exists ? JSON.parse(fs.readFileSync(credentials, 'utf8')) : []
  const missing = roster.filter((role) => !staff.some((person) => person.role === role))
  if (missing.length) {
    for (const role of missing) {
      const uid = 'demo-' + role,
        email = role + '@local.test'
      if (staff.some((person) => person.uid === uid || person.email === email))
        throw Error('Xung đột định danh. Kiểm tra tệp tài khoản.')
      staff.push({ uid, role, email, password: randomBytes(20).toString('base64url') })
    }
    if (exists)
      fs.copyFileSync(credentials, credentials + '.before-' + Date.now(), fs.constants.COPYFILE_EXCL)
    fs.writeFileSync(credentials + '.new', JSON.stringify(staff, null, 2), { flag: 'wx', mode: 0o600 })
    fs.renameSync(credentials + '.new', credentials)
  }
  return staff
}
async function status() {
  console.log('Môi trường', project, '·', resolve(credentials))
  await ready()
  Object.assign(process.env, endpoints)
  const db = getFirestore(initializeApp({ projectId: project }))
  try {
    const staff = JSON.parse(fs.readFileSync(credentials, 'utf8'))
    for (const role of roster) {
      const identity = staff.find((p) => p.role === role)
      let ok = false
      if (identity) {
        const { email, password, uid } = identity
        const login = await fetch(
          'http://' +
            endpoints.FIREBASE_AUTH_EMULATOR_HOST +
            '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password, returnSecureToken: true }),
          },
        )
        ok =
          login.ok &&
          (await login.json()).localId === uid &&
          (await db.doc('roles/' + uid).get()).get('role') === role
      }
      console.log(role, ok ? 'sẵn sàng' : 'kiểm tra lại tài khoản và quyền')
      if (!ok) process.exitCode = 1
    }
    const version = (await db.doc('system/defenseContent').get()).get('version')
    console.log('Học liệu', version ?? 'chưa có phiên bản')
    if (!version?.startsWith('mln131-an-binh-')) process.exitCode = 1
    console.log(
      'Chỉ người vận hành được mở tệp riêng ở trên. Dùng email và mật khẩu của đúng vai trò tại /staff. Không gửi tệp cho học viên.',
    )
  } finally {
    await db.terminate()
  }
}
function run(module, entry, args) {
  const executable = resolve(dirname(require.resolve(module + '/package.json')), entry)
  return spawn(process.execPath, [executable, ...args], { stdio: 'inherit', windowsHide: true })
}
async function check(child) {
  const [code] = await once(child, 'exit')
  if (code !== 0) throw Error('Child process exited ' + code)
}
function firebase(...args) {
  return run('firebase-tools', 'lib/bin/firebase.js', [...args, '--project', project])
}
async function setup() {
  accounts()
  await check(
    run('esbuild', 'bin/esbuild', [
      'apps/functions/src/index.ts',
      '--bundle',
      '--platform=node',
      '--target=node22',
      '--packages=external',
      '--outfile=apps/functions/lib/index.js',
    ]),
  )
}
async function ready() {
  const res = await fetch('http://127.0.0.1:4400/emulators', { signal: AbortSignal.timeout(2000) })
  const info = await res.json()
  for (const [key, port] of Object.entries({
    functions: 5001,
    firestore: 8088,
    auth: 9099,
    database: 9000,
    storage: 9199,
  })) {
    if (info[key]?.port !== port || info[key]?.host !== host)
      throw Error('Missing loopback emulator ' + key)
  }
}
async function seed() {
  await ready()
  Object.assign(process.env, endpoints)
  const app = initializeApp({ projectId: project })
  const auth = getAuth(app),
    db = getFirestore(app)
  for (const { uid, email, password, role } of accounts()) {
    let user
    try {
      user = await auth.getUser(uid)
    } catch (e) {
      if (e.code !== 'auth/user-not-found') throw e
    }
    if (!user) await auth.createUser({ uid, email, password })
    else if (user.email !== email) throw Error('Seed collision')
    const ref = db.doc('roles/' + uid)
    if (!(await ref.get()).exists) await ref.create({ role })
  }
  for (const [key, value] of Object.entries({
    'rooms/VNR202': {
      code: 'VNR202',
      owner: 'demo-host',
      capacity: 50,
      state: 'LOBBY',
      revision: 1,
      version: 'demo-1',
    },
    'versions/demo-1': { title: 'Hành Trình Thống Nhất', status: 'DEMO', locale: 'vi-VN' },
    'fixtures/test': { scope: 'emulator-only' },
  })) {
    const ref = db.doc(key)
    if (!(await ref.get()).exists) await ref.create(value)
  }
  const seeded = await seedAnBinh(db)
  await db.terminate()
  console.log('Học liệu hiện hành', seeded.active)
}
if (task === 'staff') {
  try {
    await status()
  } catch {
    console.error(
      'Chưa xác minh được dịch vụ. Mở đúng thư mục và kiểm tra tiến trình dev cùng tệp riêng của môi trường này.',
    )
    process.exitCode = 1
  }
} else if (task === 'setup') {
  await setup()
  console.log('Local configuration ready')
} else if (task === 'seed') await seed()
else if (task === 'dev') {
  await setup()
  const data = local + '/data'
  const services = firebase(
    'emulators:start',
    '--only',
    'auth,firestore,database,storage,functions',
    ...(fs.existsSync(data + '/firebase-export-metadata.json') ? ['--import', data] : []),
    '--export-on-exit=' + data,
  )
  let web
  try {
    const until = Date.now() + 240000
    for (;;) {
      if (services.exitCode !== null) throw Error('Emulators stopped')
      try {
        await ready()
        break
      } catch (err) {
        if (Date.now() > until) throw err
        await delay(500)
      }
    }
    await seed()
    web = run('vite', 'bin/vite.js', ['apps/web'])
    await Promise.race([check(services), check(web)])
  } finally {
    web?.kill()
    services.kill()
  }
} else if (task === 'backup') {
  await ready()
  const dest = local + '/backup-' + Date.now()
  await check(firebase('emulators:export', dest))
  fs.mkdirSync(dest + '-private', { mode: 0o700 })
  fs.copyFileSync(credentials, dest + '-private/accounts.json', fs.constants.COPYFILE_EXCL)
} else if (task === 'reset') {
  if (confirm !== '--confirm=demo-hanh-trinh') throw Error('Explicit demo target required')
  await ready()
  await check(firebase('emulators:export', local + '/before-reset-' + Date.now()))
  Object.assign(process.env, endpoints)
  for (const url of [
    'http://127.0.0.1:9099/emulator/v1/projects/' + project + '/accounts',
    'http://127.0.0.1:8088/emulator/v1/projects/' + project + '/databases/(default)/documents',
    'http://127.0.0.1:9000/.json?ns=' + project + '-default-rtdb',
  ]) {
    const res = await fetch(url, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } })
    if (!res.ok) throw Error('Reset rejected ' + res.status)
  }
  await seed()
} else throw Error('Unknown local task')
