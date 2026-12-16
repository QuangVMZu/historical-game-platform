// Offline extension of the original miniatures. Run the V2.0 builder only
// to recreate the legacy version. This script never changes a legacy file.
import { chromium } from 'playwright'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { paintMiniature } from './miniatures.mjs'
const root = 'apps/web/public',
  base = root + '/assets/manifests/'
const files = JSON.parse(fs.readFileSync(base + 'asset-manifest.json', 'utf8'))
const legacyClips = JSON.parse(fs.readFileSync(base + 'animation-manifest.json', 'utf8'))
const entries = files.filter((a) => a.kind !== 'sheet' || a.id === 'BASE')
const clips = legacyClips.filter((c) => c.asset === 'BASE')
fs.mkdirSync(root + '/assets/combat', { recursive: true })
// Local brush-space locations measured at the illustrated body and the
// actor's signal. These are art offsets and never alter game geometry.
const anchors = {
  MILITIA: [9, -13, 23, -13],
  REGULAR: [1, 2, 17, -3],
  GUERRILLA: [1, -7, 19, -6],
  ARMOR: [0, -8, 12, -8],
  MORTAR: [-5, -4, -5, -7],
  AIR_GUARD: [-1, -15, 4, -27],
  BREAKER: [0, -5, 9, -12],
  LOGISTICS: [0, -8, 3, 0],
  MEDICAL: [0, -8, 12, -7],
  ENGINEERS: [-8, -12, 8, -12],
  FOOT: [6, 1, 15, 1],
  SCOUT: [0, -9, 9, -2],
  WHEEL: [0, -11, 4, -16],
  TRACK: [0, -13, 5, -16],
  AIR: [0, 0, 0, 0],
}
function paintCell(ctx, id, level, direction, params, pose, beat, n) {
  const { mobile } = params
  const turn = pose === 'TURN'
  const shift = { ANTICIPATE: 4, HIT: 3, RECOVER: 2, EXIT: 2, DISABLED: 5, IMPAIRED: 1 }
  const offset = shift[pose] ?? 0
  const cycle = mobile ? 8 : 6
  const f =
    pose === 'LAUNCH'
      ? [3, 4, 5][beat]
      : pose === 'IDLE'
        ? beat
        : turn
          ? beat * 2
          : (beat + offset) % cycle
  ctx.save()
  ctx.translate(224, 224)
  ctx.scale(4, 4)
  window.paintMiniature(ctx, id, level, f, pose === 'IDLE' ? n : cycle, direction, {
    pose,
    beat,
    mobile,
  })
  // Broken gold edging, raised chevron, grey resting marker, and staggered
  // material accents are posed details in addition to independent limb motion.
  const accent = (x, y, r, col) => {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = col
    ctx.fill()
  }
  const [x, y] = params.anchors
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  if (pose === 'DISABLED') {
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle = '#34343791'
    ctx.fillRect(-56, -56, 112, 112)
    ctx.globalCompositeOperation = 'source-over'
    const h = 22 + beat
    accent(0, h, 10, '#142229')
    ctx.fillStyle = '#ede1ba'
    for (const a of [-5, 1]) ctx.fillRect(a, h - 5, 4, 10)
  }
  if (pose === 'RECOVER') {
    const h = 3 - beat * 8
    accent(-7, h, 9, '#115147')
    ctx.fillStyle = '#bcffcc'
    ctx.fillRect(-9, h - 6, 4, 12)
    ctx.fillRect(-13, h - 2, 12, 4)
  }
  if (pose === 'HIT') {
    const col = mobile ? '#ffe290' : '#ffc1ba'
    for (let j = 0; j < 3; j++) {
      const a = j * 1.25 - 2.8
      ctx.beginPath()
      const r = 11 + beat * 7
      ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r)
      ctx.lineTo(x + Math.cos(a) * (r + 9 - 2 * beat), y + Math.sin(a) * (r + 9 - 2 * beat))
      ctx.lineWidth = 4
      ctx.strokeStyle = '#673029'
      ctx.stroke()
      ctx.lineWidth = 2
      ctx.strokeStyle = col
      ctx.stroke()
    }
  }
  if ((pose === 'IMPAIRED' || pose === 'EXIT') && ['AIR', 'WHEEL', 'TRACK'].includes(id)) {
    for (let j = 0; j < 3; j++) {
      const h = (beat * 4 + j * 7) % 22
      accent(-11 - h * 0.43, -7 - h, 4 + h * 0.21, j === 0 ? '#433329bb' : '#786254be')
    }
  }
  if (pose === 'EXIT') {
    for (let j = 0; j < 5; j++)
      accent(-18 + j * 9, 16 + (j % 2) * 4 - beat * 4, 4 + beat * 2, '#fff0cab6')
  }
  ctx.restore()
}
function render(params) {
  const { id, rows, cols, tile, states, mobile, anchors } = params
  function canvas(w, h) {
    const dom = document.createElement('canvas')
    dom.width = w
    dom.height = h
    return dom
  }
  const sheet = canvas(cols * tile, rows * tile),
    c = sheet.getContext('2d', { willReadFrequently: true })
  c.imageSmoothingQuality = 'high'
  const large = canvas(448, 448),
    ctx = large.getContext('2d')
  const poses = []
  for (let row = 0; row < rows; row++) {
    let x = 0
    const level = mobile ? 1 : row + 1
    const direction = mobile ? row : 0
    for (const [action, n] of states) {
      for (let i = 0; i < n; i++) {
        ctx.clearRect(0, 0, 448, 448)
        window.paintCell(ctx, id, level, direction, params, action, i, n)
        c.drawImage(large, x * tile, row * tile, tile, tile)
        const pix = c.getImageData(x * tile, row * tile, tile, tile).data
        let l = tile,
          r = 0,
          t = tile,
          b = 0
        const [u, v, p, q] = anchors
        const A = tile / 112
        const signal =
          id === 'AIR'
            ? [14 * Math.cos((Math.PI * direction) / 4), 14 * Math.sin((Math.PI * direction) / 4)]
            : [p, q]
        const near = (dx, dy) => {
          let best = Infinity,
            at
          for (let j = 0; j < pix.length; j += 4)
            if (pix[j + 3] >= 220) {
              const x = (j / 4) % tile,
                y = Math.floor(j / 4 / tile)
              l = Math.min(l, x)
              r = Math.max(r, x)
              t = Math.min(t, y)
              b = Math.max(b, y)
              const d = (x + 0.5 - A * (56 + dx)) ** 2 + (y + 0.5 - A * (56 + dy)) ** 2
              if (d < best) {
                best = d
                at = [x, y]
              }
            }
          if (!at || best > 100) throw Error([id, level, direction, action, i, best])
          return at
        }
        const body = near(u, v),
          attach = near(...signal)
        poses.push({
          action,
          level,
          direction,
          heading: direction * 45,
          body,
          attach,
          bounds: [l, t, r - l + 1, b - t + 1],
          feet: [tile / 2, b],
          elevation: id === 'AIR' ? 70 : 0,
          contact: action === 'HIT' && i === 0,
          release: action === 'LAUNCH' && i === 0,
        })
        x++
      }
    }
  }
  return { poses, data: sheet.toDataURL('image/webp', 0.92).split(',')[1] }
}
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.addScriptTag({ content: [paintMiniature, paintCell].map((f) => f.toString()).join('\n') })
  for (const [id, anchor] of Object.entries(anchors)) {
    const spec = files.find((a) => a.id === id)
    const mobile = spec.scope === 'opponent'
    const states = Object.entries({
      ...(mobile ? { MOVE: 8, ...(id === 'AIR' ? { TURN: 4 } : {}) } : { IDLE: 5 }),
      ANTICIPATE: 2,
      LAUNCH: 3,
      HIT: 3,
      ...(mobile ? { IMPAIRED: 4, EXIT: 2 } : { DISABLED: 2, RECOVER: 3 }),
    })
    const cols = states.reduce((a, s) => a + s[1], 0),
      rows = mobile ? 8 : 3
    const tile = id === 'AIR' ? 78 : mobile ? 90 : 112
    const { poses, data } = await page.evaluate(render, {
      id,
      rows,
      cols,
      tile,
      states,
      mobile,
      anchors: anchor,
    })
    const uri = '/assets/combat/' + id + '.webp',
      bytes = Buffer.from(data, 'base64')
    fs.writeFileSync(root + uri, bytes)
    const size =
      id === 'AIR'
        ? 129
        : ['WHEEL', 'TRACK'].includes(id)
          ? 114
          : ['FOOT', 'SCOUT'].includes(id)
            ? 89
            : 132
    entries.push({
      ...spec,
      version: 'mini-2.3',
      uri,
      size,
      width: cols * tile,
      height: rows * tile,
      bounds: [0, 0, tile, tile],
      columns: cols,
      rows,
      poses,
      frames: cols * rows,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      decoded: 4 * tile * tile * cols * rows,
      provenance: 'OWN-COMBAT',
    })
    for (let row = 0; row < rows; row++) {
      let start = row * cols
      const byState = {}
      const clip = (state, frames, fps, loop) =>
        clips.push({
          id: id + '-' + state + '-' + row,
          asset: id,
          state,
          frames,
          level: mobile ? 1 : row + 1,
          direction: mobile ? row : 0,
          fps,
          loop,
          cue: state,
          next: loop ? state : mobile ? 'MOVE' : 'IDLE',
        })
      for (const [state, n] of states) {
        const frames = Array.from({ length: n }, () => start++)
        byState[state] = frames
        const fps = {
          MOVE: id === 'SCOUT' ? 15 : 11,
          TURN: 12,
          IDLE: 7,
          ANTICIPATE: 20,
          LAUNCH: 14,
          HIT: 17,
          IMPAIRED: 8,
          EXIT: 6,
          DISABLED: 2,
          RECOVER: 7,
        }[state]
        clip(state, frames, fps, ['MOVE', 'TURN', 'IDLE', 'IMPAIRED', 'DISABLED'].includes(state))
      }
      if (mobile) {
        if (!byState.TURN) clip('TURN', byState.MOVE, 11, true)
      } else {
        for (const key of ['ACTIVE', 'DEPLOY', 'UPGRADE'])
          clip(key, [...byState.ANTICIPATE, ...byState.LAUNCH], 10, false)
        clip('SELECTED', byState.IDLE, 8, true)
        clip('IMPAIRED', byState.IDLE, 4, true)
      }
    }
    console.log(id, cols * rows, 'frames', bytes.length, 'bytes')
  }
  for (const [name, data] of Object.entries({ asset: entries, animation: clips }))
    fs.writeFileSync(base + 'combat-' + name + '-manifest.json', JSON.stringify(data) + '\n')
  console.log(entries.length, 'assets', clips.length, 'clips')
} finally {
  await browser.close()
}
