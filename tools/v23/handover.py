"""Reconcile release gates using only closed, local receipts. Run after tools/v23/ports.py."""
import csv, json, hashlib, re
from pathlib import Path
from collections import Counter
qa=Path("docs/defense-v2_3/qa")
ev=Path("artifacts/qa/defense-v2_3")
doc=qa.parent
read=lambda p:json.loads(p.read_text('utf-8-sig'))
def save(n,v):(qa/n).write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n','utf-8')
def table(n):
    with (qa/n).open(encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))
def stats(t):
    c=Counter(t)
    assert set(c)<=set(['PASS','FAIL','BLOCKED','NOT_RUN','N/A'])
    n=sum(c.values());app=n-c['N/A'];ran=c['PASS']+c['FAIL']
    return dict(planned=n,applicable=app,executed=ran,passed=c['PASS'],failed=c['FAIL'],blocked=c['BLOCKED'],notRun=c['NOT_RUN'],na=c['N/A'],execution=round(100*ran/app,2) if app else None,passRate=round(100*c['PASS']/ran,2) if ran else None)
run={x['id']:x for x in table('RUN_REGISTER.csv')}
reg={x['caseId']:x for x in table('REGRESSION_REGISTER.csv')}
assert len(reg)==28 and len(run)==len(table('RUN_REGISTER.csv'))
bid=read(ev/'P02/build2/build.json')['buildId']
def check(key):
    assert run[key]['status']=='PASS' and run[key]['buildId']==bid,key
    return run[key]['evidencePath']
def ref(key):
    assert reg[key]['status']=='PASS' and reg[key]['buildId']==bid,(key,reg[key])
    return reg[key]['evidencePath']
for label in reg:ref(label)
assert read(qa/'SOURCE_DIFF.json')['buildId']==bid
op=read(qa/'OPERATION_INVENTORY.json')
cover=read(qa/'COVERAGE.json')
assert op['status']==cover['status']=='PASS' and op['buildId']==bid==cover['buildId']
assert op['counts']['rowCount']==len(table('API_TEST_MATRIX.csv'))
assert len(table('OPERATIONS.csv'))==op['counts']['operations']
inventory=read(qa/'PORT_INVENTORY.json')
assert inventory['final']=='STOPPED'
configs=read(ev/'P02/config2/checks.json')
offline=read(ev/'P08/bundle-1797339940738/checks.json')
assert configs['status']==offline['status']=='PASS' and offline['active'] is False
assert run['P11/hosting']['exitCode']=='0'
public={}
for profile in ['local','test','hybrid-local']:
    source=read(Path('.local/v23/runtime')/profile/'instance.json')
    assert source['state']=='STOPPED' and source['buildId']==bid
    assert source['origin'].startswith('http://127.0.0.1:') and source['projectId'].startswith('demo-')
    public[profile]={k:source[k] for k in ['state','projectId','origin','ports','buildId','release']}
assert len({v['projectId'] for v in public.values()})==3
save('CONFIG_STATUS.json',dict(buildId=bid,default='local',profiles=public,configuration=check('P02/config2'),checks=len(configs['checks']),managedEnabled=False,disabled=['staging','production'],missing=offline['missingExternal'],hosting=check('P11/hosting'),localTLS=ref('TLS'),officialRouting=offline['liveVercel'],liveFirebase=offline['liveFirebase'],publicConnector=offline['connector']))
guide=(doc/'LOCAL_START_STOP_VI.md').read_text('utf-8-sig')
tested={}
for name in ['start','daily','stop','inspect']:
    src=Path('tools/v23')/(name+'-template.ps1')
    assert src.read_text('utf-8-sig').strip() in guide,name
    tested[name]=hashlib.sha256(src.read_bytes()).hexdigest()
for key in ['operator-idle','operator-repeat-stop','clean-start','clean-room','clean-verify','clean-inspect','clean-info','clean-stop','clean-daily','clean-stop2','operator-start','operator-info','op-original2','op-backup','op-room','operator-stop','operator-daily','op-verify','operator-info2','operator-stop2','operator-restore','operator-restored','op-hist','op-absent','operator-info3','operator-stop3','lifecycle1','qa1','final-scan1','final-scan2']:
    check('P11/'+key)
before,after=[read(ev/'P11'/k/'retention.json')for k in ['op-original2','op-hist']]
assert before['history']==after['history'] and after['historical']['total']==1523
historical=after['historical']
for name in ['clean-room','clean-verify','op-original2','op-room','op-verify','op-absent','op-hist']:
    d=read(ev/'P11'/name/'retention.json')
    assert d['status']=='PASS' and all(v['ok'] for v in d['observations'])
warm=[f for f in (ev/'P11').glob('*/warm.json') if read(f)['status']=='PASS']
assert len(warm) and [room['participants'] for room in read(warm[-1])['rooms']]==[50]
assert read(warm[-1])['rooms'][0]['run']==read(Path(ref('L50')))['run']
assert read(ev/'P11/interrupted/inventory.json')['hosts']==[]
load={}
for label in ['L10','L40','L45','L50','LNET','L2R']:
    row=read(Path(ref(label)))
    assert row['status']=='PASS' and row['suite']==label
    if label[1:].isdigit():
        assert row['http']['command']['http']['p95']<=500 and row['dashboard']['p95']<=2000 and row['recovery']['p95']<=5000
        assert row['wirePeak']==int(label[1:]) and all(row['gate'].values())
    load[label]={k:row[k] for k in ['run','status','profile','mix','durationMs','requests','burstPeak','wirePeak','failures','unexpected5xx','delivered','dashboard','recovery','gate']}
    load[label]['command']=row['http']['command']
    load[label]['evidence']=ref(label)
save('LOAD_SUMMARY.json',dict(buildId=bid,profiles=load,warm=warm[-1].as_posix()))
negative=['N/A' if x['negativeNA'] else 'PASS' if int(x['denied'])>0 else 'NOT_RUN' for x in table('OPERATIONS.csv')]
counts=read(qa/'RUN_COUNTS.json')
counts.update(operations=stats([x['status'] for x in table('OPERATIONS.csv')]),requiredDenials=stats(negative),regression=stats([r['status'] for r in reg.values()]),journeys=stats([reg['J0'+str(i)]['status'] for i in range(1,8)]),classrooms=stats([v['status'] for v in load.values()]),physicalAndLive=stats(['NOT_RUN']*4))
assert counts['regressionGroups']==counts['regression']
verdict=dict(LOCAL_ACCEPTANCE='PASS',HYBRID_LOCAL_REHEARSAL='PASS',HOSTING_CONFIG_OFFLINE=offline['status'],LOCAL_TLS=reg['TLS']['status'],FINAL_PROCESS_STATE=inventory['final'],LIVE_FIREBASE='NOT_RUN',LIVE_VERCEL='NOT_RUN',PUBLIC_TUNNEL='NOT_RUN',CROSS_NETWORK_PHYSICAL_TEST='NOT_RUN',HUMAN_REVIEW='NOT_RUN')
defects=table('DEFECT_REGISTER.csv')
outstanding=[x for x in defects if x['resolution'] in ['OPEN','PENDING']]
assert all(x['impact'].startswith('low') for x in outstanding)
assert all(any(x['evidencePath'] in d['firstEvidence'] for d in defects) for x in run.values() if x['status']=='FAIL')
for d in defects:
    for k in ['firstEvidence','retestEvidence']:
        assert all(Path(x).is_file() for x in d[k].split(' | ') if x)
assert all(run['P09/'+k]['status']=='PASS' for k in ['typecheck4','lint4','unit3','matrix1','install','room-ui4'])
verdict['FORMAT']=run['P09/format5']['status']
verdict['ALL_QUALITY_CRITERIA']='PARTIAL' if outstanding or verdict['FORMAT']!='PASS' else 'PASS'
save('ACCEPTANCE_STATUS.json',dict(buildId=bid,controls=verdict,counts=counts,scope='Functional local gates. Visual and formatting findings retained separately. No physical or live certification.',history=historical,operatorScriptHashes=tested,outstanding=[x['defectId']for x in outstanding]))
rows=[
('R01','tools/v23/inventory.ps1','P00 + P11','qa/PORT_INVENTORY.json','PASS','Chỉ máy Windows này'),
('R02','apps/web/src/App.tsx','J01','LOGIN_DIAGNOSIS_VI.md','PASS','Lỗi xác thực riêng của V2.2 chưa tái hiện'),
('R03','scripts/v23/runner.mjs','OP-01 đến OP-07','reports/P11_ACCEPTANCE_VI.md','PASS','Không thử mất điện'),
('R04','scripts/v23/adapter.mjs','J06 TLS PROXY OFFLINE','qa/CONFIG_STATUS.json','PASS','Chỉ mô phỏng tại máy. Kết nối công cộng chưa bật'),
('R05','scripts/v23/migration.mjs','J02 J03 J07 OP-06','qa/SOURCE_DIFF.json','PASS','Không chuyển mật khẩu và phiên cũ'),
('R06','apps/functions/src/defense-room.ts','J04 J05 J06 L2R LNET','reports/P06_ACCEPTANCE_VI.md','PASS','Nhãn hiển thị xem R08'),
('R07','apps/functions/src/standalone.ts','RULES P07-HTTP P07-cross','reports/P07_ACCEPTANCE_VI.md','PASS','Không kiểm định độc lập'),
('R08','tools/v23/matrix.py','Q1–Q6 J01–J07','reports/P09_ACCEPTANCE_VI.md',verdict['ALL_QUALITY_CRITERIA'],'Đủ hợp đồng API. Ba nhãn và một khác biệt định dạng'),
('R09','tools/v23/class/run.mjs','L10 L40 L45 L50 LNET L2R','qa/LOAD_SUMMARY.json','PASS','Không suy rộng ra thiết bị thật'),
('R10','docs/defense-v2_3/LOCAL_START_STOP_VI.md','P00–P11 + xác minh hồ sơ','reports/FINAL_QA_AND_EVIDENCE_INDEX_VI.md','PASS','Chờ người dùng xem xét')]
with (qa/'REQUIREMENT_TRACEABILITY.csv').open('w',encoding='utf-8-sig',newline='') as f:
    out=csv.writer(f,quoting=csv.QUOTE_ALL)
    out.writerow(['requirementId','implementation','caseId','evidencePath','aggregate','risk','buildId'])
    for key,source,case,path,status,risk in rows:
        assert Path(source).is_file() and (doc/path).is_file(),(source,path)
        out.writerow([key,source,case,(doc/path).as_posix(),status,risk,bid])
print(verdict)
