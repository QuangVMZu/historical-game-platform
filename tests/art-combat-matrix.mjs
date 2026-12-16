import fs from 'node:fs'
import assert from 'node:assert/strict'
const base = 'artifacts/qa/defense-v2_1/'
const folders = process.argv.slice(2)
for (const f of folders) assert.match(f, /^C0[45]\/art-[a-z]+[0-9]+$/)
const [boards, exits] = folders.map((id) =>
  JSON.parse(fs.readFileSync(base + id + '/results.json', 'utf8')),
)
for (const r of [boards, exits]) assert.equal(r.status, 'PASS')
assert.equal(boards.art, exits.art)
const sheets = JSON.parse(
  fs.readFileSync('apps/web/public/assets/manifests/combat-asset-manifest.json', 'utf8'),
)
const animation = JSON.parse(
  fs.readFileSync('apps/web/public/assets/manifests/combat-animation-manifest.json', 'utf8'),
)
const results = []
const summary = (e) =>
  [e.id, '@' + e.tick, e.source + '→' + e.recipient, e.pool, e.before + '→' + e.after].join(' ')
function check(role, level, key, poses, out, incoming, end, extra = '') {
  const sheet = sheets.find((d) => d.id === role)
  const clips = animation.filter((c) => c.asset === role && (!level || c.level === level))
  const seen = [...new Set(poses.filter((p) => p.startsWith(role + ':')).map((p) => p.split(':')[1]))]
  assert.ok(seen.length > 3)
  assert.ok(out.length && incoming.length)
  assert.ok(seen.includes('HIT'))
  assert.ok(seen.includes('ACTIVE') || (seen.includes('LAUNCH') && seen.includes('ANTICIPATE')))
  if (level) assert.ok(seen.includes('DISABLED'))
  else assert.ok(seen.includes('EXIT') && seen.includes('IMPAIRED'))
  const still = level ? 'exchange-' + level + '-145' : 'stopped-164'
  const record = {
    case: level ? 'T05' : 'T06',
    mode: 'Bàn kiểm soát · luật và máy vẽ cục bộ',
    role,
    level: level || 'N/A',
    instance: key,
    asset: 'apps/web/public' + sheet.uri,
    sha256: sheet.sha256,
    version: sheet.version,
    directions: new Set(clips.map((c) => c.direction)).size,
    schedules: clips
      .map((c) => c.state)
      .filter((c, i, a) => a.indexOf(c) === i)
      .join(' '),
    poses: seen.join(' '),
    outgoing: out.map(summary).join(' | '),
    incoming: incoming.map(summary).join(' | '),
    terminal: end,
    notes: extra,
    tests: 'tests/art-combat-boards.mjs' + (!level ? ' + tests/art-combat-exits.mjs' : ''),
    proof: base + folders[0] + '/results.json',
    visible: base + folders[+!level] + '/screenshots/' + still + '.png',
    additional:
      base +
      folders[+!level] +
      '/screenshots/' +
      (level ? 'rest-' + level + '-143' : 'leak-193') +
      '.png',
    clip: base + folders[0] + '/videos/showcase.webm',
    secondary:
      base +
      folders[+!level] +
      '/' +
      (level ? 'screenshots/regroup-' + level + '.png' : 'videos/exits.webm'),
    review: base + folders[+!level] + '/reviews.json',
    technical: 'PASS',
  }
  for (const field of ['proof', 'visible', 'additional', 'clip', 'secondary'])
    assert.ok(fs.existsSync(record[field]), record[field])
  results.push(record)
}
for (const [index, exchange] of boards.loops.entries()) {
  if (exchange.act !== 'exchange') continue
  const rest = boards.loops[index + 1]
  for (const u of exchange.units) {
    const key = u.instanceId
    const recovered = exchange.recovered.find((v) => v.instanceId === key)
    assert.ok(u.disabled && u.unitHp === 0 && !recovered.disabled)
    assert.equal(recovered.unitHp, Math.ceil(u.unitMaxHp * 0.35))
    const outgoing = [...exchange.seen, ...rest.seen].filter(
      (e) => e.source === key && (e.pool === 'enemyHp' || e.outcome === 'RECOVERED'),
    )
    const incoming = exchange.seen.filter((e) => e.recipient === key && e.pool === 'unitHp')
    const healed = rest.seen.filter((e) => e.recipient === key && e.pool === 'unitHp').map(summary)
    check(
      u.kind,
      u.level,
      key,
      [...exchange.clips, ...rest.clips],
      outgoing,
      incoming,
      'Tạm ngưng 0 → hồi ' + recovered.unitHp + '/' + u.unitMaxHp,
      healed.join(' | '),
    )
  }
}
const [stop, leak] = exits.runs
for (const [i, role] of ['FOOT', 'SCOUT', 'WHEEL', 'TRACK', 'AIR'].entries()) {
  const key = 'E' + (i + 1)
  const main = boards.loops[0]
  const finish = stop.seen.find((e) => e.recipient === key && e.outcome === 'HIT')
  const through = leak.seen.find((e) => e.source === key)
  assert.ok(finish.after === 0 && through.outcome === 'LEAKED' && through.after === through.before - 4)
  check(
    role,
    0,
    key,
    [...main.clips, ...stop.poses, ...leak.poses],
    main.seen.filter((e) => e.source === key),
    main.seen.filter((e) => e.recipient === key),
    summary(finish) + ' | ' + summary(through),
    base + folders[1] + '/results.json',
  )
}
assert.equal(results.length, 35)
const cell = (s) => '"' + String(s).replaceAll('"', '""') + '"'
const output =
  [Object.keys(results[0]), ...results.map((v) => Object.values(v))]
    .map((row) => row.map(cell).join(','))
    .join('\n') + '\n'
fs.writeFileSync('docs/defense-v2_1/qa/UNIT_ANIMATION_MATRIX.csv', output)
console.log('PASS', results.length, 'controlled actor-level cases')
