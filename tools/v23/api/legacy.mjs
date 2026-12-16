// Run only against an already verified disposable V2.3 instance. This does not start services.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { verify, cases, file } from './fixture.mjs'
import { collect } from './matrix.mjs'
import { safeFailure } from '../class/probe.mjs'

const args = process.argv.slice(2)
const suites = args.includes('all') ? Object.keys(cases) : args
assert.ok(suites.length && suites.every((s) => Object.hasOwn(cases, s)))
const { c, buildId } = await verify()
let active
let canceled = false
const stop = () => {
  canceled = true
  active?.kill()
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
for (const name of suites) {
  if (canceled) break
  const run = 'api-' + name + '-' + Date.now() + '-' + randomUUID().slice(0, 8)
  const folder = 'artifacts/qa/defense-v2_3/P09/' + run
  const fixture = path.join(c.priv, 'legacy', run)
  fs.mkdirSync(folder, { recursive: true })
  fs.mkdirSync(fixture, { recursive: true })
  const env = { ...process.env, QA_DIR: fixture, RUN: run }
  for (const k of [
    'CUSTOM',
    'MODE',
    'API_SNAPSHOT',
    'NODE_V8_COVERAGE',
    'CLASS_HOOK',
    'ROOM_ORIGIN',
    'FIREBASE_CONFIG',
    'NODE_OPTIONS',
  ])
    delete env[k]
  const data = {
    run,
    phase: 'P09',
    suite: name,
    script: file(name),
    command: 'node tools/v23/api/legacy.mjs ' + name,
    profile: c.profile,
    project: c.projectId,
    origin: c.origin,
    buildId,
    started: new Date(),
    status: 'RUNNING',
    timeSource:
      name === 'realtime' ? 'Explicit deadline fixture on an isolated room, excluded from load' : '1x',
    channel: 'test bearer through single-origin split proxy, direct SDK rules recorded separately',
  }
  const save = () => fs.writeFileSync(folder + '/run.json', JSON.stringify(data, null, 2))
  save()
  console.log('START', run)
  try {
    let diagnostics = ''
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['tools/v23/api/fixture.mjs', name], {
        env,
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: name === 'perfect' ? 1250000 : 420000,
      })
      active = child
      // SDK helpers can otherwise wait for an emulator reconnect after shutdown.
      const watch = setInterval(() => {
        try {
          const current = JSON.parse(fs.readFileSync(c.state, 'utf8'))
          if (current.state !== 'READY' || current.buildId !== buildId) stop()
        } catch {
          stop()
        }
      }, 2500)
      child.stderr.on('data', (s) => {
        diagnostics = (diagnostics + s).slice(-10000)
      })
      child.once('error', reject)
      child.once('close', (code, signal) => {
        clearInterval(watch)
        active = undefined
        resolve({ code, signal })
      })
    })
    data.exitCode = result.code
    data.signal = result.signal
    if (result.code !== 0) {
      data.errorSites = [
        ...diagnostics.matchAll(
          /\/(?:tests|tools\/defense-v2_2|tools\/v23\/api)\/([\w-]+\.(?:mjs|ts):\d+:?\d*)/g,
        ),
      ].map((m) => m[1])
      data.category =
        diagnostics.match(
          /AssertionError|TypeError|SyntaxError|ReferenceError|ERR_[A-Z_]+|FirebaseError|ECONNREFUSED/,
        )?.[0] ?? 'runtime'
    }
    for (const trace of ['sources.ndjson', 'requests.ndjson']) {
      const p = path.join(fixture, trace)
      if (fs.existsSync(p)) fs.copyFileSync(p, folder + '/' + trace)
    }
    data.stable = !canceled && (await verify()).buildId === buildId
    if (canceled) data.category = 'PROFILE_STOPPED'
    data.counts = collect({
      name,
      buildId,
      folder,
      fixture,
      run,
      success: result.code === 0 && data.stable,
    })
    data.status =
      result.code === 0 &&
      data.stable &&
      data.counts.observations &&
      !data.counts.failed &&
      !data.counts.missing
        ? 'PASS'
        : 'FAIL'
  } catch (e) {
    data.status = 'FAIL'
    data.error = safeFailure(e)
  } finally {
    data.finished = new Date()
    data.durationMs = data.finished - data.started
    save()
    console.log(data.status, run, data.counts, data.errorSites ?? data.error ?? '')
    if (data.status !== 'PASS') process.exitCode = 1
  }
}
