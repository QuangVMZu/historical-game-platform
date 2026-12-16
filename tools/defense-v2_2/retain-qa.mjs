// Retain failed synthetic E08 fixtures in archived history. Never act on a room identified by title alone.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
assert.equal(fs.readFileSync('.qa-lab','utf8'),'demo-ht-play22')
process.env.ROOM_PROXY='preview'
const {base,identity}=await import(pathToFileURL(resolve('tests/room-client.mjs')))
assert.equal(base,'http://127.0.0.1:8574/api/v1')
const host=await identity('host')
const records=[]
for(const file of ['room-edu-40-2026-12-15T10-55-55-842Z-bfc7f','room-edu-45-2026-12-15T10-54-25-319Z-7419e']){
 const d=JSON.parse(fs.readFileSync('../../artifacts/qa/defense-v2_2/E08/'+file+'/run.json'))
 assert.ok(d.status==='FAIL'&&d.roomId&&d.projectId==='demo-ht-play22'&&d.base===base)
 async function send(type,revision){
  const res=await fetch(base+'/rooms/defense',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+host.jwt,'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({type,id:d.roomId,revision})})
  const {data:v}=await res.json()
  records.push({file,type,revision,requestId:res.headers.get('x-request-id'),at:new Date(),status:res.status,state:v?.room?.state,between:v?.room?.between})
  fs.writeFileSync(process.env.QA_DIR+'/actions.json',JSON.stringify(records,null,2))
  assert.equal(res.status,200)
  assert.ok(v.owner&&v.room.id===d.roomId&&v.room.code===d.code&&v.room.settings.title==='Triết học An Bình '+d.students)
  return v.room
 }
 let r=await send('VIEW')
 if(r.between) r=await send('END',r.revision)
 if(r.state==='FINISHED')r=await send('ARCHIVE',r.revision)
 assert.equal(r.state,'ARCHIVED')
 console.log(file,r.state)
}
