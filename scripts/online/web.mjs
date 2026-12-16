import { execFileSync } from 'node:child_process'
import {
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  readdirSync,
  lstatSync,
  copyFileSync,
  existsSync,
} from 'node:fs'
import { resolve, dirname } from 'node:path'
import { safe, sha } from './audit.mjs'
import assert from 'node:assert/strict'
const config = JSON.parse(readFileSync('config/online.json', 'utf8'))
assert.equal(config.origin, 'https://an-binh-v24.vercel.app')
assert(['LIVE', 'FRONTEND_ONLY'].includes(config.mode))
const git = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const commit = process.env.GITHUB_SHA || git
assert(commit === git && /^[a-f0-9]{40}$/.test(commit))
const dist = 'apps/web/dist',
  root = '.release/web'
function files(dir, prefix = '') {
  assert(!lstatSync(dir).isSymbolicLink())
  return readdirSync(dir).flatMap((n) => {
    const file = dir + '/' + n,
      st = lstatSync(file)
    assert(
      !st.isSymbolicLink() &&
        !n.startsWith('.') &&
        !n.includes('\\') &&
        (st.isFile() || st.isDirectory()),
      file,
    )
    return st.isDirectory() ? files(file, prefix + n + '/') : [prefix + n]
  })
}
function inventory() {
  const list = {}
  for (const p of files(dist)) {
    const b = readFileSync(dist + '/' + p)
    if (p === 'assets/manifests/ASSET_LICENSE_MANIFEST.md') continue
    safe(p, b, true)
    if (p !== 'index.html' && !/^assets\/[\w.-]+-[\w-]{8,}\.(?:js|css|woff2?)$/.test(p)) {
      assert(existsSync('apps/web/public/' + p) && b.equals(readFileSync('apps/web/public/' + p)), p)
    }
    list[p] = sha(b)
  }
  for (const p of files('apps/web/public')) if (!p.endsWith('.md')) assert(list[p], p)
  for (const [, p] of readFileSync(dist + '/index.html', 'utf8').matchAll(/(?:src|href)="\/([^"]+)"/g))
    assert(list[p], p)
  return { commit, ...config, list }
}
function routes() {
  const routes = []
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  }
  if (config.mode === 'LIVE') {
    for (const [methods, paths] of [
      [['GET'], 'api/v1/(?:auth/session|admin/summary)'],
      [['GET', 'PATCH'], 'api/v1/me'],
      [
        ['POST'],
        '(?:api/v1/(?:auth/(?:login|logout|guest)|desk|defense|rooms/defense)|student/(?:session|command|sync))',
      ],
    ]) {
      routes.push({
        src: '^/(' + paths + ')$',
        methods,
        dest: '${API_ORIGIN}/$1',
        env: ['API_ORIGIN'],
        transforms: [
          {
            type: 'request.headers',
            op: 'set',
            target: { key: 'x-an-binh-origin' },
            args: '$ORIGIN_SECRET',
            env: ['ORIGIN_SECRET'],
          },
        ],
      })
    }
  }
  routes.push(
    { src: '^/(?:api|student|metrics|internal|control)(?:/.*)?$', status: 404 },
    {
      src: '^/(?:release[.]json|index[.]html)$',
      headers: { ...headers, 'Cache-Control': 'no-store' },
      continue: true,
    },
    { handle: 'filesystem' },
    {
      src: '^/(?:staff|login|guest|profile|settings|help|admin(?:/defense)?|defense(?:/tutorial|/play/[a-zA-Z0-9]{20})?|classroom(?:/[a-zA-Z0-9]{20})?)?/?$',
      dest: '/index.html',
      methods: ['GET', 'HEAD'],
      headers: { ...headers, 'Cache-Control': 'no-store' },
    },
  )
  return { framework: null, installCommand: '', buildCommand: '', outputDirectory: 'public', routes }
}
mkdirSync('.release', { recursive: true })
assert(!lstatSync('.release').isSymbolicLink())
if (process.argv[2] === 'build') {
  const { build } = await import('vite')
  await build({ root: 'apps/web', mode: 'online-pc', logLevel: 'error' })
  writeFileSync('.release/inventory.json', JSON.stringify(inventory(), null, 2))
} else {
  const prior = JSON.parse(readFileSync('.release/inventory.json'))
  assert.deepEqual(inventory(), prior)
  if (existsSync(root)) {
    assert(resolve(root) === resolve('.release', 'web') && !lstatSync(root).isSymbolicLink())
    files(root)
    rmSync(root, { recursive: true })
  }
  for (const p of Object.keys(prior.list)) {
    const dest = root + '/public/' + p
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(dist + '/' + p, dest)
  }
  writeFileSync(root + '/public/release.json', JSON.stringify({ commit, mode: config.mode }))
  writeFileSync(root + '/vercel.json', JSON.stringify(routes(), null, 2))
  assert.deepEqual(readdirSync(root).sort(), ['public', 'vercel.json'])
  for (const p of files(root + '/public')) safe(p, readFileSync(root + '/public/' + p), true)
  console.log(commit, config.mode, Object.keys(prior.list).length, 'static files + release.json')
}
