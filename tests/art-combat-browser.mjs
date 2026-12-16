// Isolated only. The UI journeys in other suites establish live play.
import { build } from 'esbuild'
import * as pw from 'playwright'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import fs from 'node:fs'
export const hash = (data) => createHash('sha256').update(data).digest('hex')
export const out = process.env.QA_DIR
assert.ok(out)
for (const sub of ['frame-strips', 'combat-events', 'screenshots', 'videos', 'performance'])
  fs.mkdirSync(out + '/' + sub, { recursive: true })
export const origin = 'http://127.0.0.1:32760'
export const write = (file, data) => fs.writeFileSync(out + '/' + file, JSON.stringify(data, null, 2))
export async function laboratory(engine = 'chromium') {
  const result = await build({
    stdin: {
      contents: `
import {mount} from './packages/game-engine/src/defense'
import * as rules from './packages/game-rules/src/defense'
import {maps} from './packages/game-rules/src/defense-maps'
window.rules=rules
window.maps=maps
window.display=async(b,options={})=>{
 window.dispose?.()
 const view=window.view={battle:b,selected:null,ghost:null,hpMode:'always',paused:false,reduced:false,quality:'medium',zoom:1,reset:0,...options}
 window.problem=''
 window.dispose=await mount(document.getElementById('field'),()=>view,i=>view.selected=i,m=>window.problem=m,undefined,id=>view.selectedEnemy=id)
 if(window.problem)throw Error(window.problem)
 window.canvas=document.querySelector('canvas')
}
window.controlled=(sky=false)=>{
 const b=rules.initial(0)
 b.phase='ACTIVE'; b.tick=39; b.total=1
 const site=sky?2:0,kind=sky?'AIR_GUARD':'MILITIA'
 const u={kind,site,level:1,spent:30,actions:0,chain:0,cooldown:1000,stamina:85,unitHp:30,unitMaxHp:30,disabled:false,instanceId:'F3'}
 const duration=sky?100:140
 const t={id:7,path:0,progress:39/duration,start:0,duration,sky,instanceId:'E7',family:sky?'AIR':'FOOT',hp:24,maxHp:24,leak:5,armor:0,nextAction:1000}
 b.units=[u];b.tokens=[t]
 const entry={id:'A',site,source:'F3',recipient:'E7',target:7,visual:kind,launchTick:40,resolveTick:44,from:maps[0].sites[site],to:rules.tokenPosition(0,t,44/duration),power:9,token:{...t,progress:40/duration},outcome:'PENDING',pool:'enemyHp',before:0,after:0}
 b.combat.events=[entry,{...entry,id:'B',source:'E7',recipient:'F3',visual:t.family,launchTick:41,resolveTick:46,from:rules.tokenPosition(0,t,41/duration),to:entry.from,power:6,token:{...t,progress:41/duration},pool:'unitHp'}]
 return b
}
window.jump=async n=>{
 const b=rules.advance(window.startBattle,n-window.startBattle.tick)
 // Delivery to the scene mirrors the rules contract. Upcoming actions are
 // only visible from anticipation, exactly one tick before launch.
 window.view.battle={...b,combat:{...b.combat,events:b.combat.events.filter(e=>e.launchTick<=n+1)}}
 return window.view.battle
}
`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    minify: true,
  })
  const browser = await pw[engine].launch()
  const script = result.outputFiles[0].text
  const report = {
    at: new Date(),
    engine,
    version: browser.version(),
    fixture: 'Controlled local data, game rules and renderer, no game services',
    appBuild: hash(script),
    art: hash(fs.readFileSync('apps/web/public/assets/manifests/combat-asset-manifest.json')),
    route: origin,
    errors: [],
    media: [],
  }
  async function prepare(viewport, dpr = 1, record = false) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: dpr,
      hasTouch: dpr > 1,
      recordVideo: record ? { dir: out + '/videos', size: viewport } : undefined,
    })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => {
      console.error(e)
      report.errors.push(e.message)
    })
    await page.route('**/*', (route) => {
      const u = new URL(route.request().url())
      if (u.origin !== origin) return route.abort()
      if (u.pathname === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#18281b}#field{position:relative;width:100vw;height:100vh}</style><div id="field"></div>',
        })
      if (!/^\/(assets\/|rung-|pho-|dong-)/.test(u.pathname)) return route.abort()
      return route.fulfill({ path: 'apps/web/public' + u.pathname })
    })
    await page.goto(origin)
    await page.addScriptTag({ content: script })
    const attach = (path, meta = {}) =>
      report.media.push({
        path,
        at: new Date(),
        viewport: page.viewportSize(),
        dpr,
        sha256: hash(fs.readFileSync(out + '/' + path)),
        status: 'CAPTURED',
        ...meta,
      })
    const shot = async (name, meta = {}) => {
      const path = 'screenshots/' + name + '.png'
      await page.screenshot({ path: out + '/' + path })
      attach(path, meta)
    }
    const done = async (name, meta = {}) => {
      await context.close()
      if (record) {
        const path = 'videos/' + name + '.webm'
        const video = page.video()
        await video.saveAs(out + '/' + path)
        await video.delete()
        attach(path, meta)
      }
    }
    return { context, page, shot, attach, done }
  }
  return { browser, report, prepare }
}
