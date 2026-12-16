"""Merge immutable protocol observations and labels. Partial runs never fill coverage."""
from pathlib import Path
from collections import Counter,defaultdict
import json,csv,gzip,re,hashlib,sys
read=lambda p:json.loads(p.read_text('utf-8-sig'))
base=Path('artifacts/qa/defense-v2_3')
doc=Path('docs/defense-v2_3/qa')
service=read(doc/'service23.json')
build=service['buildId']
assert build==read(base/'P02/build2/build.json')['buildId']
assert service['sha256']==hashlib.sha256(Path(service['contract']).read_bytes()).hexdigest()
history=read(Path('docs/defense-v2_2/qa/OPERATION_INVENTORY.json'))['list']
assert len(history)==216
labels={}
def define(op,category,na=None):
    assert op not in labels,op
    labels[op]={'id':op,'category':category,'negativeNA':na,'ok':[],'denied':[]}
sdk={r['id']:'SDK-'+r['id'][4:] for r in history if r['category']=='Firebase SDK'}
for item in history:
    x=item['id']
    define(sdk.get(x,x),item['category'],item.get('negativeNA'))
for x in service['operations']:
    n=x['operationId']
    if n in labels:assert n in ('LAN-session','LAN-sync')
    else:define(n,'Gateway variant' if n.startswith('LAN-') else 'V2.3 HTTP')
define('API-STUDENT-command','V2.3 HTTP')
routes={(r['method'],r['path']):r['operationId'] for r in service['methodPaths']}
assert len(routes)==27
fields='requirementId operationId method path action actor fixture caseId channel expected actual postcondition status durationMs requestId buildId evidencePath'.split()
rows=[]
obs={}
sources={}
rids=set()
def collect(row,ids=None,positive=None):
    r=dict(row)
    if r['channel']=='SDK':r.setdefault('method','SDK')
    r.setdefault('requirementId','R08')
    ids=list(dict.fromkeys(ids or r.get('ids') or [r['operationId']]))
    assert ids
    req=r['requestId']
    assert r['caseId'] and req and r['caseId'] not in obs and req not in rids,(r['caseId'],req)
    assert r['buildId']==build and r['status']=='PASS'
    assert Path(r['evidencePath'].split('#')[0]).is_file(),r['evidencePath']
    assert r['durationMs'] is None or float(r['durationMs'])>=0
    rids.add(req);obs[r['caseId']]=r
    route=(r['method'],r['path'])
    success=positive if positive is not None else str(r['actual']).lower() in {'200','201','204','success','allow','pass','15 coordinates','cancelled'}
    if r['channel'].startswith('HTTP'):
        if route in routes:
            if routes[route] not in ids:ids.append(routes[route])
        elif r['path']=='/api/v1/missing' and r['actual']==404:ids=['PROBE-unknown']
        elif r['actual'] in [400,403,405] and r['path'] in {p for m,p in routes}:pass
        else:raise ValueError(str(route))
    for name in ids:
        if name in labels:
            labels[name]['ok' if success else 'denied'].append(r['caseId'])
        else:assert name.startswith(('SDK-','PROBE-')),name
        t={k:r.get(k,'') for k in fields}
        t['operationId']=name
        if not t['action']:t['action']=name
        if t['durationMs'] is None:t['durationMs']='N/A'
        rows.append(t)
for f in sorted((base/'P09').glob('api-*/run.json')):
    j=read(f)
    if j.get('buildId')==build and j.get('status')=='PASS':
        sources[j['suite']]=f
for name,f in sorted(sources.items()):
    j=read(f)
    lines=(f.parent/'observations.ndjson').read_text().splitlines()
    assert len(lines)==j['counts']['observations'] and j['counts']['missing']==j['counts']['failed']==0
    for line in lines:
        r=json.loads(line)
        collect(r,[sdk.get(op,op) if r['channel']=='SDK' else op for op in r['ids']])
assert len(sources)==18
for r in service['rows']+service['otherChecks']:
    n=r['operationId']
    ids=[n]
    if n.startswith('API-STUDENT-command-'):ids.append('API-STUDENT-command')
    if n.startswith('LAN-command-'):ids.append('LAN-command')
    collect(r,ids)
for r in read(doc/'downloads23.json')['rows']:
    ids=r['ids'].copy()
    for op in r['ids']:
        if op.startswith('API-CMS-'):ids.append(op.rsplit('-',1)[0])
    collect(r,ids,True)
for r in read(base/'P09/compat3/compat.json')['rows']:
    collect(r,positive=r['actual']==(0 if r['method']=='CLI' else 200))
# Browser PDF is one local operation with a document reader, not an extra HTTP call.
p=next((base/'P10').glob('L10-*fcaf78'))
rp=read(p/'readers.json')
assert rp['status']=='PASS' and rp['printCells']==190
assert read(p/'run.json')['status']=='PASS'
collect(dict(method='PRINT',path='class-report',actor='host',fixture=p.name,caseId='P10-PRINT-10',channel='Browser PDF',expected='190 cells',actual='190 cells',status='PASS',durationMs=None,requestId='PDF-'+rp['sha256']['browser.pdf'][:20],buildId=build,evidencePath=(p/'readers.json').as_posix(),postcondition='Đọc lại PDF độc lập. Không đo thời gian IN riêng.'),['DEF-room-print'],True)
for f in (base/'P10').glob('L45-*/run.json'):
    j=read(f)
    if j.get('status')!='PASS':continue
    assert j['buildId']==build
    traffic=f.parent/'traffic.ndjson.gz'
    with gzip.open(traffic,'rt',encoding='utf-8') as g:
        for i,line in enumerate(g,1):
            v=json.loads(line)
            if v.get('label') not in ('NEXT','retry-NEXT','stale-NEXT'):continue
            assert v['valid']
            collect(dict(method='POST',path=v['route'],actor=v['actor'],fixture=f.parent.name,caseId='L45-'+str(i),channel='HTTP-proxy',expected=v['expect'],actual=v['status'],status='PASS',durationMs=v['elapsed'],requestId=v['requestId'],buildId=build,evidencePath=traffic.as_posix()+'#'+str(i),postcondition='Đối chiếu chương, thành viên và phiên bản phòng với kết quả L45.'),['DEF-room-NEXT'])
def matrix(path,data,columns=fields):
    with (doc/path).open('w',encoding='utf-8-sig',newline='') as stream:
        w=csv.DictWriter(stream,columns,extrasaction='ignore',quoting=csv.QUOTE_ALL)
        w.writeheader()
        for line in data:
            t={k:json.dumps(v,ensure_ascii=False) if isinstance(v,(list,dict)) else v for k,v in line.items()}
            w.writerow({k:("'"+v if isinstance(v,str) and re.search(r'^\s*[=+@-]',v) else v) for k,v in t.items()})
matrix('API_TEST_MATRIX.csv',rows)
checks=[]
for label in labels.values():
    ok=label.pop('ok');denied=label.pop('denied')
    label.update(success=len(ok),denied=len(denied),example=ok[:1],rejection=denied[:1],status='PASS' if ok and (denied or label['negativeNA']) else 'NOT_RUN')
    checks.append(label)
negative=[v for v in checks if not v['negativeNA']]
matrix('PERMISSION_MATRIX.csv',[t for t in rows if (str(t['actual']) in ['400','401','403','404','405','409','429','503','1'] or re.search('permission|unauthorized|auth/',str(t['actual']),re.I))])
matrix('OPERATIONS.csv',checks,'id category success denied example rejection negativeNA status'.split())
access=defaultdict(Counter)
for t in rows:
    access[(t['actor'],t['operationId'],t['channel'])][str(t['actual'])]+=1
matrix('ROLE_RESOURCE_OBSERVED.csv',[dict(actor=k[0],operationId=k[1],channel=k[2],outcomes=dict(v)) for k,v in sorted(access.items())],['actor','operationId','channel','outcomes'])
table=[]
for key,op in routes.items():
    results=[t for t in obs.values() if t['channel'].startswith('HTTP') and (t['method'],t['path'])==key and t['actual']==200]
    private=key[1] in ('/readyz','/metrics','/livez')
    table.append(dict(method=key[0],path=key[1],operation=op,private=private,count=len(results),viaProxy=sum(t['channel']!='HTTP-direct' for t in results)))
count=dict(legacySuites=len(sources),operations=len(checks),success=sum(bool(r['success']) for r in checks),denialApplicable=len(negative),denialPassed=sum(bool(r['denied']) for r in negative),na=len(checks)-len(negative),observations=len(obs),rowCount=len(rows),actorsByOpChannel=len(access),channels=Counter(r['channel'] for r in obs.values()),routes=len(table),coveredRoutes=sum(t['count']>0 for t in table),proxyCovered=sum(t['viaProxy']>0 for t in table if not t['private']),proxyRequired=sum(not t['private'] for t in table))
gaps=[r['id'] for r in checks if r['status']!='PASS']
problems=[r['path'] for r in table if not r['count'] or (not r['private'] and not r['viaProxy'])]
print(count,gaps,problems)
inventory=dict(buildId=build,version='2.3',status='PARTIAL' if gaps or problems else 'PASS',counts=count,gaps=gaps,pathsMissing=problems,list=checks,routes=table,legacyInputs=[f.as_posix() for f in sources.values()])
(doc/'OPERATION_INVENTORY.json').write_text(json.dumps(inventory,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
if '--final' in sys.argv:assert not gaps and not problems
