import { chromium } from 'playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const dir = process.argv[2],
  rows = []
const browser = await chromium.launch()
try {
  const p = await browser.newPage()
  fs.mkdirSync('.local/review08', { recursive: true })
  for (let i = 0; i < 3; i++) {
    const file = 'chapter-' + i
    const result = await p.evaluate(
      async (source) => {
        const video = document.createElement('video')
        video.src = 'data:video/webm;base64,' + source
        video.muted = true
        const samples = [],
          c = document.createElement('canvas')
        c.width = 960
        c.height = 640
        const ctx = c.getContext('2d')
        let count = 0
        const sample = (t, meta) => {
          count++
          if (meta.mediaTime >= samples.length * 1.2) {
            ctx.drawImage(video, 0, 0)
            samples.push({ seconds: meta.mediaTime, image: c.toDataURL('image/png').split(',')[1] })
          }
          if (!video.ended) video.requestVideoFrameCallback(sample)
        }
        video.requestVideoFrameCallback(sample)
        const end = new Promise((resolve, reject) => {
          video.onended = resolve
          video.onerror = reject
        })
        await video.play()
        await end
        return {
          samples,
          count,
          width: video.videoWidth,
          height: video.videoHeight,
          duration: video.currentTime,
        }
      },
      fs.readFileSync(dir + '/video/' + file + '.webm').toString('base64'),
    )
    const { samples, ...details } = result
    assert.equal(details.width, 960)
    assert.ok(details.count >= 10 && samples.length >= 2)
    for (const [j, r] of samples.entries()) {
      fs.writeFileSync('.local/review08/' + file + '-' + j + '.png', Buffer.from(r.image, 'base64'))
      if (j > 0) assert.notEqual(r.image, samples[j - 1].image)
    }
    rows.push({ file, ...details, times: samples.map((r) => r.seconds) })
    console.log(file, details, samples.length)
  }
  fs.writeFileSync(dir + '/sampled.json', JSON.stringify(rows, null, 2))
} finally {
  await browser.close()
}
