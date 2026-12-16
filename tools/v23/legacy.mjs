// Only the local lab that owns the project has access to its matching accounts.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { chromium } from 'playwright'
const root = process.cwd()
const output = process.env.QA_DIR
const json = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
const hash = (buf) => createHash('sha256').update(buf).digest('hex')
const inventory = json(process.argv[2])
assert.equal(inventory.root, root)
const mode = process.argv[3]
assert.ok(['backup', 'login', 'inspect'].includes(mode))
const proof = { root, start: new Date(), mode, exports: [], observations: [], captured: [] }
const flush = () => fs.writeFileSync(path.join(output, 'legacy.json'), JSON.stringify(proof, null, 2))
const get = async (port, route) => {
  const q = await fetch('http://127.0.0.1:' + port + route, {
    headers: route.startsWith('/v1/projects/') ? { Authorization: 'Bearer owner' } : {},
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  })
  assert.equal(q.status, 200)
  return q
}
const harden = (p) => {
  const login = spawnSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], {
    encoding: 'utf8',
    windowsHide: true,
  })
  const sid = /S-1-[\d-]+/.exec(login.stdout)[0]
  const r = spawnSync('icacls.exe', [p, '/inheritance:r', '/grant:r', '*' + sid + ':(OI)(CI)F', '/Q'], {
    windowsHide: true,
  })
  assert.equal(r.status, 0, 'ACL')
}
for (const [key, base, preview] of [
  ['play22', 11700, 8574],
  ['api22', 11800, 8774],
  ['play21', 11400, 7974],
]) {
  if (mode === 'login' && key !== 'play22') continue
  const lab = 'defense-' + key,
    here = '.local/' + lab + '/',
    priv = here + '.local/',
    project = 'demo-ht-' + key
  const hosts = inventory.hosts.filter((x) => x.lab === lab)
  if (!hosts.length) continue
  assert.ok(hosts.every((x) => x.verified))
  const fb = hosts.find((p) => p.role === 'firebase')
  assert.ok(fb.ports.includes('127.0.0.1:' + (base + 1)))
  assert.equal(fs.readFileSync(here + '.qa-lab', 'utf8'), project)
  assert.equal(json(here + 'package.json').scripts['backup:local'], 'node scripts/local.mjs backup')
  const hub = await (await get(base + 1, '/emulators')).json()
  for (const [s, n] of Object.entries({
    auth: 98,
    firestore: 88,
    storage: 99,
    database: 0,
    functions: 2,
    hub: 1,
  })) {
    assert.equal(hub[s].port, base + n)
    assert.equal(hub[s].host, '127.0.0.1')
  }
  const html = await (await get(preview, '/')).text()
  assert.equal(hash(html), hash(fs.readFileSync(here + 'apps/web/dist/index.html')))
  const health = await (await get(preview, '/api/v1/health')).json()
  assert.ok(health.data.ready)
  const observation = {
    lab,
    project,
    hubOwner: fb.pid,
    base,
    preview,
    api: hash(fs.readFileSync(here + 'apps/functions/lib/index.js')),
    index: hash(html),
    requestId: health.requestId,
    accountExists: fs.existsSync(priv + 'accounts.json'),
  }
  proof.observations.push(observation)
  flush()
  if (mode === 'login') {
    const credentials = json(priv + 'accounts.json').find((x) => x.role === 'host')
    const browser = await chromium.launch()
    try {
      for (const [name, port, route] of [
        ['ordinary', preview, '/login'],
        ['staff', preview, '/staff'],
        ['next', preview, '/login?next=%2Fclassroom%3Ftab%3Dcreate'],
        ['dev', preview - 1, '/login'],
      ]) {
        const origin = 'http://127.0.0.1:' + port
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
        const event = {
          name,
          origin,
          route,
          requests: [],
          images: [],
          browser: browser.version(),
          viewport: [1440, 900],
          blocked: 0,
        }
        proof.captured.push(event)
        const shot = async (suffix) => {
          const file = name + '-' + suffix + '.png'
          const bytes = await page.screenshot({
            path: output + '/' + file,
            mask: [page.locator('input[type=password],input[type=email]')],
          })
          event.images.push({
            file,
            at: new Date(),
            sha256: hash(bytes),
            url: new URL(page.url()).pathname,
          })
        }
        await page.route('**/*', (rt) => {
          const u = new URL(rt.request().url())
          if (![origin, 'http://127.0.0.1:11798'].includes(u.origin)) {
            event.blocked++
            return rt.abort()
          }
          return rt.continue()
        })
        page.on('response', (res) => {
          const u = new URL(res.url())
          if (u.port == '11798' || u.pathname.startsWith('/api/'))
            event.requests.push({
              port: u.port,
              endpoint: u.pathname,
              status: res.status(),
              id: res.headers()['x-request-id'],
            })
        })
        await page.goto(origin + route)
        await page.locator('input[name=email]').waitFor()
        await shot('before')
        await page.locator('input[name=email]').fill(credentials.email)
        await page.locator('input[name=password]').fill(credentials.password)
        await page.locator('form button.cta').click()
        await page
          .waitForFunction(
            () =>
              !document.querySelector('input[type=password]') ||
              document.querySelector('[role=alert]')?.textContent,
            {},
            { timeout: 14000 },
          )
          .catch(() => {})
        await page.waitForTimeout(500)
        await shot('after')
        event.destination = new URL(page.url()).pathname
        event.profile = event.requests.some((r) => r.endpoint === '/api/v1/me' && r.status === 200)
        event.hostLinks = await page.locator('a[href="/classroom?tab=create"]').count()
        event.signInFailed = (await page.locator('input[type=password]').count()) > 0
        console.log(name, event.profile, event.destination, event.hostLinks)
        await page.context().close()
        flush()
      }
    } finally {
      await browser.close()
      flush()
    }
    continue
  }
  const docs = await (
    await get(
      base + 88,
      '/v1/projects/' +
        project +
        '/databases/(default)/documents/defenseRooms?pageSize=500&mask.fieldPaths=room.state&mask.fieldPaths=room.ends&mask.fieldPaths=room.pauseAt',
    )
  ).json()
  assert.ok(!docs.nextPageToken)
  const rooms = (docs.documents ?? []).map((d) => d.fields?.room?.mapValue?.fields).filter(Boolean)
  observation.rooms = rooms.reduce((counts, r) => {
    const n = r.state?.stringValue ?? 'unknown'
    counts[n] = (counts[n] ?? 0) + 1
    return counts
  }, {})
  observation.futureDeadline = rooms.filter(
    (r) =>
      Number(r.ends?.integerValue) > Date.now() &&
      ['ACTIVE', 'LOBBY', 'COUNTDOWN', 'PLAYING', 'PAUSED'].includes(r.state?.stringValue),
  ).length
  console.log(lab, observation.rooms, 'future', observation.futureDeadline)
  flush()
  if (mode !== 'backup') continue
  assert.equal(observation.futureDeadline, 0, 'Prior lab has active session; inspect first')
  const before = new Set(fs.readdirSync(priv))
  const result = spawnSync('cmd.exe', ['/d', '/c', 'pnpm.cmd', 'backup:local'], {
    cwd: here,
    windowsHide: true,
    timeout: 180000,
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, 'Backup failure ' + lab)
  const fresh = fs.readdirSync(priv).filter((p) => /^backup-\d+$/.test(p) && !before.has(p))
  assert.equal(fresh.length, 1)
  const backup = fresh[0],
    folder = priv + backup,
    dst = folder + '-private'
  if (!fs.existsSync(dst)) fs.mkdirSync(dst)
  harden(folder)
  harden(dst)
  for (const p of [
    'accounts.json',
    'firebase.json',
    '.qa-lab',
    'database.rules.json',
    'storage.rules',
    'firestore.rules',
  ]) {
    const from = p === 'accounts.json' ? priv + p : here + p
    if (!fs.existsSync(dst + '/' + p)) fs.copyFileSync(from, dst + '/' + p, fs.constants.COPYFILE_EXCL)
    assert.ok(fs.readFileSync(from).equals(fs.readFileSync(dst + '/' + p)))
  }
  const meta = json(folder + '/firebase-export-metadata.json')
  const files = fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((x) => x.isFile())
    .map((x) => {
      const p = path.join(x.parentPath, x.name)
      return {
        name: path.relative(folder, p).replaceAll('\\', '/'),
        sha: hash(fs.readFileSync(p)),
        bytes: fs.statSync(p).size,
      }
    })
  for (const product of ['firestore', 'auth', 'database', 'storage'])
    assert.ok(fs.statSync(folder + '/' + meta[product].path).isDirectory())
  assert.ok(files.some((f) => f.name === meta.firestore.metadata_file && f.bytes))
  assert.ok(
    files.some((f) => f.name.startsWith('firestore_export/') && f.name.endsWith('output-0') && f.bytes),
  )
  assert.ok(files.some((f) => f.name.endsWith('accounts.json') && f.bytes))
  fs.writeFileSync(dst + '/manifest23.json', JSON.stringify({ lab, backup, files }, null, 2), {
    flag: 'wx',
  })
  proof.exports.push({
    lab,
    project,
    hosts,
    drainPorts: [preview, preview - 1, base + 2],
    hubOwner: fb.pid,
    backup,
    files: files.length,
    bytes: files.reduce((a, f) => a + f.bytes, 0),
    services: ['auth', 'firestore', 'database', 'storage'],
    accountsMatch: true,
    acl: true,
    valid: true,
    command: 'pnpm.cmd backup:local',
    exitCode: result.status,
  })
  console.log(lab, backup, files.length)
  flush()
}
proof.end = new Date()
flush()
