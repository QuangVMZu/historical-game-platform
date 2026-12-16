import { gameNames } from '../../../packages/contracts/src/room'
import type { Firestore, Transaction } from 'firebase-admin/firestore'
import type { Auth } from 'firebase-admin/auth'
import { createHash } from 'node:crypto'
import { type Role } from '../../../packages/contracts/src'
import {
  deskInput,
  initialConfig,
  pageSize,
  type ConsoleData,
  type DeskInput,
  type Draft,
  type FileInfo,
  type Status,
} from '../../../packages/contracts/src/desk'
import { Failure } from './errors'
import { consume } from './policy'
import { normalize } from './questions'
import { catalogRows, parseBatch, readRelease, compile } from './content'
import { localFile, putFile, imageData } from './media'
import { report } from './report'
import type { PrivateRoom } from './projection'
import type { Stored } from './session'
function must(value: unknown, status: 400 | 403 | 404 | 409 | 429 = 409): asserts value {
  if (!value) throw new Failure(status)
}
export function authorize(input: DeskInput, role: Role) {
  const edit = role === 'editor' || role === 'admin',
    review = role === 'reviewer' || role === 'admin',
    host = role === 'host' || role === 'admin'
  switch (input.op) {
    case 'settings':
    case 'users':
    case 'role':
    case 'configure':
    case 'audit':
      return role === 'admin'
    case 'media':
    case 'image':
    case 'inspect':
    case 'library':
    case 'preview':
      return edit || review
    case 'step':
      return ['delete', 'submit'].includes(input.action) ? edit : review
    case 'upload':
    case 'remove':
    case 'save':
      return edit
    case 'rooms':
      return input.scope === 'admin' ? role === 'admin' : input.scope === 'own' ? host : true
    case 'report':
      return host
    case 'catalog':
    case 'mine':
      return true
  }
}
export function transition(
  d: Draft,
  actor: string,
  input: Extract<DeskInput, { op: 'step' }>,
  now: number,
): Draft {
  const { action, revision, reason } = input
  must(revision === d.revision)
  const edges: Record<typeof action, [Status, Status]> = {
    submit: ['DRAFT', 'IN_REVIEW'],
    reject: ['IN_REVIEW', 'DRAFT'],
    approve: ['IN_REVIEW', 'APPROVED'],
    publish: ['APPROVED', 'PUBLISHED'],
    archive: ['PUBLISHED', 'ARCHIVED'],
    delete: ['DRAFT', 'ARCHIVED'],
  }
  const [from, status] = edges[action]
  must(from === d.status)
  must(action === 'submit' || action === 'delete' ? d.author === actor : d.author !== actor, 403)
  if (action === 'reject') must(reason.length >= 3, 400)
  return {
    ...d,
    status,
    revision: revision + 1,
    updated: now,
    reason,
    ...(action === 'approve' ? { reviewer: actor } : {}),
  }
}
function hash(v: unknown) {
  return createHash('sha256').update(JSON.stringify(v)).digest('hex')
}
async function checkFiles(tx: Transaction, db: Firestore, items: Draft['items']) {
  const refs = [
    ...new Set(items.map((r) => String(r.asset)).filter((s) => /^media:[a-zA-Z0-9]{20}$/.test(s))),
  ].map((s) => db.doc('media/' + s.slice(6)))
  if (!refs.length) return []
  const docs = await tx.getAll(...refs)
  return docs.filter((d) => !d.exists).map((d) => d.id)
}
// The emulator may discard a transaction on contended reads (gRPC 3, not ABORTED).
// Only re-enter this specific case, with the same rate bucket and receipt key.
export async function deskTransaction<T>(db: Firestore, work: (tx: Transaction) => Promise<T>) {
  for (let n = 0; ; n++) {
    try {
      return await db.runTransaction(work)
    } catch (e) {
      if (
        n >= 2 ||
        !(e instanceof Error) ||
        !('code' in e) ||
        e.code !== 3 ||
        !e.message.includes('Transaction is invalid or closed')
      )
        throw e
    }
  }
}
export async function desk(
  db: Firestore,
  auth: Auth,
  uid: string,
  role: Role,
  body: unknown,
  key: string | undefined,
  now: number,
): Promise<ConsoleData> {
  const parse = deskInput.safeParse(body)
  must(parse.success, 400)
  const input = parse.data,
    { op } = input
  must(authorize(input, role), 403)
  must(key && /^[-a-zA-Z0-9]{12,80}$/.test(key), 400)
  const fingerprint = hash(input),
    ref = db.doc('receipts/' + hash([uid, '/desk', key]))
  const head = db.doc('system/live'),
    config = db.doc('system/config')
  const write = ['save', 'step', 'upload', 'remove', 'role', 'configure'].includes(op)
  const page = 'page' in input ? input.page : 0
  const out: ConsoleData = { version: 'demo-1', total: 0, page }
  const subset = <T>(rows: T[], filter: (r: T) => boolean = () => true) => {
    const term = 'term' in input ? normalize(input.term) : ''
    const matched = rows.filter(
      (r) => filter(r) && (!term || normalize(JSON.stringify(r)).includes(term)),
    )
    out.total = matched.length
    return matched.slice(page * pageSize, page * pageSize + pageSize)
  }
  const id = hash([uid, key, fingerprint]).slice(0, 20)
  if (write) {
    const old = await ref.get()
    if (old.exists) {
      must(old.get('hash') === fingerprint)
      if (op === 'remove') await localFile(auth, input.id).delete({ ignoreNotFound: true })
      return old.get('result')
    }
  }
  if (write || op === 'report' || op === 'image' || op === 'preview') {
    const limit = db.doc('deskLimits/' + uid)
    await deskTransaction(db, async (tx) => {
      const current = await tx.get(limit)
      const next = consume(now, current.data() as Parameters<typeof consume>[1], 90)
      must(next, 429)
      tx.set(limit, next)
    })
  }
  if (op === 'role') {
    must(uid !== input.uid, 403)
    await auth.getUser(input.uid).catch(() => {
      throw new Failure(404)
    })
  }
  const uploaded = op === 'upload' ? await putFile(auth, id, input) : null
  if (write || op === 'preview') {
    const response = await deskTransaction(db, async (tx) => {
      const old = await tx.get(ref)
      if (old.exists) {
        must(old.get('hash') === fingerprint)
        return old.get('result') as ConsoleData
      }
      const authority = (await tx.get(db.doc('roles/' + uid))).get('role') ?? 'player'
      must(authority === role, 403)
      const version: string = (await tx.get(head)).get('version') ?? 'demo-1'
      const result: ConsoleData = { ...out, version }
      let target = id,
        operation = op as string
      if (op === 'configure') {
        const prior = await tx.get(config)
        must(input.revision === (prior.get('revision') ?? 0))
        result.config = {
          capacity: input.capacity,
          announcement: input.announcement,
          revision: input.revision + 1,
        }
        tx.set(config, result.config)
        target = 'config'
      } else if (op === 'role') {
        const roleRef = db.doc('roles/' + input.uid),
          current = await tx.get(roleRef)
        must(current.get('role') !== 'admin', 403)
        must((current.get('revision') ?? 0) === input.revision)
        tx.set(roleRef, { role: input.role, revision: input.revision + 1 })
        target = input.uid
        operation = 'role ' + input.role
      } else if (op === 'upload' && uploaded) {
        result.media = [uploaded]
        tx.create(db.doc('media/' + id), uploaded)
      } else if (op === 'remove') {
        const file = db.doc('media/' + input.id),
          doc = await tx.get(file)
        must(doc.exists, 404)
        must(!doc.get('bound'))
        tx.delete(file)
        target = input.id
      } else if (op === 'preview' || op === 'save' || op === 'step') {
        target = input.id ?? id
        const draftRef = db.doc('drafts/' + target)
        const prev = (await tx.get(draftRef)).data() as Draft | undefined
        let draft: Draft
        if (op === 'step') {
          must(prev, 404)
          operation = prev.group + ' ' + input.action
          draft = transition(prev, uid, input, now)
          if (input.action === 'publish') {
            must(draft.base === version)
            const bundle = compile(await readRelease(db, tx, version), draft, id, now)
            must(!(await checkFiles(tx, db, draft.items)).length, 400)
            for (const item of draft.items)
              if (String(item.asset).startsWith('media:'))
                tx.update(db.doc('media/' + String(item.asset).slice(6)), { bound: true })
            tx.create(db.doc('releases/' + id), {
              bundle,
              version: id,
              base: version,
              at: now,
              reviewer: uid,
              draft: draft.id,
            })
            tx.set(head, { version: id })
            draft.released = id
            result.version = id
          }
          if (input.action === 'archive') {
            must(draft.released === version)
            tx.set(head, { version: draft.base })
            result.version = draft.base
          }
        } else {
          must(input.base === version)
          if (input.id) {
            must(prev, 404)
            must(prev.author === uid, 403)
            must(
              prev.status === 'DRAFT' && prev.group === input.group && prev.revision === input.revision,
            )
          } else must(input.revision === 0)
          const bundle = await readRelease(db, tx, version)
          const { items, issues } = parseBatch(input.group, input.text, input.format, bundle)
          const invalid = await checkFiles(tx, db, items)
          for (const [i, r] of items.entries())
            if (invalid.includes(String(r.asset).slice(6)))
              issues.push('Dòng ' + (i + 1) + ' · Không có ảnh.')
          if (op === 'preview') return { ...result, issues, items: issues.length ? [] : items }
          must(!issues.length, 400)
          draft = {
            id: target,
            base: version,
            items,
            group: input.group,
            status: 'DRAFT',
            author: uid,
            revision: input.revision + 1,
            updated: now,
            reason: '',
          }
          operation = draft.group + (prev ? ' edit' : ' create')
        }
        tx.create(draftRef.collection('history').doc(String(draft.revision)), draft)
        if (op === 'step' && input.action === 'delete') tx.delete(draftRef)
        else {
          tx.set(draftRef, draft)
          result.draft = draft
        }
      }
      tx.create(db.doc('audit/' + id), { actor: uid, at: now, operation, target })
      tx.create(ref, { hash: fingerprint, result })
      return result
    })
    if (op === 'remove') await localFile(auth, input.id).delete({ ignoreNotFound: true })
    return response
  }
  out.version = (await head.get()).get('version') ?? 'demo-1'
  switch (input.op) {
    case 'catalog': {
      const version = input.version ?? out.version
      const bundle = await readRelease(db, undefined, version)
      out.version = version
      out.catalog = bundle.campaigns.filter(
        (r) => input.chapter === undefined || input.chapter === r.chapter,
      )
      out.config = ((await config.get()).data() as ConsoleData['config']) ?? initialConfig
      break
    }
    case 'library': {
      const bundle = await readRelease(db, undefined, out.version)
      const rows = catalogRows(bundle, input.group)
      const docs = (
        await db.collection('drafts').where('group', '==', input.group).limit(500).get()
      ).docs
        .map((d) => d.data() as Draft)
        .sort((a, b) => b.updated - a.updated)
      out.drafts = subset(docs, (d) => input.filter === 'ALL' || input.filter === d.status)
      out.published = rows.filter(
        (r) => !input.term || normalize(JSON.stringify(r)).includes(normalize(input.term)),
      )
      out.counts = {
        published: rows.length,
        drafts: docs.length,
        pending: docs.filter((d) => d.status === 'IN_REVIEW').length,
      }
      break
    }
    case 'inspect': {
      const ref = db.doc('drafts/' + input.id),
        draft = (await ref.get()).data() as Draft | undefined
      must(draft, 404)
      out.draft = draft
      out.history = (
        await ref.collection('history').orderBy('revision', 'desc').limit(12).get()
      ).docs.map((d) => d.data() as Draft)
      break
    }
    case 'media':
      out.media = subset(
        (await db.collection('media').limit(300).get()).docs.map((d) => d.data() as FileInfo),
      )
      break
    case 'image': {
      const d = await db.doc('media/' + input.id).get()
      must(d.exists, 404)
      out.media = [d.data() as FileInfo]
      out.src = await imageData(auth, input.id)
      break
    }
    case 'settings':
      out.config = ((await config.get()).data() as ConsoleData['config']) ?? initialConfig
      break
    case 'users': {
      const [known, roles] = await Promise.all(
        ['users', 'roles'].map((t) => db.collection(t).limit(500).get()),
      )
      const keys = [...new Set([...roles.docs, ...known.docs].map((r) => r.id))]
      out.users = subset(
        keys.map((id) => {
          const role = roles.docs.find((d) => d.id === id)
          return {
            uid: id,
            name: known.docs.find((d) => d.id === id)?.get('name') ?? 'Hồ sơ cục bộ',
            role: role?.get('role') ?? 'player',
            revision: role?.get('revision') ?? 0,
            self: id === uid,
          }
        }),
      )
      break
    }
    case 'audit':
      out.log = subset(
        (await db.collection('audit').orderBy('at', 'desc').limit(500).get()).docs.map((d) => ({
          operation: String(d.get('operation')),
          actor: String(d.get('actor')),
          at: Number(d.get('at')),
          target: String(d.get('target') ?? 'profile'),
        })),
      )
      break
    case 'rooms': {
      const collection = db.collection('rooms')
      const source =
        input.scope === 'own'
          ? collection.where('owner', '==', uid)
          : input.scope === 'member'
            ? collection.where('members.' + uid, '!=', null)
            : collection
      const list = (await source.limit(500).get()).docs
        .filter((d) => d.get('room'))
        .map((d) => {
          const p = d.data() as PrivateRoom,
            r = p.room
          return {
            id: d.id,
            title: r.settings.title,
            code: r.code,
            game: gameNames[r.settings.game ?? 'class'],
            state: r.state,
            updated: r.updated,
            version: r.version,
            owned: p.owner === uid,
            count: r.roster.filter((x) => !x.watch).length,
          }
        })
        .sort((a, b) => b.updated - a.updated)
      const closed = (state: string) => ['FINISHED', 'CANCELLED', 'ARCHIVED'].includes(state)
      out.rooms = subset(
        list,
        (r) => input.filter === 'all' || closed(r.state) === (input.filter === 'closed'),
      )
      out.counts = {
        rooms: list.length,
        closed: list.filter((r) => closed(r.state)).length,
        participants: list.reduce((n, r) => n + r.count, 0),
      }
      break
    }
    case 'report':
      out.report = await report(db, uid, role, input)
      break
    case 'mine': {
      const list = await db.collection('results').where('uid', '==', uid).limit(500).get()
      out.awards = subset(
        list.docs
          .map((d) => {
            const s = d.data() as Stored
            return {
              id: d.id,
              date: Number(d.get('completedAt')),
              chapter: s.preset.chapter,
              phase: s.state.phase,
              version: s.learning.version,
              room: !!s.roomId,
              badges: s.learning.score!.achievements,
              total: s.learning.score!.total,
            }
          })
          .sort((a, b) => b.date - a.date),
      )
      break
    }
  }
  return out
}
