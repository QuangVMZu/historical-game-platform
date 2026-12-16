import { maps, position, type Point } from './defense-maps'
import {
  pressure,
  registry,
  schedules,
  settle,
  strength,
  waveTicks,
  type Battle,
  type Unit,
  type Token,
  type Family,
  type Kind,
} from './defense'

export type CombatEvent = {
  id: string
  source: string
  recipient: string
  site: number
  target: number
  visual: Kind | Family
  launchTick: number
  resolveTick: number
  from: Point
  to: Point
  outcome: 'PENDING' | 'HIT' | 'EXPIRED' | 'ABSORBED' | 'RECOVERED' | 'REGROUPED' | 'LEAKED'
  pool: 'unitHp' | 'enemyHp' | 'armor' | 'stamina' | 'credits' | 'baseHp'
  before: number
  after: number
  token?: Token
  group?: string
  power?: number
}
export type Combat = {
  attempt: string
  generation: number
  regrouped: number
  events: CombatEvent[]
  received: number
  disabled: number
  healed: number
  ledger: number
}
export function newCombat(attempt: string, generation = 0, regrouped = 0): Combat {
  return {
    attempt,
    generation,
    regrouped,
    events: [],
    received: 0,
    disabled: 0,
    healed: 0,
    ledger: 2166136261,
  }
}
export function tokenPosition(campaign: number, t: Token, progress = t.progress) {
  return position(campaign, t.sky ? t.id % 3 : t.path, progress, t.sky)
}
const maxima: Record<Kind, number> = {
  MILITIA: 92,
  REGULAR: 120,
  GUERRILLA: 96,
  ARMOR: 150,
  MORTAR: 105,
  AIR_GUARD: 110,
  BREAKER: 116,
  LOGISTICS: 108,
  MEDICAL: 100,
  ENGINEERS: 112,
}
export function deployHealth(b: Battle, u: Unit, prior?: Unit) {
  const c = b.combat!
  const max = Math.round((maxima[u.kind] * (153 + 40 * (u.level - 1))) / 100)
  if (!prior) {
    b.combat = { ...c, generation: c.generation + 1, events: [] }
    u.instanceId = c.attempt + '-F' + b.combat.generation
  }
  u.unitMaxHp = max
  u.unitHp = prior ? Math.ceil((prior.unitHp! * max) / prior.unitMaxHp!) : max
  u.disabled = u.unitHp === 0
}
function eventId(b: Battle) {
  return b.combat!.attempt + '-' + b.wave + '-' + ++b.sequence
}
function account(c: Combat, e: CombatEvent) {
  // Rolling audit checksum is included in the signed replay digest.
  for (const v of [e.resolveTick, e.target, e.site, e.before, e.after])
    c.ledger = Math.imul(c.ledger ^ v, 16777619) >>> 0
}
function grant(
  b: Battle,
  u: Unit,
  subject: Unit,
  pool: CombatEvent['pool'],
  before: number,
  after: number,
  regroup = false,
) {
  if (before === after) return
  const sites = maps[b.campaign].sites
  const e: CombatEvent = {
    id: eventId(b),
    pool,
    before,
    after,
    source: u.instanceId!,
    recipient: pool === 'baseHp' ? 'base' : subject.instanceId!,
    site: u.site,
    target: 0,
    visual: u.kind,
    launchTick: b.tick,
    resolveTick: b.tick,
    from: sites[u.site],
    to: pool === 'baseHp' ? maps[b.campaign].base : sites[subject.site],
    outcome: regroup ? 'REGROUPED' : 'RECOVERED',
  }
  b.combat!.events.push(e)
  account(b.combat!, e)
  if (regroup) return
  const kind = pool === 'baseHp' ? 'REPAIR' : pool === 'credits' ? 'SUPPLY' : 'HEAL'
  if (pool !== 'unitHp')
    b.effects.push({
      id: e.id,
      kind,
      tick: b.tick,
      site: subject.site,
      target: 0,
      ...e.to,
      amount: after - before,
    })
}
export function regroup(b: Battle): Battle {
  if (!b.combat || b.phase !== 'PREPARE' || b.combat.regrouped === b.wave) return b
  const next = {
    ...b,
    units: b.units.map((u) => ({ ...u })),
    combat: { ...b.combat, regrouped: b.wave, events: [] as CombatEvent[] },
  }
  for (const u of next.units) {
    const before = u.unitHp!
    u.unitHp = Math.max(before, Math.ceil((u.unitMaxHp! * 35) / 100))
    u.disabled = false
    grant(next, u, u, 'unitHp', before, u.unitHp, true)
  }
  return next
}
const near = (a: Point, b: Point, r: number) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= r * r
export function recoverFormation(b: Battle) {
  for (const u of b.units) if (u.actions) u.stamina = Math.max(0, u.stamina - 15)
  if (b.wave === 4) return
  const sites = maps[b.campaign].sites
  let repair = 10,
    supply = 30
  b.credits += 20
  b.earned += 20
  for (const u of b.units) {
    if (u.disabled) continue
    if (u.kind === 'ENGINEERS') {
      const n = Math.min(2 + u.level * 2, repair, 100 - b.hp)
      grant(b, u, u, 'baseHp', b.hp, b.hp + n)
      b.hp += n
      repair -= n
    } else if (u.kind === 'LOGISTICS') {
      const n = Math.min(5 + u.level * 5, supply)
      grant(b, u, u, 'credits', b.credits, b.credits + n)
      b.earned += n
      b.credits += n
      supply -= n
    }
    let life = 20,
      stamina = 25
    for (const h of b.units) {
      if (
        h.kind !== 'MEDICAL' ||
        h.disabled ||
        !near(sites[h.site], sites[u.site], registry.MEDICAL.radius)
      )
        continue
      const heal = Math.min(6 + h.level * 4, life, u.unitMaxHp! - u.unitHp!)
      grant(b, h, u, 'unitHp', u.unitHp!, u.unitHp! + heal)
      b.combat!.healed += heal
      u.unitHp! += heal
      life -= heal
      const n = Math.min(10 + 5 * h.level, stamina, 100 - u.stamina)
      grant(b, h, u, 'stamina', u.stamina, u.stamina + n)
      u.stamina += n
      stamina -= n
    }
  }
}

// Each entity commits once per action. Group children share a single visual origin.
const enemyStyle: Record<Family, [number, number, number]> = {
  FOOT: [0, 73, 3],
  SCOUT: [0, 61, 3],
  WHEEL: [1, 73, 4],
  TRACK: [3, 84, 5],
  AIR: [2, 74, 6],
}
function commit(
  b: Battle,
  u: Unit,
  t: Token,
  reverse: boolean,
  power: number,
  travel: number,
  group?: string,
) {
  const launchTick = b.tick + 1,
    resolveTick = launchTick + travel
  const site = maps[b.campaign].sites[u.site]
  const p = tokenPosition(b.campaign, t, (launchTick - t.start) / t.duration)
  const to = tokenPosition(b.campaign, t, (resolveTick - t.start) / t.duration)
  const e: CombatEvent = {
    id: eventId(b),
    source: reverse ? t.instanceId! : u.instanceId!,
    recipient: reverse ? u.instanceId! : t.instanceId!,
    site: u.site,
    target: t.id,
    visual: reverse ? t.family : u.kind,
    launchTick,
    resolveTick,
    from: reverse ? p : site,
    to: reverse ? site : to,
    outcome: 'PENDING',
    pool: reverse ? 'unitHp' : 'enemyHp',
    before: 0,
    after: 0,
    power,
    token: { ...t, progress: (launchTick - t.start) / t.duration },
    ...(group ? { group } : {}),
  }
  b.combat!.events.push(e)
}
function expire(e: CombatEvent, tick: number): CombatEvent {
  return { ...e, outcome: 'EXPIRED', resolveTick: tick }
}
function resolve(b: Battle) {
  const c = b.combat!
  // Entries are immutable after publication. Resolve ties by creation ordinal.
  for (let i = 0; i < c.events.length; i++) {
    const e = c.events[i]
    if (e.outcome !== 'PENDING' || e.resolveTick !== b.tick) continue
    const u = b.units.find((a) => a.instanceId === e.recipient)
    const t = b.tokens.find((a) => a.instanceId === e.recipient)
    if ((!u || u.disabled) && !t?.hp) {
      c.events[i] = expire(e, b.tick)
      continue
    }
    const before = t ? t.hp : u!.unitHp!
    let power = e.power!
    if (t?.armor) {
      const armor = t.armor
      const absorbed = e.visual === 'BREAKER' ? armor : Math.min(armor, Math.ceil(power / 5))
      t.armor -= absorbed
      if (e.visual === 'BREAKER') power += 14
      else power -= absorbed
      const chip: CombatEvent = {
        ...e,
        id: e.id + '-armor',
        outcome: 'ABSORBED',
        pool: 'armor',
        before: armor,
        after: t.armor,
        token: { ...t },
      }
      c.events.push(chip)
      account(c, chip)
    }
    const after = Math.max(0, before - power)
    if (t) t.hp = after
    else {
      u!.unitHp = after
      c.received += before - after
      if (!after) {
        u!.disabled = true
        c.disabled++
      }
    }
    const result: CombatEvent = {
      ...e,
      outcome: before === after ? 'ABSORBED' : 'HIT',
      before,
      after,
      ...(t ? { token: { ...t }, to: tokenPosition(b.campaign, t) } : {}),
    }
    c.events[i] = result
    account(c, result)
  }
}
function act(b: Battle) {
  const c = b.combat!,
    sites = maps[b.campaign].sites
  const tier = pressure[b.campaign][b.wave]
  const left = tier.end - b.tick
  const sorted = b.tokens.slice().sort((a, z) => z.progress - a.progress || a.id - z.id)
  const positions = sorted.map((t) => tokenPosition(b.campaign, t))
  const pending = c.events.filter((e) => e.outcome === 'PENDING')
  let outgoing = pending.filter((e) => e.pool === 'unitHp').length
  const live = b.units.filter((u) => !u.disabled)
  for (const u of live) {
    const k = u.kind,
      def = registry[k]
    if (!def.power || (u.cooldown > 0 && --u.cooldown > 0)) continue
    const travel = k === 'MORTAR' || k === 'AIR_GUARD' ? 6 : k === 'ARMOR' ? 5 : k === 'BREAKER' ? 4 : 3
    if (left <= travel) continue
    const choices = sorted.filter(
      (t, i) =>
        near(sites[u.site], positions[i], def.radius) &&
        t.start + t.duration >= b.tick + travel + 1 &&
        !pending.some((e) => e.recipient === t.instanceId && e.power! >= t.hp),
    )
    const t = (k === 'AIR_GUARD' ? choices.find((t) => t.family === 'AIR') : undefined) ?? choices[0]
    if (!t) {
      u.chain = 0
      continue
    }
    u.cooldown = Math.round(def.delay * 1.55)
    u.actions++
    let power = strength(u, live)
    if (k === 'REGULAR') {
      u.chain = Math.min(u.chain + 1, 4)
      power += u.chain
    }
    if (k === 'GUERRILLA') {
      u.cooldown = u.actions % 2 ? 17 : 11
      if (!(u.actions % 2)) power += 4
    }
    if (k === 'AIR_GUARD' && t.family !== 'AIR') power = Math.round(power / 3)
    if (k === 'MORTAR') {
      const group = eventId(b)
      const p = tokenPosition(b.campaign, t)
      for (const child of choices.filter((a) => near(p, tokenPosition(b.campaign, a), 240)).slice(0, 3))
        commit(b, u, child, false, power, travel, group)
    } else commit(b, u, t, false, power, travel)
    pending.push(c.events.at(-1)!)
  }
  for (const [i, t] of sorted.entries()) {
    if (outgoing >= tier.cap || b.tick < t.nextAction!) continue
    const [extra, delay, travel] = enemyStyle[t.family]
    if (left <= travel || t.start + t.duration <= b.tick + 1) continue
    const candidates = live.filter(
      (u) =>
        near(positions[i], sites[u.site], t.sky ? 540 : 430) &&
        !pending.some((e) => e.recipient === u.instanceId),
    )
    if (!candidates.length) continue
    const u = candidates[(t.id + b.wave) % candidates.length]
    commit(b, u, t, true, 3 + (tier.index - 100) / 4 + extra, travel)
    pending.push(c.events.at(-1)!)
    outgoing++
    t.nextAction = b.tick + delay
  }
}
export function combatStep(b: Battle) {
  const c = b.combat!,
    tick = ++b.tick
  c.events = c.events.filter((e) => tick - e.resolveTick <= 25)
  for (const t of schedules[b.campaign][b.wave]) {
    if (t.start === tick - 1 && t.id <= b.total)
      b.tokens.push({ ...t, instanceId: c.attempt + '-' + b.wave + '-E' + t.id })
  }
  for (const t of b.tokens) t.progress = (tick - t.start) / t.duration
  resolve(b)
  for (const t of b.tokens) {
    if (!t.hp) b.prevented++
    else if (t.progress >= 1) {
      const before = b.hp
      b.hp = Math.max(0, b.hp - t.leak)
      b.leaked++
      const e: CombatEvent = {
        id: eventId(b),
        source: t.instanceId!,
        recipient: 'base',
        site: -1,
        target: t.id,
        visual: t.family,
        launchTick: tick,
        resolveTick: tick,
        from: tokenPosition(b.campaign, t),
        to: maps[b.campaign].base,
        outcome: 'LEAKED',
        pool: 'baseHp',
        before,
        after: b.hp,
        token: { ...t },
      }
      account(c, e)
      c.events.push(e)
    }
  }
  b.tokens = b.tokens.filter((t) => t.hp && t.progress < 1)
  if (!b.hp) {
    b.phase = 'LOST'
    c.events = c.events.map((e) => (e.outcome === 'PENDING' ? expire(e, tick) : e))
    return
  }
  if (b.prevented + b.leaked === b.total && !c.events.some((e) => e.outcome === 'PENDING'))
    return settle(b)
  if (tick >= waveTicks(b)) throw Error('Lịch đợt còn mục tiêu chưa xử lý.')
  if (b.tokens.length && b.units.length) act(b)
}
