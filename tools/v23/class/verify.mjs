import { build } from 'esbuild'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { arithmetic, bank, release, sha, read } from './oracle.mjs'
import { probe } from './probe.mjs'

const q = probe('oracle', 'test')
const { details } = q
const scratch = path.resolve('.local/v23/runtime', details.run + '.cjs')
let failure
try {
  const bundle = await build({
    stdin: {
      contents: [
        "export * from './apps/functions/src/defense-room-state.ts'",
        "export { schoolClock, duration, windows } from './packages/contracts/src/defense-room.ts'",
        "export { versions } from './packages/game-rules/src/defense.ts'",
      ].join('\n'),
      resolveDir: process.cwd(),
    },
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    bundle: true,
    write: false,
  })
  const source = bundle.outputFiles[0].contents
  details.buildId = sha(source)
  fs.mkdirSync(path.dirname(scratch), { recursive: true })
  fs.writeFileSync(scratch, source, { flag: 'wx' })
  const { schoolClock, windows, duration, versions, move, play, createAttempt, result, replay } =
    createRequire(import.meta.url)(scratch)
  const items = bank()
  const deck = { version: release, items }
  const plans = read('tests/fixtures/defense-play.json')
  details.model = 'deterministic in-memory classroom with issued question handles, no HTTP'
  details.arithmetic = arithmetic()
  details.sourceArtifact = sha((await import('node:fs')).readFileSync('.local/mln131/bank.json'))
  assert.equal(duration, 795000)
  assert.equal(windows.length, 40)
  assert.deepEqual(
    windows.filter((w) => w.phase === 'ACTIVE').map((w) => w.end - w.start),
    [36000, 39000, 42000, 45000, 48000],
  )
  const malformed = { unknown: 0, repeated: 0, cardinality: 0 }
  for (let c = 0; c < 3; c++) {
    const r = {
      id: 'a'.repeat(20),
      starts: 5000000,
      ends: 5000000 + duration,
      frozen: 0,
      pauseAt: 0,
      pauseLog: [],
      roster: [{ id: 'actor', name: 'Người thử' }],
      versions: { ...versions, scoring: 'class-v2', content: release },
      settings: { chapter: c },
    }
    const a = createAttempt(r, 'actor')
    for (const [i, w] of windows.entries()) {
      for (const delta of [-1, 0, 1])
        assert.equal(schoolClock(r, r.starts + w.end + delta).index, i + Number(delta >= 0))
      move(a, r, deck, w.start)
      const command = { id: r.id, revision: a.revision, wave: w.wave }
      if (w.phase === 'QUESTION') {
        assert.equal(w.end - w.start, 25000)
        const item = items.find((x) => x.campaign === c && x.wave === w.wave && x.tier === w.tier)
        const { question } = a.slots.at(-1)
        const correct = item.correctIndices.map((i) => question.options[i].id).reverse()
        const op = {
          ...command,
          type: 'ANSWER',
          prompt: question.id,
          option: correct.length === 1 ? correct[0] : correct,
        }
        for (const [name, option] of Object.entries({
          unknown: correct.length === 1 ? '?'.repeat(24) : ['?'.repeat(24), ...correct.slice(1)],
          cardinality: correct.length === 1 ? [correct[0], question.options[1].id] : correct[0],
          ...(correct.length > 1 ? { repeated: correct.map(() => correct[0]) } : {}),
        })) {
          const before = JSON.stringify(a)
          assert.throws(() => play(a, r, deck, { ...op, option }, r.starts + w.start))
          assert.ok(JSON.stringify(a) === before)
          malformed[name]++
        }
        for (const delta of [0, 1]) {
          const late = structuredClone(a)
          move(late, r, deck, w.end + delta)
          assert.throws(() => play(late, r, deck, op, r.starts + w.end + delta))
          assert.equal(late.slots[w.wave * 3 + w.tier].outcome, 'expired')
        }
        const wrong = structuredClone(a)
        const other = question.options.find((o) => !correct.includes(o.id)).id
        assert.deepEqual(
          play(
            wrong,
            r,
            deck,
            { ...op, option: correct.length === 1 ? other : [other, ...correct.slice(1)] },
            r.starts + w.start,
          ),
          { correct: false, points: 0, credits: 0 },
        )
        const delta = play(a, r, deck, op, r.starts + w.end - 1)
        assert.deepEqual(delta, {
          correct: true,
          points: [80, 120, 200][w.tier],
          credits: [20, 30, 50][w.tier],
        })
        assert.throws(() => play(a, r, deck, op, r.starts + w.end - 1))
      }
      if (w.phase === 'PREPARE') {
        for (const { w: wave, ...op } of plans[c].ops.filter((x) => x.w === w.wave))
          play(a, r, deck, { ...op, wave, id: r.id, revision: a.revision }, r.starts + w.start)
      }
    }
    move(a, r, deck, duration)
    const row = result(a, r)
    assert.equal(row.status, 'WON')
    assert.equal(row.knowledge, 2000)
    assert.equal(row.correct, 15)
    assert.equal(row.score, 3 * (2000 + row.defense) + 10 * row.hp)
    assert.equal(replay(a, r, deck, row).digest, row.digest)
    assert.throws(() => replay(a, r, deck, { ...row, digest: 'invalid' }))
    details.steps.push({
      chapter: c,
      windows: 40,
      questionBoundaryChecks: 45,
      completed: row.status,
      correct: row.correct,
      knowledge: row.knowledge,
      defense: row.defense,
      hp: row.hp,
      official: row.score,
      replay: row.digest,
    })
  }
  assert.deepEqual(malformed, { unknown: 45, cardinality: 45, repeated: 7 })
  details.malformed = malformed
} catch (e) {
  failure = e
} finally {
  if (fs.existsSync(scratch)) fs.unlinkSync(scratch)
  await q.finish(failure)
}
