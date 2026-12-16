// J07. Keep the probe private, expose only counts and pass/fail comparisons.
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
import {chromium} from 'playwright'
import {Firestore} from 'firebase-admin/firestore'
import {built,cfg,sha,guard,readPrivate,get,requireOk,write,issue,ip} from '../../scripts/v23/config.mjs'
import {control,probe} from '../../scripts/v23/runner.mjs'
import {hub} from '../../scripts/v23/data.mjs'
const [profile,stage]=process.argv.slice(2)
guard()
const c=cfg(profile),out=process.env.QA_DIR
requireOk(out&&['room','write','verify','historical','absent'].includes(stage),'Stage missing')
const result={profile,stage,at:new Date(),id:randomUUID(),observations:[],screens:[],status:'RUNNING'}
const file=c.priv+'/rehearsal-proof.json'
function expect(v,label){
 result.observations.push({label,ok:!!v})
 requireOk(v,label)
}
async function room(){
 const browser=await chromium.launch()
 try{
 const teacher=await browser.newPage({viewport:{width:1440,height:900}})
 const learner=await browser.newPage({viewport:{width:390,height:844}})
 const account=readPrivate(c).find(x=>x.role==='host')
 for(const p of [teacher,learner])await p.route('**/*',rt=>new URL(rt.request().url()).origin===c.origin?rt.continue():rt.abort())
 async function shot(p,state){
 const bytes=await p.screenshot({path:out+'/'+state+'.png',mask:[p.locator('input[type=email],input[type=password]')]})
 result.screens.push({state,browser:'chromium '+browser.version(),viewport:p.viewportSize(),dpr:1,at:new Date(),sha256:sha(bytes)})
 }
 const btn=(p,name)=>p.getByRole('button',{name,exact:true})
 async function send(p,label,cmd){
 const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/rooms/defense')&&r.request().postDataJSON().type===cmd),btn(p,label).click()])
 const value=await r.json()
 expect(r.status()===200&&r.headers()['x-build-id']===result.buildId&&r.headers()['x-request-id']===value.requestId,cmd+' '+r.status()+' '+value.requestId)
 return value.data
 }
 await teacher.goto(c.origin)
 await teacher.getByRole('link',{name:'Giảng viên',exact:true}).click()
 await teacher.locator('input[name=email]').fill(account.email)
 await teacher.locator('input[name=password]').fill(account.password)
 const [me]=await Promise.all([teacher.waitForResponse(r=>r.url().endsWith('/api/v1/me')),btn(teacher,'Đăng nhập').click()])
 expect((await me.json()).data.role==='host','host login')
 await teacher.goto(c.origin+'/classroom?tab=create')
 await btn(teacher,'Mở phòng thi').waitFor()
 expect((await teacher.locator('[name=capacity]').inputValue())==='45','default 45')
 const created=await send(teacher,'Mở phòng thi','CREATE')
 const invitation=await teacher.locator('.class-invite').getAttribute('href')
 expect(invitation===c.origin+'/classroom?code='+created.room.code,'public invite')
 await shot(teacher,'room')
 await learner.goto(invitation)
 await learner.locator('form .class-duration').waitFor()
 await learner.locator('[name=nickname]').fill('Bình Minh')
 const joined=await send(learner,'Tham gia','JOIN')
 expect(joined.room.id===created.room.id,'membership')
 await send(learner,'Sẵn sàng','READY')
 await shot(learner,'seat')
 await btn(teacher,'Bắt đầu trận').and(teacher.locator(':enabled')).waitFor()
 await send(teacher,'Bắt đầu trận','START')
 await btn(teacher,'Tạm dừng').waitFor()
 teacher.once('dialog',d=>d.accept())
 const final=await send(teacher,'Dừng trận','END')
 expect(final.results?.length===1&&final.results[0].score==null&&final.results[0].rank==null,'incomplete result')
 await send(teacher,'Lưu trữ phòng','ARCHIVE')
 await shot(teacher,'archived')
 return created.room.id
 }finally{await browser.close()}
}
const stable=v=>!v||typeof v!=='object'?v:Array.isArray(v)?v.map(stable):Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,stable(x)]))
const digest=x=>sha(JSON.stringify(stable(x)))
async function getHistory(db){
 const docs=await db.collection('defenseRooms').get()
 const closed=docs.docs.filter(s=>s.get('results')?.length)
 const releases=(await db.collection('defenseReleases').get()).docs.map(d=>[d.id,d.get('digest')??digest(d.get('items'))]).sort()
 const h={rooms:docs.size,closed:closed.length,ledgers:digest(closed.map(d=>[d.id,d.get('results')]).sort()),releases:digest(releases),releaseCount:releases.length,active:(await db.doc('system/defenseContent').get()).get('version')}
 expect(h.active==='mln131-an-binh-ch5-r1','bank head')
 const homes=await db.collection('defenseHomes').get()
 h.homes=homes.size;h.saves=digest(homes.docs.map(d=>[d.id,d.data()]).sort())
 if (stage === 'historical') {
 const expected = {"audit":1,"defenseHistory":257,"defenseHomes":13,"defenseReleases":1,"defenseReplays":4,"defenseResults":1,"defenseRooms":927,"defenseRuns":317,"system":1,"versions":1}
 const records = []
 const counts = {}
 async function walk(col, kind) {
   const refs = await col.listDocuments()
   for(let i=0;i<refs.length;i+=12){
     const chunk = refs.slice(i,i+12)
     const data = await db.getAll(...chunk)
     for(const doc of data){
       if(!doc.exists || (kind==='system' && !['defenseContent','live','config'].includes(doc.id))) continue
       records.push([doc.ref.path,doc.data()])
       counts[kind]=(counts[kind]??0)+1
     }
     await Promise.all(chunk.map(async ref=>{for(const sub of await ref.listCollections())await walk(sub,kind)}))
   }
 }
 for(const kind of Object.keys(expected)) await walk(db.collection(kind),kind)
 result.historical = {counts,total:records.length,parents:homes.size}
 expect(digest(expected) === digest(counts) && records.length===1523,'all ten collection trees after import')
 expect(h.rooms===17 && h.closed>0 && homes.size>0,'historical parents with sealed results')
 h.documents=digest(records.sort(([a],[b])=>a.localeCompare(b)))
}
 const {ledgers,saves,releases:hidden,...safe}=h
 result.history=safe
 return h
}
async function verifyHost(room,expected){
 let cookie=''
 const call=async(path,obj)=>{
 const headers={'Content-Type':'application/json',Origin:c.origin,'X-An-Binh':'2.3','Idempotency-Key':randomUUID()}
 if(cookie)headers.Cookie=cookie
 const r=await fetch(c.origin+'/api/v1/'+path,{method:'POST',headers,body:JSON.stringify(obj),redirect:'error',signal:AbortSignal.timeout(10000)})
 const value=await r.json()
 if(r.headers.getSetCookie().length)cookie=r.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ')
 expect(r.status===200&&r.headers.get('x-build-id')===result.buildId,path+' '+r.status+' '+value.requestId)
 return value.data
 }
 const {email,password}=readPrivate(c).find(x=>x.role==='host')
 await call('auth/login',{email,password})
 try{
 const history=await call('rooms/defense',{type:'HISTORY'})
 expect(history.rooms.some(x=>x.id===room),'history visible')
 const board=await call('rooms/defense',{type:'VIEW',id:room})
 expect(digest(board.results)===expected,'host results after restart')
 }finally{await call('auth/logout',{})}
}
async function experiment(){
 const r=await control(c)
 expect(r?.pid&&r.state==='READY'&&r.projectId===c.projectId&&r.buildId===built(),'verified supervisor')
 result.buildId=r.buildId
 await probe(c,r.buildId);await hub(c)
 const db=new Firestore({projectId:c.projectId,host:ip+':'+c.firestorePort,ssl:false})
 const writing=['room','write'].includes(stage)
 try{
 if(stage==='historical'){const current=await getHistory(db)
 const old=c.priv+'/before-operator.json'
 if(!fs.existsSync(old))write(old,current,true)
 else expect(digest(current)===digest(get(old)),'operator data preserved')
 return}
 const key=writing?randomUUID():get(file).key
 const ref=db.doc('rehearsal23/'+key)
 const self='http://127.0.0.1:'
 const rt=self+c.databasePort+'/rehearsal23/'+key+'.json?ns='+c.projectId+'-default-rtdb'
 const obj=self+c.storagePort+'/v0/b/'+c.projectId+'.appspot.com/o'
 const headers={Authorization:'Bearer owner'}
 const io=(url,method='GET',body=undefined)=>fetch(url,{method,body,headers,signal:AbortSignal.timeout(15000),redirect:'error'})
 if(writing){
 const id=stage==='room'?await room():null
 const results=id?digest((await db.doc('defenseRooms/'+id).get()).get('results')):null
 const history=await getHistory(db)
 await ref.create({test:key})
 expect((await io(rt,'PUT',JSON.stringify({test:key}))).ok,'RTDB write')
 const up=await fetch(obj+'?name='+key,{method:'POST',headers:{...headers,'Content-Type':'application/octet-stream','X-Goog-Upload-Protocol':'raw'},body:key,redirect:'error',signal:AbortSignal.timeout(10000)})
 expect(up.ok,'storage write '+up.status)
 write(file,{key,history,id,results})
 }
 const expected=get(file)
 if(stage==='absent'){
 expect(!(await ref.get()).exists,'fixture absent after rollback')
 await getHistory(db)
 return
 }
 expect((await ref.get()).get('test')===key,'Firestore content')
 expect((await (await io(rt)).json()).test===key,'RTDB content')
 expect((await (await io(obj+'/'+key+'?alt=media')).text())===key,'Storage bytes')
 if(!writing){
 expect(digest(expected.history)===digest(await getHistory(db)),'unchanged release + homes + sealed room results')
 if(expected.id)await verifyHost(expected.id,expected.results)
 }
 }finally{await db.terminate()}
}
try{await experiment();result.status='PASS'}catch(e){result.status='FAIL';result.error=issue(e);result.lines=[...String(e.stack).matchAll(/persistence\.mjs:\d+/g)].map(m=>m[0]);process.exitCode=1}
finally{result.end=new Date();write(out+'/retention.json',result,true);console.log(stage,result.status,result.history,result.error??'')}
