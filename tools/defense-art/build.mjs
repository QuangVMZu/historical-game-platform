// Offline asset build. pnpm install and the existing Playwright Chromium suffice.
import { chromium } from 'playwright'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { paintMiniature } from './miniatures.mjs'
const asset = 'apps/web/public/assets'
const roles = {
  MILITIA: 'infantry/militia',
  REGULAR: 'infantry/regulars',
  GUERRILLA: 'infantry/guerrilla',
  ARMOR: 'tanks',
  MORTAR: 'mortar',
  AIR_GUARD: 'protection/air-guard',
  BREAKER: 'protection/anti-armor',
  LOGISTICS: 'logistics',
  MEDICAL: 'medical',
  ENGINEERS: 'engineers',
}
const mobile = ['FOOT', 'SCOUT', 'WHEEL', 'TRACK', 'AIR']
const folders = [
  ...Object.values(roles).map((r) => 'units/' + r),
  'units/opponents',
  'units/missile',
  'units/artillery',
  'vehicles',
  'buildings',
  'terrain/forest',
  'terrain/mountains',
  'terrain/rivers',
  'terrain/roads',
  'terrain/urban',
  'maps',
  'portraits',
  'spritesheets',
  'atlases',
  'animations',
  'particles',
  'effects',
  'cards',
  'icons',
  'textures',
  'audio/ambient',
  'audio/music',
  'audio/units',
  'audio/ui',
  'manifests',
]
for (const f of folders) fs.mkdirSync(asset + '/' + f, { recursive: true })
const entries = [],
  clips = []
function add(id, uri, width, height, size, columns, rows, scope, source, kind) {
  const data = fs.readFileSync('apps/web/public' + uri)
  const bounds = [0, 0, width / columns, height / rows]
  entries.push({
    id,
    kind,
    uri,
    version: 'mini-2.2',
    width,
    height,
    size,
    dpr: [1, 2],
    anchor: [0.5, 0.5],
    bounds,
    columns,
    rows,
    atlas: kind === 'sheet' ? id : null,
    frames: columns * rows,
    scope,
    preload: kind === 'portrait' ? 'roster' : kind === 'terrain' ? 'campaign' : 'map',
    bytes: data.length,
    decoded: width * height * 4,
    sha256: createHash('sha256').update(data).digest('hex'),
    provenance: source,
  })
}
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.addScriptTag({ content: paintMiniature.toString() })
  for (const id of [...Object.keys(roles), ...mobile, 'BASE']) {
    const family = id === 'BASE' ? 'base' : mobile.includes(id) ? 'opponent' : 'friendly'
    const rows = family === 'opponent' ? 8 : 3,
      cols = family === 'friendly' ? 11 : 8
    const tile = family === 'base' ? 160 : family === 'friendly' ? 120 : 96
    const size =
      family === 'base' ? 150 : family === 'friendly' ? 124 : ['FOOT', 'SCOUT'].includes(id) ? 73 : 99
    const use =
      family === 'friendly' ? 'units/' + roles[id] : family === 'base' ? 'buildings' : 'units/opponents'
    const file = '/assets/' + use + '/' + id + '.webp'
    const render = await page.evaluate(
      ({ id, cols, rows, tile, family }) => {
        function canvas(w, h) {
          const c = document.createElement('canvas')
          c.width = w
          c.height = h
          return c
        }
        const sheet = canvas(cols * tile, rows * tile),
          ctx = sheet.getContext('2d')
        const hi = canvas(416, 416),
          art = hi.getContext('2d')
        const portrait = canvas(192, 192),
          icon = portrait.getContext('2d')
        ctx.imageSmoothingQuality = 'high'
        icon.imageSmoothingQuality = 'high'
        for (let y = 0; y < rows; y++)
          for (let x = 0; x < cols; x++) {
            art.clearRect(0, 0, hi.width, hi.height)
            art.save()
            art.translate(208, 208)
            art.scale(4, 4)
            const mobile = family === 'opponent'
            const stage = mobile ? 1 : y + 1
            const cycle = cols === 8 ? 8 : x < 5 ? 5 : 6
            window.paintMiniature(art, id, stage, cycle === 6 ? x - 5 : x, cycle, mobile ? y : 0)
            art.restore()
            ctx.drawImage(hi, x * tile, y * tile, tile, tile)
            if (x === 1 && y === 0 && family === 'friendly') {
              icon.drawImage(hi, 0, 0, 192, 192)
            }
          }
        return {
          data: sheet.toDataURL('image/webp', 0.91).split(',')[1],
          portrait: portrait.toDataURL('image/webp', 0.96).split(',')[1],
        }
      },
      { id, cols, rows, tile, family },
    )
    fs.writeFileSync('apps/web/public' + file, Buffer.from(render.data, 'base64'))
    add(id, file, tile * cols, tile * rows, size, cols, rows, family, 'OWN-MINI', 'sheet')
    if (family === 'friendly') {
      const portrait = '/assets/portraits/' + id + '.webp'
      fs.writeFileSync('apps/web/public' + portrait, Buffer.from(render.portrait, 'base64'))
      add(id + '_PORTRAIT', portrait, 192, 192, 75, 1, 1, family, 'OWN-MINI', 'portrait')
    }
    for (let row = 0; row < rows; row++) {
      const clip = (state, offset, count, loop, fps, cue = state) =>
        clips.push({
          id: id + '-' + state + '-' + row,
          asset: id,
          state,
          level: family === 'opponent' ? 1 : row + 1,
          direction: family === 'opponent' ? row : 0,
          frames: Array.from({ length: count }, (_, j) => row * cols + offset + j),
          fps,
          loop,
          cue,
          next: loop ? state : 'IDLE',
        })
      if (family === 'friendly') {
        clip('IDLE', 0, 5, true, 8)
        clip(
          'ACTIVE',
          5,
          6,
          false,
          12,
          { LOGISTICS: 'SUPPLY', MEDICAL: 'HEAL', ENGINEERS: 'REPAIR' }[id] || 'HIT',
        )
        clip('DEPLOY', 5, 6, false, 14)
        clip('UPGRADE', 5, 6, false, 12)
        clip('SELECTED', 0, 5, true, 10)
        clip('IMPAIRED', 0, 5, true, 5)
        clip('RECOVER', 5, 6, false, 10)
      } else if (family === 'opponent') {
        clip(
          'MOVE',
          0,
          8,
          true,
          12,
          id === 'AIR' ? 'FLIGHT' : ['TRACK', 'WHEEL'].includes(id) ? 'DRIVE' : 'WALK',
        )
        clip('TURN', 0, 8, true, 12)
      } else clip(['HEALTHY', 'DAMAGED', 'CRITICAL'][row], 0, 8, true, 10)
    }
    console.log(id, cols * rows, Buffer.from(render.data, 'base64').length)
  }
  for (const [i, name] of ['rung', 'pho', 'dong'].entries()) {
    for (const tier of ['low', 'medium', 'high']) {
      const uri = '/' + name + '-' + tier + '.webp'
      const [width, height] = await page.evaluate(
        async (src) => {
          const image = new Image()
          image.src = 'data:image/webp;base64,' + src
          await image.decode()
          return [image.width, image.height]
        },
        fs.readFileSync('apps/web/public' + uri).toString('base64'),
      )
      add(
        'GROUND_' + i + '_' + tier,
        uri,
        width,
        height,
        1600,
        1,
        1,
        'campaign-' + i,
        'V1-PAINT',
        'terrain',
      )
    }
  }
  for (const [key, val] of Object.entries({ 'asset-manifest': entries, 'animation-manifest': clips }))
    fs.writeFileSync(asset + '/manifests/' + key + '.json', JSON.stringify(val, null, 2) + '\n')
  console.log(entries.length, 'entries', clips.length, 'clips')
} finally {
  await browser.close()
}
