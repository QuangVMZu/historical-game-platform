import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { z } from 'zod'
import { managedPublic23, publicOrigin23 } from '../../packages/contracts/src/profiles23.ts'
import { abs, base, get, requireOk, sha, write } from './config.mjs'

const api = ['/api/v1/:path*', '/student/session', '/student/command', '/student/sync']
const pages = [
  'staff',
  'admin/:path*',
  'classroom/:path*',
  'login',
  'register',
  'guest',
  'profile',
  'help',
  'legacy',
  'campaigns/:path*',
  'settings',
  'play/:path*',
  'defense/:path*',
  'tutorial',
  'practice',
  'rooms/:path*',
  'room/:path*',
  'join/:path*',
  'spectate/:path*',
  'host/:path*',
  'results/:path*',
  'achievements',
  'leaderboard',
].map((p) => '/' + p)
const build =
  'V23_PROFILE={{PROFILE}} V23_BROWSER_ORIGIN={{BROWSER_ORIGIN}} V23_MANAGED_PROJECT={{MANAGED_PROJECT}} pnpm exec vite build apps/web --mode managed-offline'
const templatePath = abs('config/hosting/vercel.template.json')
const connectorPath = abs('config/hosting/connector.example.json')
const required = [
  'BROWSER_ORIGIN',
  'API_ORIGIN',
  'MANAGED_PROJECT',
  'AUDIENCE',
  'SERVER_CREDENTIAL_FILE',
  'CONNECTOR_ID',
  'CONNECTOR_CREDENTIAL_FILE',
]
const settings = z.strictObject({
  PROFILE: z.enum(['staging', 'production']),
  ACTIVATED: z.literal('false'),
  ...Object.fromEntries(required.map((k) => [k, z.literal('MISSING_EXTERNAL')])),
})
const deployment = z.strictObject({
  version: z.literal(2),
  framework: z.null(),
  installCommand: z.literal('pnpm install --frozen-lockfile'),
  buildCommand: z.string(),
  outputDirectory: z.literal('apps/web/dist'),
  headers: z.tuple([
    z.strictObject({
      source: z.literal('/:path*'),
      headers: z.tuple([
        z.strictObject({ key: z.literal('Cache-Control'), value: z.literal('private, no-store') }),
        z.strictObject({ key: z.literal('X-Content-Type-Options'), value: z.literal('nosniff') }),
        z.strictObject({ key: z.literal('Referrer-Policy'), value: z.literal('no-referrer') }),
        z.strictObject({
          key: z.literal('Content-Security-Policy'),
          value: z.string().regex(/connect-src 'self'; frame-ancestors 'none'/),
        }),
      ]),
    }),
  ]),
  rewrites: z
    .array(z.strictObject({ source: z.string(), destination: z.string() }))
    .length(api.length + pages.length),
})
const disabledConnector = z.strictObject({
  format: z.literal('an-binh-connector-2.3'),
  enabled: z.literal(false),
  hostname: z.literal('MISSING_EXTERNAL'),
  identity: z.literal('MISSING_EXTERNAL'),
  credentialFile: z.literal('MISSING_EXTERNAL'),
  upstream: z.literal('http://127.0.0.1:12773'),
  allow: z.tuple([
    z.strictObject({
      methods: z.tuple([z.literal('GET'), z.literal('POST'), z.literal('PATCH')]),
      pattern: z.literal('^/api/v1/[A-Za-z0-9/_-]+$'),
    }),
    z.strictObject({
      methods: z.tuple([z.literal('POST')]),
      pattern: z.literal('^/student/(session|command|sync)$'),
    }),
  ]),
  denyStatus: z.literal(404),
  dropHeaders: z.tuple(
    ['Forwarded', 'X-Forwarded-For', 'X-Forwarded-Proto', 'X-Forwarded-Host', 'Authorization'].map((k) =>
      z.literal(k),
    ),
  ),
  cache: z.literal('no-store'),
})
const invalid = 'Mẫu lưu trữ không an toàn hoặc không đúng hợp đồng.'
function validate(value, expectedBuild, expectedUpstream) {
  const parsed = deployment.safeParse(value)
  requireOk(parsed.success && parsed.data.buildCommand === expectedBuild, invalid)
  const config = parsed.data
  for (const [i, source] of [...api, ...pages].entries()) {
    const rule = config.rewrites[i]
    requireOk(
      rule.source === source &&
        rule.destination === (i < api.length ? expectedUpstream + source : '/index.html'),
      invalid,
    )
  }
  return config
}
export function render(input, template = get(templatePath)) {
  const profile = managedPublic23(input)
  requireOk(publicOrigin23(input.apiOrigin) && profile.origin !== input.apiOrigin, invalid)
  const checked = validate(template, build, '{{API_ORIGIN}}')
  const substitute = (text) =>
    text
      .replaceAll('{{PROFILE}}', profile.profile)
      .replaceAll('{{BROWSER_ORIGIN}}', profile.origin)
      .replaceAll('{{MANAGED_PROJECT}}', profile.projectId)
      .replaceAll('{{API_ORIGIN}}', input.apiOrigin)
  const json = substitute(JSON.stringify(checked))
  requireOk(!/\{\{|\}\}\s*"|\$\{|MISSING_EXTERNAL/.test(json), invalid)
  return validate(JSON.parse(json), substitute(build), input.apiOrigin)
}
function target(config, path) {
  for (const rule of config.rewrites) {
    const key = rule.source.replace('/:path*', '')
    if (
      rule.source === path ||
      (rule.source.endsWith('/:path*') && (path === key || path.startsWith(key + '/')))
    ) {
      return rule.destination.replace('/:path*', path.slice(key.length))
    }
  }
  return null
}
export function check() {
  const fixture = {
    profile: 'production',
    origin: 'https://frontend.example',
    apiOrigin: 'https://application.example',
    projectId: 'offline-fixture',
  }
  const config = render(fixture)
  const connector = get(connectorPath)
  requireOk(disabledConnector.safeParse(connector).success, invalid)
  const files = ['config/profiles/staging.example.env', 'config/profiles/production.example.env']
  if (existsSync(base + '/private/hybrid.disabled.env'))
    files.push('.local/v23/private/hybrid.disabled.env')
  for (const name of files) {
    const env = parseEnv(readFileSync(abs(name), 'utf8'))
    requireOk(
      settings.safeParse(env).success &&
        env.PROFILE === (name.includes('staging') ? 'staging' : 'production'),
      invalid,
    )
  }
  const checks = []
  const expectBlock = (id, attempt) => {
    try {
      attempt()
    } catch {
      checks.push({ id, status: 'PASS' })
      return
    }
    requireOk(false, invalid)
  }
  for (const [id, overrides] of Object.entries({
    noOrigin: { apiOrigin: undefined },
    loop: { apiOrigin: fixture.origin },
    http: { apiOrigin: 'http://backend.example' },
    localhost: { apiOrigin: 'https://localhost' },
    loopback: { apiOrigin: 'https://127.0.0.1' },
    internal: { apiOrigin: 'https://backend.internal' },
    privateIp: { apiOrigin: 'https://192.168.1.1' },
    redirect: { apiOrigin: 'https://application.example/path' },
    userinfo: { apiOrigin: 'https://a@backend.example' },
    parameter: { apiOrigin: 'https://backend.example?k=x' },
    ipv6: { apiOrigin: 'https://[::1]' },
    privateName: { apiOrigin: 'https://svc.local' },
    demo: { projectId: 'demo-offline' },
    badProject: { projectId: 'MISSING_EXTERNAL' },
    badMode: { profile: 'local' },
    browser: { origin: 'http://127.0.0.1:8874' },
  }))
    expectBlock(id, () => render({ ...fixture, ...overrides }))
  for (const [id, mutate] of Object.entries({
    order: (t) => t.rewrites.reverse(),
    wildcard: (t) => t.rewrites.push({ source: '/:path*', destination: '/index.html' }),
    changeHost: (t) => (t.rewrites[0].destination = 'https://wrong.example'),
    output: (t) => (t.outputDirectory = '.'),
    install: (t) => (t.installCommand = 'invalid'),
    sharedCache: (t) => (t.headers[0].headers[0].value = 'public'),
    privateKey: (t) => (t.env = { PRIVATE: 'forbidden' }),
  })) {
    const bad = get(templatePath)
    mutate(bad)
    expectBlock(id, () => render(fixture, bad))
  }
  expectBlock('enabled', () => disabledConnector.parse({ ...connector, enabled: true }))
  expectBlock('wrongPort', () =>
    disabledConnector.parse({ ...connector, upstream: 'http://127.0.0.1:8973' }),
  )
  const scenarios = [
    ...[
      '/api/v1/me',
      '/api/v1/missing',
      '/api/v1/auth/login',
      '/api/v1/rooms/defense',
      '/student/session',
      '/student/command',
      '/student/sync',
    ].map((p) => [p, fixture.apiOrigin + p]),
    ...[
      '/staff',
      '/admin/defense',
      '/classroom',
      '/classroom/abcdef',
      '/defense/tutorial',
      '/host/report/123',
      '/rooms',
    ].map((p) => [p, '/index.html']),
    ...[
      '/api/v2/bad',
      '/__',
      '/metrics',
      '/readyz',
      '/livez',
      '/student/bad',
      '/v1/projects',
      '/firebase.json',
      '/.env',
      '/assets/sheet.png',
      '/private/accounts.json',
      '/emulators',
    ].map((p) => [p, null]),
  ]
  for (const [path, expected] of scenarios) {
    const match = target(config, path)
    const connectorAllows = connector.allow.some((r) => new RegExp(r.pattern).test(path))
    requireOk(
      match === expected && connectorAllows === Boolean(expected?.startsWith('https://')),
      invalid,
    )
    checks.push({
      id: path,
      status: 'PASS',
      outcome: match === null ? 'no-rewrite' : connectorAllows ? 'application' : 'spa',
    })
  }
  const dir = base + '/runtime/hosting'
  mkdirSync(dir, { recursive: true })
  write(dir + '/offline-render.json', config)
  const record = {
    status: 'PASS',
    scope: 'local schema subset + route simulation',
    active: false,
    liveVercel: 'NOT_RUN',
    liveFirebase: 'NOT_RUN',
    connector: 'NOT_RUN',
    settingsChecked: files.length,
    missingExternal: required,
    checks,
    source: sha(readFileSync(templatePath)),
    rendered: sha(readFileSync(dir + '/offline-render.json')),
    connectorTemplate: sha(readFileSync(connectorPath)),
  }
  write(dir + '/checks.json', record)
  console.log(
    'HOSTING_CONFIG_OFFLINE PASS',
    checks.length,
    'DISABLED · MISSING_EXTERNAL',
    required.join(', '),
  )
  return record
}
