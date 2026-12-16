"""Read-only V2.2 text evidence inspection. Never print values, snippets or offsets."""

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sys
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[2]
QA = ROOT / "artifacts/qa/defense-v2_2"
DOCS = ROOT / "docs/defense-v2_2"
SCOPED = ("play21", "play22", "api22")
BINARY = {".png", ".pdf", ".xlsx", ".webm", ".mp4", ".jpg", ".jpeg", ".webp"}
TOKEN = re.compile(r"(?<![\w-])eyJ[\w-]{8,}\.[\w-]{12,}\.[\w-]*", re.ASCII)
BEARER = re.compile(r"\bbearer\s+[\w.~+/=-]{20,}", re.I | re.ASCII)
TOKEN_FIELD = re.compile(
    r"""["']?(?:id[_-]?token|access[_-]?token|refresh[_-]?token|custom[_-]?token|session[_-]?cookie)["']?\s*[:=]\s*["']?[\w.~+/=-]{24,}""",
    re.I | re.ASCII,
)
KEY_ARRAY = re.compile(r"""["']correctIndices["']\s*:\s*\[\s*[0-3]""")
PRIVATE_FIELD = re.compile(
    r"""["'](?:correct|correctIndices)["']\s*:\s*(?:\[\s*)?[0-3](?!\d)"""
)
UNICODE = re.compile(r"\\u([0-9a-fA-F]{4})")
LETTER_GROUPS = re.compile(r"(?<![A-Z])[A-D]{1,3}(?![A-Z])")


def private_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def decode(raw):
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw.decode("utf-16")
    return raw.decode("utf-8-sig")


def only_statistics(raw, expected):
    # Classroom results also have a numeric "correct" count. Exempt it only
    # when *all* matched fields are counters in objects carrying related stats.
    count = 0

    def visit(row):
        nonlocal count
        c = row.get("correct")
        if (
            type(c) is int
            and 0 <= c <= 3
            and not {
                "prompt",
                "options",
                "correctIndices",
                "answer",
                "explanation",
            }.intersection(row)
            and {
                "wrong",
                "incorrect",
                "skipped",
                "timeout",
                "answered",
                "total",
                "score",
            }.intersection(row)
        ):
            count += 1
        return row

    try:
        json.loads(raw, object_hook=visit)
    except (ValueError, RecursionError):
        return False
    return count == expected


def detector():
    accounts = [
        staff
        for name in SCOPED
        for staff in private_json(ROOT / f".local/defense-{name}/.local/accounts.json")
    ]
    passwords = {s["password"] for s in accounts}
    emails = {s["email"].lower() for s in accounts}
    if not passwords or not all(len(s) >= 8 for s in passwords):
        raise ValueError("staff")
    passwords |= {quote(s, safe="") for s in passwords}
    rows = private_json(ROOT / ".local/mln131/bank.json")["items"]
    if len(rows) != 45 or len({i["prompt"] for i in rows}) != 45:
        raise ValueError("bank")
    orders = [
        sorted(rows, key=lambda i: i["stt"]),
        sorted(rows, key=lambda i: (i["campaign"], i["wave"], i["tier"])),
    ]
    key_signatures = [
        "".join("ABCD"[k] for row in seq for k in row["correctIndices"])
        for seq in orders
    ]

    def inspect(text):
        flags = set()
        raw = text
        text = UNICODE.sub(lambda m: chr(int(m[1], 16)), text)
        text = text.replace('\\"', '"').replace("\\/", "/").replace("\\n", "\n")
        lower = text.lower()
        if any(value in text for value in passwords):
            flags.add("known-staff-password")
        if "@" in text and any(email in lower for email in emails):
            flags.add("staff-email")
        if "eyJ" in text and TOKEN.search(text):
            flags.add("jwt")
        if "bearer" in lower and BEARER.search(text):
            flags.add("bearer-authorization")
        if ("token" in lower or "cookie" in lower) and TOKEN_FIELD.search(text):
            flags.add("token-field")
        if "-----BEGIN PRIVATE KEY-----" in text:
            flags.add("private-key")
        if sum(i["prompt"] in text for i in rows) >= 38:
            flags.add("bulk-question-text")
        if any(i["explanation"] in text for i in rows):
            flags.add("source-explanation")
        if "correct" in text:
            total = len(PRIVATE_FIELD.findall(text))
            if KEY_ARRAY.search(text) or (
                total >= 38 and not only_statistics(raw, total)
            ):
                flags.add("structured-answer-key")
        if all(c in text for c in "ABCD"):
            letters = "".join(LETTER_GROUPS.findall(text))
            if any(key in letters or key in text for key in key_signatures):
                flags.add("ordered-answer-key")
        return sorted(flags)

    # Positive controls are transient and never serialized, including on failure.
    controls = [
        (next(iter(passwords)), "known-staff-password"),
        (next(iter(emails)), "staff-email"),
        ("eyJ" + "z" * 12 + "." + "y" * 25 + ".", "jwt"),
        ("Bearer " + "x" * 28, "bearer-authorization"),
        ('"idToken":"' + "x" * 26 + '"', "token-field"),
        ("-----BEGIN PRIVATE KEY-----", "private-key"),
        ("\n".join(i["prompt"] for i in rows), "bulk-question-text"),
        (rows[0]["explanation"], "source-explanation"),
        (
            json.dumps({"correctIndices": rows[0]["correctIndices"]}),
            "structured-answer-key",
        ),
        (json.dumps([{"correct": 0}] * 45), "structured-answer-key"),
        (" ".join(key_signatures[0]), "ordered-answer-key"),
    ]
    if any(label not in inspect(text) for text, label in controls):
        raise ValueError("positive-control")
    if inspect(json.dumps([{"correct": 0, "wrong": 1}] * 45)):
        raise ValueError("negative-control")
    return inspect, len(controls)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", help="Optional new subdirectory name under E09")
    args = parser.parse_args()
    if args.report and not re.fullmatch("[A-Za-z0-9_-]{1,64}", args.report):
        raise ValueError("report")
    inspect, positive = detector()
    checks, excluded, issues = Counter(), Counter(), []
    started = datetime.now(timezone.utc).isoformat()
    for folder in (DOCS, QA):
        if not folder.is_dir():
            raise ValueError("scope")
        for f in sorted(folder.rglob("*")):
            if not f.is_file():
                continue
            path = f.relative_to(ROOT).as_posix()
            if f.suffix.lower() in BINARY:
                excluded[f.suffix.lower()] += 1
                continue
            if f.is_symlink() or not f.resolve().is_relative_to(folder.resolve()):
                matches = ["outside-scope"]
            else:
                try:
                    matches = inspect(decode(f.read_bytes()))
                    checks[f.suffix.lower() or "text"] += 1
                except (UnicodeError, OSError):
                    matches = ["unreadable"]
            for label in matches:
                issues.append(dict(path=path, category=label))
                print(path, label)
    if not checks:
        raise ValueError("empty")
    if args.report:
        destination = QA / "E09" / args.report
        destination.mkdir(parents=True, exist_ok=False)
        output = destination / "scan.json"
        report = {
            "started": started,
            "finished": datetime.now(timezone.utc).isoformat(),
            "scannerSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            "scope": ["docs/defense-v2_2", "artifacts/qa/defense-v2_2"],
            "positiveControls": positive,
            "negativeControls": 1,
            "textFiles": sum(checks.values()),
            "extensions": checks,
            "excludedBinaryFiles": excluded,
            "issues": issues,
            "status": "FAIL" if issues else "PASS",
        }
        output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
        print(output.relative_to(ROOT).as_posix(), "scan-report")
    return int(bool(issues))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as err:
        print(
            "tools/defense-v2_2/safe-evidence.py", type(err).__name__, file=sys.stderr
        )
        sys.exit(2)
