import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

const expected = 'ffb8d54cccf8e8544ab5d616cded37e2f7604249457448f5be03522502c26e48'
const path = new URL('../.local/mln131/bank.json', import.meta.url)

/** Called after the local bootstrap has verified every emulator endpoint. */
export async function seedAnBinh(db) {
  if (
    !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '') ||
    !process.env.GCLOUD_PROJECT?.startsWith('demo-')
  )
    throw Error('Chỉ nhập ngân hàng vào bộ mô phỏng cục bộ.')
  const bytes = readFileSync(path)
  if (createHash('sha256').update(bytes).digest('hex') !== expected)
    throw Error('Sai mã băm ngân hàng An Bình. Kiểm tra lại nguồn nhập riêng tư.')
  const { version, name, items, digest } = JSON.parse(bytes.toString('utf8'))
  const ref = db.doc('defenseReleases/' + version)
  const head = db.doc('system/defenseContent')
  return db.runTransaction(async (tx) => {
    const original = await tx.get(ref)
    const active = await tx.get(head)
    if (original.exists) {
      if (
        !isDeepStrictEqual(original.get('items'), items) ||
        original.get('digest') !== digest ||
        original.get('archived') !== false ||
        !active.get('version')
      )
        throw Error('Xung đột phiên bản gốc hoặc thiếu phiên bản hiện hành. Đã giữ nguyên dữ liệu.')
      return { created: false, active: active.get('version') }
    }
    const at = Date.now()
    tx.create(ref, { items, name, digest, at, archived: false, assignmentPolicy: 'an-binh:shared-v1' })
    if (!active.exists) tx.create(head, { version, profile: 'an-binh' })
    tx.create(db.doc('audit/seed-' + version), {
      actor: 'local-bootstrap',
      operation: 'defenseContent.seed',
      target: version,
      previous: active.get('version') ?? null,
      expectedRevision: 0,
      outcome: 'created',
      at,
    })
    return { created: true, active: active.get('version') ?? version }
  })
}
