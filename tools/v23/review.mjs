// Private, non-evidential contact sheet for visual inspection only.
import fs from 'node:fs'
import path from 'node:path'
import {PNG} from 'pngjs'
import {privateRoot,abs} from '../../scripts/v23/config.mjs'
const [directory,offset,size,columns,width='480',height='260']=process.argv.slice(2)
const dir=abs('artifacts/qa/defense-v2_3',directory)
if(!dir.startsWith(abs('artifacts/qa/defense-v2_3')+path.sep))throw Error()
const items=fs.readdirSync(dir,{recursive:true}).filter(x=>x.endsWith('.png')).sort().slice(+offset,+offset+(+size))
const cols=+columns,w=+width,h=+height
if(!items.length)throw Error('Empty')
const page=new PNG({width:w*cols,height:h*Math.ceil(items.length/cols)})
page.data.fill(210)
items.forEach((x,i)=>{
 const png=PNG.sync.read(fs.readFileSync(path.join(dir,x)))
 const f=Math.min((w-5)/png.width,(h-5)/png.height,1)
 const x0=(i%cols)*w+Math.floor((w-f*png.width)/2),y0=Math.floor(i/cols)*h+Math.floor((h-f*png.height)/2)
 for(let y=0;y<Math.floor(f*png.height);y++)for(let x=0;x<Math.floor(f*png.width);x++){
 const a=4*(Math.floor(y/f)*png.width+Math.floor(x/f)),b=4*((y+y0)*page.width+x+x0)
 page.data.writeUInt32LE(png.data.readUInt32LE(a),b)
 }
})
console.log(items.map(x=>path.basename(x)).join(' '))
fs.writeFileSync(path.join(privateRoot,'review.png'),PNG.sync.write(page))
