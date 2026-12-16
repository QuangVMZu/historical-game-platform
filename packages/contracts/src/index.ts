import { z } from 'zod'
// Schema validation must work without runtime compilation under the local CSP.
z.config({ jitless: true })
export const project = 'demo-hanh-trinh'
export const roles = ['player', 'host', 'spectator', 'editor', 'reviewer', 'admin'] as const
export type Role = (typeof roles)[number]
export const displayName = z
  .string()
  .trim()
  .normalize()
  .min(2)
  .max(32)
  .regex(/^[\p{L}\p{M}\d ._-]+$/u)
export const changes = z
  .strictObject({ name: displayName.optional(), reduceMotion: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0)
export const profile = z.strictObject({
  name: displayName,
  role: z.enum(roles),
  reduceMotion: z.boolean(),
  revision: z.number().int().nonnegative(),
})
export type Profile = z.infer<typeof profile>
export const routes = [
  { id: 'API-HEALTH-read', method: 'GET', path: '/health', access: 'public' },
  { id: 'API-AUTH-readProfile', method: 'GET', path: '/me', access: 'self' },
  { id: 'API-AUTH-editProfile', method: 'PATCH', path: '/me', access: 'self' },
  { id: 'API-ADMIN-summary', method: 'GET', path: '/admin/summary', access: 'admin' },
  { id: 'API-SESSION-progress', method: 'GET', path: '/me/campaign', access: 'self' },
  { id: 'API-SESSION-create', method: 'POST', path: '/sessions', access: 'self' },
  { id: 'API-SESSION-read', method: 'GET', path: '/sessions/{id}', access: 'self' },
  { id: 'API-SESSION-events', method: 'POST', path: '/sessions/{id}/events', access: 'self' },
  { id: 'API-ROOM-create', method: 'POST', path: '/rooms', access: 'self' },
  { id: 'API-ROOM-join', method: 'POST', path: '/rooms/join', access: 'self' },
  { id: 'API-ROOM-view', method: 'GET', path: '/rooms/{id}', access: 'self' },
  { id: 'API-ROOM-control', method: 'POST', path: '/rooms/{id}/commands', access: 'self' },
  { id: 'API-ADMIN-desk', method: 'POST', path: '/desk', access: 'self' },
  { id: 'API-REPLAY-view', method: 'GET', path: '/sessions/{id}/replay', access: 'self' },
  { id: 'API-DEF-solo', method: 'POST', path: '/defense', access: 'self' },
  { id: 'API-DEF-class', method: 'POST', path: '/rooms/defense', access: 'self' },
] as const
export type Route = (typeof routes)[number]
