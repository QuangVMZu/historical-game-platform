import csv, json, sys, zipfile
from xml.etree import ElementTree as ET
from pathlib import Path
folder, tag = Path(sys.argv[1]), sys.argv[2]
expected = json.loads((folder / (tag + '-sealed.json')).read_text('utf8'))['rows']
labels = {'WON':'Hoàn thành','LOST':'Thất bại','ABANDONED':'Đã dừng'}
for row in expected:
    row[2] = labels[row[2]]
with (folder / (tag + '.csv')).open(encoding='utf-8-sig',newline='') as f:
    rows = list(csv.reader(f))
with zipfile.ZipFile(folder / (tag + '.xlsx')) as archive:
    root = ET.fromstring(archive.read('xl/worksheets/sheet1.xml'))
    xlsx = [[''.join(c.itertext()) for c in row] for row in root.findall('.//{*}row')]
assert rows == xlsx
assert [row[:7] for row in rows[3:]] == [[str(x) for x in row] for row in expected]
(folder / (tag+'-compare.json')).write_text(json.dumps({'csvEqualsXlsx':True,'sealedFields':7,'rows':len(expected)}))