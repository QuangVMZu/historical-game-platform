"""Read-only audit of public landing. No interactive room access or remote state."""
from playwright.sync_api import sync_playwright
from datetime import datetime
import json,pathlib
folder=pathlib.Path('artifacts/qa/sprint-00')
folder.mkdir(parents=True,exist_ok=True)
url="https://duongdentoanthang.web.app/?room=VNR202"
report=dict(url=url,time=datetime.now().astimezone().isoformat(),method='GET public document only, no script or subresource requests')
with sync_playwright() as p:
    b=p.chromium.launch()
    report['browser']='Chromium '+b.version
    page=b.new_page(java_script_enabled=False,viewport={'width':1440,'height':900})
    page.route('**/*', lambda route: route.continue_() if route.request.url==url and route.request.method=='GET' else route.abort())
    try:
        response=page.goto(url,timeout=18000)
        report.update(status=response.status,title=page.title(),description=page.locator('meta[name=description]').evaluate_all('(a)=>a.map(x=>x.content)'),body=page.locator('body').inner_text()[:600])
        if report['body'].strip():
            page.screenshot(path=str(folder/'public.png'))
    except Exception as exc:
        report['error']=str(exc)
    b.close()
print(report)
(folder/'reference.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
