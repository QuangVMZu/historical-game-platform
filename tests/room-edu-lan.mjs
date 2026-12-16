import { openClassroom, privateV4 } from '../scripts/classroom-lan.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { snapshot, digest } from './room-edu-dashboard.mjs'

process.env.ROOM_PROXY = 'preview'
const { identity, base } = await import('./room-client.mjs')
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/)
const dir = path.join(process.env.QA_DIR ?? 'artifacts/qa/defense-v2_2/E05', 'gateway-' + Date.now())
fs.mkdirSync(dir, { recursive: true })
const port = Number(process.env.QA_GATEWAY || 8766),
  host = 'classroom.test:' + port
const report = {
  phase: 'E05',
  name: 'LAN simulation',
  status: 'RUNNING',
  started: new Date().toISOString(),
  command: 'node tests/room-edu-lan.mjs',
  build: digest(fs.readFileSync('apps/web/dist/student.html')),
  origin: 'http://' + host,
  realNetwork: 'NOT_RUN',
  physicalDevices: 0,
  errors: [],
  calls: [],
  usage: 'Host via preview. Phone via loopback-only DNS alias and separate cookies. No LAN exposed.',
}
const save = (stage) => {
  report.stage = stage
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(report, null, 2))
  console.log(stage)
}
const actor = await identity('host')
async function api(cmd) {
  const start = performance.now(),
    r = await fetch(base + '/rooms/defense', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + actor.jwt,
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify(cmd),
    })
  report.calls.push({
    actor: 'host',
    op: cmd.type,
    status: r.status,
    requestId: r.headers.get('x-request-id'),
    elapsed: performance.now() - start,
  })
  assert.equal(r.status, 200)
  return (await r.json()).data
}
const post = (pathName, expected, body = {}, extra = {}) =>
  new Promise((resolve, reject) => {
    const start = performance.now()
    const r = request(
      {
        hostname: '127.0.0.1',
        port,
        path: pathName,
        method: 'POST',
        headers: {
          origin: 'http://' + host,
          Host: host,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
          ...extra,
        },
      },
      (rs) => {
        rs.resume()
        rs.on('end', () => {
          report.calls.push({
            actor: 'independent',
            op: pathName,
            expected,
            status: rs.statusCode,
            requestId: rs.headers['x-request-id'],
            elapsed: performance.now() - start,
          })
          if (expected === rs.statusCode) resolve()
          else reject(Error('Unexpected denial'))
        })
      },
    )
    r.on('error', reject)
    r.end(JSON.stringify(body))
  })
let browser, gw, view, p
try {
  save('scope')
  for (const ip of ['127.0.0.1', '0.0.0.0', '::1', '224.0.0.1', '172.32.1.1', '192.0.2.1'])
    assert.equal(privateV4(ip), false)
  for (const ip of ['10.0.0.5', '172.31.253.3', '192.168.5.2']) assert.equal(privateV4(ip), true)
  const phrase = randomUUID()
  const bank = JSON.parse(fs.readFileSync('.local/mln131/bank.json'))
  view = await api({
    type: 'CREATE',
    title: 'An Bình thử Wi-Fi riêng',
    version: bank.version,
    chapter: 0,
    capacity: 45,
    allowSpectators: true,
    phrase,
  })
  const { code, id } = view.room
  report.id = id
  save('expiry')
  const expired = await openClassroom({ code, simulate: true, port, duration: 250 })
  await wait(500)
  await assert.rejects(fetch('http://127.0.0.1:' + port))
  await expired.stop()
  report.invitationExpired = true
  save('start')
  gw = await openClassroom({ code, simulate: true, port })
  assert.equal(gw.launch, 'http://' + host + '/classroom?code=' + code)
  assert.equal(gw.info.version, bank.version)
  assert.ok(!gw.launch.includes(phrase))
  save('origin')
  await post('/student/session', 403, { code }, { origin: 'http://another.test' })
  await post('/student/session', 403, { code }, { Host: 'other.test' })
  await post('/student/session', 403, { code: 'VNR202' })
  await post('/student/command', 401, { type: 'VIEW', id })
  await post('/student/sync', 401)
  browser = await chromium.launch({
    args: ['--host-resolver-rules=MAP classroom.test 127.0.0.1', '--no-proxy-server'],
  })
  p = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  p.setDefaultTimeout(10000)
  p.on('request', (r) => {
    if (new URL(r.url()).origin !== gw.origin) report.errors.push('Outside classroom origin')
  })
  p.on('pageerror', (e) => report.errors.push(e.name))
  p.on('response', (r) => {
    const u = new URL(r.url())
    if (!u.pathname.startsWith('/student/')) return
    const req = r.request(),
      cmd = req.postDataJSON()
    report.calls.push({
      actor: 'student',
      path: u.pathname,
      op: cmd.type || u.pathname.split('/').pop(),
      status: r.status(),
      requestId: r.headers()['x-request-id'],
      elapsed: Date.now() - req.timing().startTime,
    })
  })
  await p.goto(gw.launch)
  save('invite')
  await p.getByLabel('Mật khẩu phòng').waitFor()
  const cookies = await p.context().cookies()
  assert.equal(cookies.length, 1)
  assert.ok(cookies[0].httpOnly && cookies[0].sameSite === 'Strict')
  assert.equal(await p.evaluate(() => document.cookie), '')
  const checks = await p.evaluate(async (id) => {
    const answers = []
    for (const path of [
      '/admin/defense',
      '/staff',
      '/api/v1/me',
      '/api/v1/rooms/defense',
      '/.local/accounts.json',
      '/src/main.tsx',
      '/.vite/manifest.json',
      '/@vite/client',
    ])
      answers.push((await fetch(path)).status)
    for (const cmd of [
      { type: 'MONITOR', id },
      { type: 'CREATE' },
      { type: 'EXPORT', id },
      { type: 'JOIN', code: 'VNR202' },
      { type: 'VIEW', id },
    ])
      answers.push(
        (
          await fetch('/student/command', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'denial-example' },
            body: JSON.stringify(cmd),
          })
        ).status,
      )
    return answers
  }, id)
  assert.ok(checks.every((s) => s === 403 || s === 404))
  report.denials = checks
  await p.getByLabel('Biệt danh').fill('Học viên An Bình')
  await p.getByLabel('Mật khẩu phòng').fill(phrase)
  await p.getByRole('button', { name: 'Tham gia' }).tap()
  await p.locator('.class-roster').waitFor()
  assert.equal(new URL(p.url()).pathname, '/classroom/' + id)
  await snapshot(p, dir, 'lan-joined', 'Wi-Fi mô phỏng · màn hình chờ của một học viên')
  save('ready')
  await p.getByRole('button', { name: 'Sẵn sàng', exact: true }).tap()
  await p.getByRole('button', { name: 'Hủy sẵn sàng' }).waitFor()
  await p.reload()
  await p.getByRole('button', { name: 'Hủy sẵn sàng' }).waitFor()
  const read = async () => api({ type: 'VIEW', id })
  view = await read()
  assert.equal(view.room.roster.length, 1)
  assert.ok(view.room.roster[0].ready)
  const pid = view.room.roster[0].id
  await p.context().setOffline(true)
  await wait(1200)
  await p.context().setOffline(false)
  await p.reload()
  await p.getByRole('button', { name: 'Hủy sẵn sàng' }).waitFor()
  assert.equal((await read()).room.roster[0].id, pid)
  save('start-match')
  view = await api({ type: 'START', id, revision: view.room.revision })
  await p.locator('.dv-question h2').waitFor({ timeout: 20000 })
  const item = bank.items.find((i) => i.campaign === 0 && i.wave === 0 && i.tier === 0)
  assert.ok((await p.locator('.dv-question h2').textContent()) === item.prompt)
  await snapshot(p, dir, 'lan-question', 'Câu hỏi được cấp qua cổng cùng nguồn')
  await p.locator('.dv-choices label').nth(item.correct).tap()
  await p.getByRole('button', { name: 'Xác nhận', exact: true }).tap()
  await p.locator('.dv-answer[data-ok=true]').waitFor()
  view = await read()
  assert.equal(view.teacher[0].correct, 1)
  assert.equal(view.teacher[0].provisional, 240)
  await p.reload()
  await p.locator('.dv-answer[data-ok=true]').waitFor()
  assert.equal((await read()).teacher[0].correct, 1)
  save('close')
  view = await api({ type: 'END', id, revision: view.room.revision })
  await p.locator('.class-report').waitFor()
  assert.equal(view.results.length, 1)
  assert.equal(view.results[0].rank, null)
  await snapshot(p, dir, 'lan-stop', 'Dừng sớm giữ tiến độ, không xếp hạng')
  assert.equal(report.errors.length, 0)
  await gw.stop()
  gw = undefined
  await assert.rejects(fetch('http://127.0.0.1:' + port))
  report.status = 'PASS'
  save('finished')
} catch (e) {
  process.exitCode = 1
  report.status = 'FAIL'
  report.error = {
    name: e.name,
    type: e.code,
    rows: e.stack
      ?.split('\n')
      .filter((s) => s.includes('room-edu-lan.mjs') || s.includes('classroom-lan.mjs'))
      .slice(-5),
  }
  console.log('Failure', report.stage, report.error)
} finally {
  await browser?.close()
  await gw?.stop()
  if (
    view?.room.state === 'LOBBY' ||
    view?.room.state === 'IN_PROGRESS' ||
    view?.room.state === 'COUNTDOWN'
  ) {
    const current = await api({ type: 'VIEW', id: view.room.id }).catch(() => null)
    if (current)
      await api({
        type: current.room.state === 'IN_PROGRESS' ? 'END' : 'CANCEL',
        id: current.room.id,
        revision: current.room.revision,
      }).catch(() => {})
  }
  report.end = new Date().toISOString()
  report.exitCode = process.exitCode || 0
  save(report.stage)
}
// The SDK can retain scheduled refresh timers in Node after all apps are
// deleted. Only terminate this dedicated runner after the port is verified shut.
process.exit(process.exitCode || 0)
