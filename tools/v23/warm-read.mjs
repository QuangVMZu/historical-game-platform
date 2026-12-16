// Verify the archived room with a new host session after restoring the whole hybrid stack.
import { isDeepStrictEqual } from 'node:util'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { cfg, guard, built, readPrivate, get, write, sha, issue, requireOk } from '../../scripts/v23/config.mjs'
import { control, probe } from '../../scripts/v23/runner.mjs'
guard()
const c=cfg('hybrid-local'), out=process.env.QA_DIR
const r={status:'RUNNING',profile:c.profile,buildId:built(),start:new Date(),observations:[],rooms:[]}
let cookie=''
async function call(path,body) {
  const headers={'Content-Type':'application/json', Origin:c.origin, 'X-An-Binh':'2.3', 'Idempotency-Key':randomUUID()}
  if(cookie)headers.Cookie=cookie
  const response=await fetch(c.origin+'/api/v1/'+path,{headers,method:'POST',body:JSON.stringify(body),signal:AbortSignal.timeout(20000),redirect:'error'})
  const payload=await response.json()
  if(response.headers.getSetCookie().length)cookie=response.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ')
  const match=response.headers.get('x-build-id')===r.buildId && response.headers.get('x-request-id')===payload.requestId
  r.observations.push({path,operation:body.type??path,status:response.status,requestId:payload.requestId,match})
  requireOk(response.status===200 && !!payload.requestId && match,'Request mismatch '+path)
  return payload.data
}
try{
  const live=await control(c)
  requireOk(out && live?.state==='READY' && live.buildId===r.buildId && live.projectId===c.projectId,'Expected active rehearsal')
  await probe(c,r.buildId)
  r.pid=live.pid
  const {email,password}=readPrivate(c).find(x=>x.role==='host')
  await call('auth/login',{email,password})
  try{
    const p='artifacts/qa/defense-v2_3/P10'
    // The manual interruption preceded the first hybrid export. Only L50 ran on the restored rehearsal service.
    for (const n of [50]){
      const runs=fs.readdirSync(p).filter(x=>x.startsWith('L'+n+'-') && fs.existsSync(p+'/'+x+'/run.json'))
      const last=runs.reverse().find(x=>get(p+'/'+x+'/run.json').status==='PASS')
      requireOk(last,'Missing completed load run '+n)
      const dir=p+'/'+last, run=get(dir+'/run.json'), before=get(dir+'/final.json')
      requireOk(run.buildId===live.buildId && run.projectId===live.projectId && run.steps.some(x=>x.name==='lobby' && x.host==='host') && Date.parse(live.started)>Date.parse(run.end),'Warm identity '+n)
      const id=before.id
      const view=await call('rooms/defense',{type:'VIEW',id})
      const csv=await call('rooms/defense',{type:'EXPORT',format:'csv',id})
      const record={run:last,participants:view.results.length,ranked:view.results.filter(x=>x.rank).length,revision:view.room.resultRevision,
          correctVersion:view.room.version===before.version && before.resultRevision===view.room.resultRevision,
          unchanged:isDeepStrictEqual(view.results,before.rows),state:view.room.state,
          identicalCSV:sha(Buffer.from(csv.file,'base64'))===run.reader.sha256['class.csv']}
      r.rooms.push(record)
      requireOk(record.participants===n && record.ranked===run.reader.ranked && record.correctVersion && record.unchanged && record.state==='ARCHIVED' && record.identicalCSV,'Ledger or export mismatch '+n)
    }
  } finally { await call('auth/logout',{}) }
  r.status='PASS'
} catch(e){r.status='FAIL'; r.error=issue(e);process.exitCode=1}
finally {r.end=new Date();write(out+'/warm.json',r,true);console.log(r.status,r.rooms.length,r.error??'')}
