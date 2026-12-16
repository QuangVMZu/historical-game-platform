import { newCombat, combatStep, recoverFormation, deployHealth, type Combat } from './defense-combat'
export { regroup, tokenPosition, type Combat, type CombatEvent } from './defense-combat'
import { maps, position, type Point } from './defense-maps'
export const kinds = [
  'MILITIA',
  'REGULAR',
  'GUERRILLA',
  'ARMOR',
  'MORTAR',
  'AIR_GUARD',
  'BREAKER',
  'LOGISTICS',
  'MEDICAL',
  'ENGINEERS',
] as const
export type Kind = (typeof kinds)[number]
export const families = ['FOOT', 'SCOUT', 'WHEEL', 'TRACK', 'AIR'] as const
export type Family = (typeof families)[number]
export const campaigns = ['Giữ mạch Trường Sơn', 'Bảo vệ Hà Nội', 'Tổng tiến công']
export const names = ['Bộ binh', 'Đặc công', 'Xe cơ giới và xe pháo', 'Xe tăng và máy bay', 'Tổng lực']
export const tickMs = 100
export const legacyDurations = [160, 170, 180, 190, 200]
export const durations = [360, 390, 420, 450, 480]
export const waveTicks = (b: Battle) => (b.combat ? durations : legacyDurations)[b.wave]
export const pressure = maps.map((_, c) =>
  durations.map((end, w) => {
    const tier = 5 * c + w
    return {
      end,
      index: 100 + 4 * tier,
      vitality: 115 + 4 * c + 8 * w,
      cap: 4 + w + c,
      vanguard: [
        [171, 229, 275, 308, 505],
        [141, 191, 225, 238, 342],
        [195, 206, 208, 260, 310],
      ][c][w],
    }
  }),
)
export const payouts = [80, 120, 200]
export const credits = [20, 30, 50]
export const registry: Record<
  Kind,
  { label: string; cost: number; power: number; delay: number; radius: number; hint: string }
> = {
  MILITIA: {
    label: 'Dân quân tự vệ',
    cost: 30,
    power: 7,
    delay: 7,
    radius: 325,
    hint: 'Tạo nhịp cản đều đặn cho một mục tiêu.',
  },
  REGULAR: {
    label: 'Bộ đội chủ lực',
    cost: 50,
    power: 12,
    delay: 8,
    radius: 370,
    hint: 'Cộng dần đến 4 sức cản khi giữ nhịp liên tiếp.',
  },
  GUERRILLA: {
    label: 'Du kích',
    cost: 45,
    power: 18,
    delay: 10,
    radius: 330,
    hint: 'Luân phiên nghỉ ngắn và tạo nhịp cản mạnh.',
  },
  ARMOR: {
    label: 'Xe tăng',
    cost: 85,
    power: 35,
    delay: 12,
    radius: 415,
    hint: 'Sức cản cao, cần thêm thời gian hồi.',
  },
  MORTAR: {
    label: 'Đội pháo cối',
    cost: 65,
    power: 15,
    delay: 11,
    radius: 380,
    hint: 'Tạo một vòng cản sau 0,3 giây cho tối đa ba mục tiêu gần nhau.',
  },
  AIR_GUARD: {
    label: 'Phòng không',
    cost: 60,
    power: 30,
    delay: 7,
    radius: 490,
    hint: 'Cản nhóm trên không, hỗ trợ nhẹ khi không có nhóm bay.',
  },
  BREAKER: {
    label: 'Chống tăng',
    cost: 70,
    power: 18,
    delay: 9,
    radius: 390,
    hint: 'Cộng 14 sức cản với mục tiêu còn dấu giáp.',
  },
  LOGISTICS: {
    label: 'Hậu cần',
    cost: 50,
    power: 0,
    delay: 0,
    radius: 0,
    hint: 'Nhận thêm 10/15/20 quân phí sau đợt 1–4, tối đa 30.',
  },
  MEDICAL: {
    label: 'Quân y',
    cost: 55,
    power: 0,
    delay: 0,
    radius: 515,
    hint: 'Hồi 15/20/25 thể lực cho đồng đội trong vùng, tối đa 25.',
  },
  ENGINEERS: {
    label: 'Công binh',
    cost: 55,
    power: 0,
    delay: 0,
    radius: 0,
    hint: 'Phục hồi 4/6/8 HP sau đợt 1–4, tối đa 10.',
  },
}
export type Unit = {
  instanceId?: string
  unitHp?: number
  unitMaxHp?: number
  disabled?: boolean
  site: number
  kind: Kind
  level: number
  stamina: number
  cooldown: number
  spent: number
  actions: number
  chain: number
}
export type Token = {
  instanceId?: string
  sky?: boolean
  nextAction?: number
  id: number
  family: Family
  path: number
  progress: number
  hp: number
  maxHp: number
  start: number
  duration: number
  leak: number
  armor: number
}
export type Order =
  | { type: 'BUY'; site: number; kind: Kind }
  | { type: 'UPGRADE' | 'SELL'; site: number }
export type Effect = {
  id: string
  tick: number
  site: number
  target: number
  kind: 'HIT' | 'LEAK' | 'SUPPLY' | 'REPAIR' | 'HEAL' | 'DEPLOY' | 'UPGRADE'
  x: number
  y: number
  amount: number
}
export type Phase =
  | 'INTRO'
  | 'PREVIEW'
  | 'QUESTION'
  | 'PREPARE'
  | 'COUNTDOWN'
  | 'ACTIVE'
  | 'SETTLE'
  | 'WON'
  | 'LOST'
export type Battle = {
  combat?: Combat
  campaign: number
  wave: number
  phase: Phase
  tick: number
  hp: number
  credits: number
  points: number
  units: Unit[]
  tokens: Token[]
  effects: Effect[]
  total: number
  leaked: number
  prevented: number
  earned: number
  spent: number
  refunds: number
  sequence: number
  pending: (Point & { due: number; power: number; site: number })[]
}
export const legacyVersions = {
  schema: 'defense-v2',
  rules: '2.0',
  economy: '2.0',
  maps: '2.0',
  art: '2.0',
  scoring: 'KDI-2',
}
export const versions = {
  ...legacyVersions,
  rules: '2.1',
  combat: 'reciprocal-1',
  timing: '210-795',
  balance: '97f6752184aacbf13dc610d3a6e3ce4fdca5eaf995fc20d7d91b06282723a292',
  art: 'mini-2.3',
}
const mix: Family[][] = [
  ['FOOT'],
  ['FOOT', 'SCOUT', 'FOOT'],
  ['WHEEL', 'FOOT', 'SCOUT', 'WHEEL'],
  ['TRACK', 'FOOT', 'AIR', 'WHEEL', 'AIR'],
  ['FOOT', 'WHEEL', 'SCOUT', 'AIR', 'TRACK', 'SCOUT', 'FOOT', 'TRACK', 'AIR', 'WHEEL'],
]
const traits: Record<Family, number[]> = {
  FOOT: [21, 70, 8],
  SCOUT: [23, 52, 9],
  WHEEL: [32, 64, 10],
  TRACK: [46, 82, 14],
  AIR: [31, 57, 11],
}
function requireRule(ok: unknown, message = 'Trạng thái không hợp lệ.'): asserts ok {
  if (!ok) throw Error(message)
}
const integer = (n: number, max: number) => Number.isSafeInteger(n) && n >= 0 && n <= max
export function legacySchedule(c: number, w: number): Token[] {
  requireRule(integer(c, 2) && integer(w, 4))
  const count = Math.round(([10, 13, 16, 19, 24][w] * (10 + c)) / 10)
  const group = mix[w],
    end = legacyDurations[w]
  return Array.from({ length: count }, (_, i) => {
    const family = group[i % group.length],
      [base, travel, leak] = traits[family]
    const last = i === count - 1
    const duration = last ? 45 : travel
    const hp = Math.round(((base + 4 * w) * (100 + c * 18) * (last ? 2.1 : 1)) / 100)
    const start = last
      ? end - duration
      : Math.min(end - duration - 1, Math.round((i * (end - 49)) / (count - 1)))
    return {
      id: i + 1,
      path: i % (c + 1),
      family,
      start,
      duration,
      hp,
      maxHp: hp,
      progress: 0,
      leak,
      armor: family === 'TRACK' || family === 'WHEEL' ? 12 : 0,
    }
  })
}
export const legacySchedules = maps.map((_, c) => legacyDurations.map((_, w) => legacySchedule(c, w)))
export function schedule(c: number, w: number): Token[] {
  const original = legacySchedule(c, w)
  const { end, vitality, vanguard } = pressure[c][w]
  return original.map((old, i) => {
    const last = i === original.length - 1
    const duration = 2 * old.duration
    const start = last
      ? end - duration
      : Math.min(end - duration - 1, Math.round((i * (end - 99)) / (original.length - 1)))
    const hp = last
      ? vanguard
      : Math.round(((traits[old.family][0] + 7) * vitality) / 100) + (w === 1 ? 12 : 0)
    return {
      ...old,
      sky: old.family === 'AIR',
      start,
      duration,
      hp,
      maxHp: hp,
      nextAction: start + 7 + (i % 4),
    }
  })
}
export const schedules = maps.map((_, c) => durations.map((_, w) => schedule(c, w)))
export function initial(campaign: number, rules = versions.rules, attempt = 'local'): Battle {
  requireRule(integer(campaign, 2) && (rules === legacyVersions.rules || rules === versions.rules))
  return {
    ...(rules === versions.rules ? { combat: newCombat(attempt) } : {}),
    campaign,
    wave: 0,
    hp: 100,
    tick: 0,
    credits: 120,
    earned: 120,
    spent: 0,
    refunds: 0,
    points: 0,
    units: [],
    tokens: [],
    phase: 'INTRO',
    effects: [],
    total: (rules === versions.rules ? schedules : legacySchedules)[campaign][0].length,
    prevented: 0,
    leaked: 0,
    sequence: 0,
    pending: [],
  }
}
export function award(b: Battle, tier: number, correct: boolean): Battle {
  requireRule(b.phase === 'QUESTION' && integer(tier, 2))
  const delta = correct ? credits[tier] : 0
  return {
    ...b,
    points: b.points + (correct ? payouts[tier] : 0),
    credits: b.credits + delta,
    earned: b.earned + delta,
  }
}
export const upgradeCost = (kind: Kind, level: number) =>
  Math.ceil((registry[kind].cost * (level === 1 ? 6 : 9)) / 10)
export const refund = (u: Unit) => Math.floor(u.spent / 2)
export function strength(u: Unit, units: Unit[] = [u]) {
  const shared = units.filter((a) => a.kind === u.kind).length
  const variety = shared <= 2 ? 100 : shared === 3 ? 78 : 60
  return Math.round(
    (registry[u.kind].power * (100 + u.level * 60 - 60) * (u.stamina < 60 ? 85 : 100) * variety) /
      1000000,
  )
}
function cue(b: Battle, kind: Effect['kind'], site: number, amount: number, p: Point, target = 0) {
  b.effects.push({
    id: [b.campaign, b.wave, ++b.sequence].join('-'),
    tick: b.tick,
    kind,
    site,
    amount,
    x: p.x,
    y: p.y,
    target,
  })
  if (b.effects.length > 30) b.effects.shift()
}
export function order(b: Battle, cmd: Order): Battle {
  requireRule(b.phase === 'PREPARE', 'Chỉ được thay đổi lực lượng khi chuẩn bị.')
  requireRule(integer(cmd.site, 9), 'Vị trí không hợp lệ.')
  const unit = b.units.find((u) => u.site === cmd.site)
  const next = { ...b, units: b.units.filter((u) => u.site !== cmd.site), effects: [] }
  if (cmd.type === 'SELL') {
    requireRule(unit, 'Vị trí chưa có lực lượng.')
    next.credits += refund(unit)
    next.refunds += refund(unit)
    return next
  }
  let item: Unit, cost: number
  if (cmd.type === 'BUY') {
    requireRule(!unit && kinds.includes(cmd.kind), 'Hãy chọn vị trí còn trống.')
    cost = registry[cmd.kind].cost
    item = {
      site: cmd.site,
      kind: cmd.kind,
      level: 1,
      stamina: 100,
      spent: cost,
      actions: 0,
      chain: 0,
      cooldown: 0,
    }
  } else {
    requireRule(cmd.type === 'UPGRADE' && unit && unit.level < 3, 'Không thể nâng cấp thêm.')
    cost = upgradeCost(unit.kind, unit.level)
    item = { ...unit, level: unit.level + 1, spent: unit.spent + cost }
  }
  requireRule(cost <= b.credits, 'Chưa đủ quân phí.')
  next.credits -= cost
  next.spent += cost
  if (b.combat) deployHealth(next, item, unit)
  next.units.push(item)
  next.units.sort((a, z) => a.site - z.site)
  cue(next, cmd.type === 'BUY' ? 'DEPLOY' : 'UPGRADE', cmd.site, -cost, maps[b.campaign].sites[cmd.site])
  return next
}
export function begin(b: Battle): Battle {
  requireRule(b.phase === 'COUNTDOWN' || b.phase === 'PREPARE')
  return {
    ...b,
    phase: 'ACTIVE',
    ...(b.combat ? { combat: newCombat(b.combat.attempt, b.combat.generation, b.wave) } : {}),
    tick: 0,
    effects: [],
    units: b.units.map((u) => ({ ...u, actions: 0, chain: 0, cooldown: 0 })),
  }
}
export function nextWave(b: Battle): Battle {
  requireRule(b.phase === 'SETTLE' && b.prevented + b.leaked === b.total && b.hp > 0)
  if (b.wave === 4) return { ...b, phase: 'WON' }
  return {
    ...b,
    wave: b.wave + 1,
    ...(b.combat ? { combat: { ...b.combat, events: [] } } : {}),
    phase: 'PREVIEW',
    tick: 0,
    effects: [],
    leaked: 0,
    prevented: 0,
    total: (b.combat ? schedules : legacySchedules)[b.campaign][b.wave + 1].length,
  }
}
const nearby = (p: Point, q: Point, r: number) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2 <= r * r
const point = (b: Battle, t: Token) => position(b.campaign, t.path, t.progress)
export function settle(b: Battle) {
  requireRule(b.prevented + b.leaked === b.total)
  b.phase = 'SETTLE'
  b.pending = []
  if (b.combat) return recoverFormation(b)
  for (const u of b.units) if (u.actions) u.stamina = Math.max(0, u.stamina - 15)
  if (b.wave === 4) return
  const { sites } = maps[b.campaign]
  let supply = 0,
    repair = 0
  for (const u of b.units) {
    if (u.kind === 'LOGISTICS') {
      const gain = Math.min(30 - supply, 5 * u.level + 5)
      supply += gain
      if (gain) cue(b, 'SUPPLY', u.site, gain, sites[u.site])
    }
    if (u.kind === 'ENGINEERS') {
      const gain = Math.min(10 - repair, 100 - b.hp - repair, 2 + 2 * u.level)
      repair += gain
      if (gain) cue(b, 'REPAIR', u.site, gain, sites[u.site])
    }
    if (registry[u.kind].power && u.stamina < 100) {
      let restore = 0
      for (const h of b.units)
        if (h.kind === 'MEDICAL' && nearby(sites[h.site], sites[u.site], registry.MEDICAL.radius))
          restore += 10 + 5 * h.level
      const amount = Math.min(25, restore, 100 - u.stamina)
      u.stamina += amount
      if (amount) cue(b, 'HEAL', u.site, amount, sites[u.site])
    }
  }
  b.credits += 20 + supply
  b.earned += 20 + supply
  b.hp += repair
}
function hit(b: Battle, t: Token, site: number, power: number) {
  const delta = Math.min(t.hp, power)
  t.hp -= delta
  cue(b, 'HIT', site, delta, point(b, t), t.id)
}
function step(b: Battle) {
  const map = maps[b.campaign],
    tick = ++b.tick
  b.effects = b.effects.filter((e) => tick - e.tick < 8)
  for (const t of legacySchedules[b.campaign][b.wave]) if (t.start === tick - 1) b.tokens.push({ ...t })
  for (const t of b.tokens) t.progress = (tick - t.start) / t.duration
  const ordered = b.tokens.slice().sort((a, z) => z.progress - a.progress || a.id - z.id)
  const points = new Map(ordered.map((t) => [t.id, point(b, t)]))
  for (const e of b.pending)
    if (e.due === tick) {
      const targets = ordered.filter((t) => t.hp && nearby(e, points.get(t.id)!, 240)).slice(0, 3)
      for (const t of targets) hit(b, t, e.site, e.power)
    }
  b.pending = b.pending.filter((e) => e.due > tick)
  for (const u of b.units) {
    const k = u.kind,
      def = registry[k]
    if (!def.power || --u.cooldown > 0) continue
    u.cooldown = 0
    const choices = ordered.filter(
      (t) => t.hp && nearby(map.sites[u.site], points.get(t.id)!, def.radius),
    )
    const t = (k === 'AIR_GUARD' ? choices.find((t) => t.family === 'AIR') : undefined) ?? choices[0]
    if (!t) {
      u.chain = 0
      continue
    }
    u.cooldown = def.delay
    u.actions++
    let value = strength(u, b.units)
    if (k === 'REGULAR') {
      u.chain = Math.min(u.chain + 1, 4)
      value += u.chain
    }
    if (k === 'GUERRILLA') {
      u.cooldown = u.actions % 2 ? 12 : 7
      value += u.actions % 2 ? 0 : 4
    }
    if (k === 'AIR_GUARD' && t.family !== 'AIR') value = Math.round(value / 3)
    if (k === 'BREAKER' && t.armor) {
      value += 14
      t.armor = 0
    }
    if (k === 'MORTAR')
      b.pending.push({ ...points.get(t.id)!, site: u.site, power: value, due: tick + 3 })
    else hit(b, t, u.site, value)
  }
  for (const t of ordered) {
    if (!t.hp) b.prevented++
    else if (t.progress >= 1) {
      b.hp = Math.max(0, b.hp - t.leak)
      b.leaked++
      cue(b, 'LEAK', -1, -t.leak, map.base, t.id)
    }
  }
  b.tokens = b.tokens.filter((t) => t.hp && t.progress < 1)
  if (b.hp === 0) b.phase = 'LOST'
  else if (b.tick === legacyDurations[b.wave]) settle(b)
}
export function advance(b: Battle, ticks: number): Battle {
  requireRule(integer(ticks, 10000))
  if (!ticks || b.phase !== 'ACTIVE') return b
  const next = {
    ...b,
    units: b.units.map((u) => ({ ...u })),
    tokens: b.tokens.map((t) => ({ ...t })),
    effects: b.effects.slice(),
    pending: b.pending.slice(),
    ...(b.combat ? { combat: { ...b.combat, events: b.combat.events.slice() } } : {}),
  }
  const update = next.combat ? combatStep : step
  for (let i = 0; i < ticks && next.phase === 'ACTIVE'; i++) update(next)
  return next
}
// Callers invalidate the cache on a new authoritative snapshot.
export function projectBattle(source: Battle, tick: number, prior?: Battle) {
  const b = prior && tick >= prior.tick ? prior : source
  return advance(b, Math.max(0, Math.min(waveTicks(source), tick) - b.tick))
}
export function defensePoints(prevented: number, total: number) {
  requireRule(integer(total, 1000) && total > 0 && integer(prevented, total))
  return Math.floor((400 * prevented + total) / (2 * total))
}
export type RecordWave = {
  combat?: { received: number; disabled: number; healed: number; health: number[]; ledger: number }
  id: string
  wave: number
  total: number
  prevented: number
  leaked: number
  hp: number
  earned: number
  spent: number
  refunds: number
  tick: number
  remaining: number
}
export function waveRecord(b: Battle, attempt: string): RecordWave {
  return {
    id: attempt + '-' + b.wave,
    ...(b.combat
      ? {
          combat: {
            received: b.combat.received,
            disabled: b.combat.disabled,
            healed: b.combat.healed,
            health: b.units.map((u) => u.unitHp!),
            ledger: b.combat.ledger,
          },
        }
      : {}),
    wave: b.wave,
    total: b.total,
    prevented: b.prevented,
    leaked: b.leaked,
    hp: b.hp,
    earned: b.earned,
    spent: b.spent,
    refunds: b.refunds,
    tick: b.tick,
    remaining: b.credits,
  }
}
export type Victory = {
  run: string
  attempt: string
  campaign: number
  release: string
  hp: number
  correct: number[]
  waves: RecordWave[]
}
export function finalScore(wins: Victory[]) {
  requireRule(wins.length === 3 && new Set(wins.map((x) => x.attempt)).size === 3)
  const seen = new Set<string>(),
    correct = [0, 0, 0]
  let defense = 0,
    hp = 0,
    prevented = 0,
    leaked = 0
  for (const [i, v] of wins.entries()) {
    requireRule(
      v.campaign === i &&
        v.run === wins[0].run &&
        v.release === wins[0].release &&
        integer(v.hp, 100) &&
        v.waves.length === 5 &&
        v.correct.length === 3,
    )
    hp += v.hp
    v.correct.forEach((n, t) => {
      requireRule(integer(n, 5))
      correct[t] += n
    })
    v.waves.forEach((w, j) => {
      requireRule(w.wave === j && !seen.has(w.id) && w.prevented + w.leaked === w.total)
      seen.add(w.id)
      defense += defensePoints(w.prevented, w.total)
      prevented += w.prevented
      leaked += w.leaked
    })
  }
  const knowledge = correct.reduce((sum, n, i) => sum + n * payouts[i], 0)
  const integrity = Math.floor((1000 * hp + 150) / 300)
  return {
    correct,
    hp,
    knowledge,
    defense,
    integrity,
    prevented,
    leaked,
    total: knowledge + defense + integrity,
  }
}
export type Score = ReturnType<typeof finalScore>
export const compareScores = (a: Score, b: Score) =>
  b.total - a.total || b.knowledge - a.knowledge || b.defense - a.defense || b.hp - a.hp
