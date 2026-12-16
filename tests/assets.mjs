import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { campaignAtlas } from '../packages/contracts/src/atlas.ts'
const dir = process.env.QA_DIR || '.local/assets'
const base = 'apps/web/public'
const catalog = fs
  .readFileSync('docs/content/ASSET_LICENSE_MANIFEST.csv', 'utf8')
  .split(/\r?\n/)
  .slice(1)
  .filter(Boolean)
  .map((r) => r.split(','))
const definitions = Object.values(campaignAtlas)
const illustrations = JSON.parse(fs.readFileSync(base + '/assets/manifests/asset-manifest.json', 'utf8'))
const combat = JSON.parse(fs.readFileSync(base + '/assets/manifests/combat-asset-manifest.json', 'utf8'))
illustrations.push(...combat.filter((asset) => asset.version === 'mini-2.3'))
const sources = fs.readFileSync(base + '/assets/manifests/ASSET_LICENSE_MANIFEST.md', 'utf8')
const allowed = new Set(
  'IDLE WALK ACTIVE DEPLOY UPGRADE DISABLED DAMAGED REPAIR RECOVER VICTORY MOVE TURN RESUPPLY'.split(
    ' ',
  ),
)
const validate = (defs) => {
  assert.equal(defs.length, new Set(defs.map((d) => d.id)).size)
  for (const d of defs) {
    assert.ok(fs.existsSync(base + d.path) && fs.existsSync(base + d.path.replace('svg', 'png')))
    assert.ok(d.states.length && d.states.every((s) => allowed.has(s)))
    const nx = Array.isArray(d.frames) ? d.frames.length : (d.frames ?? 1),
      ny = d.rows ?? 1
    assert.equal(nx * (d.cell || d.width), d.width)
    assert.equal(ny * (d.cell || d.height), d.height)
  }
}
validate(definitions)
for (const patch of [
  { path: '/missing.svg' },
  { width: 33 },
  { frames: 0 },
  { cell: 99 },
  { states: [] },
  { states: ['X'] },
  { id: definitions[1].id },
])
  assert.throws(() => validate([{ ...definitions[0], ...patch }, ...definitions.slice(1)]))
const browser = await chromium.launch()
const rows = []
try {
  const p = await browser.newPage()
  const endpoint = process.env.APP_URL || 'http://127.0.0.1:4173'
  assert.match(endpoint, /^http:\/\/127\.0\.0\.1:(?:4173|6174|7174|7374|7574|7774|7974|8174)$/)
  await p.goto(endpoint + '/settings')
  for (const src of fs
    .readdirSync(base, { recursive: true })
    .filter((s) => /\.(svg|png|webp)$/.test(s))) {
    const path = '/' + src.replaceAll('\\', '/')
    const illustration = path.startsWith('/assets/') && illustrations.find((item) => item.uri === path)
    if (illustration) {
      assert.ok(sources.includes('|' + illustration.provenance + '|'))
      assert.equal(
        illustration.sha256,
        createHash('sha256')
          .update(fs.readFileSync(base + path))
          .digest('hex'),
      )
    }
    const match = illustration
      ? [
          [
            base + path,
            illustration.provenance,
            'ASSET_LICENSE_MANIFEST.md',
            illustration.id,
            illustration.sha256,
          ],
        ]
      : catalog.filter((r) => r[0] === base + path)
    assert.ok(match.length === 1 && match[0].length === 5 && match[0].every(Boolean), path)
    const source = fs.readFileSync(base + path)
    if (path.endsWith('.svg'))
      assert.doesNotMatch(source.toString(), /<script|<foreignObject|href="https?:/i)
    const def = definitions.find((d) => d.path === path.replace('.png', '.svg'))
    const { width, height, alpha } = await p.evaluate(
      async ({ path, def }) => {
        const im = new Image()
        im.src = path
        await im.decode()
        const { naturalWidth: width, naturalHeight: height } = im
        const alpha = []
        if (def) {
          const c = document.createElement('canvas')
          c.width = width
          c.height = height
          const ctx = c.getContext('2d')
          ctx.drawImage(im, 0, 0)
          const w = def.cell ?? width,
            h = def.cell ?? height
          for (let y = 0; y < height; y += h)
            for (let x = 0; x < width; x += w) {
              const rgba = ctx.getImageData(x, y, w, h).data
              let n = 0
              for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 60) n++
              alpha.push(n)
            }
        }
        return { width, height, alpha }
      },
      { path, def },
    )
    if (def) {
      assert.equal(width, def.width)
      assert.equal(height, def.height)
      assert.ok(alpha.every((n) => n > 200 && n < (width * height) / alpha.length))
    }
    if (illustration) {
      assert.equal(width, illustration.width)
      assert.equal(height, illustration.height)
    } else if (path.endsWith('webp')) {
      const tier = path.split('-').at(-1).split('.')[0]
      assert.equal(width, { low: 720, medium: 960, high: 1440 }[tier])
    }
    const bytes = source.length,
      sha256 = createHash('sha256').update(source).digest('hex')
    rows.push({
      path,
      width,
      height,
      alpha,
      bytes,
      decodedRGBA: width * height * 4,
      sha256,
      license: match[0][2],
      origin: match[0][1],
    })
  }
  for (const n of ['rung', 'dong', 'pho', 'truong-son'])
    for (const t of ['low', 'medium', 'high'])
      assert.ok(rows.find((r) => r.path === '/' + n + '-' + t + '.webp'))
  const result = { browser: browser.version(), definitions, rows }
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(dir + '/asset-audit.json', JSON.stringify(result, null, 2))
  console.log(
    'PASS',
    rows.length,
    'files,',
    definitions.length,
    'sheets,',
    rows.filter((r) => r.path.endsWith('.png')).reduce((a, r) => a + r.alpha.length, 0),
    'cells',
  )
} finally {
  await browser.close()
}
