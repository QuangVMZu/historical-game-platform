// Build a stand-alone, local QA tool from the actual deployed files.
// The inspector can be opened with file://, without a server or account.
import fs from 'node:fs'
import path from 'node:path'
export function inspector(directory) {
  const root = 'apps/web/public'
  const catalog = JSON.parse(fs.readFileSync(root + '/assets/manifests/asset-manifest.json'))
  const data = catalog
    .filter((e) => e.kind === 'sheet')
    .map((e) => ({
      ...e,
      data: 'data:image/webp;base64,' + fs.readFileSync(root + e.uri).toString('base64'),
    }))
  const ui = `<!doctype html><html lang="vi"><meta charset="UTF-8"><title>Phòng vẽ · Hành Trình Thống Nhất</title>
 <style>body{margin:4vw auto;padding:14px;max-width:1100px;background:#10271f;color:#ffedbd;font:18px/1.5 system-ui}button,select{padding:12px;background:#214c3b;color:inherit;border:1px solid #856d4f;font:inherit;border-radius:10px}button:hover{background:#285943}canvas{width:100%;border-radius:12px;background:#d1aa7247}p{color:#eee6cc}</style>
 <h1>Xưởng mô hình phòng thủ</h1>
 <label>Nhóm <select id="group"></select></label>
 <label>Hoạt ảnh <select id="pose"><option value="idle">Nghỉ</option><option value="active">Hoạt động</option></select></label>
 <button id="prev" type="button">Khung trước</button>
 <button id="play" type="button">Tạm dừng</button>
 <button id="next" type="button">Khung sau</button>
 <p id="info"></p>
 <canvas width="1056" height="388"></canvas>
 <p>Bấm Tạm dừng trước khi so khung. Tất cả cấp cùng dùng một chỉ số thời gian. Hướng của đối thủ chạy theo chiều kim đồng hồ từ phải sang dưới. Các hình này đọc trực tiếp từ bộ khung của bản dựng.</p>
 <script>
 const data=${JSON.stringify(data)}
 const q=s=>document.getElementById(s), canvas=document.querySelector('canvas'),pen=canvas.getContext('2d'),pic=new Image()
 let i=0,playing=true,clip
 data.forEach((d,k)=>q('group').add(new Option(d.id,k)))
 function draw(){
  if(!pic.complete||!pic.naturalWidth)return
  const many=clip.scope==='opponent',idle=clip.scope==='friendly'&&q('pose').value==='idle'
  const len=clip.columns===8?8:idle?5:6,size=clip.width/clip.columns,fr=((i%len)+len)%len,step=many?260:352,dim=many?174:292
  const title=many?['Đông','Đông Nam','Nam','Tây Nam','Tây','Tây Bắc','Bắc','Đông Bắc']:clip.scope==='base'?['Toàn vẹn','Hư hại','Nguy cấp']:['Cấp 1','Cấp 2','Cấp 3']
  pen.clearRect(0,0,canvas.width,canvas.height)
  pen.textAlign='center';pen.font='600 19px sans-serif';pen.fillStyle='#fff0bd'
  for(let j=0;j<clip.rows;j++){
   const x=(j%4+.5)*step,y=Math.floor(j/4)*191
   pen.drawImage(pic,(clip.columns===11&&!idle?fr+5:fr)*size,j*size,size,size,x-dim/2,y,dim,dim)
   pen.fillText(title[j],x,y+dim+8)
  }
  q('info').textContent=clip.uri+' · Khung '+(fr+1)+'/'+len+' · '+clip.width+'×'+clip.height+' · '+clip.bytes+' byte'
 }
 function load(){i=0;clip=data[q('group').selectedIndex];q('pose').disabled=clip.scope!=='friendly';pic.src=clip.data}
 const toggle=b=>{playing=b;q('play').textContent=b?'Tạm dừng':'Phát'}
 q('group').onchange=load;q('pose').onchange=()=>{i=0;draw()}
 q('play').onclick=()=>toggle(!playing)
 q('prev').onclick=()=>{toggle(false);i--;draw()}
 q('next').onclick=()=>{toggle(false);i++;draw()}
 pic.onload=draw
 load();setInterval(()=>{if(playing){i++;draw()}},100)
 </script></html>`
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(path.join(directory, 'inspector.html'), ui)
}
if (process.argv[1]?.endsWith('inspector.mjs')) inspector(process.env.QA_DIR || '.local/inspector')
