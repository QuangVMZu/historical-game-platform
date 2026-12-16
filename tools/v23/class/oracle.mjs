// Independent oracle. Do not import the game, grading implementation, or server.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const digest = (data) => sha(JSON.stringify(data))
const counts = ['correct', 'wrong', 'skipped', 'expired', 'unanswered', 'unissued']
const totals = ['knowledge', 'defense', 'hp', 'prevented', 'leaked', ...counts]
const equalFields = (record, target, fields) => {
  for (const k of fields) assert.equal(record[k], target[k], k)
}
export const read = (path) => JSON.parse(fs.readFileSync(path, 'utf8'))
export const release = 'mln131-an-binh-ch5-r1'
export const payload = '4fb11eddecceb82e9e80a2db6888d90acf8dcc13661b9cc1dd014478872e3f56'
export function bank() {
  const bytes = fs.readFileSync('.local/mln131/bank.json')
  // Hash of the exact V2.2 conversion, whose digest field identifies the source JSONL.
  assert.equal(sha(bytes), 'ffb8d54cccf8e8544ab5d616cded37e2f7604249457448f5be03522502c26e48')
  const { version, digest, items } = JSON.parse(bytes)
  assert.equal(version, release)
  assert.equal(digest, payload)
  assert.equal(new Set(items.map((i) => i.prompt)).size, 45)
  assert.equal(items.length, 45)
  assert.deepEqual(
    [1, 2, 3].map((k) => items.filter((i) => i.correctIndices.length === k).length),
    [38, 4, 3],
  )
  for (let n = 0; n < 45; n++)
    assert.equal(items.filter((i) => i.campaign * 15 + i.wave * 3 + i.tier === n).length, 1)
  return items
}

const bonus = (hp) => Math.floor((1000 * hp + 150) / 300)
const defense = (stopped, total) => {
  assert.ok(
    Number.isInteger(total) &&
      Number.isInteger(stopped) &&
      total > 0 &&
      stopped >= 0 &&
      stopped <= total,
  )
  return Math.floor((400 * stopped + total) / (2 * total))
}
function score(children, linked) {
  const sum = (field) => children.reduce((n, c) => n + c[field], 0)
  const fields = Object.fromEntries(totals.map((k) => [k, sum(k)]))
  fields.unissued += ((linked ? 3 : 1) - children.length) * 15
  const wins = children.filter((c) => c.status === 'WON')
  const hp = wins.reduce((n, c) => n + c.hp, 0)
  const base = fields.knowledge + fields.defense
  const subtotal = linked ? base + bonus(hp) : 3 * base
  const won = wins.length === (linked ? 3 : 1)
  const status = won ? 'WON' : children.some((c) => c.status === 'LOST') ? 'LOST' : 'ABANDONED'
  const score = won ? subtotal + (linked ? 0 : 10 * hp) : null
  return { status, subtotal, score, ...fields, children }
}
function rank(rows) {
  const compare = (a, b) =>
    (b.score ?? -1) - (a.score ?? -1) ||
    b.knowledge - a.knowledge ||
    b.defense - a.defense ||
    b.hp - a.hp
  rows.sort((a, b) => compare(a, b) || a.id.localeCompare(b.id))
  let rank
  rows.forEach((entry, i) => {
    if (!i || compare(entry, rows[i - 1])) rank = i + 1
    entry.rank = entry.score === null ? null : rank
  })
  return rows
}

export function arithmetic() {
  const chapter = (hp, knowledge = 2000, defense = 1000, status = 'WON') => ({
    ...Object.fromEntries(totals.map((k) => [k, 0])),
    hp,
    knowledge,
    defense,
    status,
  })
  const linked = (...args) => score(args, true)
  const max = linked(chapter(100), chapter(100), chapter(100))
  const mixed = linked(chapter(53, 1360, 922), chapter(52, 1360, 922), chapter(20, 1360, 923))
  const minimum = score([chapter(0, 0, 0, 'LOST')], false)
  const incomplete = linked(chapter(100), chapter(20, 0, 0, 'ABANDONED'))
  const early = linked(chapter(100))
  assert.equal(max.score, 10000)
  assert.equal(mixed.score, 7264)
  assert.equal(minimum.subtotal, 0)
  assert.equal(minimum.score, null)
  assert.equal(incomplete.subtotal, 3333)
  assert.equal(incomplete.score, null)
  assert.equal(early.score, null)
  assert.equal(early.unissued, 30)
  assert.equal(score([chapter(100)], false).score, 10000)
  assert.equal(defense(1, 16), 13)
  assert.throws(() => defense(1, 0))
  assert.throws(() => defense(2, 1))
  const order = rank([mixed, max, max, minimum].map((r, i) => ({ ...r, id: String(i) }))).map(
    (r) => r.rank,
  )
  assert.deepEqual(order, [1, 1, 3, null])
  return {
    minimum: minimum.subtotal,
    perfect: max.score,
    mixed: mixed.score,
    order,
    incomplete: incomplete.score,
    early: early.score,
  }
}

function audit(raw, grid, chapter, versions) {
  const a = JSON.parse(raw)
  const fingerprint = digest([
    versions.rules,
    versions.maps,
    versions.content,
    versions.economy,
    versions.scoring,
    versions.combat,
    versions.timing,
    versions.balance,
    versions.art,
    a,
  ])
  const out = {
    ...Object.fromEntries(totals.map((k) => [k, 0])),
    chapter,
    hp: a.battle.hp,
    status: a.status,
    unissued: 15 - a.slots.length,
    digest: fingerprint,
    revision: a.revision,
    wave: a.battle.wave,
    timeline: a.commands.map(({ seq, at, elapsed, input }) => ({
      seq,
      at,
      elapsed,
      type: input.type,
      wave: input.wave,
      revision: input.revision,
    })),
  }
  assert.equal(a.battle.campaign, chapter)
  assert.ok(out.unissued >= 0 && a.status !== 'PLAYING')
  const answers = a.commands.filter((c) => c.input.type === 'ANSWER')
  assert.equal(answers.length, a.slots.filter((s) => s.delta).length)
  assert.equal(new Set(answers.map((c) => c.input.prompt)).size, answers.length)
  for (const [i, c] of a.commands.entries()) {
    assert.equal(c.seq, i + 1)
    if (i) assert.ok(c.input.revision > a.commands[i - 1].input.revision)
  }
  for (const [i, s] of a.slots.entries()) {
    const tier = i % 3
    const item = grid.find(
      (x) => x.campaign === chapter && x.wave === Math.floor(i / 3) && x.tier === tier,
    )
    assert.ok(
      item &&
        item.prompt === s.question.prompt &&
        item.options.every((t, k) => t === s.question.options[k].text),
    )
    assert.ok(s.deadline - s.opened >= 25000)
    let state
    if (s.delta) {
      const command = answers.find((c) => c.input.prompt === s.question.id)
      assert.ok(command && isDeepStrictEqual(command.input.option, s.option))
      assert.ok(s.opened <= s.resolved && s.resolved < s.deadline)
      state = 'skipped'
      if (s.option !== null) {
        const values = [s.option].flat()
        const ids = new Set(values)
        assert.equal(ids.size, values.length)
        assert.equal(ids.size, item.correctIndices.length)
        assert.ok(values.every((id) => s.question.options.some((o) => o.id === id)))
        state = item.correctIndices.every((k) => ids.has(s.question.options[k].id)) ? 'correct' : 'wrong'
      }
      const correct = state === 'correct'
      assert.equal(s.delta.correct, correct)
      assert.equal(s.delta.points, correct ? [80, 120, 200][tier] : 0)
      assert.equal(s.delta.credits, correct ? [20, 30, 50][tier] : 0)
      out.knowledge += s.delta.points
    } else state = s.resolved === s.deadline ? 'expired' : 'unanswered'
    assert.equal(state, s.outcome)
    out[state]++
  }
  assert.equal(a.battle.points, out.knowledge)
  for (const turn of a.waves) {
    const last = turn.after ?? a.battle
    out.prevented += last.prevented
    out.leaked += last.leaked
    assert.equal(last.total, turn.frame.total)
    if (turn.after) assert.equal(turn.digest, digest(last))
    if (turn.after?.phase === 'SETTLE') {
      assert.equal(last.total, last.prevented + last.leaked)
      out.defense += defense(last.prevented, turn.frame.total)
    }
  }
  if (a.status === 'WON')
    assert.ok(
      a.slots.length === 15 &&
        a.waves.length === 5 &&
        out.hp > 0 &&
        a.waves.every((t) => t.after?.phase === 'SETTLE'),
    )
  return out
}

export async function auditLedger(
  { profile, projectId, firestore },
  { room: r, teacher, results },
  replays,
) {
  assert.ok(
    (profile === 'hybrid-local' && projectId === 'demo-ht-hybrid23' && firestore === 12288) ||
      (profile === 'test' && projectId === 'demo-hanh-trinh' && firestore === 8088),
  )
  assert.ok(!process.env.GOOGLE_APPLICATION_CREDENTIALS)
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:' + firestore
  const { initializeApp, deleteApp } = await import('firebase-admin/app')
  const { getFirestore } = await import('firebase-admin/firestore')
  const app = initializeApp({ projectId }, 'oracle-' + r.id)
  try {
    const ref = getFirestore(app).doc('defenseRooms/' + r.id)
    const head = await ref.get()
    const sealed = await ref.collection('sealed').doc('grid').get()
    assert.ok(isDeepStrictEqual(head.get('results'), results))
    equalFields(head.get('room'), r, ['version', 'code', 'resultRevision'])
    assert.equal(sealed.get('version'), release)
    const grid = sealed.get('items')
    assert.ok(
      isDeepStrictEqual(
        grid,
        bank().filter((i) => r.linked || i.campaign === r.settings.chapter),
      ),
    )
    const players = new Map()
    const matches = r.linked ? r.matchIds.slice(0, r.settings.chapter + 1) : [r.id]
    for (const [j, id] of matches.entries()) {
      const chapter = r.linked ? j : r.settings.chapter
      const child = r.linked ? ref.collection('matches').doc(id) : ref
      const ledger = r.linked ? JSON.parse((await child.get()).get('ledger')) : null
      const attempts = await child.collection('attempts').select('json').get()
      assert.equal(attempts.size, results.length)
      for (const doc of attempts.docs) {
        const pid = head.get('sessions')[doc.id]
        const raw = doc.get('json')
        const attempt = JSON.parse(raw)
        assert.ok(pid && pid === attempt.pid && attempt.id === id + '-' + pid)
        const check = audit(raw, grid, chapter, r.versions)
        if (ledger) {
          assert.equal(ledger[pid].length, j + 1)
          for (const [n, carried] of [...(players.get(pid) ?? []), check].entries()) {
            equalFields(carried, ledger[pid][n].row, [...totals, 'status', 'digest', 'revision', 'wave'])
            equalFields(carried, ledger[pid][n].split, [
              ...counts,
              'chapter',
              'status',
              'knowledge',
              'defense',
              'hp',
            ])
          }
        }
        if (!players.has(pid)) players.set(pid, [])
        players.get(pid).push(check)
      }
    }
    const rows = rank(
      [...players].map(([id, children]) => {
        assert.equal(children.length, matches.length)
        const event = score(children, !!r.linked)
        const child = children.at(-1)
        const t = teacher.find((x) => x.id === id)
        assert.equal(t.pending, 0)
        assert.equal(t.submitted, event.correct + event.wrong)
        assert.equal(t.resolved + t.unissued, grid.length)
        assert.equal(
          counts.reduce((s, k) => s + event[k], 0),
          grid.length,
        )
        equalFields(t, event, [...counts, 'knowledge', 'defense'])
        equalFields(t, child, ['revision', 'hp', 'status', 'wave'])
        assert.equal(t.provisional, event.subtotal)
        const hash = r.linked ? digest([r.id, ...children.map((c) => c.digest)]) : child.digest
        const replay = replays.get(id)
        equalFields(replay, { score: event.score, digest: hash }, ['score', 'digest'])
        return { id, ...event, digest: hash, revision: child.revision, wave: child.wave }
      }),
    )
    for (const [i, row] of rows.entries()) {
      equalFields(results[i], row, [
        'id',
        ...totals,
        'score',
        'rank',
        'status',
        'subtotal',
        'digest',
        'revision',
        'wave',
      ])
      if (r.linked)
        row.children.forEach((c, n) =>
          equalFields(results[i].chapters[n], c, [
            ...counts,
            'chapter',
            'knowledge',
            'defense',
            'hp',
            'status',
          ]),
        )
    }
    return {
      participants: rows.length,
      slots: rows.length * grid.length,
      issued: rows.reduce((n, r) => n + grid.length - r.unissued, 0),
      eventDigests: rows.length,
      childDigests: rows.length * matches.length,
      commands: rows.reduce((sum, r) => sum + r.children.reduce((n, c) => n + c.timeline.length, 0), 0),
      verified: rows,
    }
  } finally {
    await deleteApp(app)
  }
}
