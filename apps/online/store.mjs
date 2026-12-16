import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, backup } from 'node:sqlite'
import { hash, verify, Algorithm } from '@node-rs/argon2'

export const random = () => randomBytes(32).toString('hex')
export function atomic(file, data) {
  const tmp = file + '.' + random() + '.tmp'
  writeFileSync(tmp, JSON.stringify(data), { flag: 'wx', mode: 0o600, flush: true })
  renameSync(tmp, file)
}
export const loginId = (s) => String(s).normalize('NFKC').trim().toLowerCase()
const params = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 32768,
  timeCost: 3,
  parallelism: 1,
  outputLen: 32,
}
export class Staff {
  constructor(dir) {
    this.db = new DatabaseSync(join(dir, 'staff.sqlite'))
    this.db.exec('PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL')
    const v = this.db.prepare('PRAGMA user_version').get().user_version
    if (!v)
      this.db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS staff(uid TEXT PRIMARY KEY, login TEXT UNIQUE NOT NULL, verifier TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('admin','host','editor','reviewer','spectator')),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), revision INTEGER NOT NULL DEFAULT 1);
 PRAGMA user_version=1; COMMIT;`)
    else if (v !== 1) throw Error('SQLite schema')
    if (this.db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('SQLite integrity')
  }
  roles() {
    return this.db
      .prepare('SELECT role, COUNT(*) AS count FROM staff WHERE enabled=1 GROUP BY role')
      .all()
  }
  check(uid) {
    return this.db.prepare('SELECT role,revision FROM staff WHERE uid=? AND enabled=1').get(uid)
  }
  async change(action, login, password, role) {
    login = loginId(login)
    if (!/^[^@\s]{1,150}@[^@\s]+\.[^@\s]+$/.test(login) || login.length > 254)
      throw Error('Email không hợp lệ')
    if (action === 'disable') {
      if (
        !this.db.prepare('UPDATE staff SET enabled=0,revision=revision+1 WHERE login=?').run(login)
          .changes
      )
        throw Error('Chưa có tài khoản')
      return
    }
    if (!password || password.length < 14 || password.length > 128)
      throw Error('Mật khẩu cần 14–128 ký tự')
    const digest = await hash(password, params)
    if (action === 'add')
      this.db
        .prepare('INSERT INTO staff(uid,login,verifier,role) VALUES(?,?,?,?)')
        .run(random(), login, digest, role)
    else if (
      action !== 'reset' ||
      !this.db
        .prepare('UPDATE staff SET verifier=?,revision=revision+1,enabled=1 WHERE login=?')
        .run(digest, login).changes
    )
      throw Error('Chưa có tài khoản')
  }
  async login(login, password) {
    const row = this.db
      .prepare('SELECT uid,role,verifier,revision,enabled FROM staff WHERE login=?')
      .get(loginId(login))
    if (!row) {
      await hash(password, params)
      return
    }
    if (
      (await verify(row.verifier, password)) &&
      row.enabled &&
      this.check(row.uid)?.revision === row.revision
    )
      return { uid: row.uid, role: row.role, rev: row.revision }
  }
  backup(file) {
    return backup(this.db, file)
  }
  close() {
    this.db.close()
  }
}
export function course(d, file) {
  const bank = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const inspected = d.inspectDefense(bank.items, true)
  if (
    bank.version !== d.anBinhVersion ||
    inspected.errors.length ||
    inspected.missing.length ||
    bank.items.length !== 45 ||
    bank.items.filter((i) => i.correctIndices.length === 1).length !== 38
  )
    throw Error('Ngân hàng chưa hợp lệ')
  for (const i of bank.items) {
    const p = d.issueDefense(bank, 'room', i.campaign, i.wave, i.tier, 'validation')
    const choices = i.correctIndices.map((k) => p.options[k].id)
    if (
      new Set(p.options.map((o) => o.id)).size !== 4 ||
      !d.gradeDefense(bank, p, choices.length === 1 ? choices[0] : choices).correct
    )
      throw Error('Sai ánh xạ')
  }
  return bank
}
const id = () => randomBytes(10).toString('hex')
const clone = structuredClone
const durable = (k) => /^(defenseDrafts|defenseReleases|audit)\/|^system\/defenseContent$/.test(k)
export const retention = 2 * 3600000
// Snapshot interface shared with V2.4. A transaction stages changes, then publishes
// the entire write set without yielding. Queries see only committed documents.
export class Memory {
  data = new Map()
  serial = Promise.resolve()
  seen = new Map()
  exported = new Set()
  constructor(d, bank, dir) {
    this.d = d
    this.file = join(dir, 'course-v1.json')
    const seed = 'defenseReleases/' + bank.version
    this.seed = seed
    this.data.set(seed, { items: bank.items, name: bank.name, at: 0, archived: false })
    this.data.set('system/defenseContent', { version: bank.version, profile: 'an-binh' })
    if (existsSync(this.file)) {
      const state = JSON.parse(readFileSync(this.file, 'utf8'))
      if (state.schema !== 1) throw Error('Course schema')
      for (const [k, v] of state.documents) {
        if (!durable(k) || k === seed) throw Error('Unexpected document')
        if (k.startsWith('defenseReleases/')) {
          const inspected = d.inspectDefense(v.items, true)
          if (inspected.errors.length || inspected.missing.length) throw Error('Invalid release')
        }
        this.data.set(k, v)
      }
    }
    const active = this.data.get('system/defenseContent').version
    if (!d.isAnBinh(active) || this.data.get('defenseReleases/' + active)?.archived !== false)
      throw Error('No approved release')
  }
  doc(path) {
    return {
      path,
      id: path.split('/').at(-1),
      get: () => this.snapshot(path),
      collection: (name) => this.collection(path + '/' + name),
    }
  }
  snapshot(path) {
    const ref = this.doc(path),
      value = this.data.get(path)
    return {
      id: ref.id,
      ref,
      exists: value !== undefined,
      data: () => clone(value),
      get: (k) => clone(k.split('.').reduce((a, key) => a?.[key], value)),
    }
  }
  collection(path) {
    let field = '__name__',
      desc = false,
      where,
      after,
      limit = Infinity
    const q = {
      doc: (name = id()) => this.doc(path + '/' + name),
      select: () => q,
      where: (key, op, value) => {
        if (op !== '==') throw Error('Filter')
        where = (s) => s.get(key) === value
        return q
      },
      orderBy: (k, direction) => {
        field = k
        desc = direction === 'desc'
        return q
      },
      startAfter: (cursor) => {
        after = typeof cursor === 'string' ? cursor : cursor.id
        return q
      },
      limit: (n) => {
        limit = n
        return q
      },
      get: () => {
        const docs = []
        for (const k of this.data.keys())
          if (k.startsWith(path + '/') && !k.slice(path.length + 1).includes('/')) {
            const s = this.snapshot(k)
            if (!where || where(s)) docs.push(s)
          }
        const sort = (s) => (field === '__name__' ? s.id : s.get(field))
        docs.sort(
          (a, b) =>
            (desc ? -1 : 1) *
            (sort(a) === sort(b) ? a.id.localeCompare(b.id) : sort(a) > sort(b) ? 1 : -1),
        )
        const start = after ? docs.findIndex((s) => s.id === after) + 1 : 0
        const rows = docs.slice(start, start + limit)
        return { size: rows.length, docs: rows }
      },
    }
    return q
  }
  getAll(...refs) {
    return refs.map((r) => r.get())
  }
  runTransaction(work) {
    const next = this.serial.then(async () => {
      const writes = new Map()
      const set = (ref, v, opts) =>
        writes.set(ref.path, clone(opts?.merge ? { ...this.data.get(ref.path), ...v } : v))
      const tx = {
        get: (r) => r.get(),
        getAll: (...refs) => this.getAll(...refs),
        set,
        create: (ref, v) => {
          if (this.data.has(ref.path) || writes.has(ref.path)) throw new this.d.Failure(409)
          set(ref, v)
        },
        update: (ref, v) => set(ref, v, { merge: true }),
        delete: (r) => writes.set(r.path, undefined),
      }
      const output = await work(tx)
      if (this.data.size + writes.size > 60000) throw new this.d.Failure(503)
      if ([...writes.keys()].some(durable)) {
        const content = new Map([...this.data].filter(([k]) => durable(k) && k !== this.seed))
        for (const [k, v] of writes)
          if (durable(k)) {
            if (k === this.seed) throw new this.d.Failure(403)
            content.set(k, v)
          }
        atomic(this.file, { schema: 1, documents: [...content] })
      }
      for (const [k, v] of writes) {
        if (v === undefined) this.data.delete(k)
        else this.data.set(k, v)
        if (/^defenseRooms\/[^/]+$/.test(k)) this.seen.set(v.room.id, Date.now())
      }
      return output
    })
    this.serial = next.catch(() => {})
    return next
  }
  rooms() {
    return [...this.seen.keys()].map((k) => this.data.get('defenseRooms/' + k)).filter(Boolean)
  }
  stats() {
    const rooms = this.rooms()
    return {
      rooms: rooms.length,
      active: rooms.filter(
        (p) => p.room.between || !['FINISHED', 'CANCELLED', 'ARCHIVED'].includes(p.room.state),
      ).length,
      unexported: rooms.filter((p) => p.results && !this.exported.has(p.room.id)).length,
    }
  }
  purge(room) {
    const { id, code } = room
    if (!this.d.forget24(this, id)) return false
    for (const [k, v] of this.data)
      if (
        k === 'defenseRooms/' + id ||
        k.startsWith('defenseRooms/' + id + '/') ||
        k === 'defenseCodes/' + code ||
        (k.startsWith('defenseHistory/') && k.endsWith('/rooms/' + id)) ||
        (k.startsWith('defenseReceipts/') && v.id === id)
      )
        this.data.delete(k)
    this.seen.delete(id)
    this.exported.delete(id)
    return true
  }
  sweep(now) {
    for (const { room: r } of this.rooms()) {
      if (r.state === 'ARCHIVED' || now >= (r.finalizedAt ?? this.seen.get(r.id)) + retention)
        this.purge(r)
    }
    for (const [k, v] of this.data)
      if (
        (k.startsWith('defenseLimits/') && now - v.start > 120000) ||
        (k.startsWith('defenseReceipts/') && !v.id && now - v.at > retention)
      )
        this.data.delete(k)
  }
}
