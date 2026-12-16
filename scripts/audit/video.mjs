import { chromium } from 'playwright'

import fs from 'node:fs'
import assert from 'node:assert/strict'
const dir = process.argv[2]
const { rel, timeline } = JSON.parse(fs.readFileSync(dir + '/timeline.json'))
const browser = await chromium.launch()
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 950 } })
  await p.setContent(
    '<video preload="auto" src="data:video/webm;base64,' +
      fs.readFileSync(dir + '/' + rel).toString('base64') +
      '"></video>',
  )
  const duration = await p.locator('video').evaluate(async (v) => {
    v.pause()
    if (v.readyState < 1) await new Promise((r) => (v.onloadedmetadata = r))
    return v.duration
  })
  const frames = []
  for (const mark of timeline.filter((r) =>
    ['cards', 'full', 'drive', 'supply', 'still', 'resume', 'arrived'].includes(r.scene),
  )) {
    const sec = Math.min(mark.ms / 1000 + 0.1, duration - 0.05)
    const [time, width, height, data] = await p.locator('video').evaluate(async (v, t) => {
      await new Promise((r) => {
        v.onseeked = r
        v.currentTime = t
      })
      const c = document.createElement('canvas')
      c.width = v.videoWidth
      c.height = v.videoHeight
      c.getContext('2d').drawImage(v, 0, 0)
      return [v.currentTime, c.width, c.height, c.toDataURL()]
    }, sec)
    assert.ok(width && height)
    fs.mkdirSync('.local/frames', { recursive: true })
    fs.writeFileSync('.local/frames/' + mark.scene + '.png', Buffer.from(data.split(',')[1], 'base64'))
    frames.push({ time, width, height, scene: mark.scene })
  }
  console.log('decoded', frames.length, 'samples of', rel, duration)
  fs.writeFileSync(dir + '/video-review.json', JSON.stringify({ frames, rel, duration }, null, 2))
} finally {
  await browser.close()
}
