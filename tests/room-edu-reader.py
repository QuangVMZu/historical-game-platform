"""Read the exported workbook, delimited text and Chromium PDF independently."""
import csv
import hashlib
import json
import pathlib
import re
import sys
from datetime import datetime

import fitz
import openpyxl


def read_csv(file):
    assert file.read_bytes().startswith(b"\xef\xbb\xbf")
    with file.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.reader(stream))
    assert not any(re.match(r"^\s*[=+@-]", cell) for row in rows for cell in row)
    return rows


def read_xlsx(file):
    workbook = openpyxl.load_workbook(file, read_only=True, data_only=False)
    rows = []
    for row in workbook.active:
        text = []
        for cell in row:
            assert cell.data_type != "f", "Workbook unexpectedly contains a formula"
            value = str(cell.value)
            if re.match(r"^\s*[=+@-]", value):
                assert cell.data_type == "s"
                value = "'" + value
            text.append(value)
        rows.append(text)
    workbook.close()
    return rows


def load(file):
    return json.loads(file.read_text(encoding="utf-8"))


def verify(folder):
    capture = load(folder / "print.json")
    assert capture["status"] == "PASS"
    digests = {}
    parsed = []
    for name in ["browser.csv", "browser.xlsx", "class.csv", "class.xlsx", "room.csv", "room.xlsx", "browser.pdf"]:
        file = folder / name
        if not file.exists():
            continue
        digests[name] = hashlib.sha256(file.read_bytes()).hexdigest()
        ext = file.suffix[1:]
        if name.startswith("browser."):
            assert digests[name] == capture["files"][ext]
        if ext == "pdf":
            continue
        parsed.append((read_csv if ext == "csv" else read_xlsx)(file))
    assert len(parsed) >= 2 and all(rows == parsed[0] for rows in parsed)
    metadata, summary, labels, *rows = parsed[0]
    assert len(rows) == int(summary[1]) == len(capture["rows"])
    assert len(labels) == 24
    assert metadata[9] == capture["id"]
    assert datetime.fromisoformat(metadata[13]) < datetime.fromisoformat(metadata[15])
    assert "Bản " + metadata[11] in capture["header"]
    assert sorted([r[1] for r in rows]) == sorted({r[1] for r in rows})
    source = folder / "final.json"
    if source.exists():
        event = load(source)
        assert len(event["rows"]) == len(rows)
        assert event["id"] == metadata[9]
        assert event["code"] == metadata[2] and event["version"] == metadata[7]
        assert str(event["resultRevision"]) == metadata[11]
        assert [r["digest"] for r in event["rows"]] == [r[17] for r in rows]
    pdf = fitz.open(folder / "browser.pdf")
    # Independent of line wrapping and sticky-column layout.
    text = "".join("".join(p.get_text() for p in pdf).split())
    assert all(value in text for value in [metadata[9], metadata[2], metadata[7], "Bản" + metadata[11]])
    prev = 0
    ranked = 0
    formula_names = 0
    for rank_index, (screen, record) in enumerate(zip(capture["rows"], rows), start=1):
        assert len(record) == 24
        assert len(screen) == 19
        total = 45 if metadata[4] == "Cả 3 chương" else 15
        assert sum(map(int, record[8:14])) == int(record[14]) == total
        assert int(record[19]) == int(record[8]) + int(record[9])
        assert int(record[20]) == total - int(record[13])
        if record[2] == "Hoàn thành":
            ranked += 1
            assert 0 < int(record[0]) <= rank_index
            k, d, hp = map(int, record[4:7])
            expected = 3 * (k + d) + 10 * hp if total == 15 else k + d + (1000 * hp + 150) // 300
            assert int(record[3]) == expected <= 10000
        else:
            assert record[0] == record[3] == "—"
        shown = record[:14] + record[15:17] + [record[19], record[20] + "/" + record[14], record[18]]
        if re.match(r"^'[=+@-]", shown[1]):
            shown[1] = shown[1][1:]
            formula_names += 1
        assert screen == shown, f"Browser row {rank_index}"
        item = "".join("".join(shown).split())
        position = text.find(item, prev)
        assert position >= 0, f"PDF row {rank_index}"
        prev = position + len(item)
    result = {
        "status": "PASS", "readers": ["openpyxl " + openpyxl.__version__, "PyMuPDF " + fitz.VersionBind, "csv"],
        "id": metadata[9], "resultRevision": int(metadata[11]), "players": len(rows), "ranked": ranked,
        "formulaSafeNicknames": formula_names, "rowsSortedAndMatched": len(rows),
        "printPages": len(pdf), "printCells": len(rows) * 19, "columnsPerExport": 24, "sha256": digests,
    }
    pdf.close()
    (folder / "readers.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print("PASS", folder.name, len(rows), "rows", result["printCells"], "print cells")


for directory in sys.argv[1:]:
    verify(pathlib.Path(directory))

