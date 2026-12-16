// Compile the exact managed fixture with synthetic environment canaries. Never
// write credentials, prompts, log contents or secret hashes to the evidence.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  abs,
  base,
  cfg,
  dist,
  files,
  get,
  guard,
  random,
  readPrivate,
  root,
  sha,
} from '../scripts/v23/config.mjs'
import { check } from '../scripts/v23/hosting.mjs'
const run = 'bundle-' + Date.now()
const output = abs('artifacts/qa/defense-v2_3/P07', run)
const routing = abs('artifacts/qa/defense-v2_3/P08', run)
const generated = path.join(base, 'runtime', 'hosting', run)
const record = { run, status: 'FAIL', stage: 'prepare', scans: [] }
let owned = false
fs.mkdirSync(output, { recursive: true })
fs.mkdirSync(routing, { recursive: true })
try {
  guard()
  const offline = check()
  const template = get(base + '/runtime/hosting/offline-render.json')
  const vars = Object.fromEntries(
    template.buildCommand
      .split(' ')
      .slice(0, 3)
      .map((v) => v.split('=')),
  )
  for (const f of ['checks.json', 'offline-render.json'])
    fs.copyFileSync(base + '/runtime/hosting/' + f, routing + '/' + f, fs.constants.COPYFILE_EXCL)
  record.offlineCases = offline.checks.length
  record.buildId = get(base + '/runtime/build.json').buildId
  const canary = 'v23_private_' + random()
  const exposedOnlyIfUsed = 'v23_public_' + random()
  const controls = [canary, exposedOnlyIfUsed]
  const items = get(abs('.local/mln131/bank.json')).items
  const restricted = items
    .flatMap((i) => [i.prompt, i.explanation])
    .filter((t) => typeof t === 'string' && t.length >= 24)
  const secrets = []
  for (const profile of ['test', 'local', 'hybrid-local']) {
    const current = cfg(profile)
    if (!fs.existsSync(current.priv)) continue
    secrets.push(...readPrivate(current).map((a) => a.password))
    for (const f of [current.control, current.material]) secrets.push(fs.readFileSync(f, 'utf8'))
  }
  record.syntheticValues = controls.length
  record.questionCount = items.length
  record.restrictedFields = restricted.length
  record.privateValuesChecked = secrets.length
  record.stage = 'build'
  fs.mkdirSync(generated)
  owned = true
  const build = spawnSync(
    process.execPath,
    [
      abs('node_modules/vite/bin/vite.js'),
      'build',
      'apps/web',
      '--mode',
      'managed-offline',
      '--outDir',
      generated,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 90000,
      windowsHide: true,
      env: {
        ...process.env,
        ...vars,
        NO_UPDATE_NOTIFIER: '1',
        V23_SESSION_SECRET: canary,
        VITE_CANARY: exposedOnlyIfUsed,
      },
    },
  )
  if (build.status !== 0) throw Error()
  const forbidden = [
    'firebase-admin',
    'FIREBASE_AUTH_EMULATOR_HOST',
    'sourceMappingURL=',
    'identitytoolkit.googleapis.com',
    'securetoken.googleapis.com',
    'service_account',
    'private_key',
    'sessionKey',
    'v23/private',
    '@local.test',
    '/accounts.json',
    'defenseReceipts/',
    'browserSessions23/',
    'defenseReleases/',
  ]
  const all = [...secrets, ...controls, ...restricted, ...forbidden]
  function scan(name, list, managed = false) {
    const result = {
      name,
      files: 0,
      bytes: 0,
      sourceMaps: 0,
      disallowedNames: 0,
      privateValues: 0,
      privateContent: 0,
      serverMarkers: 0,
      synthetic: 0,
      demoEndpoint: 0,
      expectedOrigin: false,
    }
    const evidence = []
    for (const file of list) {
      const bytes = fs.readFileSync(abs(file))
      const text = bytes.toString('utf8')
      evidence.push([path.basename(file), sha(bytes)])
      result.files++
      result.bytes += bytes.length
      if (file.endsWith('.map')) result.sourceMaps++
      if (/(?:\.env|\.pem|\.pfx|\.key|accounts\.json|bank\.json|\.xlsx|\.zip|\.bak|\.log)$/i.test(file))
        result.disallowedNames++
      if (secrets.some((value) => text.includes(value))) result.privateValues++
      if (
        restricted.some(
          (value) => text.includes(value) || text.includes(JSON.stringify(value).slice(1, -1)),
        )
      )
        result.privateContent++
      if (forbidden.some((value) => text.includes(value))) result.serverMarkers++
      if (controls.some((value) => text.includes(value))) result.synthetic++
      if (
        managed &&
        /(?:127\.0\.0\.1:(?:4173|8874|8974)|demo-ht-(?:hybrid|local)23|demo-hanh-trinh)/.test(text)
      )
        result.demoEndpoint++
      if (text.includes(vars.V23_BROWSER_ORIGIN)) result.expectedOrigin = true
    }
    result.manifest = sha(JSON.stringify(evidence))
    record.scans.push(result)
    if (
      !list.length ||
      result.sourceMaps +
        result.disallowedNames +
        result.privateValues +
        result.privateContent +
        result.serverMarkers +
        result.synthetic +
        result.demoEndpoint >
        0 ||
      (managed && !result.expectedOrigin)
    )
      throw Error()
  }
  record.stage = 'verify'
  const logs = [build.stdout, build.stderr].join('')
  record.canaryControl = controls.every((value) => all.some((pattern) => value.includes(pattern)))
  record.logsClean = !all.some((value) => logs.includes(value))
  if (!record.canaryControl || !record.logsClean || items.length !== 45 || restricted.length < 45)
    throw Error()
  scan('static', files(abs('apps/web/public')))
  scan('local-build', files(dist))
  scan('offline-render', files(generated), true)
  record.status = 'PASS'
  record.stage = 'complete'
} catch {
  process.exitCode = 1
} finally {
  if (
    owned &&
    fs.existsSync(generated) &&
    path.dirname(generated) === path.resolve(base, 'runtime', 'hosting') &&
    /^bundle-\d+$/.test(path.basename(generated)) &&
    fs.realpathSync.native(generated).toLowerCase() === path.resolve(generated).toLowerCase()
  ) {
    fs.rmSync(generated, { recursive: true })
  }
  record.fixtureRemoved = !fs.existsSync(generated)
  fs.writeFileSync(output + '/scan.json', JSON.stringify(record, null, 2) + '\n', { flag: 'wx' })
  console.log(output, JSON.stringify(record))
}
