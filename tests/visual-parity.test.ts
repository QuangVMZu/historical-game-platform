import { it, expect } from 'vitest'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { begin } from '../packages/game-rules/src/campaign'
import { advance, act } from '../packages/game-rules/src/simulation'
import { paint } from '../packages/game-engine/src/board'
const pen = new Proxy({}, { get: () => () => {} }) as CanvasRenderingContext2D
const image = {} as HTMLImageElement
it('preserves results for identical player decisions across every graphics profile and campaign', () => {
  const rows = []
  for (const chapter of [0, 1, 2] as const)
    for (const seed of [7, 42, 202, 1800])
      for (const tier of ['low', 'medium', 'high'] as const) {
        const hash = createHash('sha256')
        let s = begin({ chapter, mode: 'practice', pace: 'short', difficulty: 'standard' }, seed)
        for (let i = 0; i < 6 && s.phase === 'READY'; i++) {
          if (!s.stations[i] && s.supplies >= 45)
            s = act(s, { type: 'PLACE_SUPPORT', slot: i, kind: i % 2 ? 'PROTECTION' : 'LOGISTICS' })
          if (s.hp < 70 && s.supplies >= 15) s = act(s, { type: 'REPAIR' })
          s = act(s, { type: 'START_SEGMENT' })
          while (s.phase === 'RUNNING') {
            s = advance(s, 10)
            const copy = JSON.stringify(s)
            const v = { state: s, selected: i, zoom: 1, reduce: false, quality: tier }
            paint(pen, v, image, 0.4, { depots: image, transport: image })
            expect(JSON.stringify(s)).toBe(copy)
            hash.update(copy)
          }
        }
        rows.push({ chapter, seed, tier, digest: hash.digest('hex') })
      }
  const directory = process.env.QA_DIR || '.local'
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(directory + '/visual-parity.json', JSON.stringify(rows, null, 2))
  if (!process.env.PRE_ART)
    expect(rows).toEqual(JSON.parse(fs.readFileSync('tests/fixtures/simulation-07.json', 'utf8')))
})
