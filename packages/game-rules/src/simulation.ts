import { z } from 'zod'
import { forest, type GameMap } from './map'
export const balanceSchema = z
  .strictObject({
    version: z.literal('1'),
    hp: z.int().min(90).max(120),
    rescues: z.int().min(2).max(4),
    pressure: z.int().min(80).max(120),
    segmentTicks: z.int().min(80).max(720).multipleOf(4),
    deadline: z.int().min(480).max(6000),
    goal: z.int().min(1).max(24),
  })
  .refine((v) => v.deadline >= v.segmentTicks * 6)
export type BalanceConfig = z.infer<typeof balanceSchema>
export const training = balanceSchema.parse({
  version: '1',
  hp: 100,
  rescues: 3,
  pressure: 100,
  segmentTicks: 100,
  deadline: 800,
  goal: 18,
})
export const supports = {
  LOGISTICS: {
    label: 'Hậu cần',
    cost: 30,
    range: 3,
    hint: '+3 hậu cần mỗi cấp, giữ chuyến hàng khi độ bền thấp',
  },
  PROTECTION: {
    label: 'Bảo vệ',
    cost: 45,
    range: 3,
    hint: 'Giảm 30% hao mòn, thêm 15% mỗi cấp, tối đa 60%',
  },
  RECOVERY: { label: 'Khôi phục', cost: 60, range: 3, hint: 'Sửa 5 độ bền mỗi cấp sau mỗi đợt' },
}
export type Kind = keyof typeof supports
export const kinds = Object.keys(supports) as Kind[]
const slot = z.int().min(0).max(5)
export const commandSchema = z.union([
  z.strictObject({
    type: z.literal('PLACE_SUPPORT'),
    slot,
    kind: z.enum(['LOGISTICS', 'PROTECTION', 'RECOVERY']),
  }),
  z.strictObject({ type: z.enum(['UPGRADE_SUPPORT', 'REMOVE_SUPPORT', 'REPAIR_SUPPORT']), slot }),
  z.strictObject({
    type: z.enum(['START_SEGMENT', 'PAUSE', 'RESUME', 'REPAIR', 'SHIELD', 'ABANDON', 'BOOST']),
  }),
])
export type Command = z.infer<typeof commandSchema>
type Phase = 'READY' | 'RUNNING' | 'PAUSED' | 'WON' | 'LOST' | 'ABANDONED'
export type Station = { kind: Kind; level: number; spent: number; hp: number }
type Entry = { id: number; reason: string; before: number; after: number; delta: number }
export type State = {
  config: BalanceConfig
  map: GameMap
  seed: number
  waves?: 4 | 5 | 6
  phase: Phase
  round: number
  tick: number
  step: number
  boosted: boolean
  coordinated?: boolean
  hp: number
  shield: number
  lives: number
  grace: number
  supplies: number
  delivered: number
  morale: number
  cooldown: number
  stations: (Station | null)[]
  ledger: Entry[]
  notice: string
}
export function initial(seed: number, config = training, map = forest): State {
  return {
    config,
    map,
    seed: seed >>> 0,
    phase: 'READY',
    round: 0,
    tick: 0,
    step: 0,
    boosted: false,
    hp: config.hp,
    shield: 0,
    lives: config.rescues,
    grace: 0,
    supplies: 120,
    delivered: 0,
    morale: 60,
    cooldown: 0,
    stations: Array(6).fill(null),
    ledger: [],
    notice: 'Chọn một ô trống gần đoạn đường sáng.',
  }
}
const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n))
function supply(s: State, delta: number, reason: string) {
  if (s.supplies + delta < 0) throw Error('Không đủ hậu cần.')
  const before = s.supplies
  s.supplies = clamp(before + delta, 999)
  s.ledger.push({
    id: s.ledger.length + 1,
    reason,
    before,
    after: s.supplies,
    delta: s.supplies - before,
  })
}
export function terminal(s: Pick<State, 'phase'>) {
  return ['WON', 'LOST', 'ABANDONED'].includes(s.phase)
}
function requireRule(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error(reason)
}
export function act(original: State, input: Command): State {
  const result = commandSchema.safeParse(input)
  requireRule(result.success, 'Thao tác không hợp lệ.')
  const c = result.data,
    s = structuredClone(original)
  requireRule(!terminal(s), 'Lượt chơi đã kết thúc.')
  if (c.type === 'ABANDON') {
    s.phase = 'ABANDONED'
    return s
  }
  if (c.type === 'RESUME') {
    requireRule(s.phase === 'PAUSED', 'Trò chơi chưa tạm dừng.')
    s.phase = 'RUNNING'
    return s
  }
  requireRule(s.phase !== 'PAUSED', 'Hãy tiếp tục trước.')
  if (c.type === 'PAUSE') {
    requireRule(s.phase === 'RUNNING', 'Chưa bắt đầu chặng.')
    s.phase = 'PAUSED'
    return s
  }
  if (c.type === 'BOOST') {
    requireRule(s.map.id === 'delta' && s.phase === 'READY' && !s.boosted, 'Không thể tăng tốc.')
    supply(s, -15, 'BOOST')
    s.boosted = true
    s.notice = 'Đã rút ngắn chặng tiếp theo.'
    return s
  }
  if (c.type === 'START_SEGMENT') {
    requireRule(s.phase === 'READY', 'Đang vận chuyển.')
    s.phase = 'RUNNING'
    s.notice = s.map.events[s.round] + ' · Theo dõi độ bền và bổ sung bảo vệ.'
    return s
  }
  if (c.type === 'REPAIR' || c.type === 'SHIELD') {
    const repair = c.type === 'REPAIR'
    requireRule(!s.cooldown, 'Đang chờ hồi phục.')
    requireRule(repair ? s.hp < s.config.hp : s.shield < 40, 'Chỉ số đã đầy.')
    supply(s, -15, c.type)
    if (repair) s.hp = clamp(s.hp + 25, s.config.hp)
    else s.shield = clamp(s.shield + 20, 40)
    s.cooldown = 30
    s.notice = repair ? 'Đã sửa tuyến đường.' : 'Đã gia cố tuyến đường.'
    return s
  }
  if ('slot' in c) {
    const unit = s.stations[c.slot]
    if (c.type === 'PLACE_SUPPORT') {
      requireRule(!unit, 'Ô đã có trạm.')
      const cost = supports[c.kind].cost
      supply(s, -cost, c.type)
      s.stations[c.slot] = { kind: c.kind, spent: cost, hp: 60, level: 1 }
      s.notice = 'Đã đặt trạm ' + supports[c.kind].label + ' ở ô ' + (c.slot + 1) + '.'
    } else {
      requireRule(unit, 'Ô chưa có trạm.')
      if (c.type === 'REMOVE_SUPPORT') {
        supply(s, Math.floor(unit.spent / 2), c.type)
        s.stations[c.slot] = null
        s.notice = 'Đã thu hồi một phần hậu cần.'
      } else if (c.type === 'REPAIR_SUPPORT') {
        requireRule(unit.hp < 60, 'Trạm còn nguyên vẹn.')
        supply(s, -12, c.type)
        unit.hp = 60
        s.notice = 'Đã sửa trạm.'
      } else {
        requireRule(unit.level < 3 && unit.hp > 0, 'Trạm đã đạt cấp tối đa hoặc đang hỏng.')
        const cost = unit.level === 1 ? 25 : 40
        supply(s, -cost, c.type)
        unit.level++
        unit.spent += cost
        s.notice = 'Đã nâng trạm lên cấp ' + unit.level + '.'
      }
    }
  }
  return s
}
export function effectiveDamage(raw: number, bp: number) {
  if (raw <= 0) return 0
  return Math.max(1, Math.ceil((raw * (10000 - clamp(bp, 6000))) / 10000))
}
export function inRange(s: State, index: number, kind: Kind) {
  const [x, y] = s.map.slots[index],
    j = Math.min(5, s.round)
  const [a, b] = s.map.path[j],
    [u, v] = s.map.path[j + 1]
  return (x * 2 - a - u) ** 2 + (y * 2 - b - v) ** 2 <= (supports[kind].range * 80 * 2) ** 2
}
function pulse(s: State) {
  let mitigation = 0,
    recovery = 0,
    delivery = 0
  s.stations.forEach((u, i) => {
    if (!u || !u.hp || !inRange(s, i, u.kind)) return
    if (u.kind === 'PROTECTION') mitigation += 1500 * (1 + u.level)
    if (u.kind === 'RECOVERY') recovery += 5 * u.level
    if (u.kind === 'LOGISTICS') delivery += u.level
    u.hp = clamp(u.hp - 4, 60)
  })
  s.seed = (Math.imul(1664525, s.seed) + 1013904223) >>> 0
  const city = s.map.id === 'city'
  const change = city ? (s.step === duration(s) ? 6 : -2) : 0
  const raw = Math.ceil(
    ((12 + change + s.round + (s.seed % 5)) * (s.config.pressure + (s.waves ? 5 * s.round : 0))) / 100,
  )
  const damage = s.grace ? 0 : effectiveDamage(raw, mitigation)
  const absorbed = Math.min(s.shield, damage)
  s.shield -= absorbed
  s.hp = clamp(s.hp - damage + absorbed, s.config.hp)
  s.notice = 'Hao mòn ' + damage + ' · Bảo vệ hấp thụ ' + absorbed + '.'
  if (s.hp === 0) {
    if (!s.lives) {
      s.phase = 'LOST'
      s.notice = 'Tuyến đường đã hết độ bền và lượt cứu nguy.'
      return
    }
    s.lives--
    s.hp = Math.floor(s.config.hp / 2)
    s.shield = 0
    s.grace = 20
    supply(s, -Math.min(s.supplies, 15), 'RESCUE')
    s.notice = 'Đã dùng một lượt cứu nguy. Độ bền còn ' + s.hp + '.'
  } else s.hp = clamp(s.hp + recovery, s.config.hp)
  if (delivery) supply(s, 3 * delivery, 'LOGISTICS')
  if (city) {
    if (mitigation || absorbed || s.hp >= 65) s.delivered++
    else s.notice += ' Công trình chưa được che chắn.'
  } else if (s.map.id === 'forest' && (delivery || s.hp >= 25)) s.delivered++
}
export function day(tick: number) {
  return Math.min(55, 1 + Math.floor(tick / 80))
}
export function duration(s: State) {
  const ticks = s.config.segmentTicks
  const nominal =
    s.map.id !== 'delta'
      ? ticks
      : s.boosted
        ? ticks - (ticks === 720 ? 100 : 20)
        : ticks + (ticks === 720 ? 20 : 4)
  return s.coordinated ? 4 * Math.round((nominal * 0.9) / 4) : nominal
}
export function advance(original: State, ticks: number) {
  requireRule(Number.isSafeInteger(ticks) && ticks >= 0 && ticks <= 6000, 'Số nhịp không hợp lệ.')
  if (original.phase !== 'RUNNING' || !ticks) return original
  const s = structuredClone(original)
  for (let i = 0; i < ticks && s.phase === 'RUNNING'; i++) {
    s.tick++
    s.step++
    s.grace = Math.max(0, s.grace - 1)
    s.cooldown = Math.max(0, s.cooldown - 1)
    if (s.step % (duration(s) / 4) === 0) pulse(s)
    if (terminal(s)) break
    if (s.step === duration(s)) {
      if (s.map.id === 'delta') {
        s.delivered++
        s.boosted = false
      }
      delete s.coordinated
      s.round++
      s.step = 0
      supply(s, 20 + Math.min(15, Math.floor(s.hp / 6)), 'SEGMENT')
      s.phase = 'READY'
      if (s.round === (s.waves ?? 6)) {
        s.phase = s.waves || s.delivered >= s.config.goal ? 'WON' : 'LOST'
        s.notice = s.waves
          ? 'Đã giữ vững qua toàn bộ thử thách.'
          : s.phase === 'WON'
            ? s.map.id === 'delta'
              ? 'Đã tới đích đúng hạn.'
              : s.map.id === 'city'
                ? 'Đã bảo toàn hạ tầng.'
                : 'Hàng đã đến đích.'
            : 'Chưa đạt mục tiêu của chương.'
      }
    }
    if (s.tick >= s.config.deadline && s.phase !== 'WON') {
      s.phase = 'LOST'
      s.notice = 'Đã hết thời gian.'
    }
  }
  return s
}
export type Event = { ticks: number } | Command
export function replay(seed: number, events: Event[], config = training, map = forest) {
  return events.reduce(
    (s, e) => ('ticks' in e ? advance(s, e.ticks) : act(s, e)),
    initial(seed, config, map),
  )
}
