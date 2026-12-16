// Fingerprint the actual assets and functions bundle served on this machine.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const [location, out]=process.argv.slice(2)
assert.ok(location && out)
const base=location==='.'?'':location.replaceAll('\\','/')+'/'
const output=out+'/build.json'
assert.ok(!fs.existsSync(output),'select a new build proof folder')
fs.mkdirSync(out,{recursive:true})
const files={}
const sha=path=>createHash('sha256').update(fs.readFileSync(path)).digest('hex')
function digest(path){
  if(fs.statSync(path).isDirectory()){
    for(const child of fs.readdirSync(path).sort())digest(path+'/'+child)
  }else files[path]=sha(path)
}
digest(base+'apps/web/dist')
digest(base+'apps/functions/lib/index.js')
const normalized=Object.keys(files).map(name=>[name.slice(base.length),files[name]])
const id=createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
const index=fs.readFileSync(base+'apps/web/dist/index.html','utf8')
const scripts=Array.from(index.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),m=>m[1])
for(const script of scripts)assert.ok(files[base+'apps/web/dist'+script],script)
const sizes=normalized.filter(([k])=>k.endsWith('.js')).map(([file])=>[file,fs.statSync(base+file).size])
const source=JSON.parse(fs.readFileSync(out+'/source.json','utf8'))
let missing=[]
if(base){
 for(const [file,sum]of Object.entries(source.hashes)){
   if(!/^(?:apps|packages|content)\//.test(file))continue
   if(!fs.existsSync(base+file)||sha(base+file)!==(source.tweaks[file]??sum))missing.push(file)
 }
}
fs.writeFileSync(output,JSON.stringify(files,null,2))
fs.writeFileSync(out+'/bundle.json',JSON.stringify({at:new Date(),base,scripts,files:normalized.length,id,source:source.sum,missing,sizes},null,2))
console.log('fingerprint',id,normalized.length,'files',scripts.length,'startup dependencies',missing)
assert.deepEqual(missing,[])
