// No authoring payload or grading keys are imported into the player route.
export type DefensePrompt = {
  id: string
  prompt: string
  options: { id: string; text: string }[]
  tier: number
  required?: number
  image?: string
  alt?: string
}
export type Feedback = {
  correct: boolean
  answer: string
  answers?: string[]
  explanation: string
  source: string
}
export type DefensePool = 'solo' | 'room' | 'tutorial'
/** Staff only. All numeric coordinates and the private answer index are zero-based. */
export type DefenseItem = {
  id: string
  revision: number
  campaign: number
  wave: number
  tier: number
  pool: DefensePool
  prompt: string
  options: string[]
  correct: number
  correctIndices?: number[]
  profile?: 'an-binh'
  stt?: number
  typeLabel?: 'Đơn chọn' | 'Chọn nhiều'
  originalCognitiveLevel?: string
  topic?: string
  gameDifficulty?: (typeof tierLabels)[number]
  sourceRef?: 'mln131-t0' | 'mln131-study' | 'mln131-slides'
  source: string
  explanation: string
  image?: string
  alt?: string
}
export type DefenseRelease = { version: string; items: DefenseItem[] }
export const tierLabels = ['Dễ', 'Vừa', 'Khó'] as const
export const defenseImages = ['/rung.png', '/truong-son.png', '/pho.png', '/dong.png'] as const
export const defenseDemoVersion = 'defense-demo-1'
export const anBinhVersion = 'mln131-an-binh-ch5-r1'
export const isAnBinh = (version: string) => /^mln131-an-binh-ch5-(?:r1|[a-f0-9]{20})$/.test(version)
export const demoTitle = 'Bản mẫu · Hành trình thống nhất'
export type DefenseVersion = { version: string; name: string; active: boolean }
