import fs from 'node:fs'
import assert from 'node:assert/strict'
const json=JSON.parse(fs.readFileSync(process.argv[2]+'/browser.json'))
const pct=(raw,k)=>raw.slice().sort((a,b)=>a-b)[Math.ceil(raw.length*k)-1]
const stats=[]
for (const r of json.waves.filter(t=>!t.tag.includes('loss'))){
 const s=r.samples
 assert.ok(s.length>1,r.tag)
 const moving=s.filter(row=>row[3]>0)
 const resolved=s.find(t=>t[7]+t[8]===t[9])
 const pulses=s.filter((row,i)=>row[4]>(s[i-1]?.[4]||0))
 const peak=s.reduce((a,b)=>a[3]>=b[3]?a:b)
 const longest=index=>{
   let previous=0,largest=0
   for(const v of s)if(index(v)){largest=Math.max(largest,v[0]-previous);previous=v[0]}
   return +(Math.max(largest,r.elapsed-previous).toFixed(1))
 }
 const ticks=150+10*Number(r.tag.slice(-1))
 const frameMargin=Math.max(r.gaps[0],r.gaps.at(-1),pct(r.gaps,.95))
 const expected=100*ticks
 const entry={
    wave:r.tag,targetTicks:ticks,expectedMs:expected,draws:r.rendered,raf:r.draws,missedCopies:r.dropped,observedMs:+r.elapsed.toFixed(1),
    edgeFrameMs:frameMargin,deltaMs:+(r.elapsed-expected).toFixed(1),withinFrame:Math.abs(r.elapsed-expected)<=frameMargin,
    beginActive:r.firstFrame,settle:r.bounds[1],quizMs:r.prepAt-r.askedAt,buildMs:r.startAt-r.prepAt,pauseAndInstrumentationMs:r.launch-r.startAt,
    spawnCount:s.at(-1)[9],peak:peak[3],peakTick:peak[1],peakWorld:Math.max(...s.map(t=>t[2])),lastObservedTick:s.at(-1)[1],
    firstMoving: moving[0][0],lastMoving:moving.at(-1)[0],actions:s.at(-1)[4],actionIntervalMs:pulses.length>1?+( (pulses.at(-1)[0]-pulses[0][0])/(pulses.length-1)).toFixed(1):null,
    lastResolutionMs:resolved?.[0]??null,emptyGroupIntervalMs:longest(t=>t[3]),maxGapWithoutTargetOrClearCueMs:longest(t=>t[3]||t[6]),
    clearCueSamples:s.filter(t=>t[5]&&t[6]).length,frameP50:pct(r.gaps,.5),frameP95:pct(r.gaps,.95),over50ms:r.gaps.filter(v=>v>50).length
 }
 stats.push(entry)
}
const result={interval:'First frame of ACTIVE through first observed change of phase. Null resolution means at or after last sampled movement tick. No accelerated time.',fields:['performance ms','tick','world','drawn','actions','clear','flags','prevented','leaked','total'],rows:stats,total:stats.reduce((n,r)=>n+r.observedMs,0),withinFrame:stats.filter(w=>w.withinFrame).length}
fs.writeFileSync(process.argv[2]+'/timing.json',JSON.stringify(result,null,2))
assert.equal(stats.length,15)
assert.equal(stats.reduce((n,r)=>n+r.targetTicks,0),2700)
assert.ok(stats.every(w=>w.actions>0&&w.peak>0))
console.table(stats.map(s=>[s.wave,s.deltaMs,s.edgeFrameMs,s.peak,s.maxGapWithoutTargetOrClearCueMs]))
console.log(result.total,result.withinFrame)
