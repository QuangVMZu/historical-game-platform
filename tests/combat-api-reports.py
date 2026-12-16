"""Check isolated V1 CSV, XLSX and printed PDF against the independently captured host view."""
import csv
import hashlib
import json
from pathlib import Path
import re
import sys

import fitz
import openpyxl


def cell(s):
    if isinstance(s, str) and re.match(r"^\s*[=+@-]", s):
        return "'" + s
    return str(s)


def check(root):
    root = Path(root)
    assert root.name.startswith("api-management-")
    export = root / "exports"
    meta = json.loads((root / "management.json").read_text(encoding="utf-8"))
    assert meta["outcome"] == "PASS" and len(meta["reports"]) == 1
    data = meta["reports"][0]
    fields = ["rank", "name", "score", "correct", "missed", "outcome", "seconds", "knowledge", "objectives"]
    with (export / "report.csv").open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.reader(stream))
    book = openpyxl.load_workbook(export / "report.xlsx", read_only=True)
    sheet = []
    for line in book.active:
        assert all(c.data_type != "f" for c in line)
        sheet.append([cell(c.value) for c in line])
    book.close()
    assert rows == sheet
    assert rows[0][1:3] == [cell(data["title"]), data["code"]]
    assert rows[0][4] == data["version"]
    assert rows[1][1::2] == [str(data[k]) for k in ["players", "won", "lost", "stopped"]]
    n = len(data["rows"])
    assert n > 0
    assert rows[3:3+n] == [[cell(row[key]) for key in fields] for row in data["rows"]]
    assert rows[5+n:5+n+len(data["questions"])] == [
        [cell(q[k]) for k in ["id", "correct", "wrong", "missed"]] for q in data["questions"]
    ]
    with fitz.open(export / "report.pdf") as pdf:
        text = " ".join(" ".join(p.get_text() for p in pdf).split())
        assert data["title"] in text and data["code"] in text
        for row in data["rows"]:
            values = [row[k] for k in ["rank", "name", "score", "outcome", "correct", "missed", "seconds"]]
            values.extend([str(row["knowledge"]) + "%", str(row["objectives"]) + "%"])
            assert " ".join(map(str, values)) in text, "PDF participant row missing or inconsistent"
        pages = len(pdf)
    summary = dict(
        status="PASS", rows=n, questions=len(data["questions"]), cells=sum(map(len, rows)),
        pdfPages=pages, workbook="openpyxl " + openpyxl.__version__, pdf="PyMuPDF " + fitz.VersionBind,
        sha256={p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(export.glob("report.*"))}
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    check(sys.argv[1])
