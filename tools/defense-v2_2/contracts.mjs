import {build} from 'esbuild'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const source = `
 import {z} from 'zod'
 import {defenseRequest} from './packages/contracts/src/defense'
 import {classroomIntent} from './packages/contracts/src/defense-room'
 import {deskDefenseInput} from './packages/contracts/src/defense-content-editor'
 export const schemas=[defenseRequest,classroomIntent,deskDefenseInput].map(x=>{
   const s=z.toJSONSchema(x,{unrepresentable:'any',io:'input'})
   delete s.$schema
   return s
 })
`
const bundle=await build({stdin:{contents:source,resolveDir:process.cwd()},platform:'node',bundle:true,format:'esm',write:false})
const {schemas}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const file='docs/api/openapi.yaml'
const api=JSON.parse(fs.readFileSync(file,'utf8'))
for(const [i,path] of ['/defense','/rooms/defense','/desk'].entries()){
 const section=api.paths[path].post
 const body=section.requestBody.content['application/json']
 if(i===2){
   const v=body.schema.oneOf
   assert.equal(v.filter(s=>s.title==='DefenseContent').length,1)
   body.schema.oneOf=v.map(s=>s.title==='DefenseContent'?{...schemas[i],title:s.title}:s)
 }else body.schema=schemas[i]
 section['x-an-binh']=[
 'The immutable release pins choice order and cardinality per slot. Submit one opaque ID, an unordered set of 2 or 3 distinct IDs, or explicit null for skip. Incorrect cardinality never consumes a slot.',
 'LOOKUP returns invitation metadata. PULSE is membership-scoped. MONITOR requires current room ownership and staff access. NEXT advances the linked parent on a confirmed result. Each slot is resolved once. Review is withheld until final closure.',
 'DefenseContent supports immutable shared grids with 45 assignments, revision history, draft tombstones, independent approval, publication and rollback. Never expose a private record to the student entry point.'
 ][i]
}
fs.writeFileSync(file,JSON.stringify(api,null,2)+'\n')
const admission=fs.readFileSync('scripts/classroom-lan.mjs','utf8').split('const sendable = new Set([')[1].split('])')[0]
const allowed=[...admission.matchAll(/'([A-Z]+)'/g)].map(m=>m[1])
assert.equal(allowed.length,12)
const roomInput=structuredClone(schemas[1])
roomInput.oneOf=roomInput.oneOf.flatMap(s=>{
 const v=s.properties.type
 if(v.const)return allowed.includes(v.const)?[s]:[]
 const names=v.enum.filter(x=>allowed.includes(x))
 if(names.length){v.enum=names;return [s]}
 return []
})
assert.ok(roomInput.oneOf.length && roomInput.oneOf.length<schemas[1].oneOf.length)
const gateway={openapi:'3.1.0',info:{title:'An Bình · Lớp học riêng',version:'2.2.0'},servers:[{url:'/'}],paths:{}}
for(const id of ['session','command','sync']){
 const path='/student/'+id
 const input=id==='session'?{type:'object',required:['code'],properties:{code:{type:'string',minLength:6,maxLength:6}},additionalProperties:false}:id==='command'?roomInput:{type:'object',additionalProperties:false}
 gateway.paths[path]={post:{operationId:'LAN-'+id,description:['Phiên khách giới hạn ở phòng đã mở. Kiểm tra nguồn yêu cầu.','Chỉ lệnh học viên của đúng phòng, bắt buộc phiên hợp lệ. Không cấp quyền chủ phòng hoặc người duyệt.','Đồng bộ đúng ghế của phiên hiện tại. Không đọc cơ sở dữ liệu trực tiếp.'][['session','command','sync'].indexOf(id)],requestBody:{required:true,content:{'application/json':{schema:input}}},responses:{'200':{description:'Dữ liệu của phiên hiện tại'},'401':{description:'Thiếu phiên hợp lệ'},'403':{description:'Ngoài phạm vi được phép'},'404':{description:'Lời mời hoặc đường dẫn không còn hiệu lực'}}}}
}
fs.writeFileSync('docs/defense-v2_2/qa/CLASSROOM_GATEWAY_OPENAPI.json',JSON.stringify(gateway,null,2)+'\n')
console.log('Updated 3 request schemas;',schemas.map(s=>s.oneOf?.length),Object.keys(gateway.paths))
