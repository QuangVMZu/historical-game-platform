// This table is also imported by the local supervisor using Node's type stripping.
// Never put credentials or paths to private files in a public contract.
export const profiles23 = {
  local: {
    profile: 'local',
    projectId: 'demo-ht-local23',
    port: 8873,
    authPort: 12198,
    firestorePort: 12188,
    storagePort: 12199,
    databasePort: 12100,
    hubPort: 12101,
    origin: 'http://127.0.0.1:8874',
  },
  test: {
    profile: 'test',
    projectId: 'demo-hanh-trinh',
    port: 5001,
    authPort: 9099,
    firestorePort: 8088,
    storagePort: 9199,
    databasePort: 9000,
    hubPort: 4400,
    origin: 'http://127.0.0.1:4173',
  },
  'hybrid-local': {
    profile: 'hybrid-local',
    projectId: 'demo-ht-hybrid23',
    port: 8973,
    authPort: 12298,
    firestorePort: 12288,
    storagePort: 12299,
    databasePort: 12200,
    hubPort: 12201,
    origin: 'http://127.0.0.1:8974',
  },
} as const
export type Profile23 = keyof typeof profiles23
export type Local23 = (typeof profiles23)[Profile23]

// Used only while rendering a disabled template or compiling a disposable SPA.
// Accept canonical HTTPS DNS origins with no credentials, paths or ports.
export function publicOrigin23(origin: unknown): origin is string {
  if (typeof origin !== 'string' || origin.length > 261) return false
  const dns = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
  return (
    dns.test(origin) &&
    !/\.(?:localhost|local|lan|internal|home|arpa)$/.test(origin) &&
    !/^https:\/\/(?:localhost|demo-[^.]+|127|10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(origin)
  )
}

export function managedPublic23(input: { profile?: string; origin?: string; projectId?: string }) {
  const { profile, origin, projectId } = input
  if (
    !['staging', 'production'].includes(profile ?? '') ||
    !publicOrigin23(origin) ||
    !projectId ||
    !/^(?!demo-)[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)
  ) {
    throw Error('Inactive managed browser profile')
  }
  return { profile, origin, projectId }
}
