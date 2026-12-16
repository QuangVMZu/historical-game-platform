import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const home='artifacts/qa/defense-v2'
const protectedValues=[]
for(const dir of ['defense-lab','defense-load','defense-rc']){
 const file='.local/'+dir+'/.local/accounts.json'
 if(fs.existsSync(file))for(const a of JSON.parse(fs.readFileSync(file)))if(a.password?.length>7)protectedValues.push(a.password)
}
const failures=[]
let checked=0,bytes=0
for(const rel of fs.readdirSync(home,{recursive:true})){
 const f=path.join(home,rel)
 if(!fs.statSync(f).isFile()||!/\.(?:json|ndjson|txt|html|csv|log|md)$/i.test(f))continue
 const b=fs.readFileSync(f)
 const s=b.toString(b[0]===255&&b[1]===254?'utf16le':'utf8')
 if(protectedValues.some(v=>s.includes(v))||/eyJ[A-Za-z0-9_-]{12,}\.eyJ[A-Za-z0-9_-]{25,}\.|BEGIN (?:RSA )?PRIVATE KEY|Bearer [A-Za-z0-9_.-]{80,}/.test(s))failures.push(rel)
 checked++
 bytes+=b.length
}
const prior=JSON.parse(fs.readFileSync(home+'/P00/baseline/inventory.json'))
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex')
let existing=0
for(const record of prior.prior){
 const index=JSON.parse(fs.readFileSync(record.path))
 assert.equal(index.length,record.rows)
 for(const row of index){
   assert.equal(sha(row.path),row.sha256,row.path)
   existing++
 }
}
const result={at:new Date(),checked,bytes,existing,priorIndexes:prior.prior.length,failures}
if(process.env.QA_DIR)fs.writeFileSync(path.join(process.env.QA_DIR,'checks.json'),JSON.stringify(result,null,2))
console.log(result)
assert.deepEqual(failures,[])
