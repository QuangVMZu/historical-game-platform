"""File-only final gate. The manifest and its check receipt are deliberately outside the hash set."""
from pathlib import Path
from datetime import datetime,timezone,timedelta
import json, re, sys, csv, urllib.parse, hashlib
root=Path.cwd()
doc=Path('docs/defense-v2_3')
qa=doc/'qa'
ev=Path('artifacts/qa/defense-v2_3')
index=qa/'MANIFEST_SHA256.json'
receipt=qa/'INTEGRITY_CHECK.json'
read=lambda p:json.loads(p.read_text('utf-8-sig'))
def sha(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def relative(path):return path.relative_to(root).as_posix() if path.is_absolute() else path.as_posix()
def table(file):
    with (qa/file).open(encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))
def inputs():
    items=set()
    for start in [ev,doc,Path('tools/v23'),Path('config'),Path('scripts/v23')]:
        for p in start.rglob('*'):
            if not p.is_file() or p in [index,receipt] or '__pycache__' in p.parts:continue
            assert not ({'.local','private','node_modules'}&set(p.parts)),str(p)
            items.add(p.as_posix())
    items.add('docs/api/openapi-v23.yaml')
    diff=read(qa/'SOURCE_DIFF.json')
    for k in ['changed','addedInScope']:items.update(diff[k].keys())
    items.update(read(ev/'P02/build2/build.json')['items'].keys())
    items.add('MASTER_PROMPT_V2_3_ONLINE_MULTIPLAYER_EN.md')
    assert not any('.local/' in f or 'accounts.json' in f or '.env.local' in f for f in items)
    return sorted(items)
def links():
    checked=0;missing=[]
    count=0
    for p in doc.rglob('*.md'):
        s=p.read_text('utf-8-sig');count+=1
        for link in re.findall(r'\]\(([^)\n]+)\)',s):
            href=urllib.parse.unquote(link.strip('<>').split('#')[0])
            if not href or re.match('^(https?://|mailto:)',href):continue
            dest=(p.parent/href).resolve()
            if not dest.is_relative_to(root) or '.local' in dest.parts or (not dest.exists() and dest not in [index.resolve(),receipt.resolve()]):
                missing.append((p.name,href))
            checked+=1
    return {'count':checked,'markdown':count,'missing':missing}
def verify_control():
    manifest=read(index)
    assert list(manifest['files'])==inputs(),'Input list differs'
    for name,info in manifest['files'].items():
        assert Path(name).stat().st_size==info['bytes'] and sha(Path(name))==info['sha256'],name
    print('Verified',len(manifest['files']),'files',sha(index))
    return len(manifest['files'])
if '--verify' in sys.argv:
    n=verify_control()
    assert read(receipt)['manifestSHA256']==sha(index)
    sys.exit(0)
refs=links()
print('links',refs['count'],'broken',len(refs['missing']),refs['missing'][:8])
if '--links' in sys.argv:sys.exit(0 if not refs['missing'] else 1)
assert not refs['missing']
reports=list((doc/'reports').glob('P??_ACCEPTANCE_VI.md'))
assert len(reports)==12
for p in reports:
    n=len(re.findall('^## [0-9]+[.)]',p.read_text('utf-8'),re.M))
    assert n==13,(p,n)
for f in ['FINAL_SYSTEM_ACCEPTANCE_REPORT_VI.md','FINAL_QA_AND_EVIDENCE_INDEX_VI.md']:assert (doc/'reports'/f).is_file()
for f in ['LOCAL_START_STOP_VI.md','TEACHER_AND_STUDENT_GUIDE_VI.md','IMPLEMENTATION_PLAN_VI.md','EXECUTION_STATE.json','CONFIGURATION_MATRIX_VI.md','HYBRID_READINESS_VI.md','ARCHITECTURE_AND_DATA_FLOW_VI.md','LOGIN_DIAGNOSIS_VI.md']:assert (doc/f).is_file()
api=read(qa/'OPERATION_INVENTORY.json')
matrix=table('API_TEST_MATRIX.csv')
assert len(matrix)==api['counts']['rowCount']
assert len(set((t['caseId'],t['operationId']) for t in matrix))==len(matrix),'duplicate label'
assert len(set(t['requestId'] for t in matrix))==len(set(t['caseId'] for t in matrix))==api['counts']['observations']
assert all(t[k] for t in matrix for k in t),[(i,k)for i,t in enumerate(matrix) for k in t if not t[k]][:20]
for tab,col in [('API_TEST_MATRIX.csv','evidencePath'),('RUN_REGISTER.csv','evidencePath'),('SCREENSHOT_INDEX.csv','path'),('REGRESSION_REGISTER.csv','evidencePath')]:
    for row in table(tab):
        if not row[col] and row.get('status') in ['BLOCKED','NOT_RUN']:continue
        file=Path(row[col].split('#')[0])
        assert file.is_file() and file.is_relative_to(ev),file
assert len(table('RUN_REGISTER.csv'))==read(qa/'RUN_COUNTS.json')['attempts']['planned']
assert len(table('SCREENSHOT_INDEX.csv'))==len(list(ev.rglob('*.png')))
assert read(qa/'PRIVACY_CHECK.json')['status']=='PASS'
assert read(qa/'PORT_INVENTORY.json')['final']=='STOPPED'
assert read(doc/'EXECUTION_STATE.json')['cleanup']=='STOPPED'
values={k:{'sha256':sha(Path(k)),'bytes':Path(k).stat().st_size} for k in inputs()}
index.write_text(json.dumps(dict(algorithm='SHA-256',files=values),ensure_ascii=False,indent=2)+'\n','utf-8')
n=verify_control()
receipt.write_text(json.dumps(dict(status='PASS',at=datetime.now(timezone(timedelta(hours=7))).isoformat(),hashes=n,bytes=sum(v['bytes'] for v in values.values()),phaseReports=len(reports),links=refs,manifestSHA256=sha(index),excluded=['MANIFEST_SHA256.json','INTEGRITY_CHECK.json','private storage','historical versions'],images=len(table('SCREENSHOT_INDEX.csv')),labels=len(matrix),observations=api['counts']['observations']),indent=2)+'\n','utf-8')
