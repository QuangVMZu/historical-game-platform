import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { inspector } from '../tools/defense-art/inspector.mjs'
const base = 'apps/web/public'
const output = process.env.QA_DIR || '.local/inspect'
const read = (p) => fs.readFileSync(base + '/assets/manifests/' + p, 'utf8')
const assets = JSON.parse(read('asset-manifest.json'))
const clips = JSON.parse(read('animation-manifest.json'))
const terms = read('ASSET_LICENSE_MANIFEST.md')
const sheets = assets.filter((a) => a.kind === 'sheet')
const hash = (buffer) => createHash('sha256').update(buffer).digest('hex')
assert.equal(new Set(assets.map((e) => e.id)).size, assets.length)
assert.equal(new Set(clips.map((e) => e.id)).size, clips.length)
assert.equal(sheets.filter((e) => e.scope === 'friendly').length, 10)
assert.equal(sheets.filter((e) => e.scope === 'opponent').length, 5)
assert.equal(assets.filter((e) => e.kind === 'portrait').length, 10)
assert.equal(assets.filter((e) => e.kind === 'terrain').length, 9)
for (const file of assets) {
  assert.ok(file.provenance && terms.includes('|' + file.provenance + '|'), file.id)
  let cursor = base
  for (const part of file.uri.slice(1).split('/')) {
    assert.ok(fs.readdirSync(cursor).includes(part), file.uri)
    cursor += '/' + part
  }
  const bytes = fs.readFileSync(cursor)
  assert.equal(hash(bytes), file.sha256)
  assert.equal(bytes.length, file.bytes)
  assert.deepEqual(file.anchor, [0.5, 0.5])
  assert.equal(file.decoded, 4 * file.width * file.height)
}
for (const clip of clips) {
  const sheet = sheets.find((e) => e.id === clip.asset)
  assert.ok(sheet && clip.fps > 0 && clip.fps <= 15 && clip.next && clip.cue && clip.frames.length >= 4)
  assert.ok(clip.frames.every((i) => Number.isInteger(i) && i >= 0 && i < sheet.frames))
}
const browser = await chromium.launch()
const report = {
  time: new Date(),
  browser: browser.version(),
  assetsHash: hash(read('asset-manifest.json')),
  animationHash: hash(read('animation-manifest.json')),
  inspector: { viewport: [1216, 838], dpr: 1 },
  sheets: [],
  stills: [],
  assets: assets.length,
  clips: clips.length,
}
inspector(output)
try {
  const p = await browser.newPage({ viewport: { width: 1216, height: 838 } })
  p.setDefaultTimeout(6000)
  await p.goto(pathToFileURL(path.resolve(output, 'inspector.html')).href)
  await p.click('#play')
  for (const a of assets.filter((item) => item.kind !== 'sheet')) {
    const info = await p.evaluate(
      async (uri) => {
        const image = new Image()
        image.src = uri
        await image.decode()
        const canvas = document.createElement('canvas')
        const w = (canvas.width = image.naturalWidth),
          h = (canvas.height = image.naturalHeight)
        const c = canvas.getContext('2d')
        c.drawImage(image, 0, 0)
        const pixels = c.getImageData(0, 0, w, h).data
        let filled = 0,
          edges = 0
        for (let n = 0; n < w * h; n++) {
          if (pixels[4 * n + 3] < 24) continue
          filled++
          if (n % w === 0 || n % w === w - 1 || n < w || n >= (h - 1) * w) edges++
        }
        return { w, h, filled, edges }
      },
      'data:image/webp;base64,' + fs.readFileSync(base + a.uri).toString('base64'),
    )
    assert.equal(info.w, a.width)
    assert.equal(info.h, a.height)
    assert.ok(info.filled > 1000)
    if (a.kind === 'portrait') assert.equal(info.edges, 0)
    report.stills.push({ id: a.id, ...info })
  }
  for (const [i, sheet] of sheets.entries()) {
    await p.selectOption('#group', String(i))
    await p.waitForFunction(
      (uri) => document.getElementById('info').innerText.startsWith(uri),
      sheet.uri,
    )
    await p.click('#next')
    await p.click('#prev')
    if (sheet.scope === 'friendly') await p.selectOption('#pose', 'active')
    const r = await p.evaluate(async (asset) => {
      const img = new Image()
      img.src = data.find((r) => r.id === asset.id).data
      await img.decode()
      const W = img.naturalWidth,
        H = img.naturalHeight,
        span = W / asset.columns
      const sheet = document.createElement('canvas')
      sheet.width = W + 108
      sheet.height = H + 46
      const ctx = sheet.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(img, 108, 46)
      const frames = []
      for (let i = 0; i < asset.frames; i++) {
        const pixels = ctx.getImageData(
          108 + (i % asset.columns) * span,
          46 + Math.floor(i / asset.columns) * span,
          span,
          span,
        ).data
        let n = 0,
          min = span,
          signature = 0
        for (let k = 0; k < pixels.length; k += 4) {
          const a = pixels[k + 3]
          if (a < 24) continue
          const x = (k / 4) % span,
            y = Math.floor(k / 4 / span)
          n++
          min = Math.min(min, x, y, span - 1 - x, span - 1 - y)
          signature = Math.imul(signature + 17, 31) ^ (k + a)
        }
        frames.push({ i, n, min, signature })
      }
      ctx.globalCompositeOperation = 'destination-over'
      ctx.fillStyle = '#243d33'
      ctx.fillRect(0, 0, sheet.width, sheet.height)
      ctx.globalCompositeOperation = 'source-over'
      ctx.fillStyle = '#fff0bd'
      ctx.font = 'bold 16px sans-serif'
      ctx.fillText(asset.id, 9, 28)
      for (let col = 0; col < asset.columns; col++) {
        const label =
          asset.scope === 'friendly'
            ? col < 5
              ? 'Nghỉ ' + (col + 1)
              : 'Dùng ' + (col - 4)
            : 'Khung ' + (col + 1)
        ctx.fillText(label, 115 + col * span, 28)
      }
      for (let row = 0; row < asset.rows; row++) {
        ctx.fillStyle = row % 2 ? '#85b49a30' : '#a09e641a'
        ctx.fillRect(0, 46 + row * span, sheet.width, span)
        ctx.fillStyle = '#fff0bd'
        ctx.fillText(
          asset.scope === 'opponent'
            ? ['Đông', 'Đông Nam', 'Nam', 'Tây Nam', 'Tây', 'Tây Bắc', 'Bắc', 'Đông Bắc'][row]
            : asset.scope === 'base'
              ? ['Nguyên', 'Hư hại', 'Nguy cấp'][row]
              : 'Cấp ' + (row + 1),
          10,
          51 + (row + 0.5) * span,
        )
      }
      return { W, H, frames, bytes: sheet.toDataURL().split(',')[1] }
    }, sheet)
    const { bytes, ...info } = r
    const filename = sheet.id + '.png'
    fs.writeFileSync(output + '/' + filename, Buffer.from(bytes, 'base64'))
    assert.equal(info.W, sheet.width)
    assert.equal(info.H, sheet.height)
    const invalid = info.frames.filter(
      (f) => f.n < 300 || f.n > sheet.bounds[2] ** 2 * 0.93 || f.min < 1,
    )
    const variants = clips
      .filter((c) => c.asset === sheet.id)
      .map((c) => ({
        id: c.id,
        frames: c.frames.length,
        unique: new Set(c.frames.map((i) => info.frames[i].signature)).size,
      }))
    const skipped = variants.filter((v) => v.unique < Math.ceil(v.frames * 0.75))
    report.sheets.push({ id: sheet.id, filename, ...info, variants, invalid, skipped })
    console.log(
      sheet.id,
      sheet.frames,
      'frames',
      'clipped',
      invalid.length,
      'dummy clips',
      skipped.length,
    )
  }
  await p.selectOption('#group', '0')
  await p.waitForFunction(() =>
    document.getElementById('info').innerText.startsWith('/assets/units/infantry/militia/'),
  )
  await p.click('#next')
  await p.screenshot({ path: output + '/inspect.png' })
  await p.click('#play')
  assert.equal(await p.locator('#play').innerText(), 'Tạm dừng')
  for (const r of report.sheets) {
    assert.deepEqual(r.invalid, [], r.id + ' clipped')
    assert.deepEqual(r.skipped, [], r.id + ' repeated dummy cycle')
  }
  report.status = 'PASS'
  console.log(
    'PASS',
    assets.length,
    'public entries,',
    clips.length,
    'clips,',
    sheets.reduce((acc, e) => acc + e.frames, 0),
    'frames',
  )
} finally {
  fs.writeFileSync(output + '/art-audit.json', JSON.stringify(report, null, 2))
  await browser.close()
}
