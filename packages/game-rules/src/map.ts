import { z } from 'zod'
import raw from '../../../content/maps/forest.json'
const point = z.tuple([z.int().min(40).max(920), z.int().min(40).max(600)])
export type Point = z.infer<typeof point>
export const mapSchema = z
  .strictObject({
    id: z.string(),
    terrain: z.string().regex(/^\/[a-z]+\.png$/),
    width: z.literal(960),
    height: z.literal(640),
    path: z.array(point).length(7),
    slots: z.array(point).length(6),
    blocked: z.array(point),
    events: z.array(z.string().min(2)).length(6),
  })
  .refine(({ path, slots, blocked }) => {
    const points = [...path, ...slots, ...blocked]
    if (
      points.some(([x, y], i) =>
        points.slice(0, i).some(([a, b]) => (x - a) ** 2 + (y - b) ** 2 < 72 ** 2),
      )
    )
      return false
    // Each consecutive pair is one straight traversable edge. Reject isolated or obstructed segments.
    return path.slice(1).every(([x, y], i) => {
      const [a, b] = path[i],
        dx = x - a,
        dy = y - b,
        len = dx * dx + dy * dy
      if (len > 340 ** 2) return false
      return [...blocked, ...slots].every(([u, v]) => {
        const t = Math.max(0, Math.min(1, ((u - a) * dx + (v - b) * dy) / len))
        return (u - a - dx * t) ** 2 + (v - b - dy * t) ** 2 > 42 ** 2
      })
    })
  })
export const forest = mapSchema.parse(raw)
export type GameMap = z.infer<typeof mapSchema>
