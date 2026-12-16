import fs from 'node:fs'
import {spawnSync} from 'node:child_process'
import {cfg,readPrivate,guard,built,requireOk,random,write,secure,privateRoot,provision,abs,issue} from '../../scripts/v23/config.mjs'
import {control,probe,busy} from '../../scripts/v23/runner.mjs'
import net from 'node:net'
import {isDeepStrictEqual} from 'node:util'
guard()
const out=process.env.QA_DIR
const c=cfg('test'),d=cfg('local'),h=cfg('hybrid-local')
const data={profile:c.profile,buildId:built(),start:new Date(),checks:[],status:'RUNNING'}
const test=(v,label)=>{data.checks.push({label,pass:!!v});requireOk(v,label)}
const reject=(fn,label)=>{try{fn()}catch{test(true,label);return}throw Error(label)}
function cmd(args,env=process.env){
 const result=spawnSync(process.execPath,['scripts/v23/cli.mjs',...args],{env,windowsHide:true,encoding:'utf8',timeout:25000})
 return {exit:result.status,output:result.stdout+result.stderr}
}
try{
 test(!!out,'evidence directory')
 const configs=[c,d,h]
 test(new Set(configs.map(x=>x.projectId)).size===3,'separate projects')
 test(new Set(configs.flatMap(x=>x.ports)).size===27,'separate ports')
 const passwords=configs.flatMap(x=>readPrivate(x).map(a=>a.password))
 test(new Set(passwords).size===15,'distinct passwords between projects')
 test(new Set(configs.flatMap(x=>[x.control,x.material]).map(f=>fs.readFileSync(f,'utf8'))).size===6,'keys separated by project and purpose')
 const fake=random()
 for(const key of ['GCLOUD_PROJECT','GOOGLE_APPLICATION_CREDENTIALS','FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST','VITE_CANARY','FIREBASE_DATABASE_URL','FUNCTIONS_EMULATOR']){
 const result=cmd(['doctor'],{...process.env,[key]:fake})
 test(result.exit===1&&result.output.includes(key)&&!result.output.includes(fake),'reject '+key+' without echoing value')
 }
 for(const name of ['staging','production','local ','constructor','__proto__'])reject(()=>cfg(name),'deny '+name)
 for(const arg of ['staging','production']){
 const r=cmd(['start','--profile',arg])
 test(r.exit===1&&r.output.includes('DISABLED'),'refuse '+arg+' before startup')
 }
 for(const name of ['.gitignore','.dockerignore','.vercelignore','.npmignore'])test(fs.readFileSync(name,'utf8').includes('.local/'),'private files excluded '+name)
 const parent=privateRoot+'/check-'+random().slice(0,8)
 secure(parent)
 const temp={...c,priv:parent+'/state',runtime:parent+'/runtime'}
 for(const [k,v] of Object.entries({material:'session.key',control:'controller.key',accounts:'accounts.json'}))temp[k]=temp.priv+'/'+v
 provision(temp)
 const a=readPrivate(temp),key=fs.readFileSync(temp.material,'utf8')
 provision(temp)
 test(isDeepStrictEqual(readPrivate(temp),a)&&fs.readFileSync(temp.material,'utf8')===key,'idempotent preparation in clean fixture')
 write(temp.material,'invalid')
 reject(()=>provision(temp),'malformed key cannot be replaced')
 write(temp.material,key)
 write(temp.accounts,[{role:'host'}])
 reject(()=>provision(temp),'incomplete roster rejected')
 write(temp.accounts,a)
 write(temp.priv+'/identity.json',{profile:'test',project:h.projectId})
 reject(()=>provision(temp),'other project rejected')
 const r=await control(c)
 test(r?.state==='READY'&&r.buildId===data.buildId,'service identity')
 await probe(c,r.buildId)
 const duplicate=cmd(['start','--profile','test'])
 test(duplicate.exit===0&&duplicate.output.includes(c.origin)&&(await control(c)).pid===r.pid,'duplicate startup returns original instance')
 const ap=await control(h)
 test(ap?.projectId===h.projectId&&ap.pid!==r.pid,'coexisting verified supervisors')
 const fakePipe=await new Promise((resolve,reject)=>{
 const s=net.connect(c.pipe,()=>s.write('{"sig":"invalid","request":"{}"}\n'))
 s.once('error',e=>{if(e.code==='ECONNRESET')resolve(true);else reject(e)})
 let bytes=0
 s.on('data',b=>{bytes+=b.length})
 s.on('end',()=>resolve(!bytes))
 })
 test(fakePipe&&(await control(c)).state==='READY','invalid control message ignored')
 if((await busy(d)).length===0){
 const listener=net.createServer(s=>s.end('independent'))
 await new Promise((ok,bad)=>listener.once('error',bad).listen(d.front,'127.0.0.1',ok))
 try{
 const block=cmd(['start'])
 test(block.exit===1&&block.output.includes(String(d.front)),'occupied port blocks launch')
 const running=cmd(['stop'])
 test(running.exit===1&&listener.listening,'foreign owner survives stop')
 const value=await new Promise(resolve=>{const sock=net.connect(d.front,'127.0.0.1');sock.once('data',b=>resolve(b.toString()))})
 test(value==='independent'&&isDeepStrictEqual(await busy(d),[d.front]),'foreign service still responds alone')
 }finally{await new Promise(ok=>listener.close(ok))}
 }else throw Error('operator not idle')
 data.status='PASS'
}catch(e){data.status='FAIL';data.error=issue(e);process.exitCode=1}
finally{data.end=new Date();write(out+'/checks.json',data,true);console.log(data.status,data.checks.length,data.error??'')}
