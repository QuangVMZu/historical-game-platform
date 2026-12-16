import {
  tickMs,
  tokenPosition,
  type Battle,
  type Token,
  type Unit,
  type CombatEvent,
} from '../../../game-rules/src/defense'
import { maps, pathLengths, type Point } from '../../../game-rules/src/defense-maps'
import { clipKey, poseFrame, sprite, type Atlas, type Role, type State } from './atlas'
import type { BoardCamera } from './camera'
import { type Actor, type Label, type Rect, HealthLayer } from './health'
import { type Flight, type Impact, contact, travel, enemySignal } from './signals'
import type { View } from './scene'
import { oval, type Pen, TAU } from './terrain'

/** Reuse each occupied slot next frame. Capacity follows the measured
 * high-water mark, with no eviction on a dense or unusually long frame. */
class Slots<T extends object> {
  private slots: T[] = []
  items: T[] = []
  add(t: T) {
    const i = this.items.length
    const slot = this.slots[i] ? Object.assign(this.slots[i], t) : (this.slots[i] = t)
    this.items.push(slot)
    return slot
  }
  reset() {
    this.items.length = 0
  }
  dispose() {
    this.reset()
    this.slots.length = 0
  }
}
const pin = (n: number) => Math.min(1, Math.max(0, n))
function orientation(c: BoardCamera, b: Battle, t: Token, f: number) {
  const a = c.project(tokenPosition(b.campaign, t, f - 0.014)),
    z = c.project(tokenPosition(b.campaign, t, f + 0.014))
  return (Math.round(Math.atan2(z.y - a.y, z.x - a.x) / (Math.PI / 4)) + 8) % 8
}
function elevation(p: Point, f: number, scale: number, cam: BoardCamera) {
  const d = (70 + 16 * Math.sin(Math.PI * f)) * scale
  return cam.zoom === 1 ? Math.max(0, Math.min(d, p.y - 55 * scale)) : d
}
function getPose(a: Atlas, role: Role, pose: State, level: number, dir: number, ms: number) {
  const sheet = a.surfaces.get(role)!,
    clip = a.clips.get(clipKey(role, pose, level, dir))!
  return { meta: sheet.poses?.[poseFrame(clip, ms)], tile: sheet.width / sheet.columns }
}
function locate(p: Point, offset: [number, number] | undefined, ratio: number, w: number) {
  return offset
    ? { x: p.x + (offset[0] + 0.5) * ratio - w / 2, y: p.y + (offset[1] + 0.5) * ratio - w / 2 }
    : { ...p }
}
// Always reconstruct both anchors from the launch receipt. Moving the
// source, turning the board or seeking cannot change that world origin.
function anchor(a: Atlas, c: BoardCamera, b: Battle, e: CombatEvent, start: boolean, scale: number) {
  const p = c.project(start ? e.from : e.to)
  const t = start === enemySignal(e.visual) ? e.token : undefined
  const u = t ? undefined : b.units.find((u) => u.site === e.site)
  if (!t && !u) return p
  const f = t ? pin(((start ? e.launchTick : e.resolveTick) - t.start) / t.duration) : 0
  const role = t?.family ?? u!.kind
  const dir = t ? orientation(c, b, t, f) : 0
  const { meta, tile } = getPose(a, role, start ? 'LAUNCH' : 'HIT', u?.level ?? 1, dir, 0)
  const w = a.surfaces.get(role)!.size * scale
  if (t?.sky) p.y -= elevation(p, f, scale, c)
  return locate(p, start ? meta?.attach : meta?.body, w / tile, w)
}

export class CombatLayer {
  private actors = new Slots<Actor>()
  private flights = new Slots<Flight>()
  private impacts = new Slots<Impact>()
  private labels = new Slots<Label>()
  private health = new HealthLayer()
  private byID = new Map<string, Actor>()
  private firstSeen = new Set<string>()
  private preparing = ''
  private orderTime = 0
  private orderSite = -1
  private observed = new Set<string>()
  private previousMs = 0
  private oneArc = new Set<string>()
  private latest = -1
  private phase = ''
  private wave = ''
  private start = 0
  private pausedAt: number | undefined
  readonly frame = {
    draw: 0,
    tick: 0,
    actors: this.actors.items,
    flights: this.flights.items,
    impacts: this.impacts.items,
    labels: this.labels.items,
    stats: {
      peakActors: 0,
      peakFlights: 0,
      peakBars: 0,
      peakLabels: 0,
      dropped: 0,
      coalesced: 0,
      missing: 0,
      recovered: 0,
      peakImpacts: 0,
      drawMs: 0,
    },
  }
  release() {
    this.health.reset()
    this.byID.clear()
    this.firstSeen.clear()
    this.oneArc.clear()
    this.observed.clear()
    this.actors.dispose()
    this.flights.dispose()
    this.labels.dispose()
    this.impacts.dispose()
  }
  enemyAt(p: Point) {
    let id = -1,
      dist = Infinity
    for (const a of this.actors.items) {
      if (a.site >= 0 || a.exit >= 0) continue
      const d = Math.hypot(p.x - a.anchor.x, p.y - a.anchor.y)
      if (d < dist && d <= Math.max(22, a.width * 0.39)) {
        dist = d
        id = a.token
      }
    }
    return id
  }
  private timeline(v: View, ms: number) {
    const b = v.battle,
      wave = b.combat!.attempt + '/' + b.campaign + '/' + b.wave
    if (this.wave !== wave || b.tick < this.latest) {
      this.health.reset()
      this.firstSeen.clear()
      this.wave = wave
      this.observed.clear()
    }
    if (this.latest !== b.tick || this.phase !== b.phase) {
      this.previousMs = ms
      this.start = ms
      this.pausedAt = undefined
    }
    if (v.paused) {
      this.pausedAt ??= this.previousMs
    } else if (this.pausedAt !== undefined) {
      this.start += ms - this.pausedAt
      this.pausedAt = undefined
    }
    this.previousMs = ms
    this.phase = b.phase
    this.latest = b.tick
    // Gameplay never extrapolates past the next authoritative tick.
    // Post-settlement animation may complete locally but cannot change state.
    const fraction = Math.max(0, ((this.pausedAt ?? ms) - this.start) / tickMs)
    const tick = b.tick + (b.phase === 'ACTIVE' ? Math.min(0.999, fraction) : fraction)
    if (b.phase === 'PREPARE') {
      const e = b.effects.at(-1)
      if (e && (e.kind === 'DEPLOY' || e.kind === 'UPGRADE') && e.id !== this.preparing) {
        this.preparing = e.id
        this.orderSite = e.site
        this.orderTime = tick
      }
    } else this.preparing = ''
    return tick
  }
  private pose(a: Atlas, cam: BoardCamera, v: View, scale: number, u?: Unit, t?: Token, exit = -1) {
    const b = v.battle,
      now = this.frame.tick
    const role = t?.family ?? u!.kind
    const id = t ? (t.instanceId ?? 'token-' + t.id) : (u!.instanceId ?? 'site-' + u!.site)
    const hp = t?.hp ?? u!.unitHp!,
      maxHp = t?.maxHp ?? u!.unitMaxHp!
    const f = t
      ? pin(t.progress + (exit < 0 && b.phase === 'ACTIVE' ? (now - b.tick) / t.duration : 0))
      : 0
    const p = cam.project(t ? tokenPosition(b.campaign, t, f) : maps[b.campaign].sites[u!.site])
    const dir = t ? orientation(cam, b, t, f) : 0
    const level = u?.level ?? 1,
      width = a.surfaces.get(role)!.size * scale
    const selected = t
      ? v.selectedEnemy === t.id || cam.opponent === t.id
      : v.selected === u!.site || cam.hover === u!.site
    let shadow: Point | undefined
    if (t?.sky) {
      const lift = elevation(p, f, scale, cam)
      shadow = { x: p.x + lift * 0.13, y: p.y + 7 * scale }
      p.y -= lift
    }
    const events = b.combat!.events
    let last = Infinity,
      lost = 0,
      action = Infinity,
      recent = false,
      restored = Infinity
    for (const e of events) {
      if (e.source !== id && e.recipient !== id) continue
      const age = now - e.resolveTick
      if (e.outcome === 'PENDING' || age < 6) recent = true
      if (e.source === id && e.resolveTick > e.launchTick && e.outcome !== 'EXPIRED')
        action = Math.min(action, now - e.launchTick)
      if ((e.outcome === 'REGROUPED' || e.outcome === 'RECOVERED') && age >= 0)
        restored = Math.min(restored, age)
      if (e.recipient !== id || age < 0 || e.outcome === 'EXPIRED' || e.outcome === 'PENDING') continue
      if (e.pool === 'unitHp' || e.pool === 'enemyHp') {
        last = Math.min(last, age)
        if (e.before > e.after && age < 4) lost += (e.before - e.after) * (v.reduced ? 1 : 1 - age / 4)
      }
    }
    let pose: State = t ? 'MOVE' : selected ? 'SELECTED' : 'IDLE'
    // Walking and wheel cadence depend on traveled distance, not wall time.
    const distance = t && !t.sky ? pathLengths[b.campaign][t.path] * f : 0
    let ms = t && !t.sky ? distance * (role === 'SCOUT' ? 8 : 6) : now * tickMs
    if (t?.sky) {
      const a = tokenPosition(b.campaign, t, f - 0.04),
        z = tokenPosition(b.campaign, t, f + 0.04),
        m = tokenPosition(b.campaign, t, f)
      if (Math.abs(Math.atan2(m.y - a.y, m.x - a.x) - Math.atan2(z.y - m.y, z.x - m.x)) > 0.04)
        pose = 'TURN'
    }
    if (exit >= 1.8) {
      pose = 'EXIT'
      ms = (exit - 1.8) * tickMs
    } else if (action >= -1 && action < 0.92) {
      pose = action < 0 ? 'ANTICIPATE' : 'LAUNCH'
      ms = (action < 0 ? 1 + action : action) * tickMs
    } else if (last < 1.8 && lost > 0) {
      pose = 'HIT'
      ms = last * tickMs
    } else if (u?.disabled) pose = 'DISABLED'
    else if (restored < 5) {
      pose = events.some((e) => e.source === id && e.outcome === 'RECOVERED') ? 'ACTIVE' : 'RECOVER'
      ms = restored * tickMs
    } else if (action < 2.15) {
      pose = 'LAUNCH'
      ms = action * tickMs
    } else if (t && hp <= maxHp * 0.33) pose = 'IMPAIRED'
    else if (u && b.phase === 'PREPARE') {
      const lastOrder = b.effects.findLast(
        (e) => e.site === u.site && (e.kind === 'DEPLOY' || e.kind === 'UPGRADE'),
      )
      if (lastOrder && u.site === this.orderSite && now - this.orderTime < 5) {
        pose = lastOrder.kind === 'DEPLOY' ? 'DEPLOY' : 'UPGRADE'
        ms = (now - this.orderTime) * tickMs
      }
    }
    if (v.reduced) ms = 0
    const { meta, tile } = getPose(a, role, pose, level, dir, ms),
      ratio = width / tile
    const [x, y, w, h] = meta?.bounds ?? [tile * 0.2, tile * 0.2, tile * 0.6, tile * 0.6]
    const bounds = {
      x: p.x - width / 2 + x * ratio,
      y: p.y - width / 2 + y * ratio,
      w: w * ratio,
      h: h * ratio,
    }
    const actor = this.actors.add({
      ...p,
      id,
      site: u?.site ?? -1,
      token: t?.id ?? -1,
      role,
      hp,
      maxHp,
      pose,
      level,
      direction: dir,
      ms,
      width,
      bounds,
      shadow,
      anchor: locate(p, meta?.body, ratio, width),
      bar: undefined,
      selected,
      armor: t?.armor ?? 0,
      last,
      lost,
      recent,
      exit,
      stamina: u?.stamina ?? 100,
      chain: u?.chain ?? 0,
    })
    this.byID.set(id, actor)
  }
  private drawActor(c: Pen, atlas: Atlas, a: Actor, scale: number, reduced: boolean) {
    if (a.exit >= 2) c.globalAlpha = 1 - pin((a.exit - 2) / 3.4)
    if (a.selected && a.token >= 0) {
      c.beginPath()
      c.arc(a.x, a.y, a.width * 0.41, 0, TAU)
      c.strokeStyle = '#ffefb5'
      c.lineWidth = 2.4
      c.stroke()
    }
    sprite(c, atlas, a.role, a.pose, a.level, a.direction, a.ms, a.x, a.y, a.width)
    c.globalAlpha = 1
    if (a.site >= 0) {
      const y = a.y + a.width * 0.35
      oval(c, a.x, y, 15 * scale, 6 * scale, '#0b241c')
      for (let i = 0; i < a.level; i++)
        oval(c, a.x + (i - (a.level - 1) / 2) * 8 * scale, y, 3 * scale, 3 * scale, '#ffcd6a')
      if (a.stamina < 60) oval(c, a.x + 19 * scale, y, 3 * scale, 3 * scale, '#ffa667')
    }
    if (a.pose === 'LAUNCH' && a.role === 'GUERRILLA' && !reduced) {
      for (let i = 0; i < 3; i++)
        oval(
          c,
          a.x + (9 + i * 9) * scale,
          a.y - (18 + a.ms * 0.08 - i * 3) * scale,
          5 * scale,
          2.5 * scale,
          '#b8e868',
        )
    }
  }
  paint(
    c: Pen,
    a: Atlas,
    cam: BoardCamera,
    v: View,
    time: number,
    scale: number,
    draw: number,
    fort?: Rect,
  ) {
    const b = v.battle,
      events = b.combat!.events
    const now = this.timeline(v, time)
    const { stats } = this.frame
    const low = v.quality === 'low'
    this.frame.tick = now
    this.frame.draw = draw
    this.actors.reset()
    this.flights.reset()
    this.labels.reset()
    this.impacts.reset()
    this.byID.clear()
    this.oneArc.clear()
    for (const u of b.units) this.pose(a, cam, v, scale, u)
    for (const t of b.tokens) this.pose(a, cam, v, scale, undefined, t)
    for (const e of events) {
      const age = now - e.resolveTick
      if (age < 0 || age >= 5.4 || !e.token || this.byID.has(e.token.instanceId!)) continue
      if (e.outcome === 'LEAKED' || (e.pool === 'enemyHp' && e.outcome === 'HIT' && e.after === 0))
        this.pose(a, cam, v, scale, undefined, e.token, age)
    }
    const actors = this.actors.items
    actors.sort((a, b) => Number(!!a.shadow) - Number(!!b.shadow) || a.y - b.y)
    let visible = 0
    for (const actor of actors) {
      const { x, y, width: w, shadow } = actor
      if (
        actor.token >= 0 &&
        actor.exit < 0 &&
        x > -w / 2 &&
        y > -w / 2 &&
        x < cam.w + w / 2 &&
        y < cam.h + w / 2
      )
        visible++
      if (!shadow) continue
      const lift = (shadow.y - y) / w
      oval(c, shadow.x, shadow.y, w * 0.28, w * 0.074, 'rgba(25,24,18,' + (0.42 - lift * 0.25) + ')')
      if (low || v.reduced) {
        stats.dropped++
        continue
      }
      oval(c, shadow.x, shadow.y, w * (0.28 + 0.12 * lift), w * (0.09 + 0.04 * lift), '#15181522')
      oval(c, shadow.x, shadow.y, w * 0.063, w * 0.22, '#15181532')
    }
    for (const actor of actors) if (!actor.shadow) this.drawActor(c, a, actor, scale, v.reduced)
    for (const e of events) {
      if (e.outcome !== 'PENDING' || now < e.launchTick || now >= e.resolveTick) continue
      if (e.group && this.oneArc.has(e.group)) continue
      if (e.group) this.oneArc.add(e.group)
      const from = anchor(a, cam, b, e, true, scale),
        to = anchor(a, cam, b, e, false, scale)
      const flight = this.flights.add({
        id: e.id,
        source: e.source,
        recipient: e.recipient,
        visual: e.visual,
        from,
        to,
        x: from.x,
        y: from.y,
        progress: (now - e.launchTick) / (e.resolveTick - e.launchTick),
        age: now - e.launchTick,
        elevated: !!e.token?.sky || e.visual === 'MORTAR',
      })
      this.observed.add(e.id)
      if (flight.elevated) continue
      travel(c, flight, scale, v.reduced, low)
    }
    for (const actor of actors) if (actor.shadow) this.drawActor(c, a, actor, scale, v.reduced)
    for (const f of this.flights.items) {
      if (f.elevated) travel(c, f, scale, v.reduced, low)
    }
    this.oneArc.clear()
    for (const e of events) {
      const age = now - e.resolveTick
      if (age < 0 || age > 8 || e.outcome === 'PENDING') continue
      const actor = this.byID.get(e.recipient)
      const valid = e.outcome !== 'EXPIRED'
      const at =
        valid && actor
          ? actor.anchor
          : e.recipient === 'base'
            ? cam.project(e.to)
            : anchor(a, cam, b, e, false, scale)
      const delta = e.after - e.before
      const positive = delta > 0
      const first = !this.firstSeen.has(e.id)
      if (first) this.firstSeen.add(e.id)
      const delayed = first && age >= 2 && age < 5.4 && this.observed.has(e.id)
      if (delayed) stats.recovered++
      if (age < (positive ? 5 : 2) || delayed) {
        if (valid && !actor && e.recipient !== 'base') stats.missing++
        const firstArc = !e.group || !this.oneArc.has(e.group)
        if (e.group) this.oneArc.add(e.group)
        this.impacts.add({
          ...at,
          id: e.id,
          source: e.source,
          recipient: e.recipient,
          before: e.before,
          after: e.after,
          pool: e.pool,
          outcome: e.outcome,
          visual: e.visual,
        })
        contact(c, e, at, first ? 0 : age, scale, v.reduced, firstArc, cam.project(e.from))
      }
      if (!valid || delta === 0) continue
      const existing = this.labels.items.find(
        (d) =>
          d.recipient === e.recipient && d.pool === e.pool && Math.sign(d.delta) === Math.sign(delta),
      )
      if (existing) {
        existing.delta += delta
        existing.ids.push(e.id)
        existing.age = Math.min(existing.age, age)
        if (first) stats.coalesced++
      } else
        this.labels.add({
          ...at,
          recipient: e.recipient,
          text: '',
          ids: [e.id],
          pool: e.pool,
          delta,
          age,
        })
    }
    let bars = 0
    this.health.prepare(cam.w, cam.h, actors, fort)
    for (const actor of actors) if (this.health.drawBar(c, actor, scale, v.hpMode ?? 'combat')) bars++
    this.health.drawInactive(c, actors)
    this.labels.items.sort((a, b) => a.age - b.age)
    for (const d of this.labels.items)
      this.health.drawLabel(c, d, this.byID.get(d.recipient), scale, v.reduced, b.phase === 'SETTLE')
    stats.peakImpacts = Math.max(stats.peakImpacts, this.impacts.items.length)
    stats.peakActors = Math.max(stats.peakActors, actors.length)
    stats.peakFlights = Math.max(stats.peakFlights, this.flights.items.length)
    stats.peakBars = Math.max(stats.peakBars, bars)
    stats.peakLabels = Math.max(stats.peakLabels, this.labels.items.length)
    return visible
  }
}
