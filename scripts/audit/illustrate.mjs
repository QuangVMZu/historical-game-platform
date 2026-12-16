import fs from 'node:fs'
// Original vector miniatures. All cells have the same origin and lighting.
const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join('')
const file = (name, w, h, body) =>
  fs.writeFileSync(
    'apps/web/public/sprites/' + name + '.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      w * 2 +
      '" height="' +
      h * 2 +
      '" viewBox="0 0 ' +
      w +
      ' ' +
      h +
      '"><defs><linearGradient id="leaf" x2=".4" y2="1"><stop stop-color="#bcc27b"/><stop offset=".49" stop-color="#737d49"/><stop offset=".51" stop-color="#596135"/><stop offset="1" stop-color="#323f2b"/></linearGradient><linearGradient id="clay" x2=".2" y2="1"><stop stop-color="#ffca7e"/><stop offset=".38" stop-color="#b84a2b"/><stop offset="1" stop-color="#6b3526"/></linearGradient></defs><g stroke="#302717" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">' +
      body +
      '</g></svg>',
  )
const group = (x, y, a, body) =>
  '<g transform="translate(' + x + ' ' + y + ') rotate(' + a + ')">' + body + '</g>'
const oval = (x, y, w, h, c) =>
  '<ellipse cx="' + x + '" cy="' + y + '" rx="' + w + '" ry="' + h + '" fill="' + c + '"/>'
const box = (x, y, w, h, c, r = 1) =>
  '<rect x="' +
  x +
  '" y="' +
  y +
  '" width="' +
  w +
  '" height="' +
  h +
  '" rx="' +
  r +
  '" fill="' +
  c +
  '"/>'
const path = (d, fill, stroke = '#302717', w = 1.5) =>
  '<path d="' + d + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + w + '"/>'
const line = (d, c, w) => path(d, 'none', c, w)
const leaf = 'url(#leaf)',
  clay = 'url(#clay)',
  light = '#fcd88b'
const gold = (d) => line(d, light, 1.7)
const colors = ['#626e39', '#415536', '#4a7160', '#e4d8ae']
file(
  'doi',
  384,
  192,
  repeat(4, (k) =>
    repeat(8, (i) => {
      const stride = Math.round(6 * Math.sin((i * Math.PI) / 4)),
        coat = colors[k]
      return group(
        24 + i * 48,
        23 + k * 48,
        0,
        oval(2, 4, 16, 10, '#23180766') +
          repeat(2, (j) => {
            const side = j ? 1 : -1,
              v = stride * side
            return (
              oval(side * 5, 6 + v, 4, 6, '#2d261a') +
              box(side * 10 - 4, -5 - v, 8, 16, coat, 4) +
              oval(side * 10, 9 - v, 3.2, 3.5, '#d99d60')
            )
          }) +
          oval(0, 0, 10, 11, coat) +
          line('M-6 -2L5 6', '#d2ac67', 3) +
          oval(0, -3, 9, 9, '#d19a63') +
          oval(0, -7, 13, 10, k === 3 ? '#e3d4ad' : leaf) +
          oval(-1, -9, 10, 7, k === 3 ? '#fff0d2' : leaf) +
          gold('M-8 -12Q-3 -17 3 -14') +
          [
            box(-9, 7, 18, 11, '#c58139') + gold('M-6 10L5 16M6 10L-5 16'),
            oval(11, 7 - stride, 4, 5, light) + line('M10 8v-1', '#fffcce', 3),
            group(-11, 6 + stride, 20, box(-1, -9, 3, 16, '#9b6840') + box(-6, 5, 13, 5, '#bdc6b6')),
            line('M-4 -9H4M0 -13V-5', '#268479', 3),
          ][k],
      )
    }),
  ),
)
const crate =
  box(-12, -10, 24, 20, '#c18c48') + line('M-9 -8L9 8M-9 8L9 -8', '#57351b', 3) + gold('M-10 8V-8H10')
const sand = repeat(3, (j) =>
  repeat(2, (i) =>
    group(
      i * 26 - 13 + (j % 2) * 4,
      j * 10 - 10,
      0,
      box(-13, -6, 26, 12, '#bd9b64', 5) + gold('M-9 -3H6'),
    ),
  ),
)
const tent =
  path('M-33 16V-3L-18 -22H17L34 -1V18L20 23H-19Z', leaf) +
  path('M-33 -2L-21 -21L-9 -2V18H-32Z', '#9c9153') +
  path('M-29 18L-21 -10L-14 18Z', '#292b21') +
  gold('M-32 -3L-21 -22H16M-8 -2H33')
const roof =
  box(-24, -9, 48, 37, '#d7a46a') +
  box(-10, 3, 20, 25, '#482915') +
  path('M-34 7L-18 -19H17L34 7Z', clay) +
  repeat(9, (i) => line('M' + (-16 + i * 4) + ' -16L' + (-26 + i * 6.5) + ' 5', '#772d21', 1.2)) +
  gold('M-30 7H30M-21 -20H21')
const tree = repeat(9, (i) =>
  group(
    0,
    0,
    40 * i,
    path('M0 0Q-13 -10 1 -35Q13 -20 0 0', leaf, '#26341b') + line('M0 -5V-29', '#a4a83c', 1),
  ),
)
const antenna =
  box(-24, 10, 48, 16, leaf) +
  path('M-9 12L2 -8L11 11Z', '#6f7958') +
  group(
    0,
    -10,
    -26,
    path('M-24 -8Q-13 23 9 10L24 -8Z', leaf) +
      oval(0, -8, 24, 8, '#abc1a8') +
      line('M0 -8V-22', '#362f18', 3) +
      oval(0, -22, 3, 3, light),
  )
const repair =
  box(-24, -13, 48, 30, '#406457') +
  box(-24, -17, 48, 10, '#90a575') +
  box(-5, -7, 10, 8, light) +
  line('M-16 -17V-25H16V-17', '#2c2017', 4) +
  line('M-15 6H15M0 -1V13', '#deeed6', 5)
const art = [
  group(-14, 6, 5, crate) + group(13, 9, -6, crate) + group(0, -12, 0, crate),
  sand,
  repair,
  tent + box(-3, -4, 20, 20, '#e8e2c6') + line('M1 6H13M7 0V12', '#28786b', 4),
  roof,
  antenna,
  tree,
  tent + line('M19 -16V-33', '#3e3925', 3) + path('M19 -33L35 -30L19 -21Z', '#b83322'),
]
file(
  'canh',
  320,
  160,
  art
    .map((s, i) =>
      group(40 + (i % 4) * 80, 40 + Math.floor(i / 4) * 80, 0, oval(3, 15, 32, 12, '#201b0f66') + s),
    )
    .join(''),
)
// Fictional tracked rescue carrier. It has no offensive function.
file(
  'xich',
  128,
  80,
  group(
    64,
    40,
    0,
    box(-55, -29, 110, 58, '#172114', 9) +
      repeat(2, (j) =>
        group(
          0,
          j ? 27 : -27,
          0,
          box(-54, -9, 108, 18, '#39362b', 7) +
            repeat(15, (i) => box(-50 + i * 6.8, -8, 5, 16, '#766a50')),
        ),
      ) +
      path('M-49 -24H37L56 -14V14L37 24H-49L-54 17V-17Z', leaf) +
      gold('M-47 20V-22H37L55 -13') +
      box(-38, -19, 20, 38, '#2b3421') +
      repeat(6, (i) => line('M-36 ' + (-16 + 6 * i) + 'h16', '#927d55', 3)) +
      box(-13, -19, 42, 38, leaf, 8) +
      oval(6, 0, 16, 16, leaf) +
      oval(6, 0, 11, 11, '#596237') +
      gold('M-5 -8Q0 -15 11 -11') +
      line('M0 0H12M6 -6V6', '#f7eecb', 4) +
      box(35, -12, 7, 24, '#1d302c') +
      repeat(2, (j) => oval(47, j ? 12 : -12, 4, 4, light)),
  ),
)
file(
  'co',
  320,
  40,
  repeat(8, (i) => {
    const d = Math.round(3 * Math.sin((i * Math.PI) / 4))
    return group(
      40 * i + 3,
      2,
      0,
      line('M0 0V35', '#3a2518', 3) +
        gold('M-1 0V33') +
        path(
          'M0 1C13 ' +
            (1 + d) +
            ' 16 ' +
            (10 - d) +
            ' 32 5L31 21C17 ' +
            (24 - d) +
            ' 11 ' +
            (15 + d) +
            ' 0 17Z',
          '#b63322',
        ) +
        path('M12 6l1 4h5l-4 2 2 4-4-3-4 3 2-4-4-2h5Z', '#ffdf76', 'none'),
    )
  }),
)

import { chromium } from 'playwright'
const browser = await chromium.launch()
try {
  const p = await browser.newPage()
  for (const f of ['doi', 'canh', 'co', 'xich', 'tram', 'xe']) {
    const file = 'apps/web/public/sprites/' + f
    const bitmap = await p.evaluate(
      async (src) => {
        const image = new Image()
        image.src = 'data:image/svg+xml;base64,' + src
        await image.decode()
        const c = document.createElement('canvas')
        c.width = image.naturalWidth
        c.height = image.naturalHeight
        c.getContext('2d').drawImage(image, 0, 0)
        return c.toDataURL().split(',')[1]
      },
      fs.readFileSync(file + '.svg').toString('base64'),
    )
    fs.writeFileSync(file + '.png', Buffer.from(bitmap, 'base64'))
    console.log(file, fs.statSync(file + '.png').size)
  }
} finally {
  await browser.close()
}
