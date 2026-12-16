import {Firestore} from 'firebase-admin/firestore'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import {spawnSync} from 'node:child_process'
import {isDeepStrictEqual} from 'node:util'
import {cfg,built,readPrivate,requireOk,guard,write,abs,ip,issue} from '../../scripts/v23/config.mjs'
import {control,probe} from '../../scripts/v23/runner.mjs'
guard()
const c=cfg('test'),buildId=built(),r=await control(c),out=process.env.QA_DIR
requireOk(r?.state==='READY'&&r.buildId===buildId&&out&&r.projectId==='demo-hanh-trinh','test only')
await probe(c,buildId)
const start=new Date(),rows=[],proof={start,buildId,rows,status:'RUNNING'}
const db=new Firestore({projectId:c.projectId,host:ip+':'+c.firestorePort,ssl:false})
const account=readPrivate(c).find(x=>x.role==='reviewer')
const head=db.doc('system/defenseContent'),staff=db.doc('roles/demo-spectator')
const bank=(await head.get()).data(),viewer=(await staff.get()).data()
requireOk(bank.version==='mln131-an-binh-ch5-r1'&&viewer.role==='spectator','wrong disposable baseline')
const evidencePath=out.slice(abs('.').length+1).replaceAll('\\','/')+'/compat.json'
function record(operationId,method,path,action,actor,expected,actual,requestId,elapsed,postcondition){
 const row={requirementId:'R08',operationId,method,path,action,actor,requestId,durationMs:elapsed,expected,actual,
 fixture:'isolated-test',status:expected===actual?'PASS':'FAIL',caseId:'V23-COMPAT-'+(rows.length+1),channel:method==='CLI'?'CLI':'HTTP-proxy',buildId,evidencePath,postcondition}
 rows.push(row);requireOk(row.status==='PASS',operationId+' '+actual)
}
function diagnostic(denied){
 const t=performance.now()
 const result=spawnSync(process.execPath,['scripts/v23/cli.mjs','staff','--profile','test'],{encoding:'utf8',windowsHide:true,timeout:90000})
 proof.steps??=[]; proof.steps.push({denied,exit:result.status,stages:result.stdout.split(/\r?\n/).filter(s=>/^(host|reviewer|admin|editor|spectator) (auth|me)/.test(s))})
 const observed=result.stdout.match(/spectator me 200 OK (-|spectator) ([0-9a-f-]{36})/)
 requireOk(observed?.[1]===(denied?'-':'spectator'),'stage: effective role')
 record('STAFF-status','CLI','staff:status','profile','spectator',denied?1:0,result.status,observed[2],performance.now()-t,denied?'Vai trò thu hồi được báo sai lệch, không cấp lại quyền':'Đã hoàn nguyên và đối chiếu đủ 5 vai trò')
}
let cookie=''
async function post(path,input,expected=200){
 const headers={'X-An-Binh':'2.3','Idempotency-Key':randomUUID(),Origin:c.origin,'Content-Type':'application/json'}
 if(cookie)headers.Cookie=cookie
 const at=performance.now()
 const res=await fetch(c.origin+path,{method:'POST',redirect:'error',headers,body:JSON.stringify(input),signal:AbortSignal.timeout(12000)})
 const body=await res.json()
 requireOk(body.requestId===res.headers.get('x-request-id')&&res.headers.get('x-build-id')===buildId&&res.headers.get('cache-control')?.includes('no-store'),'contract')
 if(res.headers.getSetCookie().length)cookie=res.headers.getSetCookie().map(h=>h.split(';')[0]).join('; ')
 if(path.endsWith('/desk')){
 const current=(await head.get()).get('version')
 const untouched=expected===200?current===input.version:current===input.current
 requireOk(untouched,'unexpected content pointer')
 record('DEF-grid-rollback-demo','POST',path,'defenseContent.rollback','reviewer',expected,res.status,body.requestId,performance.now()-at,expected===200?'Con trỏ mô phỏng cũ trở về bản demo':'Từ chối hạ cấp học liệu An Bình, giữ nguyên phiên bản')
 }
 requireOk(res.status===expected,path+' '+res.status)
}
try{
 try{
 await staff.update({role:'player'})
 requireOk((await staff.get()).get('role')==='player','downgrade')
 diagnostic(true)
 }finally{await staff.set(viewer)}
 diagnostic(false)
 const {email,password}=account
 await post('/api/v1/auth/login',{email,password})
 const target={op:'defenseContent',action:'rollback',version:'defense-demo-1'}
 const old='defense-'+randomUUID().replaceAll('-','').slice(0,20)
 await post('/api/v1/desk',{...target,current:bank.version},409)
 // The original release is physically unchanged. Model the legacy pre-An-Bình pointer on isolated test only.
 try{
 await db.runTransaction(async tx=>{
 requireOk(isDeepStrictEqual((await tx.get(head)).data(),bank),'unexpected concurrent edit')
 tx.set(head,{version:old})
 })
 await post('/api/v1/desk',{...target,current:old})
 }finally{
 await db.runTransaction(async tx=>{
 const value=(await tx.get(head)).get('version')
 requireOk([bank.version,old,target.version].includes(value),'unexpected concurrent edit')
 tx.set(head,bank)
 })
 await post('/api/v1/auth/logout',{})
 }
 proof.unchanged=isDeepStrictEqual((await head.get()).data(),bank)&&isDeepStrictEqual((await staff.get()).data(),viewer)
 requireOk(proof.unchanged,'wrong baseline')
 proof.status='PASS'
}catch(e){proof.error=issue(e);proof.status='FAIL';process.exitCode=1}
finally{
 proof.end=new Date()
 write(out+'/compat.json',proof,true)
 console.log(proof.status,rows.length,proof.error??'')
 await db.terminate()
}
