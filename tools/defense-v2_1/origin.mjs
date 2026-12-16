import { writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const [p, preview, hub] = process.argv.slice(2).map(Number)
for (const n of [p, preview, hub]) assert(Number.isInteger(n))
const get = async (port, path = '') => {
  const r = await fetch('http://127.0.0.1:' + port + '/' + path, { redirect: 'error' })
  assert.equal(r.status, 200)
  return r
}
const services = await (await get(hub, 'emulators')).json()
for (const s of Object.values(services)) assert.equal(s.host, '127.0.0.1')
const checks = []
for (const port of [p, preview]) {
  const j = await (await get(port, 'api/v1/health')).json()
  assert(j.data.ready)
  const html = await (await get(port)).text()
  if (port === preview) assert.equal(html, readFileSync('apps/web/dist/index.html', 'utf8'))
  const assets = await (await get(port, 'assets/manifests/asset-manifest.json')).json()
  const combat = await (await get(port, 'assets/manifests/combat-asset-manifest.json')).json()
  const scripts = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1])
  for (const uri of scripts) {
    assert.deepEqual(
      Buffer.from(await (await get(port, uri.slice(1))).arrayBuffer()),
      readFileSync('apps/web/dist' + uri),
    )
  }
  checks.push({
    port,
    health: j,
    scripts,
    html: createHash('sha256').update(html).digest('hex'),
    legacy: assets[0].version,
    art: combat.find((c) => c.id === 'MILITIA').version,
  })
}
const served = {}
if (process.argv.includes('--all')) {
  const base = 'apps/web/dist/'
  const entries = readdirSync(base, { recursive: true, withFileTypes: true })
  for (const entry of entries.filter((e) => e.isFile())) {
    const uri = (entry.parentPath.replaceAll('\\', '/') + '/' + entry.name)
      .slice(base.length)
      .replace(/^\/+/, '')
    const response = await get(preview, uri.split('/').map(encodeURIComponent).join('/'))
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.ok(bytes.equals(readFileSync(base + uri)), uri)
    served[base + uri] = createHash('sha256').update(bytes).digest('hex')
  }
  assert.ok(Object.keys(served).length > 1)
  console.log('HTTP preview files', Object.keys(served).length)
}
const versions = checks.map((c) => c.art)
assert.deepEqual(versions, ['mini-2.3', 'mini-2.3'])
writeFileSync(
  process.env.QA_DIR + '/origin.json',
  JSON.stringify({ at: new Date(), services, checks, served }, null, 2),
)
console.log('PASS', p, preview, hub, versions)
