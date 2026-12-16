import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { begin, advance, waveRecord, versions, waveTicks } from '../../packages/game-rules/src/defense'
const [root, ...tags] = process.argv.slice(2)
const read = (p) => JSON.parse(readFileSync(root + '/' + p, 'utf8'))
const proof = read('browser.json')
const folder = root + '/combat-events/'
const files = readdirSync(folder)
const events = [],
  waves = [],
  issues = []
const out = process.env.QA_DIR || root
mkdirSync(out, { recursive: true })
for (const { tag, samples, elapsed, stats } of proof.waves) {
  if (tags.length && !tags.includes(tag)) continue
  const m = tag.match(/^c(\d)(-loss)?-w(\d)$/)
  const c = +m[1] - 1,
    w = +m[3] - 1
  const row = proof.results.filter((x) => x.campaign === c && x.waves.length === w + 1)[
    m[2] ? 0 : proof.journey === 'retry' && w < 2 ? 1 : 0
  ]
  const frames = read('combat-events/' + tag + '-frames.json')
  const start = read('combat-events/' + row.attempt + '-' + w + '.json')
  assert.deepEqual(start.pins, versions)
  let b = begin(start.battle),
    ticks = [],
    ledger = []
  while (b.phase === 'ACTIVE') {
    b = advance(b, 1)
    ticks.push(b.tokens.length)
    ledger.push(...b.combat.events.filter((e) => e.resolveTick === b.tick && e.outcome !== 'PENDING'))
  }
  assert.deepEqual(waveRecord(b, row.attempt), row.waves[w])
  const live = ticks.filter(Boolean).length
  const final = ledger.filter((e) => e.outcome === 'HIT' || e.outcome === 'LEAKED').at(-1)
  let gap = 0,
    dry = 0
  for (const n of ticks) {
    if (n) {
      gap = Math.max(gap, dry)
      dry = 0
    } else dry++
  }
  const ids = new Set()
  const receipts = new Map()
  const launches = new Map()
  for (const f of frames) {
    for (const impact of f.impacts ?? []) receipts.set(impact.id, [f, impact])
    for (const [id, x, y, p] of f.moving) {
      if (!launches.has(id)) launches.set(id, [])
      launches.get(id).push([f.epoch, x, y, p, f.tick])
    }
  }
  const wave = {
    tag,
    schedule: waveTicks(b),
    ticks: b.tick,
    observedMs: elapsed,
    live,
    gap,
    tail: dry,
    first: samples.find((s) => s[3])?.[0],
    last: samples.findLast((s) => s[3])?.[0],
    lastContact: final?.resolveTick,
    stats,
    ledger: ledger.length,
    observed: receipts.size,
    received: b.combat.received,
    healed: b.combat.healed,
    disabled: b.combat.disabled,
    hp: b.hp,
    leaked: b.leaked,
    stopped: b.prevented,
    server: row.waves[w].combat,
    hash: createHash('sha256').update(JSON.stringify(ledger)).digest('hex'),
  }
  waves.push(wave)
  if (
    !m[2] &&
    (b.phase === 'LOST' || b.tick < 350 || live / wave.schedule < 0.9 || gap > 20 || dry > 10)
  )
    issues.push([tag, 'duration'])
  for (const e of ledger) {
    assert.ok(!ids.has(e.id))
    ids.add(e.id)
    if (e.outcome !== 'HIT') continue
    const [frame, contact] = receipts.get(e.id) ?? []
    const body = frame?.bodies.find((a) => a.id === e.recipient)
    const moves = launches.get(e.id) ?? []
    const px = body ? Math.hypot(body.anchor.x - contact.x, body.anchor.y - contact.y) : null
    const before = frames
      .findLast((f) => f.tick < e.resolveTick)
      ?.actors.find((a) => a[0] === e.recipient)?.[2]
    const groupDeltas = ledger.filter(
      (a) =>
        a.resolveTick === e.resolveTick &&
        a.recipient === e.recipient &&
        a.pool === e.pool &&
        a.outcome === 'HIT',
    )
    const label = frame?.labels.find((l) => l.ids.includes(e.id))
    const total = label?.ids.reduce((sum, id) => {
      const t = ledger.find((r) => r.id === id)
      return sum + t.after - t.before
    }, 0)
    const flags = []
    if (!frame || !body) flags.push('missing')
    else {
      if (px > 4) flags.push('anchor')
      if (frame.tick < e.resolveTick) flags.push('early')
      if (before !== groupDeltas[0].before) flags.push('previous')
      if (
        body.hp !== groupDeltas.at(-1).after ||
        contact.after !== e.after ||
        contact.before !== e.before
      )
        flags.push('value')
      if (!label || label.delta !== total) flags.push('label')
      if (body.site >= 0 && !frame.units.split(',').includes(body.site + '=' + body.hp))
        flags.push('HUD')
    }
    if (!e.group && new Set(moves.map((m) => m[1] + ',' + m[2])).size < 3) flags.push('travel')
    if (moves.some((m) => m[4] >= e.resolveTick || m[4] < e.launchTick)) flags.push('flight')
    if (flags.length) issues.push([tag, e.id, ...flags])
    events.push({
      tag,
      ...e,
      observed: frame?.tick,
      epoch: frame?.epoch,
      draw: frame?.draw,
      rect: frame?.rect,
      x: body?.anchor.x,
      y: body?.anchor.y,
      bounds: body?.bounds,
      shadow: body?.shadow,
      bar: body?.bar,
      px,
      beforeFrame: before,
      shown: body?.hp,
      text: label?.text,
      moves,
      flags,
    })
  }
}
const report = { root, waves, events, issues }
writeFileSync(out + '/comparison.json', JSON.stringify(report))
console.table(
  waves.map(({ tag, ticks, live, gap, tail, received, hp, ledger, observed }) => ({
    tag,
    ticks,
    live,
    gap,
    tail,
    received,
    hp,
    ledger,
    observed,
  })),
)
console.log(events.length, 'loss receipts;', issues.length, 'issues', issues.slice(0, 8))
assert.ok(events.length && issues.length === 0)
