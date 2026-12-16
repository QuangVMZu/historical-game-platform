// Independent read-only verifier. Restrict all reads to the local emulator and
// keep item contents, chosen handles and authentication IDs out of the report.
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const sha = (value) => createHash('sha256').update(value).digest('hex')
const compare = (a, b) =>
  (b.score ?? -1) - (a.score ?? -1) || b.knowledge - a.knowledge || b.defense - a.defense || b.hp - a.hp
const counters = ['correct', 'wrong', 'skipped', 'expired', 'unanswered', 'unissued']
function audit(raw, grid, chapter) {
  const a = JSON.parse(raw)
  const out = {
    chapter,
    status: a.status,
    hp: a.battle.hp,
    knowledge: 0,
    defense: 0,
    prevented: 0,
    leaked: 0,
    correct: 0,
    wrong: 0,
    skipped: 0,
    expired: 0,
    unanswered: 0,
    unissued: 15 - a.slots.length,
    commands: a.commands.length,
    sourceHash: sha(raw),
  }
  assert.equal(a.battle.campaign, chapter)
  assert.ok(out.unissued >= 0)
  const answered = a.commands.filter((c) => c.input.type === 'ANSWER')
  assert.equal(answered.length, a.slots.filter((s) => s.delta).length)
  assert.equal(new Set(answered.map((c) => c.input.prompt)).size, answered.length)
  for (const [position, s] of a.slots.entries()) {
    const tier = position % 3,
      wave = Math.floor(position / 3)
    const item = grid.find((i) => i.campaign === chapter && i.tier === tier && i.wave === wave)
    assert.ok(item && item.prompt === s.question.prompt)
    assert.ok(item.options.every((text, i) => s.question.options[i].text === text))
    let state
    if (s.delta) {
      const receipt = answered.find((c) => c.input.prompt === s.question.id)
      assert.ok(receipt && JSON.stringify(receipt.input.option) === JSON.stringify(s.option))
      if (s.option === null) state = 'skipped'
      else {
        const ids = new Set([s.option].flat())
        assert.equal(ids.size, item.correctIndices.length)
        assert.ok([...ids].every((id) => s.question.options.some((o) => o.id === id)))
        state = item.correctIndices.every((i) => ids.has(s.question.options[i].id)) ? 'correct' : 'wrong'
      }
      const earned = state === 'correct'
      assert.equal(s.delta.correct, earned)
      assert.equal(s.delta.credits, earned ? [20, 30, 50][tier] : 0)
      assert.equal(s.delta.points, earned ? [80, 120, 200][tier] : 0)
      out.knowledge += s.delta.points
    } else state = s.resolved === s.deadline ? 'expired' : 'unanswered'
    assert.equal(s.outcome, state)
    out[state]++
  }
  assert.equal(a.battle.points, out.knowledge)
  for (const wave of a.waves) {
    const last = wave.after ?? a.battle
    out.prevented += last.prevented
    out.leaked += last.leaked
    if (last.phase === 'SETTLE') {
      assert.equal(last.leaked + last.prevented, last.total)
      out.defense += Math.round((200 * last.prevented) / last.total)
    }
  }
  if (a.status === 'WON') assert.ok(a.slots.length === 15 && a.waves.length === 5 && out.hp > 0)
  return out
}
export async function verifyLedger(folder) {
  const load = (f) => JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8'))
  const { id, code, matchIds, version, resultRevision, teacher, rows } = load('final.json')
  const { projectId } = load('run.json')
  assert.match(projectId, /^demo-[a-z0-9-]+$/)
  assert.match(process.env.FIRESTORE_EMULATOR_HOST ?? '', /^127\.0\.0\.1:\d+$/)
  const app = initializeApp({ projectId }, 'independent-' + Date.now())
  try {
    const db = getFirestore(app),
      room = db.doc('defenseRooms/' + id)
    const head = await room.get(),
      sealed = await room.collection('sealed').doc('grid').get()
    assert.equal(head.get('room.resultRevision'), resultRevision)
    assert.equal(head.get('room.code'), code)
    assert.equal(head.get('room.version'), version)
    assert.equal(sealed.get('version'), version)
    assert.deepEqual(head.get('results'), rows)
    const grid = sealed.get('items')
    assert.equal(grid.length, matchIds ? 45 : 15)
    const players = new Map()
    for (const [chapter, key] of (matchIds ?? [id]).entries()) {
      const ref = matchIds ? room.collection('matches').doc(key) : room
      if (matchIds) {
        const child = await ref.get()
        assert.equal(child.get('parent'), id)
        assert.equal(child.get('chapter'), chapter)
      }
      const attempts = await ref.collection('attempts').select('json').get()
      assert.equal(attempts.size, rows.length)
      for (const doc of attempts.docs) {
        const pid = head.get('sessions')[doc.id]
        const raw = doc.get('json')
        const a = JSON.parse(raw)
        assert.ok(pid && pid === a.pid)
        assert.equal(a.id, key + '-' + pid)
        if (!players.has(pid)) players.set(pid, [])
        players.get(pid).push(audit(raw, grid, chapter))
      }
    }
    const recomputed = [...players]
      .map(([pid, children]) => {
        assert.equal(children.length, matchIds ? 3 : 1)
        const sum = (k) => children.reduce((n, c) => n + c[k], 0)
        const fields = Object.fromEntries(
          [...counters, 'knowledge', 'defense', 'prevented', 'leaked', 'hp'].map((k) => [k, sum(k)]),
        )
        const win = children.every((r) => r.status === 'WON')
        const status = win ? 'WON' : children.some((r) => r.status === 'LOST') ? 'LOST' : 'ABANDONED'
        const hp = children.reduce((n, c) => n + (c.status === 'WON' ? c.hp : 0), 0)
        const base = sum('knowledge') + sum('defense')
        const subtotal = matchIds ? base + Math.round((1000 * hp) / 300) : 3 * base
        const score = win ? subtotal + (matchIds ? 0 : 10 * hp) : null
        const t = teacher.find((r) => r.id === pid)
        assert.equal(t.pending, 0)
        assert.equal(t.submitted, sum('correct') + sum('wrong'))
        assert.equal(t.resolved + t.unissued, grid.length)
        assert.equal(subtotal, t.provisional)
        for (const field of [...counters, 'knowledge', 'defense']) assert.equal(t[field], fields[field])
        return { id: pid, status, subtotal, score, ...fields, children }
      })
      .sort((a, b) => compare(a, b) || a.id.localeCompare(b.id))
    let rank = null
    for (const [i, item] of recomputed.entries()) {
      if (!i || compare(item, recomputed[i - 1])) rank = i + 1
      item.rank = item.score === null ? null : rank
      for (const [k, value] of Object.entries(item))
        if (k !== 'children') assert.equal(rows[i][k], value, 'row ' + i + ' · ' + k)
    }
    const summary = {
      id,
      resultRevision,
      participants: players.size,
      attempts: players.size * (matchIds ? 3 : 1),
      slots: players.size * grid.length,
      issued: recomputed.reduce((n, r) => n + grid.length - r.unissued, 0),
      scoring: matchIds ? 'KDI-2' : 'class-v2',
      hash: sha(JSON.stringify(recomputed)),
    }
    fs.writeFileSync(
      path.join(folder, 'ledger-summary.json'),
      JSON.stringify({ summary, recomputed }, null, 2),
    )
    return summary
  } finally {
    await deleteApp(app)
  }
}
if (path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(await verifyLedger(process.argv[2]))
