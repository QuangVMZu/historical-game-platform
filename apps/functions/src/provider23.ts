import type { Auth } from 'firebase-admin/auth'
import { z } from 'zod'
import { profiles23, publicOrigin23, type Local23 } from '../../../packages/contracts/src/profiles23'
import { Failure } from './errors'

export type ServiceConfig = Local23 & { sessionKey: string; buildId: string }
export type Principal = { uid: string; guest: boolean; authTime: number }
export const loopback = (port: number) => '127.0.0.1:' + port

// The service refuses to construct the Admin SDK if any local endpoint is missing.
// The supervisor supplies a clean process environment. Recheck it here so running
// the API alone is subject to the same boundary.
export function checkProvider(config: ServiceConfig, env: NodeJS.ProcessEnv) {
  const baseline = profiles23[config.profile]
  if (
    !baseline ||
    !Object.hasOwn(profiles23, config.profile) ||
    !Object.entries(baseline).every(([field, value]) => config[field as keyof Local23] === value) ||
    typeof config.buildId !== 'string' ||
    !/^[a-zA-Z0-9._-]{1,128}$/.test(config.buildId) ||
    !/^[0-9a-f]{64}$/i.test(config.sessionKey) ||
    env.GCLOUD_PROJECT !== config.projectId ||
    env.FIREBASE_AUTH_EMULATOR_HOST !== loopback(config.authPort) ||
    env.FIRESTORE_EMULATOR_HOST !== loopback(config.firestorePort) ||
    env.FIREBASE_DATABASE_EMULATOR_HOST !== loopback(config.databasePort) ||
    env.FIREBASE_STORAGE_EMULATOR_HOST !== loopback(config.storagePort) ||
    (env.GOOGLE_CLOUD_PROJECT && env.GOOGLE_CLOUD_PROJECT !== config.projectId) ||
    (env.STORAGE_EMULATOR_HOST &&
      env.STORAGE_EMULATOR_HOST !== 'http://' + loopback(config.storagePort)) ||
    env.GOOGLE_APPLICATION_CREDENTIALS ||
    env.FIREBASE_CONFIG ||
    env.CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE ||
    env.GOOGLE_API_USE_MTLS_ENDPOINT ||
    env.FIRESTORE_HOST ||
    env.FIREBASE_DATABASE_URL
  ) {
    throw Error('Invalid local provider configuration')
  }
}
export function localProfile(env: NodeJS.ProcessEnv) {
  const p = Object.values(profiles23).find(
    (c) => c.projectId === (env.GCLOUD_PROJECT ?? profiles23.test.projectId),
  )
  if (!p) throw new Failure(503)
  return p
}
async function probe(port: number, path: string) {
  const r = await fetch('http://' + loopback(port) + path, {
    signal: AbortSignal.timeout(2200),
    redirect: 'error',
    headers: { Authorization: 'Bearer owner' },
  })
  if (!r.ok) throw new Failure(503)
  return r.json()
}
export async function ready(config: ServiceConfig) {
  const { projectId, hubPort, authPort, firestorePort, databasePort, storagePort } = config
  const [hub, , content] = await Promise.all([
    probe(hubPort, '/emulators'),
    probe(authPort, '/emulator/v1/projects/' + projectId + '/config'),
    probe(
      firestorePort,
      '/v1/projects/' + projectId + '/databases/(default)/documents/system/defenseContent',
    ),
    probe(databasePort, '/health23.json?ns=' + projectId + '-default-rtdb'),
    probe(storagePort, '/storage/v1/b/' + projectId + '.appspot.com/o?maxResults=1'),
  ])
  for (const [name, port] of Object.entries({
    auth: authPort,
    firestore: firestorePort,
    database: databasePort,
    storage: storagePort,
  })) {
    if (hub[name]?.host !== '127.0.0.1' || hub[name]?.port !== port) throw new Failure(503)
  }
  if (!content.fields?.version?.stringValue) throw new Failure(503)
}
type Credentials = { email: string; password: string }
export async function authenticate(
  auth: Auth,
  config: ServiceConfig,
  action: 'login' | 'guest' | 'register',
  credentials?: Credentials,
): Promise<Principal> {
  const endpoint = action === 'login' ? 'signInWithPassword' : 'signUp'
  const r = await fetch(
    'http://' +
      loopback(config.authPort) +
      '/identitytoolkit.googleapis.com/v1/accounts:' +
      endpoint +
      '?key=local-emulator',
    {
      method: 'POST',
      signal: AbortSignal.timeout(4500),
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...credentials, returnSecureToken: true }),
    },
  )
  if (!r.ok) throw new Failure(r.status === 400 ? 401 : 503)
  const { idToken, localId } = await r.json()
  const claims = await auth.verifyIdToken(idToken, true)
  const guest = action === 'guest'
  if (
    claims.uid !== localId ||
    claims.aud !== config.projectId ||
    claims.iss !== 'https://securetoken.google.com/' + config.projectId ||
    claims.firebase.sign_in_provider !== (guest ? 'anonymous' : 'password') ||
    !Number.isInteger(claims.auth_time) ||
    !(claims.exp > Date.now() / 1000)
  )
    throw new Failure(401)
  return { uid: claims.uid, guest, authTime: claims.auth_time }
}
export async function checkIdentity(auth: Auth, who: Principal) {
  const user = await auth.getUser(who.uid).catch((error: unknown) => {
    throw new Failure((error as { code?: string }).code === 'auth/user-not-found' ? 401 : 503)
  })
  if (
    user.disabled ||
    (user.tokensValidAfterTime && Date.parse(user.tokensValidAfterTime) > who.authTime * 1000)
  )
    throw new Failure(401)
}
const project = z.string().regex(/^(?!demo-)[a-z][a-z0-9-]{4,28}[a-z0-9]$/)
const managed = z.strictObject({
  profile: z.enum(['staging', 'production']),
  projectId: project,
  audience: project,
  browserOrigin: z.string().refine(publicOrigin23),
  credentialProject: project,
  activated: z.literal(false),
})
type ManagedVerifier = {
  kind: 'offline-double'
  verifyIdToken: (
    token: string,
    checkRevoked: true,
  ) => Promise<{
    uid: string
    aud: string
    iss: string
    exp: number
    auth_time: number
  }>
}
// This branch has no production credential loader or network client. A future
// release must pass a separate activation review and supply the Admin verifier.
export function offlineManaged(input: unknown, env: NodeJS.ProcessEnv, verifier: ManagedVerifier) {
  const parsed = managed.safeParse(input)
  if (
    !parsed.success ||
    parsed.data.projectId !== parsed.data.audience ||
    parsed.data.projectId !== parsed.data.credentialProject ||
    verifier.kind !== 'offline-double' ||
    Object.keys(env).some((k) =>
      /EMULATOR|^FIREBASE_CONFIG$|^GOOGLE_APPLICATION_CREDENTIALS$|^LOCAL_STAFF/.test(k),
    )
  ) {
    throw Error('Managed provider locked')
  }
  const { projectId } = parsed.data
  return {
    activated: false,
    async verify(token: string, now: number) {
      try {
        const [header, payload, signature, extra] = token.split('.')
        const { alg, kid } = JSON.parse(Buffer.from(header, 'base64url').toString())
        if (alg !== 'RS256' || !kid || !payload || !signature || extra !== undefined)
          throw new Failure(401)
        const claims = await verifier.verifyIdToken(token, true)
        if (
          !claims.uid ||
          claims.aud !== projectId ||
          claims.iss !== 'https://securetoken.google.com/' + projectId ||
          !(claims.exp > now / 1000) ||
          !(claims.auth_time <= now / 1000)
        )
          throw new Failure(401)
        return claims.uid
      } catch {
        throw new Failure(401)
      }
    },
  }
}
