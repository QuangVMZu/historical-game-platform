"""Build independent run, regression and visual registers without editing original evidence."""
import csv, json, re, hashlib, sys
from datetime import datetime,timezone
from pathlib import Path
from collections import Counter
from PIL import Image
ev=Path('artifacts/qa/defense-v2_3')
doc=Path('docs/defense-v2_3')
qa=doc/'qa'
read=lambda p:json.loads(p.read_text('utf-8-sig'))
def digest(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def raw(p):
    b=p.read_bytes();return b.decode('utf-16' if b.startswith(b'\xff\xfe') else 'utf-8-sig','replace')
def save(n,x):(qa/n).write_text(json.dumps(x,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
def write(n,rows,keys=None):
    with (qa/n).open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=keys or list(rows[0]),extrasaction='ignore',quoting=csv.QUOTE_ALL)
        w.writeheader()
        for v in rows:
            w.writerow({k:(json.dumps(i,ensure_ascii=False) if isinstance(i,(list,dict)) else i) for k,i in v.items()})
b1,b2=[read(ev/f'P02/build{i}/build.json')['buildId'] for i in [1,2]]
first=read(ev/'P02/build2/run.json')['end']
def stamp(value):
    return datetime.fromisoformat(value.replace('Z','+00:00')).timestamp()
def ref(p):return p.as_posix()
register=[]
for folder in sorted(ev.glob('P??/*')):
    if not folder.is_dir():continue
    phase=folder.parent.name
    files=[f for f in folder.glob('*') if f.is_file()]
    run=folder.name
    source=None
    for name in ('run.json','result.json','scan.json','checks.json','rows.json','code.json','tests.json','vitest.log','command.log'):
        if (folder/name).is_file():
            source=folder/name;break
    if source is None:
        if files:raise ValueError(folder)
        continue
    data=read(source) if source.suffix=='.json' else {}
    if isinstance(data,list):
        data={'status':'PASS' if data and all(row['status']=='PASS' for row in data) else 'FAIL','buildId':data[0].get('buildId')}
    if source.name=='code.json':
        data['status']='PASS' if all(data[k]==0 for k in ('typecheck','eslint','prettier'))else 'FAIL'
    elif source.name=='tests.json':
        data['status']='PASS' if data.get('numTotalTests')==data.get('numPassedTests') else 'FAIL'
    elif source.name=='vitest.log':
        data['status']='PASS' if re.search(r'Tests\s+\d+ passed \(\d+\)',raw(source)) else 'FAIL'
    status=data.get('status')
    if status is None and 'exitCode' in data:status='PASS' if data['exitCode']==0 else 'FAIL'
    if status in ('RUNNING',None):status='BLOCKED'
    start=data.get('start') or data.get('started') or data.get('begin') or data.get('at')
    end=data.get('end') or data.get('finished') or data.get('ended')
    when=source.stat().st_mtime
    elapsed=data.get('durationMs')
    if isinstance(start,str) and isinstance(end,str):
        try:
            when=stamp(start)
            if elapsed is None:elapsed=round(1000*(stamp(end)-when),2)
        except ValueError:pass
    bid=data.get('buildId') or data.get('build')
    if phase=='P00':bid='P00/baseline.json'
    if run.startswith('build') and (folder/'build.json').is_file():bid=read(folder/'build.json')['buildId']
    if not bid and (folder/'retention.json').is_file():bid=read(folder/'retention.json').get('buildId')
    if not bid:
        match=re.search(r'(?:STARTING (?:test|local|hybrid-local) demo-[a-z0-9-]+ |"buildId":\s*")([0-9a-f]{64})',raw(folder/'command.log')) if (folder/'command.log').exists() else None
        if match:bid=match[1]
    basis='evidence'
    if not bid:
        basis='phase-context only'
        bid=b2 if when>=stamp(first) else b1 if when>=stamp(read(ev/'P02/build1/run.json')['start']) else 'P00/baseline.json'
    register.append(dict(id=phase+'/'+run,phase=phase,status=status,buildId=bid,buildSource=basis,start=start or '',end=end or '',durationMs=elapsed if elapsed is not None else '',exitCode=data.get('exitCode',''),command=data.get('command',''),evidencePath=ref(source)))
assert len(register)==len({i['id'] for i in register})
write('RUN_REGISTER.csv',register)
def stats(values):
    d=Counter(values);planned=sum(d.values());app=planned-d['N/A'];done=d['PASS']+d['FAIL']
    return dict(planned=planned,applicable=app,executed=done,passed=d['PASS'],failed=d['FAIL'],blocked=d['BLOCKED'],notRun=d['NOT_RUN'],na=d['N/A'],execution=round(100*done/app,2) if app else None,passRate=round(100*d['PASS']/done,2) if done else None)
def subsets(pattern):
    values=[x for x in register if re.search(pattern,x['id'])]
    return [x for x in values if x['buildId']==b2] or values
reg=[]
def regression(label,scope,pattern,req):
    data=subsets(pattern)
    best=next((x for x in reversed(data) if x['status']=='PASS'),data[-1] if data else {})
    reg.append(dict(caseId=label,requirementId=req,scope=scope,status=best.get('status','NOT_RUN'),evidencePath=best.get('evidencePath',''),buildId=best.get('buildId','')))
for j,n in enumerate(['login','full','authoring','invite','two rooms','recovery','persistence'],1):
    label=f'J0{j}'
    regex=label+('-full-' if j==2 else '-') if j!=7 else 'P03/retention[2-9]$'
    regression(label,n,regex,['R02','R05','R05','R06','R06','R06','R03'][j-1])
for t in ['tutorial','mobile','retry']:regression('J02-'+t,t,'J02-'+t+'-','R05')
for l in ['L10','L2R','L45','L40','L50','LNET']:regression(l,'classroom','/'+l+'-','R09')
for name,pattern,req in [('RULES','api-rules-','R07'),('P07-HTTP','P07/http-','R07'),('P07-cross','P07/cross-','R07'),('PRINT','P07/print-','R07'),('TLS','P08/tls-','R04'),('PROXY','P08/adapter-','R04'),('OFFLINE','P08/bundle-','R04'),('CONFIG','P02/config2','R03'),('UNIT','P09/unit[3-9]','R08'),('RESTORE','P03/retention[2-9]','R05'),('OUTAGE','P04/outage','R04'),('CYCLE','P11/lifecycle','R03')]:
    regression(name,name,pattern,req)
write('REGRESSION_REGISTER.csv',reg)
shots={}
for title in ['WEB_VISUAL_INDEX','SOLO_VISUAL_INDEX','CLASSROOM_VISUAL_REVIEW','OPERATOR_VISUAL_INDEX']:
    p=qa/(title+'.json')
    if p.exists():
        for item in read(p):
            name=item['path'].replace(chr(92),'/')
            assert name not in shots,name
            shots[name]=item
if '--check' in sys.argv:
    for path in ev.rglob('*.png'):
        file=ref(path)
        with Image.open(path) as im:
            size=im.size
            im.verify()
        if file not in shots:
            shots[file]={'path':file,'state':path.stem,'caseId':path.parent.name,'sha256':digest(path),'review':'CAPTURED','verdict':'NOT_RUN','caption':'Ảnh bổ trợ, không dùng để xác nhận giao diện','viewport':{'pixels':size}}
    for name,s in shots.items():
        assert Path(name).is_file() and s['sha256']==digest(Path(name)),name
    write('SCREENSHOT_INDEX.csv',list(shots.values()),'runId caseId profile browser actor viewport dpr throttle state buildId caption path sha256 review finding verdict'.split())
    body=['# Chỉ mục ảnh chụp thực tế','Các tệp gốc chỉ được đọc để đối chiếu. CAPTURED chỉ có nghĩa là đã chụp. Nhận xét nằm cạnh từng ảnh được xem.','| Trạng thái | Màn hình | Kiểm tra | Ghi nhận |','|---|---|---|---|']
    for name,s in sorted(shots.items()):
        link='../../../'+name.replace(' ','%20')
        body.append('| '+str(s.get('caseId',''))+' | ['+s.get('state','Xem')+']('+link+') | '+str(s.get('verdict','NOT_RUN'))+' | '+(s.get('finding') or s.get('caption') or '').replace('|','/').replace('\n',' ')+' |')
    (qa/'SCREENSHOTS_VI.md').write_text('\n\n'.join(body[:2])+'\n\n'+'\n'.join(body[2:])+'\n',encoding='utf-8')
summary={'attempts':stats(i['status'] for i in register),'regressionGroups':stats(i['status'] for i in reg),'screenshots':stats(i.get('verdict','NOT_RUN') for i in shots.values()),'phaseAttempts':{n:stats(i['status'] for i in register if i['phase']==n) for n in sorted(set(x['phase'] for x in register))}}
save('RUN_COUNTS.json',summary)
print('attempts, check groups, image states',summary['attempts'],summary['regressionGroups'],summary['screenshots'])
print([x['id'] for x in register if x['status']=='BLOCKED'])
