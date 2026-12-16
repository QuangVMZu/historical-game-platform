import type { Firestore } from 'firebase-admin/firestore'
import { z } from 'zod'
import { classroomIntent } from '../../../packages/contracts/src/defense-room'
import type { Room } from '../../../packages/contracts/src/room'
import { Failure } from './errors'
import { defenseRoom } from './defense-room'
import type { PrivateRoom } from './projection'

const ttl = 15000
const sync = z.strictObject({ id: z.string().regex(/^[A-Za-z0-9]{20}$/) })
const code = z.strictObject({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/),
})
const permitted = [
  'LOOKUP',
  'JOIN',
  'VIEW',
  'READY',
  'LEAVE',
  'REPLAY',
  'ANSWER',
  'BUY',
  'UPGRADE',
  'SELL',
  'BATTLE_READY',
  'ABANDON',
]

// Transient until the next heartbeat. Never use presence as authorization.
export function classroomAdapter(db: Firestore, clock = Date.now) {
  const heartbeats = new Map<string, number>()
  let cleanup = clock() + ttl
  function update(room: Room, pid: string, version: string) {
    const now = clock(),
      base = version + '/' + room.id + '/'
    if (now >= cleanup) {
      for (const [key, until] of heartbeats) if (until <= now) heartbeats.delete(key)
      cleanup = now + ttl
    }
    const online: string[] = []
    for (const member of room.roster) {
      if (member.watch) continue
      const key = base + member.id
      if (member.id === pid) heartbeats.set(key, now + ttl)
      if ((heartbeats.get(key) ?? 0) > now) online.push(member.id)
    }
    return { serverAt: now, ttl, online }
  }
  return {
    attach(path: string, data: unknown) {
      if (
        !data ||
        typeof data !== 'object' ||
        !('room' in data) ||
        !('pid' in data) ||
        typeof data.pid !== 'string' ||
        data.pid === 'left'
      )
        return data
      const version = path === '/api/v1/rooms/defense' ? 'v2' : 'v1'
      return { ...data, ...update(data.room as Room, data.pid, version) }
    },
    async sync(uid: string, body: unknown) {
      const parsed = sync.safeParse(body)
      if (!parsed.success) throw new Failure(400)
      const [doc, actor] = await db.getAll(
        db.doc('defenseRooms/' + parsed.data.id),
        db.doc('roles/' + uid),
      )
      const p = doc.data() as PrivateRoom | undefined
      if (p?.banned.includes(uid)) throw new Failure(403, 'removed')
      if (!p || !Object.hasOwn(p.members, uid)) throw new Failure(404)
      if (p.owner === uid && !['host', 'admin'].includes(actor.get('role'))) throw new Failure(403)
      const room = p.room as import('../../../packages/contracts/src/defense-room').Classroom
      const pid = p.members[uid]
      return {
        revision: room.revision,
        standing: room.standing,
        ...update(
          room.pacing && p.owner !== uid
            ? { ...room, roster: room.roster.filter((m) => m.id === pid) }
            : room,
          pid,
          'v2',
        ),
      }
    },
    async session(uid: string, body: unknown) {
      const parsed = code.safeParse(body)
      if (!parsed.success) throw new Failure(400)
      const { code: invitation } = parsed.data
      await defenseRoom(db, uid, 'player', { type: 'LOOKUP', code: invitation }, undefined, clock)
      const id = (await db.doc('defenseCodes/' + invitation).get()).get('id')
      const p = (await db.doc('defenseRooms/' + id).get()).data() as PrivateRoom
      if (p.banned.includes(uid)) throw new Failure(403, 'removed')
      return { code: invitation, ...(Object.hasOwn(p.members, uid) ? { room: id } : {}) }
    },
    command(body: unknown) {
      const parsed = classroomIntent.safeParse(body)
      if (!parsed.success) throw new Failure(400)
      const cmd = parsed.data
      if (!permitted.includes(cmd.type) || (cmd.type === 'JOIN' && cmd.watch)) throw new Failure(403)
      return cmd
    },
  }
}
