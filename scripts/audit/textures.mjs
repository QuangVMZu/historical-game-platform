// Offline texture encoding for the distribution. Source paintings remain byte-identical.
import { chromium } from 'playwright'
import fs from 'node:fs'
const dir = 'apps/web/public/'
const browser = await chromium.launch()
try {
  const p = await browser.newPage()
  for (const name of ['rung', 'pho', 'dong', 'truong-son']) {
    const src = fs.readFileSync(dir + name + '.png').toString('base64')
    for (const [tier, width, quality] of [
      ['low', 720, 0.78],
      ['medium', 960, 0.88],
      ['high', 1440, 0.93],
    ]) {
      const bytes = await p.evaluate(
        async ({ src, width, quality }) => {
          const im = new Image()
          im.src = 'data:image/png;base64,' + src
          await im.decode()
          const c = document.createElement('canvas')
          c.width = width
          c.height = Math.round((width * im.height) / im.width)
          const ctx = c.getContext('2d')
          ctx.imageSmoothingQuality = 'high'
          ctx.drawImage(im, 0, 0, width, c.height)
          return c.toDataURL('image/webp', quality).split(',')[1]
        },
        { src, width, quality },
      )
      const file = dir + name + '-' + tier + '.webp'
      fs.writeFileSync(file, Buffer.from(bytes, 'base64'))
      console.log(file, fs.statSync(file).size)
    }
  }
} finally {
  await browser.close()
}
