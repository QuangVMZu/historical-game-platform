"""Independent, offline verification of already exported classroom evidence."""
import csv
import json
import pathlib
import re
import sys
import openpyxl
import fitz

folder = pathlib.Path(sys.argv[1])
rows = list(csv.reader((folder / "class.csv").open(encoding="utf-8-sig", newline="")))
sheet = openpyxl.load_workbook(folder / "class.xlsx", read_only=True).active
workbook = []
for row in sheet:
    safe = []
    for cell in row:
        assert cell.data_type != "f", "Spreadsheet formula"
        value = str(cell.value)
        if re.match(r"^\s*[=+@-]", value):
            assert cell.data_type == "s", "Formula-like text must be stored as text"
            value = "'" + value
        safe.append(value)
    workbook.append(safe)
assert len(rows) == len(workbook)
for a,b in zip(rows,workbook):
    assert a == [str(cell) for cell in b[:len(a)]]
    assert not any(re.match(r"^\s*[=+@-]", cell) for cell in a)
assert rows[0][0] == "Điểm trận phòng"
assert rows[0][5:7] == ["defense-v2","class-v2"]
assert int(rows[1][1]) == len(rows)-3
stats = {"reader": f"openpyxl {openpyxl.__version__}", "count": len(rows)-3, "rows": []}
for r in rows[3:]:
    assert sum(map(int, r[8:14])) == int(r[14]) == 15
    if r[2] == "Hoàn thành":
        assert int(r[3]) == 3*(int(r[4])+int(r[5]))+10*int(r[6])
        assert int(r[0]) > 0
    else:
        assert r[0] == r[3] == "—"
    stats["rows"].append({"rank": r[0], "status": r[2], "score": r[3], "digest": r[17]})
pdf = folder / "class.pdf"
if pdf.exists():
    displayed = (folder / "displayed.txt").read_text(encoding="utf-8").splitlines()
    assert len(displayed) == len(rows) - 3
    for line, row in zip(displayed, rows[3:]):
        assert line.split("\t") == row[:14] + row[15:17]
    doc = fitz.open(pdf)
    text = " ".join(" ".join(p.get_text() for p in doc).split())
    assert "Điểm trận phòng" in text
    assert "15 câu mỗi người" in text
    for row in rows[3:]:
        fields = row[:14] + row[15:17]
        assert " ".join(fields) in text, "Inconsistent PDF row " + row[1].split()[-1]
    stats.update(pdf=f"PyMuPDF {fitz.VersionBind}", pages=len(doc), visible_cells=16*len(displayed))
else:
    assert rows[0][1].startswith("'-")
    stats.update(formula_protected=True)
stats.update(status="PASS")
(folder / "readers.json").write_text(json.dumps(stats, ensure_ascii=False,indent=2),encoding="utf-8")
print("PASS",folder,len(rows)-3,"participants")
