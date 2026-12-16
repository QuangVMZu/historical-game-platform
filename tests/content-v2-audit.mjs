import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
const manifest = read('content/defense/demo.json')
const sources = read('content/defense/sources.json')
const files = fs
  .readdirSync('apps/web/dist/assets')
  .filter((name) => name.endsWith('.js'))
  .sort()
assert.ok(files.length > 0)
const digest = (data) => createHash('sha256').update(data).digest('hex')
const bundles = files.map((file) => {
  const text = fs.readFileSync(path.join('apps/web/dist/assets', file), 'utf8')
  return {
    file,
    sha256: digest(text),
    prompts: manifest.filter((i) => text.includes(i.prompt)).length,
    explanations: manifest.filter((i) => text.includes(i.explanation)).length,
  }
})
assert.ok(bundles.every((b) => !b.prompts && !b.explanations))
assert.equal(new Set(manifest.map((i) => i.id)).size, 93)
assert.equal(new Set(manifest.map((i) => [i.pool, i.campaign, i.wave, i.tier].join('/'))).size, 93)
const bySource = sources.map((s) => ({
  id: s.sourceId,
  used: manifest.filter((i) => i.source === s.sourceId).length,
  domain: new URL(s.url).hostname,
}))
assert.equal(
  bySource.reduce((v, x) => v + x.used, 0),
  93,
)
const grids = []
for (const pool of ['solo', 'room', 'tutorial']) {
  for (let c = 0; c < (pool === 'tutorial' ? 1 : 3); c++) {
    const rows = manifest.filter((i) => i.pool === pool && i.campaign === c)
    const tiers = [0, 1, 2].map((t) => rows.filter((i) => i.tier === t).length)
    assert.deepEqual(tiers, pool === 'tutorial' ? [1, 1, 1] : [5, 5, 5])
    grids.push({ pool, campaign: c + 1, tiers })
  }
}
const dir = process.env.QA_DIR || '.local/qa/defense-content-audit'
fs.mkdirSync(dir, { recursive: true })
const result = {
  at: new Date().toISOString(),
  test: 'literal UTF-8 search in built JavaScript chunks',
  bundles,
  bySource,
  grids,
  manifest: digest(fs.readFileSync('content/defense/demo.json')),
  sources: digest(fs.readFileSync('content/defense/sources.json')),
}
fs.writeFileSync(dir + '/bundle-audit.json', JSON.stringify(result, null, 2))
console.log(JSON.stringify({ assets: bundles.length, sources: sources.length, grids, output: dir }))
