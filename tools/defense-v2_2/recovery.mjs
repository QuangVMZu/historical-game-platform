// Rehearsal for a *specific* local snapshot. The only emulator processes are
// Auth and Firestore. The source backup is never used as an export directory.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve, dirname } from 'node:path'
import { createServer } from 'node:net'
import { build } from 'esbuild'
import { isDeepStrictEqual } from 'node:util'
import { backupAudit } from './recovery-audit.mjs'

const [op, supplied] = process.argv.slice(2)
const check = (ok, label) => {
  if (!ok) throw Error(label)
}
check(['prepare', 'run', 'resume'].includes(op), 'Use prepare or run <id> or resume <id>')
const id = op === 'prepare' ? String(Date.now()) : supplied
check(/^\d{13}$/.test(id), 'Local rehearsal ID')
const project = 'demo-ht-rehearse22'
const host = '127.0.0.1'
const base = '.local/defense-api22/.local/backup-1797332192205'
const workspace = resolve('.local', 'rehearse22', id)
const proof = resolve('artifacts/qa/defense-v2_2/E08', 'recovery-' + id)
const root = resolve('.')
const src = (f) => resolve(root, f)
const file = (f) => resolve(workspace, f)
const evidence = (f) => resolve(proof, f)
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const write = (p, o) => writeFileSync(p, JSON.stringify(o, null, 2) + '\n')
const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
const config = {
  firestore: { rules: 'firestore.rules' },
  emulators: {
    auth: { host, port: 12098 },
    firestore: { host, port: 12088, websocketPort: 12003 },
    hub: { host, port: 12001 },
    logging: { host, port: 12004 },
    ui: { enabled: false },
    singleProjectMode: true,
  },
}
const ports = [12098, 12088, 12001, 12004, 12003]
async function free() {
  for (const port of ports) {
    await new Promise((ok, no) => {
      const s = createServer()
      s.once('error', no)
      s.listen(port, host, () => s.close(ok))
    })
  }
}
const list = (p) =>
  readdirSync(p, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) =>
      resolve(d.parentPath, d.name)
        .slice(resolve(p).length + 1)
        .replaceAll('\\', '/'),
    )
    .sort()
function manifest() {
  return Object.fromEntries([
    ...list(base).map((f) => [f, hash(base + '/' + f)]),
    ['private', hash(base + '-private/accounts.json')],
  ])
}
const scope = ['auth', 'firestore']
const importedPrivate = () => file('operator/accounts.json')
const importedPath = (f) =>
  file('original/' + f.replace('demo-ht-api22-default-rtdb.json', project + '-default-rtdb.json'))
const jar = '.local/emulators/cloud-firestore-emulator-v1.20.2.jar'
const localCli = resolve(
  dirname(createRequire(import.meta.url).resolve('firebase-tools/package.json')),
  'lib/bin/firebase.js',
)
if (op === 'prepare') {
  mkdirSync(dirname(workspace), { recursive: true })
  mkdirSync(workspace)
  mkdirSync(proof)
  await free()
  const files = manifest()
  for (const f of Object.keys(files)) {
    const dest = f === 'private' ? importedPrivate() : importedPath(f)
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(f === 'private' ? base + '-private/accounts.json' : base + '/' + f, dest)
    check(hash(dest) === files[f], 'Backup copy')
  }
  const audit = backupAudit(file('original'))
  check(audit.rows.length === 12 && audit.records === 64, 'Unexpected backup')
  write(file('baseline.json'), files)
  write(file('firebase.json'), config)
  copyFileSync(src('firestore.rules'), file('firestore.rules'))
  mkdirSync(file('cache'))
  copyFileSync(jar, file('cache/cloud-firestore-emulator-v1.20.2.jar'))
  writeFileSync(
    file('probe.cjs'),
    'import(' + JSON.stringify(new URL('recovery-check.mjs', import.meta.url).href) + ')',
  )
  const result = await build({
    entryPoints: ['apps/functions/src/api.ts'],
    bundle: true,
    platform: 'node',
    target: 'node22',
    packages: 'external',
    format: 'cjs',
    outfile: file('api.cjs'),
    metafile: true,
  })
  const inputHashes = Object.fromEntries(Object.keys(result.metafile.inputs).map((f) => [f, hash(f)]))
  const run = {
    id,
    phase: 'E08',
    project,
    origin: base,
    started: new Date(),
    scope,
    ports,
    snapshot: {
      filesCopied: Object.keys(files).length,
      sameBytes: true,
      firestoreSha256: files['firestore_export/all_namespaces/all_kinds/output-0'],
      records: audit.records,
      auditEntries: audit.rows.length,
      namespaceRenamedInCopy: true,
    },
    node: process.version,
    cli: read(src('node_modules/firebase-tools/package.json')).version,
    api: hash(file('api.cjs')),
    inputs: inputHashes,
    seed: hash('scripts/an-binh-seed.mjs'),
    commands: [],
    complete: false,
  }
  write(evidence('run.json'), run)
  console.log('Prepared', id, 'No Java process started.')
} else {
  check(Date.now() >= Date.parse('2026-12-15T18:25:40+07:00'), 'Rehearsal slot not open')
  const run = read(evidence('run.json'))
  check(
    !run.complete && run.id === id && run.project === project,
    'Existing successful case or unknown target',
  )
  check(isDeepStrictEqual(read(file('firebase.json')), config), 'Unexpected emulator config')
  const backup = read(file('baseline.json'))
  check(
    isDeepStrictEqual(backup, manifest()) && hash(importedPrivate()) === backup.private,
    'Source snapshot changed',
  )
  check(
    hash(file('api.cjs')) === run.api && hash('scripts/an-binh-seed.mjs') === run.seed,
    'Frozen code',
  )
  if (op === 'run') check(!existsSync(file('edited')), 'Cannot replace prior export')
  else
    check(
      read(evidence('publish.json')).complete &&
        existsSync(file('edited/firebase-export-metadata.json')),
      'No successful first run',
    )
  const env = {
    ...process.env,
    FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true',
    FIREBASE_CLI_DISABLE_USAGE: 'true',
    NO_UPDATE_NOTIFIER: '1',
    FIREBASE_EMULATORS_PATH: file('cache'),
    XDG_CONFIG_HOME: file('config'),
    APPDATA: file('config'),
    HOME: file('config'),
    USERPROFILE: file('config'),
    GCE_METADATA_HOST: '127.0.0.1:9',
    JAVA_TOOL_OPTIONS:
      '-Xms48m -Xmx384m -XX:ActiveProcessorCount=2 -XX:+UseSerialGC -Djava.net.preferIPv4Stack=true',
    NO_PROXY: 'localhost,127.0.0.1',
    HTTP_PROXY: 'http://127.0.0.1:9',
    HTTPS_PROXY: 'http://127.0.0.1:9',
    REHEARSAL_ID: id,
  }
  for (const k of [
    'GOOGLE_APPLICATION_CREDENTIALS',
    'GCLOUD_PROJECT',
    'GOOGLE_CLOUD_PROJECT',
    'FIREBASE_TOKEN',
    'FIREBASE_CONFIG',
    'FIREBASE_EMULATOR_HUB',
    'FIRESTORE_EMULATOR_HOST',
    'FIREBASE_AUTH_EMULATOR_HOST',
    'FIREBASE_DATABASE_EMULATOR_HOST',
    'FIREBASE_STORAGE_EMULATOR_HOST',
  ])
    delete env[k]
  mkdirSync(file('config'), { recursive: true })
  const stages = op === 'run' ? ['publish', 'restart'] : ['restart']
  for (const stage of stages) {
    await free()
    const first = stage === 'publish'
    const args = [
      'emulators:exec',
      '--config',
      'firebase.json',
      '--project',
      project,
      '--non-interactive',
      '--only',
      scope.join(','),
      '--import',
      first ? 'original' : 'edited',
      ...(first ? ['--export-on-exit', 'edited'] : []),
      'node probe.cjs ' + stage,
    ]
    const label = stage + '-' + Date.now()
    const log = { stage, start: new Date(), args, java: env.JAVA_TOOL_OPTIONS }
    run.commands.push(log)
    write(evidence('run.json'), run)
    const child = spawn(process.execPath, [localCli, ...args], {
      env,
      cwd: workspace,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let raw = ''
    for (const pipe of [child.stdout, child.stderr])
      pipe.on('data', (d) => {
        raw += d.toString()
      })
    log.cliPid = child.pid
    log.exitCode = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('close', resolve)
    })
    log.end = new Date()
    writeFileSync(file(label + '.log'), raw)
    const stripped = raw.replace(/\x1b\[[0-9;]*m/g, '')
    log.observed = {
      authAndFirestore: /Starting emulators: (auth, firestore|firestore, auth)/.test(stripped),
      shutdown: /Shutting down emulators/i.test(stripped),
      exported: first && existsSync(file('edited/firebase-export-metadata.json')),
    }
    write(evidence('run.json'), run)
    console.log(stage, log.exitCode, log.observed)
    check(
      log.exitCode === 0 && read(evidence(stage + '.json')).complete,
      'Rehearsal phase failed, inspect private local log',
    )
    if (first) check(log.observed.exported, 'Missing export')
  }
  await free()
  const after = read(evidence('restart.json'))
  const before = read(evidence('publish.json'))
  run.separateProcess = before.probePid !== after.probePid
  run.unchangedBackup = isDeepStrictEqual(manifest(), backup)
  run.portsReleased = true
  run.complete = run.separateProcess && run.unchangedBackup
  run.end = new Date()
  write(evidence('run.json'), run)
  check(run.complete, 'Integrity or process check failed')
  console.log('Completed', id)
}
