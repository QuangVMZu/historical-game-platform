import fs from 'node:fs'
import path from 'node:path'
import { fork } from 'node:child_process'
import { Firestore } from 'firebase-admin/firestore'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import {
  ip,
  abs,
  get,
  write,
  environment,
  requireOk,
  sha,
  readPrivate,
  roles,
  configFile,
  provision,
} from './config.mjs'
import { verified, hub, init, snapshot } from './data.mjs'
import { idle, stopped } from './runner.mjs'
const source = 'demo-ht-play22'
const origin = abs('.local/defense-play22/.local')
const kept = [
  'defenseHomes',
  'defenseRuns',
  'defenseResults',
  'defenseReplays',
  'defenseHistory',
  'defenseRooms',
  'defenseReleases',
  'defenseDrafts',
  'defenseReviews',
  'defenseContentHistory',
  'defenseContentDrafts',
  'system',
  'campaignProgress',
  'users',
  'results',
  'drafts',
  'releases',
  'versions',
  'audit',
]
const emit = (data) => {
  const text = JSON.stringify(data)
  console.log(text)
  if (process.env.QA_DIR)
    write(path.join(process.env.QA_DIR, 'migration-' + Date.now() + '.json'), data, true)
}
async function suite(c, dir, reader, fn) {
  const output = fs.openSync(dir + '/restore-' + Date.now() + '.log', 'wx')
  const sub = fork(
    abs('scripts/v23/worker.mjs'),
    [c.profile, reader ? 'reader' : 'firebase', reader || 'restore'],
    {
      cwd: dir,
      windowsHide: true,
      detached: true,
      env: environment({ ...c, priv: dir }),
      stdio: ['ignore', output, output, 'ipc'],
    },
  )
  fs.closeSync(output)
  const exit = new Promise((done) => sub.once('exit', (code) => done(code)))
  const ready = new Promise((done) => sub.once('message', (m) => done(m.ready)))
  const wait = (n) => sleep(n, false, { ref: false })
  try {
    requireOk((await Promise.race([ready, exit, wait(90000)])) === true, 'Chưa nạp xong bản xuất.')
    return await fn()
  } finally {
    if (sub.connected) sub.send('stop', () => {})
    requireOk((await Promise.race([exit, wait(75000)])) === 0, 'Chưa đóng phiên đọc.')
  }
}
function client(projectId, port) {
  requireOk(/^demo-/.test(projectId), 'Cấm dự án ngoài.')
  return new Firestore({ projectId, host: ip + ':' + port, ssl: false, preferRest: false })
}
async function readAll(db) {
  const rows = new Map()
  async function visit(coll) {
    const docs = await coll.listDocuments()
    for (let start = 0; start < docs.length; start += 10) {
      const part = docs.slice(start, start + 10)
      for (const d of await db.getAll(...part)) if (d.exists) rows.set(d.ref.path, d.data())
      await Promise.all(
        part.map(async (d) => {
          for (const child of await d.listCollections()) await visit(child)
        }),
      )
    }
  }
  for (const coll of await db.listCollections()) await visit(coll)
  return rows
}
const counts = (map) =>
  [...map.keys()].reduce((a, k) => {
    const n = k.split('/')[0]
    a[n] = (a[n] ?? 0) + 1
    return a
  }, {})
async function readOld(c, backup) {
  requireOk(/^backup-\d{13}$/.test(backup), 'Cần mã backup V2.2.')
  const folder = origin + '/' + backup
  const original = get(folder + '-private/manifest23.json')
  requireOk(
    original.lab === 'defense-play22' && original.backup === backup && original.files.length >= 5,
    'Bản xuất chưa xác minh.',
  )
  const meta = get(folder + '/firebase-export-metadata.json')
  requireOk(
    meta.firestore.path === 'firestore_export' &&
      meta.firestore.metadata_file === 'firestore_export/firestore_export.overall_export_metadata',
    'Sai bộ dữ liệu',
  )
  await idle({ ports: [12388, 12301, 12303, 12304] })
  const id = String(Date.now()),
    dir = c.priv + '/reader-' + id
  fs.mkdirSync(dir + '/source', { recursive: true })
  for (const f of original.files) {
    requireOk(
      !/[\\:]|\.\.|^\//.test(f.name) && sha(fs.readFileSync(folder + '/' + f.name)) === f.sha,
      'Sai bản xuất.',
    )
    if (!f.name.startsWith('firestore_export/')) continue
    fs.mkdirSync(path.dirname(dir + '/source/' + f.name), { recursive: true })
    fs.copyFileSync(folder + '/' + f.name, dir + '/source/' + f.name)
  }
  write(dir + '/source/firebase-export-metadata.json', {
    version: meta.version,
    firestore: meta.firestore,
  })
  fs.copyFileSync(abs('firestore.rules'), dir + '/firestore.rules')
  write(dir + '/firebase.json', {
    firestore: { rules: 'firestore.rules' },
    emulators: {
      ui: { enabled: false },
      firestore: { host: ip, port: 12388, websocketPort: 12303 },
      hub: { host: ip, port: 12301 },
      logging: { host: ip, port: 12304 },
    },
  })
  return suite(c, dir, id, async () => {
    const db = client('demo-ht-migration23', 12388)
    try {
      const rows = await readAll(db)
      requireOk(
        rows.get('defenseReleases/mln131-an-binh-ch5-r1')?.digest ===
          '4fb11eddecceb82e9e80a2db6888d90acf8dcc13661b9cc1dd014478872e3f56',
        'Sai bản học liệu.',
      )
      return rows
    } finally {
      await db.terminate()
    }
  })
}
function plan(rows) {
  const targets = new Map()
  for (const [name, value] of rows) {
    const [kind] = name.split('/')
    if (
      !kept.includes(kind) ||
      (kind === 'system' && !['system/defenseContent', 'system/live', 'system/config'].includes(name))
    )
      continue
    if (kind === 'defenseRooms' && name.split('/').length === 2)
      requireOk(['CANCELLED', 'FINISHED', 'ARCHIVED'].includes(value.room.state), 'Phòng chưa kết thúc.')
    targets.set(name, value)
  }
  return targets
}
export async function run(action, c, args) {
  requireOk(await stopped(c), 'Cần dừng dự án đích trước.')
  const id = args.find((x) => /^(backup|snapshot)-/.test(x))
  const isApply = args.includes('--apply')
  if (action === 'restore') {
    readPrivate(c)
    verified(c, id)
    const previous = fs.existsSync(c.current) ? get(c.current).id : null
    if (isApply && previous !== id) {
      if (previous) verified(c, previous)
      write(c.priv + '/rollback-' + Date.now() + '.json', { id: previous, restored: id }, true)
      write(c.current, { id })
    }
    return emit({
      action,
      id,
      previous,
      profile: c.profile,
      mode: isApply ? 'select' : 'verify-only',
      integrity: true,
    })
  }
  requireOk(c.profile === 'local', 'Chỉ chuyển sang dự án giáo viên riêng.')
  if (!fs.existsSync(c.priv)) provision(c)
  readPrivate(c)
  const rows = await readOld(c, id),
    targets = plan(rows)
  const summary = {
    schema: 1,
    from: source,
    to: c.projectId,
    id,
    mode: isApply ? 'apply' : 'preview',
    input: counts(rows),
    selected: counts(targets),
    release: rows.get('system/defenseContent')?.version,
    retainedStaffIds: roles.filter((r) => rows.has('roles/demo-' + r)),
    roleGrantsCopied: 0,
    authCopied: 0,
  }
  if (!isApply) return emit(summary)
  await idle(c)
  configFile(c)
  const fresh = !fs.existsSync(c.current)
  if (!fresh) verified(c, get(c.current).id)
  const fd = fs.openSync(c.lock, 'wx')
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, started: new Date() }))
    await suite(c, c.priv, null, async () => {
      await hub(c)
      await init(c, fresh)
      const db = client(c.projectId, c.firestorePort)
      try {
        const old = await readAll(db)
        const marker = old.get('migration23/play22')
        if (marker) requireOk(marker.id === id, 'Đã chuyển từ bản khác.')
        const pending = []
        for (const [name, value] of targets) {
          if (old.has(name) && isDeepStrictEqual(old.get(name), value)) continue
          if (old.has(name)) {
            requireOk(
              !marker &&
                [
                  'defenseReleases/mln131-an-binh-ch5-r1',
                  'system/defenseContent',
                  'audit/seed-mln131-an-binh-ch5-r1',
                ].includes(name) &&
                old.get('system/defenseContent')?.version === 'mln131-an-binh-ch5-r1',
              'Xung đột bản ghi. Dừng để bảo toàn.',
            )
          }
          pending.push([name, value])
        }
        requireOk(!marker || !pending.length, 'Có thay đổi sau chuyển. Không ghi đè.')
        if (!marker) {
          summary.rollback = await snapshot(c)
          for (let i = 0; i < pending.length; i += 30) {
            const batch = db.batch()
            for (const [name, value] of pending.slice(i, i + 30)) batch.set(db.doc(name), value)
            await batch.commit()
          }
          await db
            .doc('migration23/play22')
            .create({
              id,
              source,
              schema: 1,
              mapping: 'same-uid local fixtures, other ids historical only',
              at: Date.now(),
            })
        }
        const after = await readAll(db)
        for (const [name, value] of targets)
          requireOk(isDeepStrictEqual(value, after.get(name)), 'Đối chiếu thất bại.')
        for (const r of roles) requireOk(after.get('roles/demo-' + r)?.role === r, 'Sai quyền.')
        summary.matched = targets.size
        summary.writes = pending.length
        summary.snapshot = marker ? get(c.current).id : await snapshot(c)
        emit(summary)
      } finally {
        await db.terminate()
      }
    })
  } finally {
    fs.closeSync(fd)
    fs.unlinkSync(c.lock)
  }
}
