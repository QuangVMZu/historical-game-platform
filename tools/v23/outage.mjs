// Scope this injected transport outage to a single disposable service in an isolated child.
import {cfg,guard,built,abs,get,readPrivate,requireOk,write,issue,ip} from '../../scripts/v23/config.mjs'
import {control,probe,stopped} from '../../scripts/v23/runner.mjs'
import {createRequire} from 'node:module'
import {setTimeout as delay} from 'node:timers/promises'
import {fork} from 'node:child_process'
import fs from 'node:fs'
const c=cfg('test')
const marker=c.priv+'/offline-marker'
if(process.argv[1]===abs('scripts/v23/worker.mjs')&&process.argv[2]==='test'&&process.argv[3]==='api'){
 const normal=globalThis.fetch
 globalThis.fetch=(url,...args)=>{
 if(fs.existsSync(marker)&&new URL(url).origin==='http://'+ip+':'+c.authPort)return Promise.reject(new TypeError('simulated Auth unavailability'))
 return normal(url,...args)
 }
}else if(process.argv[1]===abs('tools/v23/outage.mjs')){
 guard()
 const out=process.env.QA_DIR, buildId=built()
 const proof={start:new Date(),buildId,status:'RUNNING',rows:[],scope:'actual HTTP and emulator stack, scoped network failure injected before Auth request'}
 const record=(label,ok,extra={})=>{proof.rows.push({label,ok,...extra});requireOk(ok,label)}
 let child
 try{
 record('dedicated stopped test',out&&await stopped(c)&&!fs.existsSync(marker))
 const config={...c,buildId,sessionKey:fs.readFileSync(c.material,'utf8')}
 const previous={...process.env}
 Object.assign(process.env,c.endpoints,{FUNCTIONS_EMULATOR:'true'})
 let standalone
 try{standalone=await createRequire(import.meta.url)(abs('apps/functions/lib/standalone.js')).startService(config)}catch{}
 if(standalone)await standalone.close()
 for(const k of [...Object.keys(c.endpoints),'FUNCTIONS_EMULATOR'])delete process.env[k]
 record('actual unavailability of demo providers prevents binding',!standalone&&await stopped(c))
 child=fork(abs('scripts/v23/cli.mjs'),['start','--profile','test'],{execArgv:['--import',import.meta.url],env:previous,windowsHide:true,stdio:['ignore','inherit','inherit','ipc']})
 for(let i=0;i<220&&child.exitCode===null;i++){
 await delay(500)
 const r=await control(c)
 if(r?.state==='READY')break
 }
 const r=await control(c)
 record('authenticated child ownership',r?.pid===child.pid&&r.state==='READY'&&r.buildId===buildId)
 await probe(c,buildId)
 const call=async(path,status,body)=>{
 const t=performance.now(),url=(path.startsWith('/api/')?c.origin:'http://'+ip+':'+c.port)+path
 const reply=await fetch(url,{method:body?'POST':'GET',headers:body?{Origin:c.origin,'X-An-Binh':'2.3','Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(16000),redirect:'error'})
 const data=await reply.json()
 record(path+' '+status,reply.status===status&&reply.headers.get('x-build-id')===buildId&&data.requestId===reply.headers.get('x-request-id')&&(status!==503||data.code==='HT_503'&&!data.data&&!reply.headers.has('set-cookie')),{status:reply.status,requestId:data.requestId,durationMs:performance.now()-t})
 }
 await call('/readyz',200)
 write(marker,'test-only',true)
 try{
 await call('/livez',200)
 await call('/readyz',503)
 await call('/api/v1/health',503)
 await call('/api/v1/auth/guest',503,{})
 const {email,password}=readPrivate(c)[0]
 await call('/api/v1/auth/login',503,{email,password})
 }finally{fs.unlinkSync(marker)}
 await call('/readyz',200);await call('/api/v1/health',200);await call('/api/v1/auth/guest',200,{})
 proof.status='PASS'
 }catch(e){proof.status='FAIL';proof.error=issue(e);process.exitCode=1}
 finally{
 if(child&&(await control(c))?.pid===child.pid)await control(c,'stop')
 proof.end=new Date();write(out+'/outage.json',proof,true);console.log(proof.status,proof.rows.length,proof.error??'')
 }
}
