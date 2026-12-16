"""Index V2.2 browser captures. Read-only QA input, no image creation or modification.

Run with Python 3 + Pillow from the canonical workspace. Review notes are the only
source of visual verdicts. A decoded PNG or a passing test is not a review.
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
QA = ROOT / "artifacts/qa/defense-v2_2"
DOC = ROOT / "docs/defense-v2_2/qa"
FIELDS = (
    "capture_id phase visual_group test_id run_id run_status fingerprint_sha256 "
    "fingerprint_source utc timestamp_source route route_source fixture viewport "
    "viewport_source pixels browser expected actual review reviewer review_file "
    "relative_path sha256 decode checksum_check metadata caveats"
).split()
SHA = re.compile(r"[a-f0-9]{64}", re.I)
WARNINGS = []


@lru_cache(maxsize=None)
def read(file: Path) -> dict:
    if not file.is_file():
        return {}
    data = json.loads(file.read_text(encoding="utf-8-sig"))
    return data if isinstance(data, dict) else {}


def short(file):
    return file.relative_to(QA).as_posix()


def sha(data):
    return hashlib.sha256(data).hexdigest()


def review_notes():
    result = defaultdict(list)
    for file in sorted(DOC.glob("*-reviews.json")):
        for name, value in read(file).items():
            if isinstance(value, dict):
                value = value.get("note", value.get("actual", ""))
            if isinstance(value, str) and value.strip():
                name = name.replace("\\", "/").removeprefix("artifacts/qa/defense-v2_2/")
                if not (QA / name).exists():
                    WARNINGS.append("Chưa có ảnh cho nhận xét " + name)
                else:
                    result[name].append((file.name, value.strip()))
    return result


def dimension(v):
    if isinstance(v, (list, tuple)) and len(v) == 2:
        return "x".join(map(str, v))
    if isinstance(v, dict) and v.get("width") and v.get("height"):
        return f"{v['width']}x{v['height']}"
    return ""


def metadata_for(folder):
    records = {}
    run = read(folder / "run.json")

    def add(file, item, parent=None):
        base = parent or {}
        name = item.get("path") or item.get("file") or item.get("filename") or ""
        if not name.endswith(".png"):
            return
        name = name.replace("\\", "/")
        if not (folder / name).is_file() and (folder / "screenshots" / name).is_file():
            name = "screenshots/" + name
        entry = dict(item)
        entry["_file"] = short(file)
        entry["_origin"] = base.get("baseURL") or base.get("origin", "")
        entry["_build"] = base.get("build")
        entry["_browser"] = base.get("browser") or base.get("engine")
        entry["_version"] = base.get("version")
        entry["_viewport"] = dimension(base.get("viewport")) or dimension(base)
        entry["_failed"] = bool(base.get("failure"))
        entry["_test"] = base.get("scenario") or base.get("journey")
        if name in records:
            entry["_repeat"] = True
        records[name] = entry

    for filename in ("entries.json", "browser.json", "compat.json", "run.json", "smoke.json", "release-ui.json"):
        file = folder / filename
        data = read(file)
        for parent in [data, *data.get("runs", [])]:
            for key in ("captures", "screens", "screenshots"):
                collection = parent.get(key)
                if isinstance(collection, list):
                    for item in collection:
                        if isinstance(item, dict):
                            add(file, item, parent)
    if not (folder / "browser.json").exists():
        progress = folder / "progress.json"
        for item in read(progress).get("captures", []):
            add(progress, item, read(progress))
    baseline = folder / "baseline.json"
    base = read(baseline)
    for row in base.get("status", []):
        if isinstance(row, dict) and "name" in row:
            add(baseline, dict(row, path="old-" + row["name"] + ".png"), base)
    manifest = folder / "metadata.json"
    api_digest = {
        item["path"].replace("\\", "/"): item["sha256"]
        for item in read(folder / "evidence-index.json").get("files", [])
        if item.get("path", "").endswith(".png") and "sha256" in item
    }
    for name, item in read(manifest).items():
        if name.endswith(".png"):
            add(manifest, dict(item, path=name, sha256=api_digest.get(name)))
    capture_log = folder / "class-ui.ndjson"
    if capture_log.exists():
        for line in capture_log.read_text(encoding="utf-8-sig").splitlines():
            if line.strip():
                add(capture_log, json.loads(line), run)
    return records


# Route templates for inherited suites which did not record page.url() per PNG.
# These get a distinct provenance label. Query strings are never copied.
MANAGEMENT = {
    "questions": "/admin/questions", "bad-row": "/admin/questions", "preview": "/admin/questions",
    "map-preview": "/admin/campaigns", "review": "/admin/campaigns", "published": "/admin/campaigns",
    "custom": "/campaigns", "custom-map": "/play/{id}", "custom-replay": "/play/{id}",
    "cards": "/admin/cards", "media": "/admin/media", "accounts": "/admin/users",
    "configuration": "/admin/settings", "audit": "/admin/audit", "classes": "/admin/reports",
    "host": "/host", "empty": "/host/report/{id}", "report": "/host/report/{id}",
    "report-narrow": "/host/report/{id}", "awards": "/achievements", "membership": "/leaderboard",
}
BROWSER = {
    "v2-home": "/", "home": "/legacy", "login": "/login", "auth-error": "/login",
    "link": "/rooms", "forbidden": "/admin", "profile": "/profile", "not-found": "/khong-ton-tai",
    "tutorial-guest": "/defense/tutorial", "tutorial-registered": "/defense/tutorial", "error": "/absent",
}


def route(folder, item, state):
    given = item.get("route") or item.get("url")
    if given:
        return urlsplit(given).path, "capture"
    maps, source = ((MANAGEMENT, "tests/manage.mjs") if folder.name.startswith("api-management")
                    else (BROWSER, "tests/browser.mjs"))
    if folder.name.startswith("api-") and state in maps:
        return maps[state], "suy từ " + source
    return "UNKNOWN", "thiếu nhật ký"


def group(phase, directory, name):
    if name == "host-create-linked":
        return "V05"
    if "stale" in name or "empty" in name:
        return "V08"
    if phase == "E09" and directory.startswith("room-"):
        return {"new-linked": "V05", "an-binh": "V03", "pause": "V06",
                "permitted": "V03", "verified-results": "V07"}.get(name, "V08")
    if phase == "E00":
        return "V01"
    if phase == "E07":
        if directory.startswith("api-management"):
            return "V08" if name in {"bad-row", "empty"} else "REG"
        if name in {"auth-error", "error", "not-found", "forbidden"}:
            return "V08"
        if name == "v2-home" or name.startswith("tutorial"):
            return "V01"
        return "REG"
    if directory.startswith(("editor-", "review-")) or name.startswith("role-"):
        return "V04"
    if name in {"home", "landing", "tutorial", "staff", "catalogue", "guest-no-role", "old-staff"}:
        return "V01"
    if name in {"join", "duplicate", "ready", "host-create", "host-invite", "guest-entry",
                "phone-ready", "lan-joined"} or "lobby" in name or name.startswith("invite"):
        return "V05"
    if name in {"phone-open", "lan-question", "expiring", "review-solo", "review-wrong"} or name.startswith(
        ("item-", "skipped-", "timeout", "wrong-", "expired", "answer-", "long-")
    ):
        return "V03"
    if name in {"rank", "drawer"} or re.match(r"^(c[123]-|map-)", name):
        return "V02"
    if name in {"abandoned", "lan-stop", "history", "ranked"} or re.search(
        r"(?:final|finished|(?:^|-)print|history|podium|ranking|leaderboard|tied)", name
    ):
        return "V07"
    if directory.startswith(("class-ui-", "room-edu-", "room-")) or name in {
        "paused", "projector", "screen", "live", "rejoined"
    }:
        return "V06"
    return "V08"


EXPECT = {
    "V01": "Xem lối vào và nội dung đúng phiên bản",
    "V02": "Kiểm tra chương, bản đồ, HUD hoặc tổng kết",
    "V03": "Kiểm tra câu hỏi, thao tác lựa chọn hoặc phản hồi",
    "V04": "Kiểm tra vai trò và quy trình quản lý nội dung",
    "V05": "Kiểm tra tạo, mời hoặc vào đúng phòng",
    "V06": "Kiểm tra tiến độ và quyền theo vai trò",
    "V07": "Kiểm tra xếp hạng và xuất kết quả đúng phòng",
    "V08": "Kiểm tra trạng thái giới hạn, lỗi hoặc khôi phục",
    "REG": "Hồi quy giao diện đã có",
}

def fingerprint(folder, entry, run):
    if folder.name.startswith("gateway-") and isinstance(run.get("build"), str):
        return run["build"], "run.json student.html"
    if entry.get("build") and isinstance(entry["build"], str):
        return entry["build"], entry["_file"]
    if isinstance(entry.get("_build"), str) and SHA.fullmatch(entry["_build"]):
        return entry["_build"], entry["_file"] + " build"
    if entry.get("_origin") == "http://127.0.0.1:8774":
        api_build = QA / "E07/api-browser-20261215111850850-2d81e/run.json"
        manifest = read(api_build).get("build", {})
        if "apps/web/dist/index.html" in manifest:
            return manifest["apps/web/dist/index.html"], "đối chiếu :8774, " + short(api_build)
    build = run.get("build", "")
    if isinstance(build, str) and SHA.fullmatch(build):
        return build, "run.json build"
    if isinstance(build, dict) and "apps/web/dist/index.html" in build:
        return build["apps/web/dist/index.html"], "run.json index.html" + (
            " · fingerprint đối chiếu dist, trang chạy dev" if folder.name.startswith("api-dev-") else ""
        )
    if folder.name == "baseline21":
        manifest = read(QA / "E00/origin21/origin.json")["served"]
        if manifest.get("apps/web/dist/index.html"):
            return manifest["apps/web/dist/index.html"], "E00/origin21/origin.json"
        return read(QA / "E00/scope/scope.json")["release"], "E00/scope/scope.json release"
    if re.search(r"-B\d*$", folder.name):
        manifest = read(QA / "E06/room-ui-components-B/run.json")
        return manifest["runtimeB"]["apps/web/dist/index.html"], "đối chiếu tên B, E06/room-ui-components-B/run.json"
    if re.search(r"-[C-Z]\d*$", folder.name):
        letter = re.search(r"-([C-Z])\d*$", folder.name).group(1)
        target = QA / f"E09/origin-{letter}/origin.json"
        manifest = read(target).get("served", {})
        if manifest.get("apps/web/dist/index.html"):
            return manifest["apps/web/dist/index.html"], "đối chiếu tên bản, " + short(target)
    return "UNKNOWN", "thiếu nhật ký"


def status(run, entry):
    if run.get("runs"):
        return "FAIL" if entry.get("_failed") else "PASS"
    if run.get("exitCode") is not None:
        return "FAIL" if run["exitCode"] else "PASS"
    if run.get("complete") is not None:
        return "PASS" if run["complete"] else "FAIL"
    value = run.get("status")
    return value if isinstance(value, str) else "UNKNOWN"


def when(item, png):
    iso = item.get("at") or item.get("utc")
    if iso:
        moment = datetime.fromisoformat(iso).astimezone(timezone.utc)
        origin = "capture"
    else:
        moment = datetime.fromtimestamp(png.stat().st_mtime, tz=timezone.utc)
        origin = "UTC sửa tệp PNG"
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z"), origin


def inspect(png):
    try:
        with Image.open(png) as sample:
            assert sample.format == "PNG"
            sample.verify()
        with Image.open(png) as sample:
            sample.load()
            return "PASS", dimension(sample.size)
    except (OSError, SyntaxError, ValueError, AssertionError) as exc:
        WARNINGS.append(f"Lỗi giải mã {short(png)} · {type(exc).__name__}")
        return "FAIL", ""


def row(png, folder, entry, notes):
    run = read(folder / "run.json")
    key = short(png)
    phase = key.split("/")[0]
    state = str(entry.get("scenario") or entry.get("state") or png.stem)
    tag = group(phase, folder.name, state)
    fp, fp_source = fingerprint(folder, entry, run)
    digest = sha(png.read_bytes())
    recorded = entry.get("sha256")
    check = "MATCH" if recorded and recorded == digest else ("MISMATCH" if recorded else "NEW")
    if check == "MISMATCH":
        WARNINGS.append("Sai băm tệp " + key)
    utc, clock = when(entry, png)
    url, route_source = route(folder, entry, state)
    outcome, pixels = inspect(png)
    display = entry.get("browserDeviceViewport", "")
    viewport = dimension(entry.get("viewport")) or dimension(entry) or entry.get("_viewport", "")
    if not viewport and (match := re.search(r"(\d+x\d+)", display)):
        viewport = match.group(1)
    viewport_source = "capture" if viewport else "kích thước PNG, không suy ra DPR"
    browser = entry.get("browser") or entry.get("_browser") or ""
    if not browser and display:
        browser = " ".join(display.split(" ")[:2])
    if re.fullmatch(r"[0-9.]+", browser):
        browser = "chromium " + browser
    version = str(entry.get("_version", ""))
    if browser in {"chromium", "webkit", "firefox"} and re.fullmatch(r"[0-9.]+", version):
        browser += " " + version
    if not browser and phase == "E04" and folder.name.startswith("review-"):
        browser = "chromium " + run["version"]
    source = entry.get("_file", "UNKNOWN")
    test = (entry.get("testCaseId") or entry.get("_test") or run.get("scenario")
            or run.get("suite") or folder.name)
    if len(str(test)) > 48:
        test = folder.name
    hints = []
    if entry.get("_repeat"):
        hints.append("nhiều lần chụp cùng tên, chỉ giữ PNG cuối")
    if entry.get("_failed"):
        hints.append("nhánh trình duyệt gặp lỗi, giữ ảnh chẩn đoán")
    task = entry.get("description") or EXPECT[tag] + " · " + state
    actual = " | ".join(dict.fromkeys(message for _, message in notes))
    if not actual:
        actual = str(entry.get("actualResult") or f"PNG {pixels} · chưa nhận xét bố cục")
    if check == "MISMATCH":
        hints.append("cần xem lại đúng ảnh sau thay đổi")
    for name, value in [("browser", browser), ("fingerprint", fp), ("route", url), ("metadata", source)]:
        if value in ("", "UNKNOWN"):
            hints.append("thiếu " + name)
    return dict(
        capture_id=phase + "-" + sha(key.encode())[:14], phase=phase, visual_group=tag,
        test_id=str(test), run_id=folder.name, run_status=status(run, entry),
        fingerprint_sha256=fp, fingerprint_source=fp_source, utc=utc, timestamp_source=clock,
        route=url, route_source=route_source, fixture=entry.get("fixture") or run.get("fixture") or folder.name,
        viewport=viewport or pixels, viewport_source=viewport_source, pixels=pixels,
        browser=browser or "UNKNOWN", expected=task, actual=actual,
        review="REVIEWED" if notes else "CAPTURED_ONLY", reviewer="Codex" if notes else "—",
        review_file=" | ".join(file for file, _ in notes) or "—",
        relative_path=png.relative_to(ROOT).as_posix(), sha256=digest, decode=outcome,
        checksum_check=check, metadata=source, caveats=" · ".join(hints) or "—",
    )

def safe_csv(value):
    value = str(value)
    # Keep a literal string even if a note starts with a spreadsheet operator.
    return "'" + value if re.match(r"^\s*[=+@-]", value) else value


def main():
    notes = review_notes()
    grouped = defaultdict(list)
    excluded = []
    for file in sorted(QA.rglob("*.png")):
        if 'coverage' in file.parts and file.name in {"sort-arrow-sprite.png", "favicon.png"}:
            excluded.append(short(file))
            continue
        folder = QA.joinpath(*file.relative_to(QA).parts[:2])
        # The gateway script appends its own timestamped run under QA_DIR.
        if file.parent.name == "screenshots" and (file.parent.parent / "class-ui.ndjson").is_file():
            folder = file.parent.parent
        grouped[folder].append(file)
    rows = []
    for folder, files in grouped.items():
        items = metadata_for(folder)
        for file in files:
            within = file.relative_to(folder).as_posix()
            rows.append(row(file, folder, items.get(within, {}), notes.get(short(file), [])))
    assert rows and len({r["capture_id"] for r in rows}) == len(rows)
    assert len({r["relative_path"] for r in rows}) == len(rows)
    target = DOC / "VISUAL_EVIDENCE_REGISTER.csv"
    with target.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS, lineterminator="\n")
        writer.writeheader()
        writer.writerows({key: safe_csv(value) for key, value in r.items()} for r in rows)
    with target.open("r", encoding="utf-8-sig", newline="") as handle:
        saved = list(csv.DictReader(handle))
        assert len(saved) == len(rows) and all(None not in r for r in saved)
    summary = {
        "file": target.name,
        "sha256": sha(target.read_bytes()),
        "count": len(rows),
        "excluded_coverage_assets": excluded,
        "meaning": [
            "Mỗi dòng là một tệp PNG còn trên đĩa, gồm mọi lượt lỗi. Mỗi ảnh có một nhóm chính.",
            "REVIEWED có nhận xét theo đúng đường dẫn. CAPTURED_ONLY mới kiểm tra tệp. REG là hồi quy bổ sung.",
            "run_status là kết quả lượt hoặc nhánh trình duyệt, không suy ra nghiệm thu hình ảnh.",
            "MATCH là băm trùng nhật ký lúc chạy. NEW là băm lần đầu khi lập bảng.",
            "Dùng dấu UTC sửa tệp nếu bộ cũ không ghi giờ chụp. Chỉ giữ phần đường dẫn của URL.",
        ],
        "by_group": {
            tag: dict(Counter(r["review"] for r in rows if r["visual_group"] == tag))
            for tag in EXPECT
        },
        "by_viewport": dict(Counter(r["viewport"] for r in rows)),
        "by_decode": dict(Counter(r["decode"] for r in rows)),
        "by_checksum": dict(Counter(r["checksum_check"] for r in rows)),
        "by_review": dict(Counter(r["review"] for r in rows)),
        "by_run_status": dict(Counter(r["run_status"] for r in rows)),
        "by_timestamp": dict(Counter(r["timestamp_source"] for r in rows)),
        "by_route": dict(Counter(r["route_source"] for r in rows)),
        "unknown": {k: sum(r[k] == "UNKNOWN" for r in rows)
                    for k in ("browser", "route", "fingerprint_sha256", "metadata", "run_status")},
        "warnings": WARNINGS,
    }
    (DOC / "VISUAL_EVIDENCE_SUMMARY.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n"
    )
    print(json.dumps({k: v for k, v in summary.items() if k not in ("file", "meaning")}))
    if WARNINGS:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
