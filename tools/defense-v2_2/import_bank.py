"""Preview or install the exact pinned private An Bình bank. No database access."""

import argparse
from collections import Counter
import csv
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sys

DOC = Path("MASTER_PROMPT_V2_2_TRIET_HOC_AN_BINH_EN.md")
EXCEL = "Ngan_Hang_Cau_Hoi_Chuong_5_45_Cau_An_Binh"
PAYLOAD = "4fb11eddecceb82e9e80a2db6888d90acf8dcc13661b9cc1dd014478872e3f56"
XLSX = "6f52e796d347a9d2b637d9699fd080c9af45e2796c8a0ffe289a1c16cfd09c07"
TIER = ["Dễ", "Vừa", "Khó"]
VERSION = "mln131-an-binh-ch5-r1"
PRIVATE = Path(".local/mln131")
HEADERS = (
    "STT",
    "Loại câu hỏi",
    "Mức độ",
    "Mục và luận điểm",
    "Nội dung câu hỏi",
    "Các phương án lựa chọn",
    "Đáp án đúng",
    "Nguồn đối chiếu",
    "Giải thích đáp án",
)


def check(condition, field):
    if not condition:
        raise ValueError("Dữ liệu không hợp lệ tại " + str(field))


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pinned():
    text = DOC.read_text(encoding="utf-8-sig")
    check(text.rstrip().endswith("\nEND-HSG-EDU-022"), "mốc kết thúc")
    start = "```jsonl\n"
    check(text.count(start) == 1, "số khối JSONL")
    prefix, raw = text.split(start)
    payload = raw.split("\n```", 1)[0] + "\n"
    check(sha(payload.encode()) == PAYLOAD, "băm JSONL")
    slots = {}
    for chapter, wave, easy, middle, hard in re.findall(
        r"^\| (I{1,3}) \| ([1-5]) \| (\d+) \| (\d+) \| (\d+) \|", prefix, re.M
    ):
        for difficulty, stt in zip(TIER, [easy, middle, hard]):
            check(int(stt) not in slots, "trùng STT")
            slots[int(stt)] = (len(chapter), int(wave), difficulty)
    check(len(slots) == len(set(slots.values())) == 45, "tọa độ tại mục 2")
    rows = [json.loads(line) for line in payload.splitlines()]
    check(len(rows) == 45, "số câu ở phụ lục")
    for stt, q in enumerate(rows, start=1):
        c = q["cells"]
        check(len(c) == 9 and c[0] == stt, stt)
        check(all(isinstance(v, str) and v.strip() for v in c[1:]), stt)
        check(slots[stt] == (q["chapter"], q["wave"], q["difficulty"]), stt)
    return rows


def excel_match(path, rows):
    # Read cells as typed values. Never evaluate formulas or access linked content.
    from openpyxl import load_workbook

    wb = load_workbook(path, read_only=True, data_only=False, keep_links=False)
    try:
        sheet = wb["Ngan_Hang_Cau_Hoi"]
        reader = sheet.iter_rows(
            min_row=6, max_row=51, min_col=1, max_col=9, values_only=True
        )
        check(next(reader) == HEADERS, "A6:I6")
        differences, seen = [], set()
        for n, cells in enumerate(reader, 7):
            stt = cells[0]
            if type(stt) is not int or stt not in range(1, 46) or stt in seen:
                differences.append(f"A{n}")
                continue
            seen.add(stt)
            for col, v, expected in zip("ABCDEFGHI", cells, rows[stt - 1]["cells"]):
                if isinstance(v, str):
                    v = v.replace("\r\n", "\n").replace("\r", "\n")
                if v != expected:
                    differences.append(f"{col}{n}")
        return dict(
            workbookHash=sha(path.read_bytes()),
            matchedRows=len(seen),
            checkedCells=len(seen) * 9,
            differences=differences,
        )
    finally:
        wb.close()


def item(q):
    n, kind, cognitive, topic, stem, choices, key, source, explanation = q["cells"]
    options = re.findall(r"^([A-D])\. ([^\n]+)$", choices, re.M)
    check([letter for letter, _ in options] == list("ABCD"), n)
    check(len({text.strip() for _, text in options if text.strip()}) == 4, n)
    check(re.fullmatch("[A-D](, [A-D]){0,2}", key), n)
    indices = ["ABCD".index(k) for k in key.split(", ")]
    count = 3 if n in (27, 29, 30) else 2 if n in (28, 43, 44, 45) else 1
    check(len(indices) == len(set(indices)) == count, n)
    check(kind == ("Đơn chọn" if count == 1 else "Chọn nhiều"), n)
    tier = TIER.index(q["difficulty"])
    check(count == 1 or tier == 2, n)
    result = dict(
        id=f"AB05-{n:03d}",
        revision=1,
        pool="solo",
        campaign=q["chapter"] - 1,
        wave=q["wave"] - 1,
        tier=tier,
        profile="an-binh",
        stt=n,
        gameDifficulty=TIER[tier],
        originalCognitiveLevel=cognitive,
        typeLabel=kind,
        topic=topic,
        prompt=stem,
        options=[text for _, text in options],
        source=source,
        sourceRef="mln131-t0",
        correct=indices[0],
        correctIndices=indices,
        explanation=explanation,
    )
    check(restore(result) == q["cells"], "khôi phục " + str(n))
    return result


def restore(i):
    return [
        i["stt"],
        i["typeLabel"],
        i["originalCognitiveLevel"],
        i["topic"],
        i["prompt"],
        "\n".join(f"{letter}. {opt}" for letter, opt in zip("ABCD", i["options"])),
        ", ".join("ABCD"[k] for k in i["correctIndices"]),
        i["source"],
        i["explanation"],
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workbook", type=Path)
    parser.add_argument(
        "--write", action="store_true", help="Install privately after preview"
    )
    parser.add_argument("--evidence", type=Path)
    args = parser.parse_args()
    rows = pinned()
    path = args.workbook
    if not path:
        names = [
            Path.home() / "Downloads" / (EXCEL + suffix + ".xlsx")
            for suffix in ["", " (1)"]
        ]
        present = [p for p in names if p.is_file()]
        path = next(
            (p for p in present if sha(p.read_bytes()) == XLSX),
            next(iter(present), None),
        )
    match = (
        excel_match(path, rows)
        if path
        else dict(workbookHash=None, checkedCells=0, differences=[])
    )
    items = list(map(item, rows))
    check(len({i["prompt"] for i in items}) == 45, "trùng nội dung")
    split = Counter(i["gameDifficulty"] for i in items)
    check(split == {d: 15 for d in TIER}, "phân bổ")
    levels = Counter(i["originalCognitiveLevel"].split(" (")[0] for i in items)
    check(
        levels == {"Thông hiểu": 14, "Nhận biết": 8, "Vận dụng": 12, "Phân tích": 11},
        "mức nhận thức",
    )
    lengths = dict(
        stem=max(len(q["cells"][4]) for q in rows),
        options=max(len(q["cells"][5]) for q in rows),
        line=max(len(t) for q in rows for t in q["cells"][5].splitlines()),
        explanation=max(len(q["cells"][8]) for q in rows),
    )
    check(list(lengths.values()) == [229, 459, 146, 212], "độ dài")
    bank = dict(
        version=VERSION,
        name="MLN131 · An Bình · Chương 5 · Phần I",
        digest=PAYLOAD,
        items=items,
    )
    data = json.dumps(bank, ensure_ascii=False, separators=(",", ":")).encode()
    info = dict(
        utc=datetime.now(timezone.utc).isoformat(),
        source=sha(DOC.read_bytes()),
        version=VERSION,
        digest=PAYLOAD,
        bankFileHash=sha(data),
        nonEmptyCells=405,
        worksheet="Ngan_Hang_Cau_Hoi!A7:I51",
        uniqueSlots=45,
        uniqueStems=45,
        restoredCells=405,
        typeCounts=Counter(i["typeLabel"] for i in items),
        original=levels,
        tiers=split,
        lengths=lengths,
        written=args.write,
        workbookPinned=match["workbookHash"] == XLSX,
        **match,
    )
    if args.write:
        PRIVATE.mkdir(parents=True, exist_ok=True)
        target = PRIVATE / "bank.json"
        if target.exists():
            check(
                target.read_bytes() == data,
                "tệp ngân hàng khác đã tồn tại, giữ nguyên tệp",
            )
        else:
            with target.open("xb") as f:
                f.write(data)
        destination = Path("docs/defense-v2_2")
        destination.mkdir(parents=True, exist_ok=True)
        with (destination / "QUESTION_ALLOCATION.csv").open(
            "w", encoding="utf-8-sig", newline=""
        ) as file:
            out = csv.writer(file)
            out.writerow(
                [
                    "STT",
                    "Chương",
                    "Đợt",
                    "Độ khó",
                    "Loại",
                    "Mức nhận thức",
                    "Luận điểm",
                    "Nguồn",
                ]
            )
            for i in sorted(items, key=lambda v: (v["campaign"], v["wave"], v["tier"])):
                out.writerow(
                    [
                        i["stt"],
                        i["campaign"] + 1,
                        i["wave"] + 1,
                        i["gameDifficulty"],
                        i["typeLabel"],
                        i["originalCognitiveLevel"],
                        i["topic"],
                        i["source"],
                    ]
                )
    if args.evidence:
        args.evidence.mkdir(exist_ok=False, parents=True)
        command = "python tools/defense-v2_2/import_bank.py" + (
            " --write" if args.write else ""
        )
        command += " --evidence " + str(args.evidence.as_posix())
        info.update(
            phase="E01",
            command=command,
            status="PASS"
            if not match["differences"] and match["checkedCells"] == 405
            else "PARTIAL",
        )
        (args.evidence / "run.json").write_text(
            json.dumps(info, ensure_ascii=False, indent=2) + "\n", "utf8"
        )
    print(json.dumps(info, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as e:
        sys.exit(
            "Không thể đọc dữ liệu riêng. "
            + (
                str(e)
                if type(e) is ValueError and str(e).startswith("Dữ liệu")
                else type(e).__name__
            )
        )
