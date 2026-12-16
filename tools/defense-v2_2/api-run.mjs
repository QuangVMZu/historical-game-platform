// In the independent api22 copy only. Keep a new, reproducible directory for each command.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const project = fs.readFileSync('.qa-lab', 'utf8')
assert.equal(project, 'demo-ht-api22')
assert.equal(path.basename(process.cwd()), 'defense-api22')
const name = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
const args = process.argv.slice(2)
const runners = {
  integration: ['test:integration'],
  actions: ['tests/combat-api-legacy.mjs'],
  roles: ['tests/combat-api-roles.mjs'],
  defense: ['tests/defense-api.mjs',{AN_BINH:'1'}],
  browser: ['test:e2e', { PREVIEW: '1', ALL: '1' }],
  dev: ['test:e2e'],
  management: ['test:management', { CUSTOM: '1' }],
  study: ['test:study'],
  gameplay: ['test:gameplay'],
  campaign: ['test:campaign', { ONLY_WIN: '1', REPLAY: '1', PIN_RELEASE: 'yes' }],
  ...Object.fromEntries(
    ['rush', 'coop', 'team', 'survival', 'tournament'].map((MODE) => [MODE, ['test:modes', { MODE }]]),
  ),
  'cms-lab': ['tests/content-v2-lab.mjs'],
  'cms-sdk': ['tests/content-v2-sdk.mjs'],
  'cms-layout': ['tests/content-v2-layout.mjs'],
  'cms-review': ['tests/content-v2-review.mjs', { CMS_DEV: '1' }],
  'cms-smoke': ['tests/content-v2-browser.mjs', { CMS_PUBLISH: '1' }],
  'cms-pin': ['tests/content-v2-browser.mjs', { CMS_PUBLISH: '1', CMS_PIN: 'rank' }],
}
assert.ok(args.length && args.every((key) => Object.hasOwn(runners, key)))
const fileHash = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const base = '../../artifacts/qa/defense-v2_2/E07'
const hub = await (await fetch('http://127.0.0.1:4400/emulators')).json()
for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync('firebase.json')).emulators)) {
  if (['ui', 'singleProjectMode', 'logging'].includes(k)) continue
  assert.equal(hub[k].host, '127.0.0.1')
  assert.equal(hub[k].port, v.port)
}
const dirTree = (root) =>
  fs
    .readdirSync(root, { withFileTypes: true })
    .flatMap((item) => (item.isDirectory() ? dirTree(root + '/' + item.name) : [root + '/' + item.name]))
    .sort()
const record = (root, props) => {
  const files = dirTree(root).filter(
    (f) => !f.endsWith('/SHA256SUMS.txt') && !f.endsWith('/evidence-index.json'),
  )
  const list = files.map((f) => ({
    path: f.slice(root.length + 1),
    sha256: fileHash(f),
    bytes: fs.statSync(f).size,
  }))
  fs.writeFileSync(root + '/evidence-index.json', JSON.stringify({ ...props, files: list }, null, 2))
  fs.writeFileSync(
    root + '/SHA256SUMS.txt',
    [...list, { path: 'evidence-index.json', sha256: fileHash(root + '/evidence-index.json') }]
      .map((f) => f.sha256 + '  ' + f.path)
      .join('\n') + '\n',
  )
}
const hashes = () => {
  const files = [
    'apps/web/dist/index.html',
    'apps/functions/lib/index.js',
    'pnpm-lock.yaml',
    'firestore.rules',
    'database.rules.json',
    'storage.rules',
    ...dirTree('apps/web/dist/assets').filter((f) => /\.(css|js)$/.test(f)),
  ]
  return Object.fromEntries(files.map((f) => [f, fileHash(f)]))
}
const fingerprint = process.env.API_ONLY
  ? () => {
      assert.ok(
        args.every((k) => ['actions', 'integration', 'defense', 'cms-lab', 'cms-sdk'].includes(k)),
      )
      return Object.fromEntries(
        [
          'apps/functions/lib/index.js',
          'pnpm-lock.yaml',
          'firestore.rules',
          'database.rules.json',
          'storage.rules',
        ].map((f) => [f, fileHash(f)]),
      )
    }
  : hashes
const source = process.env.API_SNAPSHOT
const manifest = source
  ? JSON.parse(fs.readFileSync(base + '/' + source + '/source.json', 'utf8'))
  : null
const verify = () => {
  if (!manifest) return undefined
  assert.match(source, /^api-sync-\d+$/)
  assert.equal(manifest.dest, '.local/defense-api22')
  const targets = Object.keys(manifest.hashes).filter(
    (f) =>
      /^(apps|packages|content|tests)\/|^tools\/defense-v2_2\/api-run\.mjs$/.test(f) &&
      !f.endsWith('.md'),
  )
  for (const f of targets)
    assert.equal(fileHash(f), manifest.tweaks[f] ?? manifest.hashes[f], f + ' changed')
  return {
    run: source,
    sum: manifest.sum,
    sha256: fileHash(base + '/' + source + '/source.json'),
    filesChecked: targets.length,
  }
}
const initial = fingerprint()
const reference = verify()
for (const suite of args) {
  const [script, opts = {}] = runners[suite]
  const at = new Date()
  const id = 'api-' + suite + '-' + at.toISOString().replace(/\D/g, '') + '-' + randomUUID().slice(0, 5)
  const root = base + '/' + id
  fs.mkdirSync(root + '/commands', { recursive: true })
  const env = { ...process.env }
  for (const key of [
    'CUSTOM',
    'ROOM_PROXY',
    'CMS_PUBLISH',
    'CMS_PIN',
    'CMS_DEV',
    'ALL',
    'PREVIEW',
    'MOVIES',
    'DEV',
    'KEYBOARD',
    'REPLAY',
    'PIN_RELEASE',
    'DEFENSE',
    'FULL',
    'MODE',
    'QA_ROOM',
  ])
    delete env[key]
  const overrides = { ...opts, RUN: id, QA_DIR: root, COMBAT_API: '1' }
  const test = script.startsWith('test:')
  const command = test ? name + ' ' + script : 'node ' + script
  const meta = {
    id,
    suite,
    phase: 'E07',
    project,
    started: at,
    build: initial,
    reference,
    platform: [os.type(), os.release(), os.arch(), os.cpus()[0].model, process.version],
    command,
    overrides,
    fixture: 'api22 isolated demo',
    time: 'server 1x except labeled CMS named database handler',
    status: 'RUNNING',
  }
  const write = () => fs.writeFileSync(root + '/run.json', JSON.stringify(meta, null, 2))
  write()
  console.log(id, command)
  const invocation =
    test && process.platform === 'win32'
      ? [process.env.ComSpec, ['/d', '/s', '/c', command]]
      : [test ? name : process.execPath, [script]]
  const result = spawnSync(...invocation, {
    env: { ...env, ...overrides },
    windowsHide: true,
    maxBuffer: 50 * 1024 * 1024,
    encoding: 'utf8',
  })
  const scrub = (value) =>
    (value ?? '')
      .replace(/Bearer\s+\S+/gi, '[redacted]')
      .replace(/eyJ[\w\-]+\.[\w\-]+\.[\w\-]*/g, '[redacted]')
      .replace(/\b[\w.-]+@local\.test\b/g, '[demo account]')
  fs.writeFileSync(root + '/commands/stdout.log', scrub(result.stdout))
  fs.writeFileSync(root + '/commands/stderr.log', scrub(result.stderr))
  let reader = 0
  if (suite === 'management' && result.status === 0) {
    const checked = spawnSync('python', ['tests/combat-api-reports.py', root], {
      env: { ...env, PYTHONUTF8: '1' },
      windowsHide: true,
      encoding: 'utf8',
    })
    reader = checked.status
    meta.reader = { command: 'python tests/combat-api-reports.py ' + root, exitCode: reader }
    fs.writeFileSync(root + '/commands/reader.log', scrub(checked.stderr))
    fs.writeFileSync(root + '/readers.json', scrub(checked.stdout))
  }
  const stable =
    JSON.stringify(fingerprint()) === JSON.stringify(initial) &&
    JSON.stringify(reference) === JSON.stringify(verify())
  Object.assign(meta, {
    status: result.status === 0 && reader === 0 && stable ? 'PASS' : 'FAIL',
    exitCode: result.status,
    stable,
    ended: new Date(),
    durationMs: Date.now() - at.valueOf(),
  })
  write()
  record(root, { suite, id, status: meta.status })
  console.log(id, meta.status, meta.durationMs)
  if (meta.status !== 'PASS') {
    process.exitCode = 1
    console.error(scrub(result.stderr).slice(-950))
  }
}
