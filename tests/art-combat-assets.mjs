import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const root = 'apps/web/public',
  base = root + '/assets/manifests/'
const read = (name) => fs.readFileSync(base + name, 'utf8')
const out = process.env.QA_DIR
assert.ok(out)
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const sheets = JSON.parse(read('combat-asset-manifest.json')),
  clips = JSON.parse(read('combat-animation-manifest.json')),
  terms = read('ASSET_LICENSE_MANIFEST.md')
const historical = JSON.parse(read('asset-manifest.json'))
assert.equal(new Set(sheets.map((s) => s.id)).size, 35)
assert.equal(new Set(clips.map((s) => s.id)).size, clips.length)
const browser = await chromium.launch()
const result = {
  at: new Date(),
  engine: 'Chromium',
  version: browser.version(),
  fixture: 'Bảng các tư thế lấy trực tiếp từ tệp đã giao',
  case: 'C04-T05/T06',
  build: hash(read('combat-asset-manifest.json')),
  clipsHash: hash(read('combat-animation-manifest.json')),
  sheets: [],
  invalid: [],
  art: 'mini-2.3',
}
fs.mkdirSync(out + '/screenshots', { recursive: true })
try {
  const p = await browser.newPage()
  for (const sheet of sheets) {
    const bytes = fs.readFileSync(root + sheet.uri)
    assert.equal(hash(bytes), sheet.sha256, sheet.id)
    assert.ok(terms.includes('|' + sheet.provenance + '|'))
    assert.equal(bytes.length, sheet.bytes)
    let cursor = root
    for (const part of sheet.uri.slice(1).split('/')) {
      assert.ok(fs.readdirSync(cursor).includes(part))
      cursor += '/' + part
    }
    if (!sheet.poses) {
      assert.deepEqual(
        sheet,
        historical.find((s) => s.id === sheet.id),
      )
      continue
    }
    assert.deepEqual(sheet.anchor, [0.5, 0.5])
    assert.ok(sheet.width <= 2048 && sheet.height <= 2048)
    assert.equal(sheet.poses.length, sheet.columns * sheet.rows)
    const { data, ...record } = await p.evaluate(
      async ({ img, s }) => {
        const im = new Image()
        im.src = 'data:image/webp;base64,' + img
        await im.decode()
        const c = document.createElement('canvas')
        const width = im.naturalWidth,
          height = im.naturalHeight
        const k = width / s.columns
        c.width = width + 95
        c.height = height + 44
        const ctx = c.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(im, 95, 44)
        const frames = s.poses.map((pose, i) => {
          const pixels = ctx.getImageData(
            95 + (i % s.columns) * k,
            44 + Math.floor(i / s.columns) * k,
            k,
            k,
          ).data
          let signature = 0,
            n = 0,
            border = k
          for (let j = 0; j < pixels.length; j += 4) {
            const a = pixels[j + 3]
            if (a < 16) continue
            const x = (j / 4) % k,
              y = Math.floor(j / 4 / k)
            border = Math.min(x, y, k - 1 - x, k - 1 - y, border)
            n++
            signature = Math.imul(signature + 1, 31) ^ (j + a)
          }
          const alpha = ([x, y]) => pixels[4 * (y * k + x) + 3]
          return { i, n, border, body: alpha(pose.body), signal: alpha(pose.attach), signature }
        })
        ctx.globalCompositeOperation = 'destination-over'
        ctx.fillStyle = '#1e382f'
        ctx.fillRect(0, 0, c.width, c.height)
        ctx.globalCompositeOperation = 'source-over'
        const labels = {
          MOVE: 'Đi',
          TURN: 'Nghiêng',
          IDLE: 'Nghỉ',
          ANTICIPATE: 'Lấy đà',
          LAUNCH: 'Phát',
          HIT: 'Chạm',
          IMPAIRED: 'Yếu',
          EXIT: 'Rời',
          DISABLED: 'Ngưng',
          RECOVER: 'Hồi',
        }
        ctx.font = 'bold 15px sans-serif'
        for (let i = 0, j = 0, prev = ''; i < s.columns; i++) {
          const name = s.poses[i].action
          if (name !== prev) {
            j++
            prev = name
          }
          const x = i * k + 95
          if (j % 2 === 0) {
            ctx.fillStyle = '#ffce6321'
            ctx.fillRect(x, 0, k, c.height)
          }
          ctx.fillStyle = '#ffdfac'
          ctx.fillText(labels[name], x + 5, 29)
        }
        ctx.fillStyle = '#f6f4e5'
        ctx.font = 'bold 12px sans-serif'
        ctx.fillText(s.id, 8, 29)
        for (let i = 0; i < s.rows; i++)
          ctx.fillText(s.rows === 3 ? 'Cấp ' + (i + 1) : i * 45 + '°', 12, 44 + (i + 0.5) * k)
        return { width, height, frames, data: c.toDataURL().split(',')[1] }
      },
      { s: sheet, img: bytes.toString('base64') },
    )
    const png = Buffer.from(data, 'base64'),
      file = 'screenshots/' + sheet.id + '.png'
    fs.writeFileSync(out + '/' + file, png)
    assert.equal(record.width, sheet.width)
    assert.equal(record.height, sheet.height)
    for (const f of record.frames) {
      const p = sheet.poses[f.i]
      if (
        f.n < 220 ||
        f.n > 0.92 * sheet.bounds[2] ** 2 ||
        f.border < 1 ||
        f.body < 165 ||
        f.signal < 165 ||
        p.heading !== 45 * p.direction ||
        p.feet[0] !== (sheet.width / sheet.columns) * 0.5
      )
        result.invalid.push({ id: sheet.id, ...p, ...f })
    }
    for (const clip of clips.filter((c) => c.asset === sheet.id)) {
      const signatures = new Set(clip.frames.map((i) => record.frames[i].signature))
      if (signatures.size !== clip.frames.length)
        result.invalid.push({ clip: clip.id, unique: signatures.size, count: clip.frames.length })
    }
    for (let x = 0; x < sheet.columns && sheet.rows === 3; x++) {
      for (const key of ['body', 'attach']) {
        const anchor = sheet.poses[x][key]
        for (let i = x + sheet.columns; i < sheet.poses.length; i += sheet.columns) {
          assert.deepEqual(anchor, sheet.poses[i][key], sheet.id + ' ' + key + ' ' + x)
        }
      }
    }
    console.log(sheet.id, record.frames.length, 'frames. Invalid so far', result.invalid.length)
    result.sheets.push({
      id: sheet.id,
      bytes: sheet.bytes,
      decoded: sheet.decoded,
      file,
      sha256: hash(png),
      ...record,
    })
  }
  assert.equal(result.sheets.length, 15)
  assert.deepEqual(result.invalid, [])
  console.log(
    'PASS',
    clips.length,
    'clips',
    result.sheets.reduce((n, s) => n + s.frames.length, 0),
    'new poses',
  )
  result.status = 'PASS'
} finally {
  fs.writeFileSync(out + '/asset-results.json', JSON.stringify(result, null, 2))
  await browser.close()
}
