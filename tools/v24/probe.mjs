import assert from 'node:assert/strict'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { read, bank, release } from '../v23/class/oracle.mjs'
import { stats, delay } from '../v23/class/probe.mjs'
import { cfg, guard } from '../../scripts/v23/config.mjs'
import { spawnSync } from 'node:child_process'
export { assert, stats, delay, randomUUID, read, release }
guard()
const profile = process.argv[2] ?? 'hybrid-local'
assert(['local', 'hybrid-local'].includes(profile))
const { origin, accounts } = cfg(profile)
export const dir = process.env.QA_DIR
assert(dir.includes('defense-v2_4'))
const build = read('.local/v23/runtime/build.json').buildId
const items = bank(),
  base = '/api/v1/rooms/defense'
export const save = (name, obj) =>
  fs.writeFileSync(dir + '/' + name + '.json', JSON.stringify(obj, null, 2))
const start = performance.now()
export const details = {
  build,
  profile,
  origin,
  started: new Date(),
  steps: [],
  shots: [],
  issues: [],
  browserRequests: 0,
  board: [],
  recoveries: [],
  personal: [],
  seals: [],
  status: 'RUNNING',
}
const metrics = []
export function record(stage, data = {}) {
  details.steps.push({ stage, t: Math.round(performance.now() - start), ...data })
  save('journey', details)
  console.log(stage, Math.round(performance.now() - start))
}
export function check(name, ok) {
  if (!ok) details.issues.push(name)
  else details.steps.push({ stage: name, check: true })
}
let browser
export async function launch() {
  browser = await chromium.launch()
  details.chromium = browser.version()
}
export async function run(fn) {
  try {
    await launch()
    await fn()
    details.status = details.issues.length ? 'PARTIAL' : 'PASS'
  } catch (e) {
    details.status = 'FAIL'
    const lines = String(e.stack)
      .split('\n')
      .filter((x) => x.includes('/v24/'))
      .slice(0, 6)
    details.issues.push({ message: String(e.message).split('\n')[0].slice(0, 140), lines })
    console.log('FAIL', details.issues.at(-1))
  } finally {
    await browser?.close()
    const commands = metrics.filter(
      (x) =>
        x.status === 200 &&
        [
          'ANSWER',
          'BATTLE_READY',
          'ABANDON',
          'END',
          'NEXT',
          'HOLD',
          'PAUSE',
          'RESUME',
          'START',
          'BUY',
          'SELL',
          'UPGRADE',
          'READY',
          'JOIN',
          'CREATE',
        ].includes(x.op),
    )
    details.latency = {
      commands: stats(commands.map((x) => x.ms)),
      answer: stats(commands.filter((x) => x.op === 'ANSWER').map((x) => x.ms)),
      board: stats(details.board.map((x) => x.ms)),
      personal: stats(details.personal.map((x) => x.ms)),
      recovery: stats(details.recoveries),
      seal: stats(details.seals),
      requests: metrics.length,
    }
    details.finished = new Date()
    record('finish')
    console.log(details.status, JSON.stringify(details.latency))
    if (details.status !== 'PASS') process.exitCode = 1
  }
}
export async function call(actor, body, expected = 200, path = base, key = randomUUID()) {
  const begin = performance.now()
  const res = await fetch(origin + path, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      'x-an-binh': '2.3',
      'idempotency-key': key,
      ...(actor.cookie ? { cookie: actor.cookie } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  })
  const data = await res.json()
  const row = {
    t: Math.round(begin - start),
    ms: Math.ceil(performance.now() - begin),
    op: body.type ?? path,
    actor: actor.label,
    status: res.status,
    route: path,
    server: res.headers.get('server-timing'),
    request: data.requestId,
    rev: data.data?.room?.standing ?? data.data?.revision,
  }
  metrics.push(row)
  fs.appendFileSync(dir + '/requests.ndjson', JSON.stringify(row) + '\n')
  assert.equal(res.headers.get('x-build-id'), build)
  assert.match(res.headers.get('cache-control') ?? '', /no-store/)
  assert.ok(
    [expected].flat().includes(res.status),
    row.op + ' ' + actor.label + ' HTTP ' + res.status + ' expected ' + expected,
  )
  if (res.status !== 200) return null
  for (const entry of res.headers.getSetCookie()) {
    const v = entry.split(';')[0],
      k = v.indexOf('=')
    actor.cookies.set(v.slice(0, k), v.slice(k + 1))
  }
  actor.cookie = [...actor.cookies].map(([k, v]) => k + '=' + v).join('; ')
  const v = data.data
  if (v?.room?.pacing && !v.owner) {
    assert(
      v.room.roster.length <= 1 &&
        !v.teacher &&
        !v.progress &&
        (!v.results || (v.results.length === 1 && v.results[0].id === v.pid)),
    )
  }
  if (body.type === 'PROJECT') safe(v)
  return v
}
function safe(data) {
  assert.deepEqual(
    Object.keys(data).sort(),
    ['revision', 'title', 'chapter', 'phase', 'paused', 'cancelled', 'final', 'early', 'rows'].sort(),
  )
  for (const row of data.rows) assert.deepEqual(Object.keys(row).sort(), ['name', 'rank', 'score'])
}
export async function auth(role = 'guest', label = role) {
  const p = { cookies: new Map(), label }
  const guest = role === 'guest'
  const s = guest ? {} : read(accounts).find((a) => a.role === role)
  const v = await call(
    p,
    guest ? {} : { email: s.email, password: s.password },
    200,
    '/api/v1/auth/' + (guest ? 'guest' : 'login'),
  )
  assert(p.cookie && v.authenticated)
  return p
}
export const room = (extra = {}) => ({
  type: 'CREATE',
  title: 'An Bình - Lớp thực hành',
  version: release,
  chapter: 0,
  linked: true,
  capacity: 45,
  allowSpectators: true,
  ...extra,
})
export const view = (p, id) => call(p, { type: 'VIEW', id })
export const share = (p, id) => call(p, { type: 'PROJECT', id })
export const control = (h, v, type) => call(h, { type, id: v.room.id, revision: v.room.revision })
export const at = (ms) => delay(Math.max(0, ms - Date.now()))
export const all = (arr, fn) => Promise.all(arr.map(fn))
export async function enroll(host, n, names = [], extra = {}, existing) {
  assert(profile === 'hybrid-local')
  const v = existing ?? (await call(host, room({ capacity: n, ...extra })))
  const { id, code } = v.room
  const people = []
  for (let i = 0; i < n; i += 6)
    people.push(
      ...(await all(Array.from({ length: Math.min(6, n - i) }), (_, j) => auth('guest', 'L' + (i + j)))),
    )
  assert.equal(new Set(people.map((p) => p.cookie)).size, n)
  await all(people, async (p, i) => {
    p.name = names[i] ?? 'Học viên ' + String(i + 1).padStart(2, '0')
    p.v = await call(p, { type: 'JOIN', code, watch: false, nickname: p.name })
  })
  await all(people, async (p) => {
    p.v = await call(p, { type: 'READY', ready: true, id })
  })
  const state = await view(host, id)
  assert.equal(state.room.roster.filter((x) => x.ready).length, n)
  record('enrolled', { n, uniqueCookies: n, mode: v.room.pacing, linked: v.room.linked })
  return { id, people, state }
}
export const play = (p, body) => ({
  ...body,
  id: p.v.room.id,
  revision: p.v.play.revision,
  wave: p.v.play.battle.wave,
})
export function answer(p, mode = 'yes') {
  const q = p.v.play.question
  const item = items.find((x) => x.prompt === q.prompt)
  const ids = item.correctIndices.map((i) => q.options[i].id).reverse()
  if (mode === 'wrong') ids[0] = q.options.find((o) => !ids.includes(o.id)).id
  return play(p, {
    type: 'ANSWER',
    prompt: q.id,
    option: mode === 'skip' ? null : ids.length === 1 ? ids[0] : ids,
  })
}
export async function tab(actor, url, role, width = 1366, height = 768, reduced = false) {
  const c = await browser.newContext({
    viewport: { width, height },
    reducedMotion: reduced ? 'reduce' : 'no-preference',
    locale: 'vi-VN',
  })
  await c.addCookies(
    [...actor.cookies].map(([name, value]) => ({
      name,
      value,
      url: origin,
      httpOnly: true,
      sameSite: 'Strict',
    })),
  )
  const p = await c.newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => details.issues.push(role + ' page error ' + e.name))
  p.on('response', async (r) => {
    if (!r.url().endsWith(base) || r.status() !== 200) return
    details.browserRequests++
    try {
      const data = (await r.json()).data
      if (role === 'project') safe(data)
      if (role === 'learner' && data.room?.id) {
        assert(
          !data.owner &&
            !data.teacher &&
            !data.progress &&
            data.room.roster.length <= 1 &&
            (!data.results || (data.results.length === 1 && data.results[0].id === data.pid)),
        )
      }
    } catch (e) {
      if (e.name === 'AssertionError') details.issues.push(role + ' response shape')
    }
  })
  p.qaRole = role
  await p.goto(origin + url)
  return p
}
export const frame = (p) =>
  p.evaluate(
    () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))),
  )
export async function shot(p, name, fullPage = false) {
  await frame(p)
  await p.screenshot({ path: dir + '/' + name + '.png', fullPage, timeout: 6000 })
  details.shots.push({ name, role: p.qaRole, ...p.viewportSize() })
}
export async function paint(p, rev, begin, selector = '[data-standing]', kind = 'board') {
  await p.waitForFunction(
    ({ rev, selector }) =>
      [...document.querySelectorAll(selector)].some(
        (x) => Number(x.dataset.standing) >= rev && x.getClientRects().length,
      ),
    { rev, selector },
  )
  await frame(p)
  const ms = Math.ceil(performance.now() - begin)
  details[kind].push({ role: p.qaRole, rev, ms })
}
export async function exportCheck(host, v, board, tag) {
  const id = v.room.id
  const rows = v.results.map((x) => [x.rank, x.name, x.status, x.score, x.knowledge, x.defense, x.hp])
  save(tag + '-sealed', {
    rows,
    reason: v.room.stopReason,
    revision: v.room.resultRevision,
    at: v.room.finalizedAt,
    reached: v.results.map((x) => x.scoreReachedAt),
  })
  for (const format of ['csv', 'xlsx']) {
    const file = await call(host, { type: 'EXPORT', id, format })
    fs.writeFileSync(dir + '/' + tag + '.' + format, Buffer.from(file.file, 'base64'))
  }
  const checkExport = spawnSync('python', ['tools/v24/compare.py', dir, tag], { encoding: 'utf8' })
  assert.equal(checkExport.status, 0, 'compare rows ' + checkExport.stderr.slice(-80))
  await board.getByText('Xem toàn bộ bảng xếp hạng', { exact: true }).click()
  await board.locator('.class-report tbody tr').first().waitFor()
  const visible = await board
    .locator('.class-report tbody tr')
    .evaluateAll((list) => list.map((tr) => [...tr.cells].slice(0, 4).map((c) => c.innerText)))
  assert.deepEqual(
    visible,
    rows.map(([rank, name, state, score]) => [
      String(rank),
      name,
      { WON: 'Hoàn thành', LOST: 'Thất bại', ABANDONED: 'Đã dừng' }[state],
      String(score),
    ]),
  )
  await board.emulateMedia({ media: 'print' })
  assert.equal(await board.locator('.class-report tbody tr:visible').count(), rows.length)
  await board.pdf({ path: dir + '/' + tag + '.pdf', format: 'A4', landscape: true })
  await board.emulateMedia({ media: 'screen' })
  await shot(board, tag + '-export', true)
  record('sealed UI + CSV + XLSX + print', { rows: rows.length })
}
export async function podium(p) {
  await p.locator('.ab-winner').first().waitFor()
  await frame(p)
  return p
    .locator('.ab-winner')
    .evaluateAll((list) =>
      list.map((el) => [
        Number(el.dataset.place),
        el.querySelector('strong').innerText,
        parseInt(el.querySelector('.ab-plinth span').innerText),
      ]),
    )
}
export function expected(v) {
  return [2, 1, 3].flatMap((i) => {
    const x = v.results[i - 1]
    return x ? [[i, x.name, x.score]] : []
  })
}
