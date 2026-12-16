import {chromium} from 'playwright'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import assert from 'node:assert/strict'
const base='http://127.0.0.1:7974'
const dir=process.env.QA_DIR
assert.equal(read('.qa-lab','utf8'),'demo-ht-play21')
const status=[]
const b=await chromium.launch()
try {
const page=await b.newPage({viewport:{width:1440,height:900}})
for (const [name,url] of [['home','/'],['staff','/admin/defense'],['join','/classroom']]){
 await page.goto(base+url,{waitUntil:'networkidle'})
 await page.screenshot({path:dir+'/old-'+name+'.png',fullPage:true})
 status.push({name,at:new Date(),url:page.url(),h1:await page.locator('h1').innerText(),staffLink:await page.getByText('Đăng nhập dành cho giảng viên').count()})
}
for (const {role,email,password} of JSON.parse(read('.local/accounts.json'))) {
 const res=await fetch('http://127.0.0.1:11498/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})})
 assert.equal(res.status,200)
 const me=await fetch(base+'/api/v1/me',{headers:{Authorization:'Bearer '+(await res.json()).idToken}})
 assert.equal(me.status,200);assert.equal((await me.json()).data.role,role)
 status.push({role,login:200,me:me.status,at:new Date()})
}
console.log(status);write(dir+'/baseline.json',JSON.stringify({status,browser:b.version()},null,2))
}finally{await b.close()}