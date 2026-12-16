import { it, expect } from 'vitest'
import {
  maps,
  pathLengths,
  position,
  validateBoard,
  type Point,
} from '../packages/game-rules/src/defense-maps'
import { maps as legacy } from '../packages/game-rules/src/campaign'
import { schedules, durations } from '../packages/game-rules/src/defense'
const length = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
it('uses one destination and sufficiently long normalized paths with near-constant speed around bends', () => {
  for (const [i, m] of maps.entries()) {
    expect(m.paths).toHaveLength(i + 1)
    expect(m.sites).toHaveLength(10)
    const v1 = legacy[i].path
      .slice(1)
      .reduce(
        (sum, [x, y], k) => sum + Math.hypot(x - legacy[i].path[k][0], y - legacy[i].path[k][1]),
        0,
      )
    for (const [j, path] of m.paths.entries()) {
      expect(position(i, j, -0.1)).toEqual(path[0])
      expect(position(i, j, 1.1)).toEqual(m.base)
      const v2 = pathLengths[i][j]
      expect(v2 / Math.hypot(1600, 840)).toBeGreaterThanOrEqual((1.25 * v1) / Math.hypot(960, 640))
      let total = 0,
        minimum = 1
      for (let n = 1; n <= 1000; n++) {
        const d = length(position(i, j, (n - 1) / 1000), position(i, j, n / 1000))
        total += d
        minimum = Math.min(minimum, (d * 1000) / v2)
      }
      expect(minimum).toBeGreaterThan(0.9)
      expect(total / v2).toBeGreaterThan(0.999)
    }
    for (const [w, scheduled] of schedules[i].entries()) {
      expect(
        scheduled.every(
          (t) => t.start >= 0 && t.start + t.duration <= durations[w] && t.path < m.paths.length,
        ),
      ).toBe(true)
      expect(Math.max(...scheduled.map((t) => t.start + t.duration))).toBe(durations[w])
    }
  }
})
it('rejects broken maps before a token can be scheduled', () => {
  const m = maps[0],
    p = m.paths[0]
  for (const patch of [
    { paths: [] },
    { paths: [p, p, p, p] },
    { sites: [] },
    { base: { x: Infinity, y: 0 } },
    { base: m.sites[0] },
    { base: p[0], paths: [[p[0], p[0]]] },
    { paths: [[]] },
    { paths: [[p[0], m.base]] },
    { paths: [[p[0], ...p]] },
    { sites: [p[3], ...m.sites.slice(1)] },
    { sites: [m.sites[1], ...m.sites.slice(1)] },
  ])
    expect(() => validateBoard({ ...m, ...patch })).toThrow()
  expect(() => position(3, 0, 0.7)).toThrow()
  expect(() => position(0, 1, 0.7)).toThrow()
  expect(() => position(0, 0, NaN)).toThrow()
})
