import fs from 'node:fs'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { seedAnBinh } from '../an-binh-seed.mjs'
import { readPrivate, requireOk, sha, write, files, abs, ip, get, random } from './config.mjs'
export async function hub(c) {
  const r = await fetch('http://' + ip + ':' + c.hubPort + '/emulators', {
    redirect: 'error',
    signal: AbortSignal.timeout(3500),
  })
  const active = await r.json()
  for (const key of ['auth', 'firestore', 'hub', 'storage', 'database'])
    requireOk(active[key]?.host === ip && active[key].port === c[key + 'Port'], 'Sai dịch vụ ' + key)
  return true
}
export async function init(c, fresh) {
  await hub(c)
  Object.assign(process.env, c.endpoints)
  const app = initializeApp({ projectId: c.projectId }, 'seed23')
  const db = getFirestore(app),
    auth = getAuth(app)
  try {
    for (const { uid, email, password, role } of readPrivate(c)) {
      let identity
      try {
        identity = await auth.getUser(uid)
      } catch (e) {
        if (e.code !== 'auth/user-not-found') throw e
      }
      if (!identity && fresh) identity = await auth.createUser({ uid, email, password })
      requireOk(identity?.email === email, 'Không khớp tài khoản ' + role + '. Không cấp lại mật khẩu.')
      const ref = db.doc('roles/' + uid)
      if (fresh && !(await ref.get()).exists) await ref.create({ role })
    }
    if (fresh)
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
    if (!fresh)
      requireOk(
        (await db.doc('system/defenseContent').get()).exists,
        'Thiếu dữ liệu đã nhập. Giữ bản cũ.',
      )
    return (await seedAnBinh(db)).active
  } finally {
    await deleteApp(app)
  }
}
function manifest(c, dir) {
  const meta = get(dir + '/firebase-export-metadata.json')
  for (const p of ['database', 'auth', 'firestore', 'storage'])
    requireOk(
      meta[p]?.path === p + '_export' && fs.statSync(dir + '/' + p + '_export').isDirectory(),
      'Thiếu ' + p,
    )
  requireOk(
    fs.statSync(dir + '/firestore_export/firestore_export.overall_export_metadata').size > 0 &&
      get(dir + '/auth_export/accounts.json').users.length >= 5,
    'Thiếu bản ghi',
  )
  const hashes = {}
  for (const name of files(dir)) {
    const relative = path.relative(dir, abs(name))
    hashes[relative] = sha(fs.readFileSync(abs(name)))
  }
  requireOk(
    Object.keys(hashes).some((n) => n.endsWith('output-0')),
    'Thiếu Firestore',
  )
  return { schema: 1, projectId: c.projectId, profile: c.profile, hashes }
}
export function verified(c, id) {
  requireOk(/^snapshot-\d+-[0-9a-f]{8}$/.test(id), 'Mã sao lưu không hợp lệ.')
  const p = c.priv + '/' + id
  requireOk(
    JSON.stringify(get(p + '.json')) === JSON.stringify(manifest(c, p)),
    'Sai dấu kiểm bản xuất.',
  )
  for (const key of ['identity.json', 'accounts.json', 'session.key'])
    requireOk(
      fs.readFileSync(p + '-private/' + key).equals(fs.readFileSync(c.priv + '/' + key)),
      'Sai bộ tệp riêng cho bản xuất.',
    )
  return p
}
export async function snapshot(c) {
  await hub(c)
  const id = 'snapshot-' + Date.now() + '-' + random().slice(0, 8),
    p = c.priv + '/' + id
  const res = await fetch('http://' + ip + ':' + c.hubPort + '/_admin/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: path.resolve(p), initiatedBy: 'local-v23' }),
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
  })
  requireOk(res.ok, 'Không xuất được dữ liệu.')
  fs.mkdirSync(p + '-private')
  for (const key of ['identity.json', 'accounts.json', 'session.key', 'controller.key'])
    fs.copyFileSync(c.priv + '/' + key, p + '-private/' + key, fs.constants.COPYFILE_EXCL)
  write(p + '.json', manifest(c, p), true)
  verified(c, id)
  write(c.current, { id })
  return id
}
