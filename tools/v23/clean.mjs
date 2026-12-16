// A disposable Windows installation. Copy a positive allowlist only; never import an account.
import fs from 'node:fs'
import path from 'node:path'
import {root,abs,privateRoot,guard,built,write,get,sha,secure,requireOk} from '../../scripts/v23/config.mjs'
guard()
const stamp=Date.now(), target=path.join(privateRoot,'rehearsal-'+stamp)
const out=process.env.QA_DIR
requireOk(out&&!fs.existsSync(target),'Invalid evidence directory')
secure(target)
const id=built(),map=get(abs('.local/v23/runtime/build.json')).items
const allowed=Object.keys(map).filter(p=>!p.includes('/lib/')&&!p.includes('/dist/'))
const names=[...new Set([...allowed,'.gitignore','.npmignore','.dockerignore','.vercelignore','.node-version','pnpm-workspace.yaml','.npmrc','.prettierrc','tsconfig.json','apps/web/package.json','apps/functions/package.json','packages/contracts/package.json','packages/game-rules/package.json','packages/game-engine/package.json','tools/v23/inventory.ps1','tools/v23/persistence.mjs','tools/v23/legacy.mjs','tests/rules.mjs','scripts/local.mjs','.local/mln131/bank.json',...fs.readdirSync(abs('.local/emulators')).filter(n=>n.endsWith('.jar')).map(n=>'.local/emulators/'+n)])]
for(const f of names){
 requireOk(!/(^\/|:|\.\.|\.local\/v23|accounts\.json)/.test(f),'Unexpected file')
 const to=path.join(target,f)
 fs.mkdirSync(path.dirname(to),{recursive:true})
 fs.copyFileSync(abs(f),to,fs.constants.COPYFILE_EXCL)
 if(map[f])requireOk(sha(fs.readFileSync(to))===map[f],'Unexpected source change')
}
for(const f of ['start','stop','daily','inspect']){
 const n='tools/v23/'+f+'-template.ps1'
 write(path.join(target,n),fs.readFileSync(abs(n),'utf8').replaceAll(root,target),true)
}
for(const n of ['node_modules','.local/v23','apps/web/dist','apps/functions/lib','.local/accounts.json']){
 requireOk(!fs.existsSync(path.join(target,n)),'Expected clean fixture')
}
write(out+'/clean.json',{buildId:id,fixture:'rehearsal-'+stamp,rootReplacedOnly:true,copied:names.length,dependencies:false,adminFiles:false,output:false,privateBank:true,localJars:true},true)
console.log('Ready for isolated offline installation',stamp)
