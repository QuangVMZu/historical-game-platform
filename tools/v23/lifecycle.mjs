// Simulate stale metadata, collisions, an interrupted boot and Ctrl+C in disposable test workers.
import fs from 'node:fs'
import {fork,spawnSync} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {cfg,guard,built,get,write,abs,issue,requireOk} from '../../scripts/v23/config.mjs'
import {verified} from '../../scripts/v23/data.mjs'
import {control,stopped} from '../../scripts/v23/runner.mjs'
guard()
const c=cfg('test'),out=process.env.QA_DIR
const receipt={buildId:built(),at:new Date(),checks:[],status:'RUNNING'}
const check=(ok,name)=>{receipt.checks.push({name,ok:!!ok,at:new Date()});requireOk(ok,name)}
const checkCmd=(action,expected)=>{
 const p=spawnSync(process.execPath,['scripts/v23/cli.mjs',action,'--profile','test'],{windowsHide:true,encoding:'utf8',timeout:45000})
 check(p.status===expected,action+' '+expected)
 return p.stdout+p.stderr
}
async function exercise(early){
 let exitCode,finished=false
 const child=fork(abs('tools/v23/signal.mjs'),[],{stdio:['ignore','pipe','pipe','ipc'],windowsHide:true})
 const done=new Promise(ok=>child.once('exit',code=>{finished=true;exitCode=code;ok()}))
 let stdout=''
 child.stdout.on('data',b=>{stdout+=b})
 child.stderr.resume()
 try{
 let reply
 for(let n=0;n<140&&!finished;n++){
 await sleep(500)
 reply=await control(c)
 if(reply?.state===(early?'STARTING':'READY')&&reply.children.firebase)break
 }
 check(reply?.pid===child.pid&&reply.buildId===receipt.buildId,'verified disposable child '+String(child.pid))
 if(early){
 check(reply.state==='STARTING','early cancellation prior to ready')
 const r=await control(c,'stop')
 check(r.state==='STOPPED','cancel request')
 }else{
 check(reply.state==='READY'&&reply.apiOnly&&!reply.children.web,'backend without SPA')
 const probe=await fetch('http://127.0.0.1:'+c.port+'/readyz',{redirect:'error'})
 check(probe.ok&&probe.headers.get('x-build-id')===receipt.buildId,'backend ready')
 child.send('simulate-Ctrl-C')
 }
 await Promise.race([done,sleep(125000,null,{ref:false})])
 check(finished&&exitCode===0&&stdout.includes('STOPPED'),'worker joined')
 check(await stopped(c)&&!fs.existsSync(c.lock),'no orphan or active port')
 if(!early){
 check(stdout.includes('SAVED')&&get(c.state).snapshot===get(c.current).id,'export on SIGINT')
 verified(c,get(c.current).id)
 }
 }finally{
 if(!finished){
 const r=await control(c)
 if(r?.pid===child.pid)await control(c,'stop')
 }
 }
}
try{
 check(out&&await stopped(c)&&!fs.existsSync(c.lock),'test idle')
 const id=get(c.current).id
 verified(c,id)
 // A real unrelated PID in the fixture must never be signaled.
 write(c.lock,{pid:process.pid,started:'2000-01-01T00:00:00Z'},true)
 try{
 checkCmd('start',1)
 checkCmd('stop',1)
 check(get(c.lock).pid===process.pid,'PID reuse collision preserved')
 }finally{if(get(c.lock).pid===process.pid)fs.unlinkSync(c.lock)}
 write(c.lock,{pid:99999999,started:'2000-01-01T00:00:00Z'},true)
 await exercise(true)
 check(get(c.current).id===id,'prior snapshot after cancel')
 await exercise(false)
 checkCmd('stop',0)
 checkCmd('status',0)
 receipt.status='PASS'
}catch(e){receipt.status='FAIL';receipt.reason=issue(e);process.exitCode=1}
finally{receipt.end=new Date();write(out+'/lifecycle.json',receipt,true);console.log(receipt.status,receipt.checks.length,receipt.reason??'')}
