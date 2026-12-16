"""Read the actual downloads without executing workbook content."""
import csv
import json
import sys
import unicodedata
from pathlib import Path
import fitz
import openpyxl

base = Path(sys.argv[1])
r = json.loads((base / "management.json").read_text(encoding="utf8"))["reports"][0]
folder = base / "exports"
with (folder / "report.csv").open(encoding="utf-8-sig",newline="") as f:
    rows = list(csv.reader(f))
work = openpyxl.load_workbook(folder / "report.xlsx")
sheet = work.active
assert sheet.title == "Kết quả"
assert not any(c.data_type=="f" for cells in sheet for c in cells)
assert sheet.cell(1,2).value == r["title"]
assert int(rows[1][1])==r["players"]==sheet.cell(2,2).value
assert int(rows[1][3])==r["won"]==sheet.cell(2,4).value
pdf = fitz.open(folder/"report.pdf")
text = unicodedata.normalize("NFC"," ".join(" ".join(p.get_text() for p in pdf).split()))
assert "Điểm theo người chơi" in text and r["code"] in text and r["title"] in text
for i,entry in enumerate(r['rows'],3):
    expected=[str(entry[key]) for key in ("rank","name","score","correct","missed","outcome","seconds","knowledge","objectives")]
    assert rows[i]==expected
    assert [str(sheet.cell(i+1,j).value) for j in range(1,10)]==expected
    assert entry["name"] in text and str(entry["score"]) in text
for i,question in enumerate(r['questions'],len(r['rows'])+5):
    expected=[str(question[k]) for k in ("id","correct","wrong","missed")]
    assert rows[i]==expected
    assert [str(sheet.cell(i+1,j).value) for j in range(1,5)]==expected
    assert question["id"] in text
print("PASS",r["code"],len(r["rows"]),"rows",len(r["questions"]),"question counts",len(pdf),"PDF pages",openpyxl.__version__,fitz.VersionBind)
