import { project, type Role, type Route } from '../../../packages/contracts/src'
export function checkLocal(env: NodeJS.ProcessEnv) {
  const expected = {
    GCLOUD_PROJECT: project,
    FUNCTIONS_EMULATOR: 'true',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8088',
    FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9000',
  }
  return Object.entries(expected).every(([key, value]) => env[key] === value)
}
export function allowed(access: Route['access'], role?: Role) {
  return access === 'public' || (role !== undefined && (access === 'self' || role === 'admin'))
}
export function token(header: string) {
  return /^Bearer ([^\s]+)$/.exec(header)?.[1]
}
export function consume(now: number, previous?: { start: number; count: number }, max = 30) {
  if (!previous || now - previous.start >= 60000) return { start: now, count: 1 }
  if (previous.count >= max) return null
  return { ...previous, count: previous.count + 1 }
}
