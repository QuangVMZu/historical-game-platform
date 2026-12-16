import type { Learning } from './education'
import { z } from 'zod'
import { mapSchema, forest } from './map'
import city from '../../../content/maps/city.json'
import delta from '../../../content/maps/delta.json'
import { training, balanceSchema, initial, type State } from './simulation'
export const maps = [forest, mapSchema.parse(city), mapSchema.parse(delta)]
export const difficulty = {
  easy: { hp: 120, rescues: 4, pressure: 80 },
  standard: { hp: 100, rescues: 3, pressure: 100 },
  hard: { hp: 90, rescues: 2, pressure: 120 },
}
export const startSchema = z.strictObject({
  chapter: z.int().min(0).max(2),
  difficulty: z.enum(['easy', 'standard', 'hard']),
  pace: z.enum(['full', 'short']),
  mode: z.enum(['campaign', 'practice']),
  template: z.string().trim().min(1).max(48).optional(),
  study: z.int().min(0).max(3).optional(),
})
export type Preset = z.infer<typeof startSchema>
export type Save = {
  roomId?: string
  pid?: string
  id: string
  revision: number
  state: State
  preset: Preset
  learning?: Learning
}
export type Progress = { stars: number[]; active: string | null; practice: string | null }
export function begin(preset: Preset, seed: number, bonus = false) {
  const { chapter, difficulty: level, pace } = preset
  const config = balanceSchema.parse({
    ...training,
    ...difficulty[level],
    segmentTicks: pace === 'short' ? 100 : chapter === 2 ? 720 : 500,
    deadline: chapter === 2 ? 4400 : 3600,
    goal: [18, 16, 6][chapter],
  })
  const s = initial(seed, config, maps[chapter])
  if (bonus && chapter > 0 && preset.mode === 'campaign') s.shield = 10
  return s
}
export const stars = (s: State) =>
  s.phase === 'WON' ? 1 + Number(s.hp >= 70) + Number(s.lives === s.config.rescues) : 0
