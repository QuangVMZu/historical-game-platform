import { randomInt, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { type RoomIntent, roomDefaults } from '../../../packages/contracts/src/room'
import type { Role } from '../../../packages/contracts/src'
import { balanced } from '../../../packages/game-rules/src/modes'
import type { PrivateRoom } from './projection'
import { Failure } from './errors'
export function check(value: unknown, status: 400 | 403 | 404 | 409 | 429 = 409): asserts value {
  if (!value) throw new Failure(status)
}
export function fresh(
  id: string,
  code: string,
  uid: string,
  now: number,
  settings = roomDefaults,
  phrase = '',
): PrivateRoom {
  const salt = randomBytes(16).toString('hex')
  return {
    room: {
      id,
      code,
      settings,
      state: 'LOBBY',
      version: 'demo-1',
      locked: false,
      protected: !!phrase,
      revision: 1,
      starts: 0,
      ends: now + 7200000,
      pauseAt: 0,
      frozen: 0,
      roster: [],
      updated: now,
    },
    owner: uid,
    members: { [uid]: 'host' },
    sessions: {},
    banned: [],
    salt,
    verifier: phrase ? scryptSync(phrase, salt, 32).toString('hex') : '',
    draw: randomInt(0, 2147483647),
    seed: randomInt(1, 2147483647),
  }
}
export function code() {
  const chars = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
  return Array.from({ length: 6 }, () => chars[randomInt(chars.length)]).join('')
}
export function account(p: PrivateRoom, uid: string) {
  return Object.hasOwn(p.members, uid) ? p.members[uid] : null
}
function remove(p: PrivateRoom, pid: string, kick: boolean) {
  const uid = Object.keys(p.members).find((k) => p.members[k] === pid)
  check(uid && uid !== p.owner, 404)
  p.room.roster = p.room.roster.filter((m) => m.id !== pid)
  delete p.members[uid]
  if (kick) p.banned.push(uid)
}
export function join(p: PrivateRoom, uid: string, watch: boolean, phrase: string, name: string) {
  const r = p.room
  if (p.banned.includes(uid)) throw new Failure(403, 'removed')
  if (account(p, uid)) return
  if (!['LOBBY', 'COUNTDOWN', 'IN_PROGRESS', 'PAUSED'].includes(r.state)) throw new Failure(409, 'ended')
  if (watch) check(r.settings.allowSpectators)
  else {
    if (r.state !== 'LOBBY') throw new Failure(409, 'started')
    if (r.locked) throw new Failure(409, 'locked')
  }
  if (r.protected && !timingSafeEqual(scryptSync(phrase, p.salt, 32), Buffer.from(p.verifier, 'hex')))
    throw new Failure(403, 'password')
  const n = r.roster.filter((m) => m.watch === watch).length
  if (n >= (watch ? 10 : r.settings.capacity)) throw new Failure(409, 'full')
  const id = randomUUID()
  p.members[uid] = id
  const base = name === 'Lữ khách' ? 'Bạn đọc' : name
  const a = r.roster.filter((m) => m.team === 'A').length
  const team = a > n - a ? ('B' as const) : ('A' as const)
  r.roster.push({
    ...(r.settings.game === 'team' && !watch ? { team } : {}),
    id,
    name: base + ' · ' + id.slice(0, 5),
    ready: false,
    watch,
  })
}
export function control(p: PrivateRoom, uid: string, role: Role, input: RoomIntent, now: number) {
  const r = p.room
  const pid = account(p, uid)
  check(pid, 404)
  const member = r.roster.find((m) => m.id === pid)
  const lobby = r.state === 'LOBBY'
  const continuation = !!r.history?.length
  if (continuation && ['KICK', 'CONFIGURE', 'UNLOCK', 'READY'].includes(input.type))
    throw new Failure(409)
  if (input.type === 'READY') {
    check(member && !member.watch, 403)
    check(lobby)
    member.ready = input.ready
    return
  }
  if (input.type === 'LEAVE') {
    check(member, 403)
    check((lobby && !continuation) || member.watch)
    remove(p, pid, false)
    return
  }
  check(uid === p.owner && (role === 'host' || role === 'admin'), 403)
  check(r.revision === input.revision)
  const players = r.roster.filter((m) => !m.watch)
  switch (input.type) {
    case 'ASSIGN': {
      check(lobby && r.settings.game === 'team')
      const player = players.find((m) => m.id === input.pid)
      check(player, 404)
      player.team = input.team
      player.ready = false
      break
    }
    case 'NEXT':
      check(
        r.settings.game === 'tournament' &&
          r.state === 'FINISHED' &&
          !r.next &&
          (r.history?.length ?? 0) + 1 < (r.settings.rounds ?? 2),
      )
      break
    case 'KICK':
      check(lobby)
      remove(p, input.pid, true)
      break
    case 'CONFIGURE':
      check(
        lobby &&
          !r.locked &&
          input.settings.capacity >= players.length &&
          (input.settings.allowSpectators || !r.roster.some((m) => m.watch)),
      )
      if (r.settings.game !== input.settings.game)
        players.forEach((m, i) => {
          if (input.settings.game === 'team') m.team = i % 2 ? 'B' : 'A'
          else delete m.team
        })
      r.settings = input.settings
      players.forEach((m) => (m.ready = false))
      break
    case 'LOCK':
    case 'UNLOCK':
      check(lobby && r.locked === (input.type === 'UNLOCK'))
      r.locked = !r.locked
      break
    case 'START':
      check(lobby && players.length && players.every((m) => m.ready))
      if (r.settings.game === 'team') check(balanced(players))
      r.locked = true
      r.starts = now + 3000
      r.ends =
        r.starts + (r.settings.game === 'rush' ? 90000 : r.settings.pace === 'short' ? 360000 : 1200000)
      r.state = 'COUNTDOWN'
      break
    case 'PAUSE':
      check(r.state === 'IN_PROGRESS')
      r.pauseAt = now
      r.state = 'PAUSED'
      break
    case 'RESUME': {
      check(r.state === 'PAUSED')
      const delay = now - r.pauseAt
      r.frozen += delay
      r.ends += delay
      r.pauseAt = 0
      r.state = 'IN_PROGRESS'
      break
    }
    case 'END':
      check(['IN_PROGRESS', 'PAUSED'].includes(r.state))
      r.state = 'FINISHED'
      break
    case 'CANCEL':
      check(lobby || r.state === 'COUNTDOWN')
      r.state = 'CANCELLED'
      break
    case 'ARCHIVE':
      check(['FINISHED', 'CANCELLED'].includes(r.state))
      if (r.state === 'FINISHED' && r.settings.game === 'tournament')
        check(r.next || (r.history?.length ?? 0) + 1 >= (r.settings.rounds ?? 2))
      r.state = 'ARCHIVED'
      break
  }
}
