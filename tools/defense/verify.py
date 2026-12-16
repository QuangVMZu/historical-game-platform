"""Read-only verification by default. Pass --index plus a unique output path to catalog a new set."""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import cv2
import datetime as dt

root = Path('artifacts/qa/defense-v2')
doc = Path('docs/defense-v2')
parser = argparse.ArgumentParser()
parser.add_argument('out',type=Path)
parser.add_argument('--index', action='store_true')
parser.add_argument('--media-only', action='store_true')
args = parser.parse_args()
target = args.out
if args.index:
    target.mkdir(parents=True,exist_ok=True)
    if (target/'files.json').exists():
        raise SystemExit('Provide a new output path.')
else:
    assert (target/'files.json').is_file()
cv2.setNumThreads(1)
issues = []
def check(value, detail):
    if not value:
        issues.append(detail)
def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()
def sha(data):
    return hashlib.sha256(data).hexdigest()
def load(file, default=None):
    if not file.is_file():
        return default
    return json.loads(file.read_text(encoding='utf-8-sig'))
def save(file,obj):
    file.write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
def now():
    return dt.datetime.now().astimezone().isoformat()
def utc(path):
    return dt.datetime.fromtimestamp(path.stat().st_mtime,dt.UTC).isoformat()
def read_rows(name):
    with (doc/'qa'/name).open('r',encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))
def ids(rows,col):
    unique={r[col] for r in rows}
    check(len(unique)==len(rows) and '' not in unique and len(rows)>0,'Duplicate/empty '+col)
    return unique
def evidence_ref(loc):
    fname = loc.split('#')[0].strip()
    return fname and Path(fname).exists() and not Path(fname).is_absolute()
def media(path):
    if path.suffix.lower()=='.png':
        im=cv2.imread(str(path),cv2.IMREAD_UNCHANGED)
        if im is None or not im.size:
            issues.append('unreadable '+str(path))
            return {}
        check(im.std()>0.25 and im.shape[0]>0,'blank '+str(path))
        return {'width':im.shape[1],'height':im.shape[0]}
    cap=cv2.VideoCapture(str(path))
    try:
        fps=cap.get(cv2.CAP_PROP_FPS)
        total=int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        width=int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height=int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        ok,frame=cap.read()
        check(ok and frame is not None and fps>0 and total>0,'video '+str(path))
        samples=[]
        for i in [0.2,0.5,0.85]:
            if total<=0: continue
            cap.set(cv2.CAP_PROP_POS_FRAMES,int(total*i))
            ret,pic=cap.read()
            if ret: samples.append(sha(pic.tobytes())[:20])
        check(bool(samples),'video seek '+str(path))
        return {'width':width,'height':height,'fps':fps,'frames':total,'seconds':total/fps if fps else 0,'sampleHashes':samples}
    finally:
        cap.release()
def convert(v):
    if isinstance(v,dict):
        return str(v.get('width','?'))+'×'+str(v.get('height','?'))
    if isinstance(v,list): return '×'.join(map(str,v))
    return str(v or '')
def sequence(v):
    return v if isinstance(v,list) else []
def records(p):
    data=load(p,[])
    if isinstance(data,dict): data=data.get('reviews',data.get('images',[]))
    return data if isinstance(data,list) else []
def index_media(files):
    seen=load(doc/'qa'/'INSPECTIONS.json',{})
    for row in records(root/'P03/CMS_VISUAL_REVIEW.json'):
        seen[(root/'P03'/row['path']).as_posix()]=row
    for run in load(root/'P07/legacy-evidence-20261215/index.json',{}).get('runs',[]):
        for item in run['inspected']:
            seen[(root/'P07'/run['name']/item['key']).as_posix()]={'test':'J10','review':'REVIEWED','reviewer':'AI','comment':item['observation'],'browser':item['source'].get('browserDeviceViewport','Playwright')}
    table=[]
    for file,m in files.items():
        if 'width' not in m: continue
        path=Path(file)
        parts=path.relative_to(root).parts
        phase,run=parts[:2]
        folder=root/phase/run
        proof=next((folder/f for f in ['browser.json','controls.json','resilience.json','perf.json','result.json','baseline.json','run.json'] if (folder/f).exists()),None)
        data=load(proof,{}) if proof else {}
        if not isinstance(data,dict): data=load(folder/'run.json',{})
        rec={}
        if phase=='P00' and run=='visual1':
            hit=next((q for q in data.get('screens',[]) if path.stem.endswith('-'+str(q['width']))),None)
            if hit:rec.update({'viewport':hit,'dpr':1,'browser':data['version'],'at':hit['time'],'route':'/tutorial'})
        for row in [*records(folder/'reviews.json'),*records(folder/'visual-review.json'),*sequence(data.get('captures')),*sequence(data.get('images')),*sequence(data.get('shots'))]:
            if isinstance(row,dict) and Path(row.get('file') or row.get('path') or '').name==path.name:
                rec.update(row)
        if file in seen: rec.update(seen[file])
        if rec.get('source') and not isinstance(rec['source'],str):rec['source']='run:'+phase+'/'+run
        reviewmeta=load(folder/'metadata.json',{}).get(path.relative_to(folder).as_posix(),{})
        if reviewmeta and not rec.get('browser'):rec['browser']=reviewmeta.get('browserDeviceViewport')
        origin=load(folder/'run.json',{})
        if isinstance(origin,dict):rec.setdefault('source',origin.get('source') or origin.get('build'))
        groups={('P00','visual1'):'P00/baseline',('P01','phone1'):'P01/slice2',('P01','wide1'):'P01/slice2',('P02','journey1'):'P02/build2',('P05','retry1'):'P04/integrated',('P05','roster2'):'P07/build4',('P07','keys1'):'P04/integrated',('P07','account1'):'P07/build6'}
        folderId=groups.get((phase,run))
        if folderId: rec['source']=load(root/folderId/'source.json',{}).get('sum',folderId)
        if phase=='P09' and not rec.get('source'):
            ref='release' if run in ['lost7','journey2'] else 'final'
            rec['source']=load((root/'P09'/ref)/'bundle.json',{}).get('id')
        if phase=='P07' and run.startswith('lost'): rec['source']=rec.get('source') or ('P07/build6' if run in ('lost1','lost2','lost3') else 'dev/'+run)
        reviewed=rec.get('review')=='REVIEWED' and bool(rec.get('comment') or rec.get('observed'))
        if rec.get('sha256'): check(rec['sha256']==m['sha256'],'stale visual '+file)
        vis={'P00':'VIS-01','P01':'VIS-01','P02':'VIS-02','P03':'VIS-07','P04':'VIS-03','P05':'VIS-03' if 'roster' in run else 'VIS-02','P06':'VIS-06','P07':'VIS-08','P08':'VIS-06','P09':'VIS-02'}.get(phase)
        if re.search(r'replay|rank|result|history',file) and phase not in ['P06','P03']:vis='VIS-05'
        if re.search(r'-graded|-selected|-open|quiz|confirm-skip|recovered|pending',file):vis='VIS-04'
        at=rec.get('at') or utc(path)
        if not isinstance(at,str) or len(at)<10:at=utc(path)
        src=rec.get('source') or rec.get('build') or data.get('build') or data.get('source') or 'run:'+phase+'/'+run
        viewport=convert(rec.get('viewport') or data.get('viewport')) or str(m['width'])+'×'+str(m['height'])+' px'
        row=['EV-'+sha(file.encode())[:16],rec.get('requirement') or rec.get('visual') or vis,rec.get('test') or phase+'/'+run,at,src,rec.get('browser') or data.get('browser') or 'xem run',viewport,rec.get('dpr') or data.get('dpr') or '',rec.get('route') or '',rec.get('fixture') or 'demo',rec.get('state') or path.stem,rec.get('expected') or 'Giải mã được',rec.get('comment') or rec.get('observed') or 'Kiểm tự động bằng OpenCV','REVIEWED' if reviewed else 'CAPTURED',(rec.get('reviewer') or 'AI') if reviewed else '',file,m['sha256'],m.get('seconds','')]
        table.append(row)
    with (doc/'qa/VISUAL_EVIDENCE_REGISTER.csv').open('w',newline='',encoding='utf-8') as f:
        w=csv.writer(f)
        w.writerow('evidenceId,requirement,test,at,source,browser,viewport,dpr,route,fixture,state,expected,observed,review,reviewer,file,sha256,seconds'.split(','))
        w.writerows(table)
    print('media',len(table),'reviewed',sum(r[13]=='REVIEWED' for r in table))
index={}
# Historical V1 evidence and captured V2 data are never overwritten.
def skip(p):
    return p.name in {'SHA256SUMS.txt','evidence-index.json','command.log','files.json'} or target in p.parents or p.suffix=='.log'
for phase in sorted(root.glob('P[0-9][0-9]')):
    for run in sorted(phase.iterdir()):
        if not run.is_dir() or run==target or (run/'files.json').is_file():continue
        sub={}
        for path in sorted(run.rglob('*')):
            if not path.is_file() or skip(path):continue
            entry={'sha256':digest(path),'bytes':path.stat().st_size}
            if 'coverage' not in path.parts and path.suffix.lower() in ['.png','.webm','.mp4']:
                entry.update(media(path))
            index[path.as_posix()]=entry
            sub[path.relative_to(run).as_posix()]=entry
        if args.index and sub and not args.media_only:
            # Only generated inventories. The checksum list covers immutable data, not itself.
            machine=run/'evidence-index.json'
            if not machine.exists() or load(machine,{}).get('generator')=='defense-v2':
                save(machine,{'generator':'defense-v2','id':str(phase.name)+'/'+run.name,'files':sub})
                sums=run/'SHA256SUMS.txt'
                sums.write_text(''.join(v['sha256']+'  '+k+'\n' for k,v in sub.items()),encoding='utf-8')
        if not args.index and sub:
            machine=load(run/'evidence-index.json',{})
            check(machine.get('files')==sub,'stale index '+str(run))
            sums=run/'SHA256SUMS.txt'
            check(sums.exists() and sums.read_text(encoding='utf-8')==''.join(v['sha256']+'  '+k+'\n' for k,v in sub.items()),'checksums '+str(run))
if args.index:
    index_media(index)
    save(target/'files.json',index)
else:
    check(load(target/'files.json')==index,'changed evidence or new run')
if not args.media_only:
    visuals=read_rows('VISUAL_EVIDENCE_REGISTER.csv')
    ids(visuals,'evidenceId')
    for r in visuals:
        check(r['file'] in index and r['sha256']==index[r['file']]['sha256'],'visual '+r['file'])
        if r['review']=='REVIEWED':check(r['observed'] and r['reviewer'],'empty review '+r['file'])
    for n in range(1,9):
        check(any(r['requirement']=='VIS-%02d'%n and r['review']=='REVIEWED' for r in visuals),'VIS-%02d'%n)
    matrix=read_rows('API_TEST_MATRIX.csv')
    check(ids(matrix,'operationId')=={r['id'] for r in load(doc/'qa/OPERATION_INVENTORY.json')['list']},'operations')
    for r in matrix:
        check(r['status']=='PASS' and evidence_ref(r['evidence']),'operation '+r['operationId'])
    for r in read_rows('PERMISSION_MATRIX.csv'):
        check(r['result']=='PASS' and evidence_ref(r['evidence']),'permission '+r['evidence'])
    cases=read_rows('REQUIREMENTS_TRACEABILITY_MATRIX.csv')
    ids(cases,'id')
    for row in cases:
        check(row['status'] in ('PASS','FAIL','NOT_RUN','BLOCKED','N/A'),'unknown outcome '+row['id'])
        if row['status']=='PASS':
            check(evidence_ref(row['evidence']) and row['result'] and evidence_ref(row['module']),'unproven '+row['id'])
    for code in ['J%02d'%n for n in range(1,16)]:check(any(row['id']==code for row in cases),'missing '+code)
    for n in range(10):
        path=doc/'reports'/('P%02d_ACCEPTANCE_VI.md'%n)
        check(path.is_file() and [int(k) for k in re.findall(r'^## (\d+)\.',path.read_text(encoding='utf-8'),re.M)]==list(range(1,16)),'sections '+str(path))
    for f in [*doc.rglob('*.md'),Path('README.md')]:
        for url in re.findall(r'\]\(([^)\n]+)\)|^\[[^\]]+\]:\s+(\S+)',f.read_text(encoding='utf-8'),re.M):
            link=(url[0] or url[1]).split('#')[0]
            if re.match(r'https?://',link) or not link:continue
            check(not Path(link).is_absolute() and (f.parent/link).exists(),str(f)+' -> '+link)
    baseline=load(target/'source.json',{})
    for path,expected in baseline.get('hashes',{}).items():
        if path.startswith('docs/') or path.endswith('.md'):continue
        check(Path(path).is_file() and digest(Path(path))==expected,'changed source '+path)
    check(baseline.get('sum'),'no source fingerprint')
    report=load(target/'bundle.json',{})
    check(report.get('source')==baseline.get('sum') and not report.get('missing'),'source to build')
    check(len([p for p in index if p.endswith('/test.json')])>0,'no suite reports')
    verified = load(root/'P09/unit4/package-coverage.json',{})
    if verified:
        check(not verified['failures'],'per-module coverage')
        check(all(verified['global'][k]['pct']>=v for k,v in {'lines':90,'functions':90,'statements':90,'branches':85}.items()),'aggregate coverage')
    else:issues.append('missing final coverage')
    for p in root.glob('P09/journey*/browser.json'):
        journey=load(p)
        if len(journey.get('waves',[]))==15 and journey.get('reconciliation'):
            total=sum(w['elapsed'] for w in journey['waves'])/1000
            check(any(v.get('seconds',0)>=total-0.1 for k,v in index.items() if Path(k).is_relative_to(p.parent)),'short gameplay recording '+str(p))
    for case in cases:
        if case['status']!='PASS':continue
        p=Path(case['evidence'].split('#')[0])
        if not p.is_relative_to(root) or not p.exists():continue
        folder=Path(*p.parts[:len(root.parts)+2])
        origin=load(folder/'run.json',{})
        if 'exitCode' in origin:
            check(str(origin['exitCode'])=='0','nonzero exit '+case['id'])
        if 'status' in origin:check(origin['status'] not in ('FAIL','BLOCKED','NOT_RUN'),'failed run '+case['id'])
    for path,expected in load(target/'build.json',{}).items():
        if '/dist/' in path and path.endswith('/index.html'):
            check(expected==digest(Path(path)),'wrong page entry')
    for path,expected in load(target/'build.json',{}).items():
        check(Path(path).is_file() and digest(Path(path))==expected,'stale build '+path)
    check((target/'build.json').is_file(),'no build manifest')
    for p in doc.rglob('*'):
        if p.is_file() and p.name!='EXECUTION_STATE.json':
            check(p.stat().st_size>0,str(p))
stats={'at':now(),'files':len(index),'images':sum(f.endswith('.png') and 'width' in index[f] for f in index),'videos':sum(f.endswith('.webm') for f in index),'failures':issues}
if args.index:save(target/'audit.json',stats)
print(json.dumps(stats,ensure_ascii=False)[:2600])
sys.exit(int(bool(issues)))
