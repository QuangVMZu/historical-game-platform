import { parse } from 'csv-parse/sync'
import { createHash } from 'node:crypto'
import type { Firestore } from 'firebase-admin/firestore'
import {
  anBinhVersion,
  defenseDemoVersion,
  demoTitle,
  isAnBinh,
  type DefenseItem,
} from '../../../packages/contracts/src/defense-content'
import {
  academicFormat,
  containsAcademic,
  csvColumns,
  legacyFormat,
  sharedColumns,
  deskDefenseInput,
  inspectDefense,
  sameItem,
  type DefenseDraft,
  type DeskResult,
  type DraftCheck,
  type StoredDraft,
  type DeskDefenseInput,
  type DraftState,
} from '../../../packages/contracts/src/defense-content-editor'
import { deskTransaction } from './transaction'
import { consume } from './policy'
import { Failure } from './errors'
import {
  defenseHead,
  defenseDemo,
  defenseLibrary,
  listDefenseReleases,
  assertDefensePublished,
} from './defense-content'

const drafts = 'defenseDrafts'
function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}
function requireThat(test: unknown, status: 400 | 403 | 404 | 409 | 429 = 409): asserts test {
  if (!test) throw new Failure(status)
}

export function importDefense(format: 'csv' | 'json', text: string): DraftCheck {
  const invalid = (why: string) => ({ items: [], missing: [], warnings: [], errors: [why] })
  if (Buffer.byteLength(text) > 210000) return invalid('Tệp vượt 210.000 byte')
  try {
    let rows: unknown
    let shared = false
    if (format === 'json') {
      const data = JSON.parse(text.replace(/^\uFEFF/, ''))
      if (Array.isArray(data)) rows = data
      else {
        if (
          !data ||
          ![academicFormat, legacyFormat].includes(data.format) ||
          Object.keys(data).length !== 2
        )
          return invalid('Không nhận diện được phiên bản JSON')
        shared = data.format === academicFormat
        rows = data.items
      }
    } else {
      const [header, ...records] = parse(text, {
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
        max_record_size: 6000,
        to: 95,
      }) as string[][]
      const versioned = [...csvColumns, 'format']
      const legacy = JSON.stringify(header) === JSON.stringify(csvColumns)
      shared = JSON.stringify(header) === JSON.stringify([...versioned, ...sharedColumns])
      if (!shared && !legacy && JSON.stringify(header) !== JSON.stringify(versioned))
        return invalid('Dòng tiêu đề CSV không đúng mẫu')
      const number = (x: string) => (/^[1-9]\d*$/.test(x) ? Number(x) : NaN)
      rows = records.map((record) => {
        if (record.length !== header.length) return null
        const [
          id,
          rev,
          pool,
          campaign,
          wave,
          tier,
          prompt,
          a,
          b,
          c,
          d,
          correct,
          source,
          explanation,
          image,
          alt,
          schema,
          stt,
          typeLabel,
          originalCognitiveLevel,
          topic,
          gameDifficulty,
          sourceRef,
        ] = record.map((s) => s.replace(/^'(?=[\s'=@+-])/, ''))
        if (!legacy && schema !== (shared ? academicFormat : legacyFormat)) return null
        const indices = correct.split(/,\s*/).map((k) => (k.length === 1 ? 'ABCD'.indexOf(k) : -1))
        return {
          id,
          revision: number(rev),
          pool,
          campaign: number(campaign) - 1,
          wave: number(wave) - 1,
          tier: number(tier) - 1,
          prompt,
          options: [a, b, c, d],
          correct: shared || indices.length === 1 ? indices[0] : -1,
          ...(shared
            ? {
                profile: 'an-binh',
                ...(stt ? { stt: number(stt) } : {}),
                typeLabel,
                originalCognitiveLevel,
                topic,
                gameDifficulty,
                sourceRef,
                correctIndices: indices,
              }
            : {}),
          source,
          explanation,
          ...(image ? { image } : {}),
          ...(alt ? { alt } : {}),
        }
      })
    }
    if (!Array.isArray(rows) || !rows.length || rows.length > 93)
      return invalid('Nhập từ 1 đến 93 câu trong một danh sách')
    const checked = inspectDefense(rows, shared)
    return checked.errors.length ? { ...checked, items: [] } : checked
  } catch (e) {
    const line = (e as { lines?: number }).lines
    return invalid('Lỗi cú pháp ' + format.toUpperCase() + (line ? ' tại dòng ' + line : ''))
  }
}

export function permitDefense(role: string, action: DeskDefenseInput['action']) {
  const edit = role === 'editor' || role === 'admin'
  const review = role === 'reviewer' || role === 'admin'
  if (action === 'list' || action === 'read' || action === 'check' || action === 'history')
    return edit || review
  return action === 'save' || action === 'submit' || action === 'delete' ? edit : review
}

const nextState = {
  submit: ['DRAFT', 'IN_REVIEW'],
  approve: ['IN_REVIEW', 'APPROVED'],
  reject: ['IN_REVIEW', 'DRAFT'],
  publish: ['APPROVED', 'PUBLISHED'],
  archive: ['PUBLISHED', 'ARCHIVED'],
  delete: ['DRAFT', 'DELETED'],
} satisfies Record<string, [DraftState, DraftState]>

type Edit = Exclude<Extract<DeskDefenseInput, { revision: number }>, { action: 'history' }>
export function editDefense(
  prev: StoredDraft | undefined,
  input: Edit,
  uid: string,
  id: string,
  now: number,
): StoredDraft {
  const { action, revision } = input
  const editor = action === 'save' || action === 'submit' || action === 'delete'
  if (prev) {
    requireThat(prev.revision === revision)
    requireThat(editor ? prev.author === uid : prev.author !== uid, 403)
  }
  if (action === 'save') {
    requireThat(prev ? prev.status === 'DRAFT' : revision === 0 && !input.id)
    const shared = isAnBinh(id)
    requireThat(!input.profile || shared, 400)
    const { items, errors } = inspectDefense(input.items, shared)
    requireThat(!errors.length && Buffer.byteLength(JSON.stringify(items)) <= 170000, 400)
    for (const i of items) {
      const before = prev?.items.find((row) => row.id === i.id)
      if (before) {
        requireThat(before.pool === i.pool && before.revision === i.revision)
        if (!sameItem(before, i)) i.revision++
      } else i.revision = 1
    }
    return {
      id,
      author: uid,
      name: input.name,
      status: 'DRAFT',
      items,
      revision: revision + 1,
      updated: now,
      reason: '',
    }
  }
  requireThat(prev, 404)
  const [from, status] = nextState[action]
  requireThat(prev.status === from)
  if (action !== 'reject' && action !== 'archive' && action !== 'delete') {
    const check = inspectDefense(prev.items, isAnBinh(id))
    requireThat(!check.errors.length && !check.missing.length)
  }
  return {
    ...prev,
    status,
    ...(action === 'delete' ? { items: [] } : {}),
    updated: now,
    revision: revision + 1,
    reason: 'reason' in input ? input.reason : prev.reason,
    ...(action === 'approve' ? { reviewer: uid } : {}),
  }
}

function summary(d: StoredDraft, uid: string): DefenseDraft {
  const { id, name, status, revision, updated, reason } = d
  return { id, name, status, revision, updated, reason, own: d.author === uid }
}

/** POST /desk. Revalidate staff membership even for a retried successful write. */
export async function defenseContent(
  db: Firestore,
  uid: string,
  body: unknown,
  key: string | undefined,
  now: number,
): Promise<DeskResult> {
  const parsed = deskDefenseInput.safeParse(body)
  requireThat(parsed.success && key && /^[-a-zA-Z0-9]{12,80}$/.test(key), 400)
  const input = parsed.data,
    { action } = input
  const auth = db.doc('roles/' + uid)
  const fingerprint = hash(input)
  const command = hash([uid, '/desk', key])
  const receipt = db.doc('receipts/' + command)
  const limit = db.doc('deskLimits/' + uid)
  return deskTransaction(db, async (tx) => {
    const role = (await tx.get(auth)).get('role')
    requireThat(permitDefense(role, action), 403)
    if (action === 'list') {
      let query = db
        .collection(drafts)
        .select('id', 'name', 'revision', 'status', 'author', 'reason', 'updated')
        .orderBy('__name__')
      if (input.after) query = query.startAfter(input.after)
      const rows = (await tx.get(query.limit(21))).docs.map((d) => summary(d.data() as StoredDraft, uid))
      return {
        drafts: rows.slice(0, 20),
        versions: await listDefenseReleases(db),
        ...(rows.length > 20 ? { next: rows[19].id } : {}),
      }
    }
    if (action === 'history') {
      const record = (
        await tx.get(db.doc(drafts + '/' + input.id + '/history/' + input.revision))
      ).data() as StoredDraft | undefined
      requireThat(record, 404)
      return { draft: summary(record, uid), items: record.items }
    }
    if (action === 'read') {
      if (input.id === anBinhVersion) {
        const seed = await tx.get(db.doc(defenseLibrary + '/' + input.id))
        requireThat(seed.exists, 404)
        return {
          items: seed.get('items') as DefenseItem[],
          draft: {
            id: input.id,
            name: seed.get('name'),
            status: 'PUBLISHED',
            revision: 1,
            updated: seed.get('at'),
            own: false,
            reason: 'Bản gốc chỉ đọc, chưa được giảng viên thẩm định. Tạo bản sao để biên tập.',
          },
        }
      }
      if (input.id === defenseDemoVersion)
        return {
          items: defenseDemo.items,
          draft: {
            id: input.id,
            name: demoTitle,
            status: 'PUBLISHED',
            revision: 1,
            updated: 0,
            reason: 'Bản mẫu đã đối chiếu bằng AI, chưa được giáo viên thẩm định.',
            own: false,
          },
        }
      const record = (await tx.get(db.doc(drafts + '/' + input.id))).data() as StoredDraft | undefined
      requireThat(record, 404)
      return { draft: summary(record, uid), items: record.items }
    }
    if (action === 'check') return importDefense(input.format, input.text)
    const old = await tx.get(receipt)
    if (old.exists) {
      requireThat(old.get('hash') === fingerprint)
      return old.get('result') as DeskResult
    }
    const bucket = consume(now, (await tx.get(limit)).data() as Parameters<typeof consume>[1], 90)
    requireThat(bucket, 429)
    const head = db.doc(defenseHead)
    const current = (await tx.get(head)).get('version') ?? defenseDemoVersion
    let target: string, result: DeskResult
    let removed: string[] = []
    if (action === 'rollback') {
      target = input.version
      requireThat(input.current === current && target !== current)
      requireThat(!isAnBinh(current) || isAnBinh(target))
      await assertDefensePublished(db, tx, target)
      if (target !== defenseDemoVersion)
        requireThat((await tx.get(db.doc(drafts + '/' + target))).get('author') !== uid, 403)
      tx.set(head, { version: target, ...(isAnBinh(target) ? { profile: 'an-binh' } : {}) })
      result = {}
    } else {
      const shared = action === 'save' && (input.profile || containsAcademic(input.items))
      target = input.id ?? (shared ? 'mln131-an-binh-ch5-' : 'defense-') + command.slice(0, 20)
      const ref = db.doc(drafts + '/' + target)
      const prev = (await tx.get(ref)).data() as StoredDraft | undefined
      if (input.id) requireThat(prev, 404)
      const next = editDefense(prev, input, uid, target, now)
      removed = prev?.items.filter((i) => !next.items.some((n) => n.id === i.id)).map((i) => i.id) ?? []
      const release = db.doc(defenseLibrary + '/' + target)
      if (action === 'publish') {
        requireThat(!isAnBinh(current) || isAnBinh(target))
        tx.create(release, {
          items: next.items,
          name: next.name,
          archived: false,
          at: now,
          ...(isAnBinh(target) ? { assignmentPolicy: 'an-binh:shared-v1' } : {}),
        })
        tx.set(head, { version: target, ...(isAnBinh(target) ? { profile: 'an-binh' } : {}) })
      }
      if (action === 'archive') {
        requireThat(current !== target)
        tx.update(release, { archived: true })
      }
      tx.set(ref, next)
      tx.create(ref.collection('history').doc(String(next.revision)), { ...next, actor: uid, action })
      result = { draft: summary(next, uid) }
    }
    tx.set(limit, bucket)
    tx.create(db.doc('audit/' + command), {
      actor: uid,
      operation: 'defenseContent.' + action,
      at: now,
      target,
      previous: current,
      expectedRevision: action === 'rollback' ? input.current : input.revision,
      outcome: result.draft?.status ?? 'restored',
      removed,
    })
    tx.create(receipt, { hash: fingerprint, result, at: now })
    return result
  })
}
