// Inspect the presentation clock in a real game. Keep only the first draw at
// each simulation tick and at the appearance of a new event. No scene overrides.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { build } from 'esbuild'

export async function observeCombat(page) {
  await page.evaluate(() => {
    const seen = new Set()
    const rows = []
    let draw = -1
    let oldSignature = ''
    let raf
    const sample = () => {
      raf = requestAnimationFrame(sample)
      const field = document.querySelector('.df-stage')
      if (!field || !['ACTIVE', 'SETTLE'].includes(field.dataset.phase)) return
      const board = field.querySelector('canvas')
      const frame = board?.combatFrame
      if (!frame || draw === frame.draw) return
      draw = frame.draw
      const tick = Math.floor(frame.tick)
      const signature = [
        field.dataset.phase,
        tick,
        ...frame.flights.map((e) => e.id),
        ...frame.impacts.map((e) => e.id),
      ].join(':')
      if (signature === oldSignature || tick > Number(field.dataset.tick) + 6) return
      oldSignature = signature
      const impacts = frame.impacts.filter((i) => !seen.has(i.id))
      impacts.forEach((e) => seen.add(e.id))
      // Copy by value now, as the scene reuses mutable slots.
      rows.push({
        time: Date.now(),
        phase: field.dataset.phase,
        wave: Number(field.dataset.wave),
        sim: Number(field.dataset.tick),
        tick,
        visualTick: frame.tick,
        draw,
        unitHp: field.dataset.unitHp,
        hp: field.querySelector('[data-currency=hp]')?.textContent,
        actors: frame.actors.map((a) => ({
          id: a.id,
          role: a.role,
          site: a.site,
          pose: a.pose,
          hp: a.hp,
          x: a.anchor.x,
          y: a.anchor.y,
          air: !!a.shadow,
        })),
        flights: frame.flights.map((f) => ({ id: f.id, x: f.x, y: f.y, progress: f.progress })),
        impacts: impacts.map((e) => ({
          id: e.id,
          x: e.x,
          y: e.y,
          before: e.before,
          after: e.after,
          visual: e.visual,
        })),
      })
    }
    raf = requestAnimationFrame(sample)
    window.finishClassroomObservation = () => {
      cancelAnimationFrame(raf)
      return { rows, stats: { ...document.querySelector('.df-stage canvas')?.combatFrame?.stats } }
    }
  })
}

export async function saveCombat(page, folder, wave) {
  const scene = await page.evaluate(() => window.finishClassroomObservation())
  const path = folder + '/combat-events'
  fs.mkdirSync(path, { recursive: true })
  fs.writeFileSync(path + '/wave-' + wave + '.json', JSON.stringify(scene))
  return { wave, draws: scene.rows.length, stats: scene.stats }
}

// Re-simulate only the private frames that the service returned after replay
// verification. The original playthrough, its media and these rows stay distinct.
export async function compareCombat(folder, recording) {
  const linked = await build({
    entryPoints: ['packages/game-rules/src/defense.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
  })
  const { advance } = await import(
    'data:text/javascript;base64,' + Buffer.from(linked.outputFiles[0].contents).toString('base64')
  )
  const all = []
  const summaries = []
  for (const [index, frame] of recording.frames.entries()) {
    const wave = index + 1
    const { rows } = JSON.parse(fs.readFileSync(folder + '/combat-events/wave-' + wave + '.json'))
    let b = frame
    const events = []
    while (b.phase === 'ACTIVE' && b.tick < recording.limits[index]) {
      b = advance(b, 1)
      for (const e of b.combat.events)
        if (e.resolveTick === b.tick && e.outcome === 'HIT') {
          const { id, source, recipient, pool, visual, launchTick, resolveTick, before, after } = e
          events.push({
            id,
            wave,
            source,
            recipient,
            pool,
            visual,
            launchTick,
            resolveTick,
            before,
            after,
          })
        }
    }
    assert.equal(b.tick, recording.limits[index])
    const traces = events.map((e) => {
      const flight = rows.filter((r) => r.flights.some((f) => f.id === e.id))
      const impact = rows.find((r) => r.impacts.some((i) => i.id === e.id))
      const observed = impact?.impacts.find((i) => i.id === e.id)
      const actor = (r) => r?.actors.find((a) => a.id === e.recipient)
      const a = actor(impact)
      const before = actor(flight[0])
      const path = flight.map((r) => ({
        at: r.time,
        tick: r.visualTick,
        ...r.flights.find((f) => f.id === e.id),
      }))
      const match =
        !!observed &&
        observed.before === e.before &&
        observed.after === e.after &&
        impact.tick >= e.resolveTick &&
        a?.hp === e.after
      const evidence =
        match &&
        path.length >= 2 &&
        before?.hp === e.before &&
        flight.every((r) => r.tick >= e.launchTick && r.tick < e.resolveTick)
      return {
        ...e,
        path,
        contact: observed
          ? {
              ...observed,
              time: impact.time,
              draw: impact.draw,
              tick: impact.visualTick,
              hud: impact.unitHp,
              actor: a,
            }
          : null,
        earliestHp: before?.hp,
        match,
        evidence,
      }
    })
    const exact = traces.filter((t) => t.evidence)
    summaries.push({
      wave,
      digest: b.combat.ledger,
      tick: b.tick,
      received: b.combat.received,
      disabled: b.combat.disabled,
      expected: events.length,
      contact: traces.filter((t) => t.contact).length,
      matched: traces.filter((t) => t.match).length,
      matchedBothWays: exact.some((t) => t.pool === 'unitHp') && exact.some((t) => t.pool === 'enemyHp'),
      traces: exact.length,
    })
    all.push(...traces)
  }
  fs.writeFileSync(
    folder + '/combat-events/matched.json',
    JSON.stringify({ digest: recording.digest, summaries, all }),
  )
  return summaries
}
