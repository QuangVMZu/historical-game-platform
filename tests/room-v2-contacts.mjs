// Verify the rendered snapshot at the END of every resolve tick. A single draw
// may include several HITs for the same character. Keep individual before/after
// assertions and the stricter original per-HIT results in matched.json.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const folder = path.join(process.argv[2], 'combat-events')
const file = fs.readFileSync(path.join(folder, 'matched.json'))
const { digest, summaries, all } = JSON.parse(file)
assert.ok(all.length)
assert.equal(new Set(all.map((x) => x.id)).size, all.length)
const batches = new Map()
const late = []
for (const row of all) {
  const { id, resolveTick, contact, recipient, wave } = row
  assert.equal(contact?.id, id)
  assert.equal(contact.actor.id, recipient)
  assert.equal(contact.before, row.before)
  assert.equal(contact.after, row.after)
  assert.ok(contact.tick >= resolveTick)
  if (Math.floor(contact.tick) > resolveTick) {
    late.push({ id, wave, resolveTick, tick: contact.tick })
  }
  const key = [wave, recipient, resolveTick].join('/')
  if (!batches.has(key)) batches.set(key, [])
  const list = batches.get(key)
  if (list.length) assert.equal(list.at(-1).after, row.before, key)
  list.push(row)
}
const sameTick = []
for (const [key, list] of batches) {
  for (const x of list) {
    assert.equal(x.contact.actor.hp, list.at(-1).after, key)
    assert.equal(x.contact.draw, list[0].contact.draw, key)
  }
  if (list.length > 1) {
    sameTick.push({
      key,
      ids: list.map((x) => x.id),
      states: [list[0].before, ...list.map((x) => x.after)],
      observed: list[0].contact.actor.hp,
      draw: list[0].contact.draw,
    })
  }
}
const result = {
  verdict: 'PASS',
  at: new Date().toISOString(),
  script: 'node tests/room-v2-contacts.mjs ' + process.argv[2],
  sha256: createHash('sha256').update(file).digest('hex'),
  digest,
  summaries,
  events: all.length,
  individualMatch: all.filter((x) => x.match).length,
  completeTracks: all.filter((x) => x.evidence).length,
  groups: batches.size,
  late,
  sameTick,
}
fs.writeFileSync(path.join(folder, 'contacts.json'), JSON.stringify(result, null, 2))
console.log('PASS', result.events, result.groups, result.completeTracks, sameTick.length, late.length)
