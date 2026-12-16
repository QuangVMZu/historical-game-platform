import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { request } from 'node:http'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import fs from 'node:fs'
import { verify } from '../tools/v23/api/fixture.mjs'
import { abs, readPrivate } from '../scripts/v23/config.mjs'
const run = 'gateway23-' + Date.now()
const folder = 'artifacts/qa/defense-v2_3/P09/' + run
fs.mkdirSync(folder, { recursive: true })
const result = { run, phase: 'P09', status: 'RUNNING', rows: [], physicalLAN: 'NOT_RUN' }
const fail = (ok) => {
  if (!ok) throw Error('contract')
}
const save = () => fs.writeFileSync(folder + '/run.json', JSON.stringify(result, null, 2) + '\n')
let gw, hostView, c, buildId
const host = { role: 'host' }
const port = 8766
async function send(actor, path, body, expected = 200, reason = 'authorized response', extra = {}) {
  const legacy = !!actor.legacy
  const authority = legacy ? 'classroom.test:' + port : new URL(c.origin).host
  const headers = {
    Host: authority,
    Origin: 'http://' + authority,
    'X-An-Binh': '2.3',
    'Content-Type': 'application/json',
    'Idempotency-Key': randomUUID(),
    ...extra,
  }
  if (actor.cookie) headers.Cookie = actor.cookie
  const op = path.startsWith('/student/')
    ? (legacy ? 'LAN-' : 'API-STUDENT-') + path.split('/')[2]
    : path.endsWith('/defense')
      ? 'API-DEF-class'
      : 'API-AUTH-' + path.split('/').at(-1)
  const r = {
    requirementId: 'R08',
    operationId: op,
    method: 'POST',
    path,
    action: body.type || '',
    actor: actor.role,
    fixture: 'demo-hanh-trinh',
    caseId: 'P09-GW-' + String(result.rows.length + 1).padStart(3, '0'),
    channel: legacy ? 'legacy-loopback' : 'HTTP-proxy',
    expected,
    actual: 0,
    postcondition: reason,
    status: 'FAIL',
    durationMs: 0,
    requestId: '',
    buildId,
    evidencePath: folder + '/run.json#rows/' + result.rows.length,
  }
  result.rows.push(r)
  const start = performance.now()
  const { res, data } = await new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port: legacy ? port : c.front,
        method: 'POST',
        path,
        headers,
        signal: AbortSignal.timeout(12000),
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (d) => (text += d))
        res.once('end', () => {
          try {
            resolve({ res, data: JSON.parse(text) })
          } catch {
            reject(Error('non-json'))
          }
        })
        res.once('error', reject)
      },
    )
    req.once('error', reject)
    req.end(JSON.stringify(body))
  })
  r.durationMs = +(performance.now() - start).toFixed(2)
  r.actual = res.statusCode
  r.requestId = res.headers['x-request-id']
  fail(r.actual === expected && r.requestId === data.requestId && /^[a-f0-9-]{36}$/.test(r.requestId))
  fail(
    res.headers['cache-control'].includes('no-store') &&
      (legacy || res.headers['x-build-id'] === buildId),
  )
  if (!legacy && expected >= 400) fail(data.code === 'HT_' + expected)
  if (res.headers['set-cookie']) {
    fail(res.headers['set-cookie'].every((v) => v.includes('HttpOnly') && v.includes('SameSite=Strict')))
    actor.cookie = res.headers['set-cookie'].map((v) => v.split(';')[0]).join('; ')
  }
  if (path.startsWith('/student/')) fail(!data.data?.owner && !data.data?.teacher && !data.data?.items)
  r.status = 'PASS'
  save()
  return data.data
}
const command = (a, b, status, reason) => send(a, '/student/command', b, status, reason)
async function control(type, fields = {}) {
  const intent = { type, ...fields }
  if (type !== 'CREATE') intent.id = hostView.room.id
  if (type !== 'VIEW' && type !== 'CREATE') intent.revision = hostView.room.revision
  return (hostView = await send(host, '/api/v1/rooms/defense', intent))
}
const stop = async () => {
  await gw?.stop()
}
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => void stop().finally(() => process.exit(130)))
try {
  ;({ c, buildId } = await verify())
  result.buildId = buildId
  // The script is unmodified on disk. In this process only, validate :5001
  // as the standalone API rather than requiring a Functions emulator in the hub.
  const source = pathToFileURL(abs('scripts/classroom-lan.mjs')).href
  const hooks = registerHooks({
    load(url, context, next) {
      const loaded = next(url, context)
      if (url !== source) return loaded
      const text = String(loaded.source)
      const old = "['auth', 'database', 'firestore', 'functions', 'hub']"
      fail(text.includes(old) && text.includes("const ip = simulate ? '127.0.0.1'"))
      return {
        ...loaded,
        source: text
          .replace(old, "['auth', 'database', 'firestore', 'hub']")
          .replace(
            '  await localReady()',
            "  if (!simulate || ip!=='127.0.0.1') throw Error('Loopback fixture only')\n  const direct=await fetch('http://127.0.0.1:5001/readyz',{redirect:'error',signal:AbortSignal.timeout(5000)})\n  if (!direct.ok || (await direct.json()).data.projectId!==project) throw Error('Wrong project')\n  await localReady()",
          ),
      }
    },
  })
  const { openClassroom, privateV4 } = await import(source)
  hooks.deregister()
  for (const address of ['127.0.0.1', '::1', '0.0.0.0', '172.32.0.1', '192.0.2.1', '224.0.0.1'])
    fail(!privateV4(address))
  for (const address of ['10.0.0.1', '172.16.0.1', '192.168.0.1']) fail(privateV4(address))
  result.addressCases = 9
  const { email, password } = readPrivate(c).find((w) => w.role === 'host')
  await send(host, '/api/v1/auth/login', { email, password })
  await control('CREATE', {
    chapter: 0,
    capacity: 4,
    title: 'An Bình cửa cục bộ',
    allowSpectators: true,
    version: 'mln131-an-binh-ch5-r1',
  })
  const { code, id } = hostView.room
  gw = await openClassroom({ simulate: true, port, code, duration: 160000 })
  const actors = []
  for (const legacy of [true, false]) {
    const blank = { legacy, role: 'anonymous' }
    const sync = legacy ? {} : { id }
    await send(blank, '/student/session', { code }, 403, 'origin rejected', {
      Origin: 'http://invalid.test',
    })
    await send(blank, '/student/session', {}, 401, 'no proof')
    await send(blank, '/student/sync', sync, 401, 'no session')
    const ops = [
      'LOOKUP',
      'JOIN',
      'VIEW',
      'READY',
      'LEAVE',
      'ANSWER',
      'BUY',
      'UPGRADE',
      'SELL',
      'ABANDON',
      'REPLAY',
    ]
    if (legacy) ops.push('PULSE')
    for (const type of ops) await command(blank, { type }, 401, 'no session')
    for (const leaving of [true, false]) {
      const a = { role: 'participant', legacy }
      if (!legacy) await send(a, '/api/v1/auth/guest', {})
      await send(a, '/student/session', { code })
      await command(a, { type: 'LOOKUP', code })
      await command(a, { type: 'JOIN', code, watch: false, nickname: legacy ? 'Phiên cũ' : 'Phiên mới' })
      if (leaving) {
        await command(a, { type: 'LEAVE', id })
        continue
      }
      await command(a, { type: 'READY', id, ready: true })
      await send(a, '/student/sync', sync)
      await command(a, { type: 'MONITOR', id }, 403, 'owner-only')
      await command(a, { type: 'REPLAY', id }, 403, 'no attempt before start')
      if (legacy) await command(a, { type: 'PULSE', id })
      actors.push(a)
    }
  }
  await control('VIEW')
  fail(hostView.room.roster.length === 2 && hostView.room.roster.every((r) => r.ready))
  const start = (await control('START')).room.starts
  const until = (t) => wait(Math.max(0, start + t - Date.now() + 250))
  await until(5000)
  for (const a of actors) {
    const v = await command(a, { type: 'VIEW', id })
    const answer = {
      type: 'ANSWER',
      id,
      wave: 0,
      revision: v.play.revision,
      prompt: v.play.question.id,
      option: null,
    }
    const first = await command(a, answer)
    fail(first.mine.skipped === 1 && !first.play.review)
    await command(a, answer, 409, 'question closed')
  }
  await until(80000)
  for (const a of actors) {
    let v = await command(a, { type: 'VIEW', id })
    for (const type of ['BUY', 'UPGRADE', 'SELL', 'ABANDON']) {
      const input = {
        type,
        id,
        wave: 0,
        revision: v.play.revision,
        ...(type === 'ABANDON' ? {} : { site: 0 }),
        ...(type === 'BUY' ? { kind: 'MILITIA' } : {}),
      }
      v = await command(a, input)
      fail(v.receipt.type === type)
    }
  }
  await control('VIEW')
  await control('END')
  for (const a of actors) {
    const replay = await command(a, { type: 'REPLAY', id })
    fail(hostView.results.some((row) => row.digest === replay.digest && row.rank === null))
  }
  result.verifiedReplays = 2
  result.status = 'PASS'
} catch (error) {
  result.status = 'FAIL'
  result.line = error.stack?.match(/gateway23\.mjs:(\d+)/)?.[1]
  process.exitCode = 1
} finally {
  await stop()
  if (hostView) {
    await control('VIEW').catch(() => {})
    if (['LOBBY', 'COUNTDOWN'].includes(hostView.room.state)) await control('CANCEL').catch(() => {})
    if (hostView.room.state === 'IN_PROGRESS') await control('END').catch(() => {})
    if (['FINISHED', 'CANCELLED'].includes(hostView.room.state)) await control('ARCHIVE').catch(() => {})
  }
  if (host.cookie) await send(host, '/api/v1/auth/logout', {}).catch(() => {})
  result.closed = true
  save()
  console.log(
    folder,
    result.status,
    result.line,
    result.rows.length,
    result.rows
      .filter((r) => r.status !== 'PASS')
      .map((r) => [r.caseId, r.action, r.expected, r.actual]),
  )
}
process.exit(process.exitCode || 0)
