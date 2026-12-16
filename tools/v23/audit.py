"""Audit immutable content and V8 coverage. No exclusion for unimported application code."""
import json, hashlib, csv, sys, re
from pathlib import Path
from collections import defaultdict
from difflib import unified_diff

root=Path.cwd()
qa=Path("docs/defense-v2_3/qa")
ev=Path("artifacts/qa/defense-v2_3")
read=lambda file:json.loads(file.read_text("utf-8-sig"))
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
def save(file,d):
    (qa/file).write_text(json.dumps(d,ensure_ascii=False,indent=2)+'\n','utf-8')
old=read(ev/'P00/baseline.json')
candidate=read(ev/'P02/build2/build.json')
assert read(Path('.local/v23/runtime/build.json'))==candidate
bad=[k for k,v in candidate["items"].items() if not Path(k).is_file() or sha(Path(k))!=v]
assert not bad,bad
changes={k:{'old':v,'new':sha(Path(k)) if Path(k).exists() else None} for k,v in old.items() if not Path(k).exists() or sha(Path(k))!=v}
def scoped(d):
    return {p.as_posix():sha(p) for p in Path(d).rglob('*') if p.is_file() and not set(p.parts)&{'node_modules','lib','dist','__pycache__','coverage'} and p.suffix!='.tsbuildinfo'}
preserved={}
for part in ['apps/web/public','packages/game-rules','packages/game-engine','content','docs/defense-v2_2','.github','tools/defense-v2_2']:
    original={k:v for k,v in old.items() if k.startswith(part+'/')}
    now=scoped(part)
    assert original==now,(part,set(original)^set(now))
    preserved[part]=len(original)
for path in ['.local/mln131/bank.json','pnpm-lock.yaml','firebase.json','firestore.rules','database.rules.json','storage.rules']:
    assert old[path]==sha(Path(path))
    preserved[path]=1
extra={}
for name in ['apps','packages','tests','config','scripts','tools/v23']:
    extra.update({k:v for k,v in scoped(name).items() if k not in old})
for x in ['.vercelignore','.npmignore','.dockerignore','docs/api/openapi-v23.yaml']:
    extra[x]=sha(Path(x))
field="apps/web/src/DefenseField.tsx"
version=Path('.local/defense-play22',field)
assert sha(version)==old[field]
patch=[t for t in list(unified_diff(version.read_text('utf-8').splitlines(),Path(field).read_text('utf-8').splitlines(),n=0))[2:] if t.startswith(('+','-'))]
assert len(patch)==3 and all(x.startswith('+') and 'syncState' in x for x in patch)
save('SOURCE_DIFF.json',dict(buildId=candidate['buildId'],status='PASS',baseline='P00/baseline.json',coveredBaseline=len(old),preserved=preserved,changed=changes,addedInScope=extra,defenseField=patch,executables=len(candidate['items']),newWorkflows=0))
print('static audit',len(old),len(changes),len(extra),sum(preserved.values()))
if len(sys.argv)<2:sys.exit()
run=ev/'P09'/sys.argv[1]
summary=read(run/'coverage/coverage-summary.json')
detail=read(run/'coverage/coverage-final.json')
thresholds=read(run/'package-coverage.json')
results=read(run/'tests.json')
metrics=['statements','lines','functions','branches']
fields=['covered','total','pct']
def relative(name):return Path(name).relative_to(root).as_posix()
names={relative(k):v for k,v in summary.items() if k!='total'}
app={p.as_posix() for category in ['packages','apps'] for p in Path(category).glob('*/src/**/*') if p.is_file() and p.suffix in {'.ts','.tsx'} and not p.name.endswith('.d.ts')}
assert app==set(names),(app-set(names),set(names)-app)
packages={}
critical={}
policy={'apps/web/src/'+f for f in ('App.tsx','services.ts','student.tsx','DefenseRoom.tsx','browser-profile.ts','DefenseQuestion.tsx','DefenseRoomPlay.tsx','DefenseRoomMonitor.tsx','Rooms.tsx')}
miss={}
for pos,d in detail.items():
    rel=relative(pos)
    miss[rel]={}
    for typ,idmap,counter in [('statements','statementMap','s'),('functions','fnMap','f'),('branches','branchMap','b')]:
        gaps=[]
        for key,hits in d[counter].items():
            ln=(d[idmap][key].get('loc') or d[idmap][key])['start']['line']
            if isinstance(hits,list):
                for i,v in enumerate(hits):
                    if not v:gaps.append([ln,i])
            elif not hits:gaps.append(ln)
        miss[rel][typ]=gaps
records=[]
for name,d in names.items():
    group=name.split('/')[1]
    sub=group+'/'+name.split('/src/')[1]
    isCritical=sub in thresholds['critical'] or group=='contracts' or name in policy
    if isCritical:critical[name]={k:d[k]['pct'] for k in metrics}
    modified=name in changes or name in extra
    for category in [group,'ALL']+(['CHANGED'] if modified else []):
        target=packages.setdefault(category,{k:{'covered':0,'total':0} for k in metrics})
        for k in metrics:
            for j in fields[:2]:target[k][j]+=d[k][j]
    records.append({'path':name,'changed':modified,'critical':isCritical,**{k+'_'+col:d[k][col] for k in metrics for col in fields}})
for name,d in packages.items():
    for k,i in d.items():
        i['pct']=int(i['covered']*10000/i['total'])/100 if i['total'] else None
        if name=='ALL':assert all(i[col]==summary['total'][k][col] for col in fields[:2])
with (qa/'COVERAGE_FILES.csv').open('w',encoding='utf-8-sig',newline='') as stream:
    writer=csv.DictWriter(stream,fieldnames=list(records[0]))
    writer.writeheader();writer.writerows(records)
failures={name:d for name,d in critical.items() if min(d.values())<95}
assert len(critical)>=len(thresholds['critical'])
overall=all(i['pct']>=(85 if k=='branches' else 90) for k,i in packages['ALL'].items())
counts={k:v for k,v in results.items() if k.startswith('num')}
green=results['numTotalTests']==results['numPassedTests'] and overall and not failures
save('COVERAGE.json',dict(buildId=candidate['buildId'],run=run.as_posix(),status='PASS' if green else 'FAIL',tests=counts,files=len(names),productionScope='apps/*/src and packages/*/src TS/TSX including unimported code',separate='scripts, configuration and tools verified by standalone fixtures',packages=packages,critical=critical,failures=failures,gaps=miss))
print(results['numPassedTests'],results['numTotalTests'],packages['ALL'],len(critical),failures)
if '--final' in sys.argv:assert green
