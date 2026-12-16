import { it, afterAll, expect, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { desk, authorize, transition, deskTransaction } from '../apps/functions/src/desk'
import { PNG } from 'pngjs'
import { hydrate, localFile, decodePicture } from '../apps/functions/src/media'
import { catalogRows, demo, parseBatch, compile, decorate } from '../apps/functions/src/content'
import { cell, csv, workbook, report } from '../apps/functions/src/report'
import { rooms } from '../apps/functions/src/room-service'
import { project, roles, type Role } from '../packages/contracts/src'
import { roomDefaults } from '../packages/contracts/src/room'
import type { ConsoleData, DeskInput, Draft } from '../packages/contracts/src/desk'
import { sessions, emptyLearning } from '../apps/functions/src/session'
import { Failure } from '../apps/functions/src/errors'
import type { Save } from '../packages/game-rules/src/campaign'
import { flow, photo, type Query } from './desk-flow'
Object.assign(process.env, {
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8088',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9000',
  FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
})
const app = initializeApp({ projectId: project }, 'desk-tests')
const db = getFirestore(app, 'desk-qa')
const auth = getAuth(app)
const ids: Record<string, string> = Object.fromEntries(
  ['admin', 'reviewer', 'editor', 'guest', 'host'].map((k) => [k, randomUUID()]),
)
afterAll(async () => {
  await db.terminate()
  await deleteApp(app)
})
const query: Query = async (who, input, expected = 200, key = randomUUID()) => {
  const uid = ids[who]
  const role = (await db.doc('roles/' + uid).get()).get('role') ?? 'player'
  let out: ConsoleData | undefined
  try {
    out = await desk(db, auth, uid, role, input, key, Date.now())
  } catch (e) {
    if (!(e instanceof Failure) || e.status !== expected) throw e
    return { page: 0, total: 0, version: '' }
  }
  expect(expected).toBe(200)
  return out
}
it('executes the CMS lifecycle with independent local identities, explicit permissions and canonical grade reports', async () => {
  for (const [role, uid] of Object.entries(ids)) {
    if (role === 'guest') await auth.createUser({ uid })
    else await db.doc('roles/' + uid).set({ role })
  }
  await flow(query, ids, async (before, version) => {
    let now = Date.now()
    const host = ids.host,
      guest = ids.guest,
      clock = () => now
    const request = (user: string, path: string, input?: object) =>
      rooms(db, user, user === host ? 'host' : 'player', path, input, randomUUID(), clock)
    const result = await request(host, '/rooms', roomDefaults)
    expect(result.room.version).toBe(version)
    expect(result.room.version).not.toBe(before)
    const path = '/rooms/' + result.room.id,
      cmd = path + '/commands'
    await request(guest, '/rooms/join', { watch: false, code: result.room.code })
    const ready = await request(guest, cmd, { type: 'READY', ready: true })
    await query('host', { op: 'report', id: result.room.id, format: 'view' }, 409)
    const start = await request(host, cmd, { type: 'START', revision: ready.room.revision })
    now = start.room.starts
    const pid = (await request(guest, path)).sessionId
    const post = (payload: object) =>
      sessions(
        db,
        guest,
        'POST',
        '/sessions/' + pid + '/events',
        payload,
        randomUUID(),
        clock,
      ) as Promise<Save>
    const snap = await post({ revision: 0, command: { type: 'START_SEGMENT' } })
    expect(snap.learning!.intro!.name).toBe('Đường qua rừng')
    now += 10000
    const q = (await post({ revision: 1, checkpoint: true })).learning!.current!
    await post({ revision: 2, submit: { attemptId: q.attemptId, response: null } })
    const running = await request(host, path)
    await request(host, cmd, { type: 'END', revision: running.room.revision })
    const data = { op: 'report', id: result.room.id, format: 'view' }
    const report = (await query('host', data)).report!
    expect(report.rows).toHaveLength(1)
    expect(report.questions[0].missed).toBe(1)
    expect(report.stopped).toBe(1)
    expect((await query('admin', { ...data, term: 'không khớp' })).report!.rows).toHaveLength(0)
    expect((await query('admin', { ...data, format: 'csv' })).report!.data).toBeTruthy()
    expect((await query('host', { ...data, format: 'xlsx' })).report!.data).toBeTruthy()
    expect((await query('guest', { op: 'mine' })).awards![0].room).toBe(true)
    expect((await query('guest', { op: 'rooms', scope: 'member', filter: 'live' })).rooms).toHaveLength(
      0,
    )
    expect((await query('admin', { op: 'rooms', scope: 'admin' })).counts!.rooms).toBeGreaterThan(0)
  })
}, 30000)
it('keeps an archived private revision playable and retains licensed files used by old games', async () => {
  const { version: base } = await query('guest', { op: 'catalog' })
  const image = (
    await query('editor', {
      op: 'upload',
      name: 'Mẫu thử',
      origin: 'Lớp 06',
      rights: 'CC0',
      mime: 'image/png',
      data: photo(),
    })
  ).media![0]
  const src = catalogRows(demo, 'questions').find((r) => r.type === 'image' && r.pool === 'practice')!
  const row = { ...src, asset: 'media:' + image.id, prompt: String(src.prompt) + ' · Bản thử' }
  const input = {
    op: 'save',
    group: 'questions',
    base,
    format: 'JSON',
    revision: 0,
    text: JSON.stringify([row]),
  }
  expect(
    (
      await query('editor', {
        ...input,
        op: 'preview',
        text: JSON.stringify([{ ...row, asset: 'media:x/y' }]),
      })
    ).issues,
  ).toHaveLength(1)
  const missing = { ...row, asset: 'media:00000000000000000000' }
  expect(
    (await query('editor', { ...input, op: 'preview', text: JSON.stringify([missing]) })).issues,
  ).toHaveLength(1)
  let d = (await query('editor', input)).draft!
  async function step(who: string, action: string) {
    d = (await query(who, { op: 'step', action, id: d.id, revision: d.revision })).draft!
  }
  await step('editor', 'submit')
  await step('reviewer', 'approve')
  await step('reviewer', 'publish')
  const action = (path: string, payload: object) =>
    sessions(db, ids.guest, 'POST', path, payload, randomUUID(), Date.now) as Promise<Save>
  const first = { chapter: 0, mode: 'campaign', pace: 'short', difficulty: 'easy' }
  const pinned = await action('/sessions', first)
  expect(pinned.learning!.version).toBe(d.released)
  const save = await action('/sessions', {
    mode: 'practice',
    study: src.chapter,
    chapter: 0,
    pace: 'short',
    difficulty: 'easy',
  })
  const q = save.learning!.current!
  expect(q.prompt).toBe(row.prompt)
  await step('reviewer', 'archive')
  const progress = db.doc('campaignProgress/' + ids.guest)
  await progress.update({ stars: [1, 0, 0] })
  const continued = await action('/sessions', { ...first, chapter: 1 })
  expect(continued.learning!.version).toBe(d.released)
  const restarted = await action('/sessions', first)
  expect(restarted.learning!.version).toBe(base)
  expect((await progress.get()).get('pinned.easy_short')).toBe(base)
  await query('editor', { op: 'remove', id: image.id }, 409)
  const result = (await hydrate(auth, save)) as Save
  expect(result.learning!.current!.assetRefs[0]).toMatch(/^data:image\/png/)
  const response = q.options
    .filter((o) => src.answers instanceof Array && src.answers.includes(o.label))
    .map((o) => o.id)
  const graded = await action('/sessions/' + save.id + '/events', {
    revision: 0,
    submit: { attemptId: q.attemptId, response },
  })
  expect(graded.learning!.history[0].outcome).toBe('correct')
  expect(graded.learning!.history[0].labels).toBeDefined()
  expect(graded.learning!.version).toBe(d.released)
  expect((await query('guest', { op: 'catalog' })).version).toBe(base)
}, 15000)
it('rejects privilege inflation and unauthorized transitions for each role', () => {
  const d: Draft = {
    author: 'a',
    id: 'b',
    group: 'cards',
    items: [],
    updated: 1,
    revision: 1,
    status: 'IN_REVIEW',
    reason: '',
    base: 'demo-1',
  }
  const cmd = { op: 'step' as const, id: 'b', revision: 1, action: 'approve' as const, reason: '' }
  expect(() => transition(d, 'a', cmd, 42)).toThrow()
  expect(() => transition(d, 'b', { ...cmd, revision: 0 }, 42)).toThrow()
  for (const role of roles) {
    const known: Record<string, Role[]> = {
      users: ['admin'],
      library: ['editor', 'reviewer', 'admin'],
      save: ['admin', 'editor'],
      image: ['editor', 'reviewer', 'admin'],
      upload: ['admin', 'editor'],
      report: ['host', 'admin'],
      role: ['admin'],
      step: ['reviewer', 'admin'],
    }
    for (const [op, permitted] of Object.entries(known))
      expect(authorize({ ...cmd, op } as DeskInput, role)).toBe(permitted.includes(role))
  }
})
it('tests all editable seeds, MIME, catalog allowlists, formula injection, and bundle budgets', () => {
  const records = catalogRows(demo, 'questions')
  for (const q of records)
    expect(parseBatch('questions', JSON.stringify([q]), 'JSON', demo).issues).toEqual([])
  const a = records[0]
  for (const bad of [
    { ...a, answers: ['Không thuộc đáp án'] },
    { ...a, pool: 'practice' },
    { ...a, asset: 'https://example.com' },
    { ...a, prompt: '<b>test</b>' },
    { ...a, id: 'different' },
    { ...a, type: 'map', asset: 'viet-nam-schematic', alt: 'abc' },
  ])
    expect(parseBatch('questions', JSON.stringify([bad]), 'JSON', demo).issues.length).toBeGreaterThan(0)
  for (const text of ['[]', '{}', 'not json', '[1,2]'])
    expect(parseBatch('cards', text, 'JSON', demo).issues.length).toBeGreaterThan(0)
  for (const [group, record] of [
    ['campaigns', { ...demo.campaigns[0], chapter: 1, terrain: 'city' }],
    ['cards', { ...demo.cards[0], effect: demo.cards[1].effect }],
  ] as const)
    expect(parseBatch(group, JSON.stringify([record]), 'JSON', demo).issues.length).toBeGreaterThan(0)
  const wrong = { ...demo.campaigns[0], terrain: 'city' }
  expect(parseBatch('campaigns', JSON.stringify([wrong]), 'JSON', demo).issues.length).toBeGreaterThan(0)
  const draft = { group: 'cards', items: [], author: 'a' } as unknown as Draft
  expect(() => compile({ ...demo, cards: Array(12000).fill(demo.cards[0]) }, draft, 'abc', 0)).toThrow()
  const l = emptyLearning()
  decorate(l, demo, 0)
  expect(l.intro?.name).toBe(demo.campaigns[0].name)
  for (const str of ['\t=1+1', '-1', ' +1', '@a']) expect(cell(str)).toBe("'" + str)
  expect(csv([['a"b', 10]]).toString()).toContain('"a""b","10"')
  expect(
    workbook([['=1+1', '&<', 9]])
      .subarray(0, 2)
      .toString(),
  ).toBe('PK')
  expect(() => decodePicture('')).toThrow()
  for (const [n, v] of [
    [16, 7],
    [20, 7],
    [16, 769],
    [20, 769],
    [28, 0x01000000],
  ]) {
    const b = Buffer.from(photo(), 'base64')
    b.writeUInt32BE(v, n)
    expect(() => decodePicture(b.toString('base64'))).toThrow()
  }
  expect(() => decodePicture(Buffer.alloc(131073).toString('base64'))).toThrow()
  const old = process.env.FIREBASE_STORAGE_EMULATOR_HOST
  try {
    process.env.FIREBASE_STORAGE_EMULATOR_HOST = ''
    expect(() => localFile(auth, 'x')).toThrow()
  } finally {
    process.env.FIREBASE_STORAGE_EMULATOR_HOST = old
  }
})
it('refuses missing command keys and throttles large operations', async () => {
  const uid = randomUUID()
  await expect(desk(db, auth, uid, 'player', { op: 'mine' }, undefined, 0)).rejects.toMatchObject({
    status: 400,
  })
  await db.doc('deskLimits/' + uid).set({ start: 1, count: 90 })
  await expect(
    desk(
      db,
      auth,
      uid,
      'admin',
      { op: 'report', format: 'csv', id: '00000000000000000000' },
      randomUUID(),
      5,
    ),
  ).rejects.toMatchObject({ status: 429 })
})

it('checks current role, retries and local users without role records', async () => {
  const k = randomUUID()
  const input = {
    op: 'save',
    group: 'cards',
    base: 'demo-1',
    revision: 0,
    format: 'JSON',
    text: JSON.stringify(demo.cards),
  }
  const p = randomUUID()
  await db.doc('users/' + p).set({ name: 'Thành viên mới' })
  await db.collection('audit').add({ at: Date.now(), actor: p, operation: 'PATCH' })
  const users = await query('admin', { op: 'users', term: p })
  expect(users.users![0].name).toBe('Thành viên mới')
  expect(users.users![0].role).toBe('player')
  expect((await query('admin', { op: 'audit', term: p })).log![0].target).toBe('profile')
  await expect(desk(db, auth, p, 'editor', input, k, Date.now())).rejects.toMatchObject({ status: 403 })
  const [a, b] = await Promise.all([query('editor', input, 200, k), query('editor', input, 200, k)])
  expect(a.draft!.id).toBe(b.draft!.id)
  await query('editor', { op: 'step', action: 'delete', id: b.draft!.id, revision: b.draft!.revision })
  for (const v of [{}, { learning: {} }, { learning: { current: { assetRefs: [] } } }])
    expect(await hydrate(auth, v)).toBe(v)
}, 30000)

it('applies the classroom limit to configuration, cancels a lobby and returns an empty report', async () => {
  const req = (path: string, params: object) =>
    rooms(db, ids.host, 'host', path, params, randomUUID(), Date.now)
  const { room } = await req('/rooms', roomDefaults)
  const path = '/rooms/' + room.id + '/commands'
  const config = (capacity: number) =>
    req(path, { type: 'CONFIGURE', revision: room.revision, settings: { ...roomDefaults, capacity } })
  const prior = (await query('admin', { op: 'settings' })).config!
  const changed = (await query('admin', { op: 'configure', ...prior, capacity: 6 })).config!
  try {
    await expect(config(7)).rejects.toMatchObject({ status: 400 })
    const next = await config(6)
    expect(next.room.settings.capacity).toBe(6)
    await req(path, { type: 'CANCEL', revision: next.room.revision })
    const input = { op: 'report', id: room.id, format: 'view' }
    expect((await query('host', input)).report?.rows).toEqual([])
    await expect(
      desk(db, auth, randomUUID(), 'host', input, randomUUID(), Date.now()),
    ).rejects.toMatchObject({ status: 404 })
  } finally {
    await query('admin', { op: 'configure', ...prior, revision: changed.revision })
  }
}, 15000)
it('computes wins, losses, question totals and shared rank from isolated report fixtures', async () => {
  const ref = db.collection('rooms').doc()
  const sessions: Record<string, string> = {}
  const roster = []
  for (const [phase, outcome] of [
    ['WON', 'correct'],
    ['LOST', 'wrong'],
  ]) {
    const id = randomUUID(),
      r = db.collection('results').doc()
    sessions[id] = r.id
    roster.push({ id, name: phase, watch: false })
    await r.create({
      pid: id,
      state: { phase },
      learning: {
        history: [{ id: '1', outcome }],
        score: { ticks: 40, correct: 0, missed: 0, total: 50, K: 20, M: 10, completed: false },
      },
    })
  }
  await ref.create({
    owner: ids.host,
    room: { settings: roomDefaults, state: 'FINISHED', roster, version: 'demo-1', code: 'FIX001' },
    sessions,
  })
  const result = (await query('host', { op: 'report', id: ref.id, format: 'view' })).report!
  expect([result.won, result.lost, result.stopped]).toEqual([1, 1, 0])
  expect(result.questions).toEqual([{ id: '1', correct: 1, wrong: 1, missed: 0 }])
  expect(result.rows.map((r) => r.rank)).toEqual([1, 1])
})
it('limits the normalized output even when the original picture passes input size', () => {
  const fault = vi.spyOn(PNG.sync, 'write')
  const input = photo()
  try {
    fault.mockReturnValueOnce(Buffer.alloc(160001))
    expect(() => decodePicture(input)).toThrow()
  } finally {
    fault.mockRestore()
  }
})

it('retries only a closed emulator transaction, bounds retries, and propagates other failures', async () => {
  const err = Object.assign(new Error('3 INVALID_ARGUMENT: Transaction is invalid or closed.'), {
    code: 3,
  })
  const runTransaction = vi.fn().mockRejectedValueOnce(err).mockResolvedValueOnce('receipt')
  const fake = { runTransaction } as unknown as typeof db
  const work = async () => 'receipt'
  expect(await deskTransaction(fake, work)).toBe('receipt')
  expect(runTransaction).toHaveBeenCalledTimes(2)
  runTransaction.mockReset().mockRejectedValue(err)
  await expect(deskTransaction(fake, work)).rejects.toBe(err)
  expect(runTransaction).toHaveBeenCalledTimes(3)
  for (const cause of [
    null,
    Error('other'),
    Object.assign(Error('denied'), { code: 7 }),
    Object.assign(Error('invalid path'), { code: 3 }),
  ]) {
    runTransaction.mockReset().mockRejectedValue(cause)
    await expect(deskTransaction(fake, work)).rejects.toBe(cause)
    expect(runTransaction).toHaveBeenCalledTimes(1)
  }
})

it('reports verified team winners and losses with original ranks, repeated question denominators and protected CSV names', async () => {
  const source = db.collection('rooms').doc(),
    owner = randomUUID()
  const members = [
    { id: 'north', team: 'A', name: '=Thử' },
    { id: 'south', team: 'B', name: 'Học viên' },
  ]
  const sessions: Record<string, string> = {}
  for (const [i, member] of members.entries()) {
    const ref = db.collection('results').doc()
    sessions[member.id] = ref.id
    await ref.create({
      pid: member.id,
      state: { phase: i ? 'LOST' : 'WON', round: i ? 4 : 6 },
      learning: {
        score: {
          total: i ? 4100 : 8700,
          completed: i === 0,
          K: 50,
          M: i ? 40 : 100,
          correct: 1,
          missed: 0,
          ticks: 520,
        },
        history: [{ id: 'first', outcome: i ? 'wrong' : 'correct' }],
      },
    })
  }
  await source.create({
    owner,
    sessions,
    room: {
      code: 'TEAM09',
      state: 'ARCHIVED',
      version: 'demo-1',
      settings: { ...roomDefaults, game: 'team' },
      roster: members,
    },
  })
  const input = { id: source.id, op: 'report' as const, format: 'csv' as const, term: '' }
  const all = await report(db, owner, 'host', input)
  expect([all.players, all.won, all.lost, all.stopped]).toEqual([2, 1, 1, 0])
  expect(all.rows.map((row) => [row.rank, row.outcome])).toEqual([
    [1, 'Đạt'],
    [2, 'Chưa đạt'],
  ])
  expect(all.questions).toEqual([{ id: 'first', correct: 1, wrong: 1, missed: 0 }])
  const text = Buffer.from(all.data!, 'base64').toString()
  expect(text).toContain("'=Thử · Đội Sen")
  expect(text).toContain('"Đội Trúc","4100","10000"')
  const selected = await report(db, owner, 'host', { ...input, term: 'viên' })
  expect(selected.rows).toHaveLength(1)
  expect(selected.rows[0].rank).toBe(2)
  await expect(report(db, 'another', 'host', input)).rejects.toBeInstanceOf(Failure)
})

it('orders distinct drafts, owned rooms and personal awards on an initially empty database', async () => {
  const uid = randomUUID()
  const sample = getFirestore(app, 'sort-qa')
  try {
    const batch = sample.batch()
    const term = uid.slice(0, 8)
    for (const at of [103, 101, 102]) {
      const id = term + at
      batch.create(sample.doc('drafts/' + id), {
        id,
        updated: at,
        group: 'cards',
        status: 'DRAFT',
        author: uid,
      })
      batch.create(sample.doc('rooms/' + id), {
        owner: uid,
        room: {
          updated: at,
          code: id,
          state: 'ARCHIVED',
          settings: roomDefaults,
          roster: [],
          version: 'demo-1',
        },
      })
      batch.create(sample.doc('results/' + id), {
        uid,
        completedAt: at,
        preset: { chapter: 0 },
        state: { phase: 'WON' },
        learning: { version: 'demo-1', score: { achievements: [], total: at } },
      })
    }
    await batch.commit()
    const read = (role: Role, input: object) =>
      desk(sample, auth, uid, role, input, randomUUID(), Date.now())
    const library = await read('editor', { op: 'library', group: 'cards', term, filter: 'DRAFT' })
    const history = await read('host', { op: 'rooms', scope: 'own', filter: 'closed' })
    const mine = await read('player', { op: 'mine' })
    const order = [103, 102, 101]
    expect(library.drafts!.map((row) => row.updated)).toEqual(order)
    expect(history.rooms!.map((row) => row.updated)).toEqual(order)
    expect(mine.awards!.map((row) => row.date)).toEqual(order)
    expect(history.rooms!.every((row) => row.owned)).toBe(true)
    expect((await read('host', { op: 'rooms', scope: 'own', filter: 'live' })).rooms).toEqual([])
  } finally {
    await sample.terminate()
  }
})
