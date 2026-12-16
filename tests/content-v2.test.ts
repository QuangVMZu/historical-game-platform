import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { anBinhVersion, isAnBinh, type DefenseRelease } from '../packages/contracts/src/defense-content'
import type { Firestore, Transaction } from 'firebase-admin/firestore'
import {
  assertDefensePublished,
  defenseDemo,
  defenseContent,
  defenseHead,
  defenseLibrary,
  gradeDefense,
  issueDefense,
  listDefenseReleases,
  readDefenseRelease,
} from '../apps/functions/src/defense-content'
import { importDefense, permitDefense } from '../apps/functions/src/defense-content-desk'
import {
  defenseCsv,
  defenseJson,
  sameItem,
  inspectDefense,
  deskDefenseInput,
} from '../packages/contracts/src/defense-content-editor'

const { items, version } = defenseDemo
const [first] = items

it('93 immutable server questions, disjoint cells, private keys, stable option permutation and exact commitment', () => {
  const check = inspectDefense(items)
  expect(check.errors).toEqual([])
  expect(check.missing).toEqual([])
  expect(items.length).toBe(93)
  expect(Buffer.byteLength(JSON.stringify(items))).toBeLessThan(170000)
  const publicIds = new Set<string>()
  for (const i of items) {
    const issue = (attempt: string) =>
      issueDefense(defenseDemo, i.pool, i.campaign, i.wave, i.tier, attempt)
    const q = issue('a')
    expect(issue('a')).toEqual(q)
    expect(issue('b').id).not.toBe(q.id)
    expect(Object.keys(q).sort()).toEqual(['id', 'options', 'prompt', 'tier'])
    expect(q.prompt).toBe(i.prompt)
    publicIds.add(q.id)
    for (const choice of q.options) {
      publicIds.add(choice.id)
      expect(gradeDefense(defenseDemo, q, choice.id)).toEqual({
        correct: choice.text === i.options[i.correct],
        answer: i.options[i.correct],
        source: i.source,
        explanation: i.explanation,
      })
    }
    expect(gradeDefense(defenseDemo, q, null).correct).toBe(false)
    expect(() => gradeDefense(defenseDemo, q, issue('b').options[0].id)).toThrow()
  }
  expect(publicIds.size).toBe(93 * 5)
  const test = [{ ...first, alt: 'Khu rừng chuyển mùa', image: '/rung.png' }]
  const release = { items: test, version }
  const q = issueDefense(release, 'solo', 0, 0, 0, 'a')
  expect(q.image).toBe(test[0].image)
  expect(() => issueDefense(release, 'solo', 0, 0, 0, '')).toThrow()
  expect(() => issueDefense(release, 'room', 0, 0, 0, 'a')).toThrow()
  expect(() => issueDefense({ items: [first, first], version }, 'solo', 0, 0, 0, 'a')).toThrow()
  expect(() => gradeDefense({ items: [], version }, q, null)).toThrow()
})

it('CSV and JSON preserve Vietnamese, quotes, punctuation, line breaks, images and formula-like text', () => {
  const data = items.map((i, n) => ({
    ...i,
    explanation: ['=', '+', '-', '@', "'"][n % 5] + 'Dẫn chứng, "ghi chép"\ncủa người Việt.',
    ...(n ? {} : { image: '/rung.png', alt: 'Rừng Trường Sơn' }),
  }))
  const csv = defenseCsv(data)
  expect(csv).toContain('"\'=Dẫn chứng, ""ghi chép""')
  for (const format of ['csv', 'json'] as const) {
    const out = importDefense(format, format === 'csv' ? csv : '\uFEFF' + JSON.stringify(data))
    expect(out.errors).toEqual([])
    expect(out.items).toEqual(data)
  }
  expect(importDefense('csv', csv.replace('"solo","1","1"', '"solo","-1","1"')).items).toEqual([])
  expect(importDefense('csv', csv.replace(/"[ABCD]","Bảo/, '"AA","Bảo')).errors.length).toBeGreaterThan(
    0,
  )
  expect(importDefense('csv', csv + '\n"unfinished').errors.length).toBeGreaterThan(0)
  expect(importDefense('csv', csv.split('\r\n')[0] + '\r\n"bad"').errors.length).toBeGreaterThan(0)
  expect(importDefense('csv', 'bad').errors.length).toBeGreaterThan(0)
  for (const text of ['{', '[]', 'null', 'x'.repeat(210001), JSON.stringify([...items, first])])
    expect(importDefense('json', text).errors.length).toBeGreaterThan(0)
})

it('rejects malformed items and duplicated coordinates, warns on related language', () => {
  const patches = [
    { id: '' },
    { options: ['A', 'B', 'C', 'c '] },
    { options: ['x', 'x'] },
    { correct: 4 },
    { correct: -1 },
    { correct: [0, 1] },
    { prompt: 'khong co dau' },
    { prompt: '\u202E' + first.prompt },
    { prompt: 'Đ'.repeat(501) },
    { source: 'invalid' },
    { source: 'Bài viết https://[x' },
    { source: 'https://example.com/' },
    { source: 'https://name@host.edu/path' },
    { source: 'https://user:' + 'a@host.edu/path' },
    { source: 'https://localhost/path' },
    { source: 'https://example.com/should not work' },
    { explanation: '' },
    { pool: 'tutorial', campaign: 1 },
    { pool: 'tutorial', wave: 2 },
    { image: '/rung.png' },
    { alt: 'Một ngôi nhà' },
    { image: 'https://host/pic', alt: 'Một ngôi nhà' },
    { type: 'essay' },
    { points: 400 },
  ]
  for (const patch of patches)
    expect(inspectDefense([{ ...first, ...patch }]).errors.length).toBeGreaterThan(0)
  expect(inspectDefense([{ ...first, prompt: first.prompt.normalize('NFD') }]).items[0].prompt).toBe(
    first.prompt,
  )
  const duplicates = inspectDefense([
    first,
    { ...first, prompt: ' ' + first.prompt.toUpperCase() + '!? ' },
  ])
  expect(duplicates.errors.length).toBe(3)
  expect(duplicates.warnings.length).toBe(1)
  expect(inspectDefense([first, { ...items[1], prompt: first.prompt + ' nữa' }]).warnings.length).toBe(1)
  expect(inspectDefense(items.slice(1)).missing).toEqual(['Chơi đơn · Chiến dịch 1 · Đợt 1 · Dễ'])
  expect(
    deskDefenseInput.safeParse({ op: 'defenseContent', action: 'read', id: '../data' }).success,
  ).toBe(false)
})

// Unit double exercises conditional writes, with separate emulator tests for real transactions.
function storage() {
  const docs = new Map<string, Record<string, unknown>>()
  const ref = (path: string) => ({
    path,
    get: () => get(path),
    collection: (name: string) => query(path + '/' + name),
  })
  function get(path: string) {
    const data = docs.get(path)
    return {
      exists: !!data,
      data: () => data,
      get: (key: string) => data?.[key],
      id: path.split('/').at(-1),
    }
  }
  function query(path: string) {
    let after = '',
      max = Infinity,
      match = ''
    const self = {
      doc: (id: string) => ref(path + '/' + id),
      orderBy: () => self,
      startAfter: (s: string) => {
        after = s
        return self
      },
      limit: (n: number) => {
        max = n
        return self
      },
      where: () => {
        match = 'archived'
        return self
      },
      select: () => self,
      get: () => ({
        docs: [...docs.keys()]
          .filter(
            (k) =>
              k.startsWith(path + '/') &&
              k.split('/').length === 2 &&
              k.split('/')[1] > after &&
              (!match || docs.get(k)![match] === false),
          )
          .sort()
          .slice(0, max)
          .map(get),
      }),
    }
    return self
  }
  type Ref = { path: string }
  const set = (d: Ref, v: Record<string, unknown>) => docs.set(d.path, v)
  const tx = {
    get: (d: { get: () => unknown }) => d.get(),
    set,
    create: set,
    update: (d: Ref, v: Record<string, unknown>) => set(d, { ...docs.get(d.path), ...v }),
  } as unknown as Transaction
  const db = {
    doc: ref,
    collection: query,
    runTransaction: (f: (t: Transaction) => unknown) => f(tx),
  } as unknown as Firestore
  for (const role of ['editor', 'reviewer', 'admin', 'host', 'player', 'spectator'])
    docs.set('roles/' + role, { role })
  let serial = 0
  const run = (user: string, action: string, data: object = {}, key = 'unit-request-' + ++serial) =>
    defenseContent(db, user, { op: 'defenseContent', action, ...data }, key, 100)
  return { db, tx, run, docs }
}

it('role matrix, no self-review, stale revisions, rollback, archival, retained pins, receipts and history', async () => {
  const { db, tx, run, docs } = storage()
  const before = await readDefenseRelease(db, tx)
  expect(before).toEqual(defenseDemo)
  await assertDefensePublished(db, tx, version)
  const input = { items, name: 'Biên tập thử', revision: 0 }
  expect((await run('editor', 'list')).versions?.length).toBe(1)
  expect(
    (await run('reviewer', 'check', { format: 'json', text: JSON.stringify(items) })).items,
  ).toEqual(items)
  expect((await run('reviewer', 'read', { id: version })).items).toEqual(items)
  await expect(run('player', 'list')).rejects.toMatchObject({ status: 403 })
  await expect(run('host', 'check', { format: 'json', text: '[]' })).rejects.toMatchObject({
    status: 403,
  })
  await expect(run('reviewer', 'save', input)).rejects.toMatchObject({ status: 403 })
  await expect(run('editor', 'save', input, '')).rejects.toMatchObject({ status: 400 })
  await expect(run('editor', 'save', { ...input, revision: 1 })).rejects.toMatchObject({ status: 409 })
  await expect(run('editor', 'save', { ...input, items: [first, first] })).rejects.toMatchObject({
    status: 400,
  })
  const unfinished = { ...input, items: items.slice(1) }
  const key = 'same-idempotent-key'
  const a = (await run('admin', 'save', unfinished, key)).draft!
  const id = a.id
  expect((await run('admin', 'save', unfinished, key)).draft).toEqual(a)
  await expect(run('admin', 'save', input, key)).rejects.toMatchObject({ status: 409 })
  docs.set('roles/admin', { role: 'player' })
  await expect(run('admin', 'save', unfinished, key)).rejects.toMatchObject({ status: 403 })
  docs.set('roles/admin', { role: 'admin' })
  const state = (revision: number) => ({ id, revision })
  const reason = 'Đã soát nguồn'
  await expect(run('admin', 'submit', state(1))).rejects.toMatchObject({ status: 409 })
  await expect(run('editor', 'save', { ...input, ...state(1) })).rejects.toMatchObject({ status: 403 })
  await expect(
    run('admin', 'save', { ...input, ...state(1), items: [{ ...items[1], revision: 2 }] }),
  ).rejects.toMatchObject({ status: 409 })
  await expect(
    run('admin', 'save', { ...input, ...state(1), items: [{ ...items[1], pool: 'room' }] }),
  ).rejects.toMatchObject({ status: 409 })
  const modified = [first, { ...items[1], explanation: 'Đây là lời giải đã sửa.' }, ...items.slice(2)]
  expect((await run('admin', 'save', { ...input, ...state(1), items: modified })).draft?.revision).toBe(
    2,
  )
  expect((await run('editor', 'read', { id })).items![1].revision).toBe(2)
  expect((await run('admin', 'submit', state(2))).draft?.status).toBe('IN_REVIEW')
  await expect(run('admin', 'save', { ...input, ...state(3) })).rejects.toMatchObject({ status: 409 })
  await expect(run('admin', 'approve', { ...state(3), reason })).rejects.toMatchObject({ status: 403 })
  await expect(run('editor', 'approve', { ...state(3), reason })).rejects.toMatchObject({ status: 403 })
  expect((await run('reviewer', 'reject', { ...state(3), reason })).draft?.status).toBe('DRAFT')
  await expect(run('admin', 'submit', state(3))).rejects.toMatchObject({ status: 409 })
  await expect(run('reviewer', 'publish', state(4))).rejects.toMatchObject({ status: 409 })
  await run('admin', 'submit', state(4))
  await run('reviewer', 'approve', { ...state(5), reason })
  await run('reviewer', 'publish', state(6))
  expect((await readDefenseRelease(db)).version).toBe(id)
  expect((await listDefenseReleases(db)).find((v) => v.version === id)?.active).toBe(true)
  await assertDefensePublished(db, tx, id)
  await expect(run('reviewer', 'archive', state(7))).rejects.toMatchObject({ status: 409 })
  await expect(run('reviewer', 'rollback', { version, current: version })).rejects.toMatchObject({
    status: 409,
  })
  await run('reviewer', 'rollback', { version, current: id })
  await expect(run('admin', 'rollback', { version: id, current: version })).rejects.toMatchObject({
    status: 403,
  })
  await run('reviewer', 'rollback', { version: id, current: version })
  await run('reviewer', 'rollback', { version, current: id })
  await run('reviewer', 'archive', state(7))
  expect((await readDefenseRelease(db, tx, id)).items[1].explanation).toBe(modified[1].explanation)
  expect(await listDefenseReleases(db)).toHaveLength(1)
  await expect(assertDefensePublished(db, tx, id)).rejects.toMatchObject({ status: 409 })
  await expect(assertDefensePublished(db, tx, 'bad')).rejects.toMatchObject({ status: 400 })
  await expect(readDefenseRelease(db, tx, 'bad')).rejects.toMatchObject({ status: 400 })
  expect(docs.get(defenseHead)?.version).toBe(version)
  expect(docs.get(defenseLibrary + '/' + id)?.archived).toBe(true)
  expect([...docs.keys()].filter((k) => k.includes('/history/')).length).toBe(8)
})

it('bounded queue, unknown version and rate limit', async () => {
  const { run, db, docs } = storage()
  const id = 'defense-' + 'a'.repeat(20)
  await expect(readDefenseRelease(db, undefined, id)).rejects.toMatchObject({ status: 404 })
  await expect(run('editor', 'read', { id })).rejects.toMatchObject({ status: 404 })
  await expect(run('reviewer', 'publish', { id, revision: 1 })).rejects.toMatchObject({ status: 404 })
  for (let i = 0; i < 21; i++)
    await run('editor', 'save', { items: [], name: 'Bản nháp ' + i, revision: 0 })
  const list = await run('reviewer', 'list')
  expect(list.drafts).toHaveLength(20)
  expect((await run('reviewer', 'list', { after: list.next })).drafts).toHaveLength(1)
  docs.set('deskLimits/editor', { count: 90, start: 0 })
  await expect(
    run('editor', 'save', { items: [], name: 'Thử giới hạn', revision: 0 }),
  ).rejects.toMatchObject({ status: 429 })
  expect(permitDefense('reviewer', 'read')).toBe(true)
  expect(permitDefense('admin', 'rollback')).toBe(true)
})

const bank = JSON.parse(readFileSync('.local/mln131/bank.json', 'utf8')) as DefenseRelease

it('E01 · all source fields round-trip through both versioned formats, including letter sets and 1-based slots', () => {
  const validation = inspectDefense(bank.items)
  expect(validation.errors).toEqual([])
  expect(validation.missing).toEqual([])
  expect(isDeepStrictEqual(validation.items, bank.items)).toBe(true)
  expect(validation.items).toHaveLength(45)
  expect(validation.items.filter((i) => i.correctIndices!.length > 1)).toHaveLength(7)
  const [sample] = bank.items
  const { stt: omitted, ...edited } = sample
  expect(omitted).toBe(1)
  for (const rows of [
    bank.items,
    [{ ...edited, id: 'editor-copy', topic: '=' + sample.topic + ',\n' + sample.topic }],
    items,
  ]) {
    for (const format of ['csv', 'json'] as const) {
      const check = importDefense(format, format === 'csv' ? defenseCsv(rows) : defenseJson(rows))
      expect(check.errors).toEqual([])
      expect(isDeepStrictEqual(check.items, rows)).toBe(true)
    }
  }
  const csv = defenseCsv(bank.items)
  expect(importDefense('csv', csv.replace('an-binh-1', 'invalid')).items).toHaveLength(0)
  expect(importDefense('json', JSON.stringify(bank.items)).items).toHaveLength(0)
  const old = defenseCsv(items).replace(',"format"', '').replaceAll(',"defense-2.0"', '')
  expect(importDefense('csv', old).items).toHaveLength(93)
  for (const incorrect of [
    { source: '' },
    { sourceRef: 'not-listed' },
    { correctIndices: [1, 1] },
    { typeLabel: 'Chọn nhiều' },
    { typeLabel: 'Chọn nhiều', correctIndices: [sample.correct, sample.correct] },
    { gameDifficulty: 'Dễ' === sample.gameDifficulty ? 'Khó' : 'Dễ' },
    { stt: 2 },
    { correctIndices: [] },
    { profile: undefined },
  ]) {
    expect(inspectDefense([{ ...sample, ...incorrect }], true).errors.length).toBeGreaterThan(0)
  }
  for (const k of [
    'typeLabel',
    'originalCognitiveLevel',
    'gameDifficulty',
    'correctIndices',
    'stt',
    'sourceRef',
    'topic',
  ] as const) {
    expect(sameItem(sample, { ...sample, [k]: undefined })).toBe(false)
  }
})

function permutations(values: string[]): string[][] {
  if (values.length < 2) return [values]
  return values.flatMap((v, n) =>
    permutations(values.filter((_, j) => n !== j)).map((rest) => [v, ...rest]),
  )
}

it('E02 · 720 choice subsets + all 64 key permutations + opaque scopes, invalid cardinality, timeout and stale answers', () => {
  let valid = 0,
    rejected = 0,
    permutationsChecked = 0
  const publicIds = new Set<string>()
  for (const item of bank.items) {
    const issued = (pool: 'solo' | 'room' | 'tutorial', id = 'one') =>
      issueDefense(bank, pool, item.campaign, item.wave, item.tier, id)
    const q = issued('solo')
    for (const prompt of [
      q,
      issued('room'),
      issued('solo', 'two'),
      ...(!item.campaign && !item.wave ? [issued('tutorial')] : []),
    ]) {
      expect(Object.keys(prompt).sort()).toEqual(['id', 'options', 'prompt', 'required', 'tier'])
      expect(prompt.prompt === item.prompt).toBe(true)
      expect(prompt.options.every((o, n) => o.text === item.options[n])).toBe(true)
      for (const id of [prompt.id, ...prompt.options.map((o) => o.id)]) {
        expect(publicIds.has(id)).toBe(false)
        publicIds.add(id)
      }
    }
    const indices = item.correctIndices!
    const expected = indices.map((n) => q.options[n].id)
    expect(q.required).toBe(indices.length)
    const response = (ids: string[]) => (indices.length === 1 && ids.length === 1 ? ids[0] : ids)
    let solutions = 0
    for (let mask = 0; mask < 16; mask++) {
      const ids = q.options.filter((_, n) => mask & (1 << n)).map((o) => o.id)
      const grade = () => gradeDefense(bank, q, response(ids))
      if (ids.length !== indices.length) {
        expect(grade).toThrow()
        rejected++
      } else {
        const actual = grade()
        expect(actual.correct).toBe(ids.every((id) => expected.includes(id)))
        if (actual.correct) solutions++
        valid++
      }
    }
    expect(solutions).toBe(1)
    for (const permutation of permutations(expected)) {
      expect(gradeDefense(bank, q, response(permutation)).correct).toBe(true)
      permutationsChecked++
    }
    const foreign = issued('room').options[0].id
    for (const invalid of [
      response([foreign, ...expected.slice(1)]),
      [...expected, expected[0]],
      indices.length === 1 ? expected : expected[0],
      Array(indices.length).fill(expected[0]),
    ])
      expect(() => gradeDefense(bank, q, invalid)).toThrow()
    expect(gradeDefense(bank, q, null).correct).toBe(false)
    expect(() => gradeDefense(bank, { ...q, required: 0 }, null)).toThrow()
  }
  expect({ valid, rejected, permutationsChecked }).toEqual({
    valid: 188,
    rejected: 532,
    permutationsChecked: 64,
  })
  expect(() => issueDefense(bank, 'tutorial', 1, 1, 0, 'x')).toThrow()
  for (const bad of [{ profile: undefined }, { correctIndices: undefined }]) {
    const item = { ...bank.items[0], ...bad }
    const broken = { ...bank, items: [item] }
    expect(() => issueDefense(broken, 'room', item.campaign, item.wave, item.tier, 'x')).toThrow()
  }
})

it('E04 · private seed, authenticated history, audited deletion, staged edits, publish, explicit pinning and rollback', async () => {
  const { docs, run, db, tx } = storage()
  const seed = { id: anBinhVersion }
  await expect(run('editor', 'read', seed)).rejects.toMatchObject({ status: 404 })
  docs.set(defenseLibrary + '/' + anBinhVersion, {
    items: bank.items,
    name: 'An Bình',
    at: 0,
    archived: false,
  })
  await expect(readDefenseRelease(db)).rejects.toMatchObject({ status: 409 })
  docs.set(defenseHead, { version, profile: 'an-binh' })
  await expect(listDefenseReleases(db)).rejects.toMatchObject({ status: 409 })
  docs.set(defenseHead, { version: anBinhVersion, profile: 'an-binh' })
  const original = await run('editor', 'read', seed)
  expect(original.draft?.own).toBe(false)
  expect(isDeepStrictEqual(original.items, bank.items)).toBe(true)
  const request = { name: 'Bản kiểm tra', revision: 0, profile: 'an-binh', items: bank.items }
  const id = (await run('editor', 'save', request)).draft!.id
  const named = (revision: number) => ({ id, revision })
  expect(isAnBinh(id)).toBe(true)
  await expect(run('editor', 'history', named(2))).rejects.toMatchObject({ status: 404 })
  await expect(run('host', 'history', named(1))).rejects.toMatchObject({ status: 403 })
  await expect(run('reviewer', 'delete', named(1))).rejects.toMatchObject({ status: 403 })
  await expect(run('admin', 'delete', named(1))).rejects.toMatchObject({ status: 403 })
  await run('editor', 'save', { ...request, ...named(1), items: bank.items.slice(1) })
  await expect(run('editor', 'submit', named(2))).rejects.toMatchObject({ status: 409 })
  expect((await run('editor', 'history', named(1))).items?.length).toBe(45)
  expect(
    [...docs.values()].some(
      (d) => Array.isArray(d.removed) && d.removed.length === 1 && d.expectedRevision === 1,
    ),
  ).toBe(true)
  await run('editor', 'delete', named(2))
  expect((await run('editor', 'read', { id })).draft?.status).toBe('DELETED')
  expect((await run('editor', 'read', { id })).items).toHaveLength(0)
  await expect(run('editor', 'save', { ...request, ...named(3) })).rejects.toMatchObject({ status: 409 })
  const updated = (await run('admin', 'save', { ...request, profile: undefined })).draft!.id
  const next = (revision: number) => ({ id: updated, revision })
  await run('admin', 'submit', next(1))
  await run('reviewer', 'approve', { ...next(2), reason: 'Đối chiếu thử' })
  await run('reviewer', 'publish', next(3))
  expect((await readDefenseRelease(db, tx)).version).toBe(updated)
  await expect(run('reviewer', 'rollback', { current: updated, version })).rejects.toMatchObject({
    status: 409,
  })
  await run('reviewer', 'rollback', { current: updated, version: anBinhVersion })
  await run('reviewer', 'archive', next(4))
  expect((await readDefenseRelease(db, tx)).version).toBe(anBinhVersion)
  expect((await readDefenseRelease(db, tx, updated)).version).toBe(updated)
})
