import { chromium } from 'playwright'
import fs from 'node:fs'
const b = await chromium.launch()
const p = await b.newPage()
const c = await p.context().newCDPSession(p)
await p.goto('http://127.0.0.1:4173/')
const info = []
const listeners = async (target) => {
  const {
    result: { objectId },
  } = await c.send('Runtime.evaluate', { expression: target })
  const { listeners } = await c.send('DOMDebugger.getEventListeners', { objectId })
  await c.send('Runtime.releaseObject', { objectId })
  return Object.fromEntries(
    Object.entries(Object.groupBy(listeners, (r) => r.type)).map(([k, v]) => [k, v.length]),
  )
}
const sample = async () => {
  await c.send('HeapProfiler.collectGarbage')
  info.push({
    w: await listeners('window'),
    d: await listeners('document'),
    dom: await c.send('Memory.getDOMCounters'),
    heap: (await c.send('Runtime.getHeapUsage')).usedSize,
  })
}
try {
  await p.locator('.hero').waitFor()
  await sample()
  for (let i = 0; i < 8; i++) {
    await p.evaluate(() => document.querySelector('.hero a').click())
    await p.waitForFunction(
      () =>
        document.querySelector('canvas')?.getContext('2d').getImageData(128, 360, 1, 1).data[0] > 150,
    )
    await p.evaluate(() => document.querySelector('.gamehead a').click())
    await p.waitForFunction(() => !!document.querySelector('.hero a'))
    await p.evaluate(
      () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    await sample()
  }
  console.log(info.map((r) => [r.heap, r.dom.nodes, r.dom.jsEventListeners]))
  console.log(
    'delta',
    ...['w', 'd'].map((k) =>
      Object.entries(info.at(-1)[k]).filter(([name, n]) => n !== info[0][k][name]),
    ),
  )
  const dir = process.env.QA_DIR || '.local'
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(dir + '/probe.json', JSON.stringify(info, null, 2))
} finally {
  await b.close()
}
