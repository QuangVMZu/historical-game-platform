import fs from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const dir=process.env.QA_DIR
const file=f=>fs.readFileSync(f)
const json=f=>JSON.parse(file(f).toString('utf8').replace(/^\uFEFF/,''))
const sha=f=>createHash('sha256').update(file(f)).digest('hex')
const old=json('artifacts/qa/defense-v2_1/C09/buildF/source.json')
const prior=json('docs/defense-v2_1/EXECUTION_STATE.json')
const actual=json('artifacts/qa/defense-v2_2/E00/origin21/origin.json')
const groups=['apps/web/public/','packages/game-engine/','packages/game-rules/','content/maps/','content/defense/']
const proof={at:new Date(),release:prior.candidate,sourceManifest:old.sum,priorHttpFiles:Object.keys(actual.served).length,assets:{},backup:[],master:sha('MASTER_PROMPT_V2_2_TRIET_HOC_AN_BINH_EN.md')}
for(const path of groups){
 const tested=Object.entries(old.hashes).filter(([k])=>k.startsWith(path))
 for(const [k,v] of tested)assert.equal(sha(k),v,k)
 proof.assets[path]={count:tested.length,files:Object.fromEntries(tested)}
}
for (const [name,src,dst] of [['play21','backup-1797331644777','config-backup-1797331644777-edu'],['api22','backup-1797332192205','backup-1797332192205-private']]){
 const base='.local/defense-'+name+'/.local/'
 const meta=json(base+src+'/firebase-export-metadata.json')
 for (const k of ['auth','database','firestore','storage'])assert.ok(fs.existsSync(base+src+'/'+meta[k].path))
 assert.ok(file(base+dst+'/accounts.json').equals(file(base+'accounts.json')))
 proof.backup.push({name,src,dst,services:Object.keys(meta),accountFileMatch:true,metadata:sha(base+src+'/firebase-export-metadata.json')})
}
const table=json('.local/mln131/bank.json')
assert.equal(table.items.length,45)
assert.ok(fs.readFileSync('.gitignore','utf8').includes('MASTER_PROMPT_V2_2_TRIET_HOC_AN_BINH_EN.md'))
proof.bank={version:table.version,source:table.digest,sha:sha('.local/mln131/bank.json')}
fs.writeFileSync(dir+'/scope.json',JSON.stringify(proof,null,2))
console.log('PASS',Object.entries(proof.assets).map(([k,v])=>[k,v.count]),proof.priorHttpFiles,proof.backup.length)
