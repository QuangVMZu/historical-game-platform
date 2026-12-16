"""Read the generated matrices back independently. No emulators or network required."""

from collections import Counter, defaultdict
from datetime import datetime, timezone
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
import csv
import json
import math
import re


def digest(path):
    return sha256(Path(path).read_bytes()).hexdigest()


def json_data(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def matrix(name):
    with (docs / name).open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    assert rows and all(len(row) == 14 and all(row.values()) for row in rows)
    return rows


@lru_cache(None)
def load_proof(filename):
    p = Path(filename)
    assert p.resolve().is_relative_to(base.resolve()) and p.is_file(), filename
    source_hashes[filename] = digest(p)
    if p.suffix == ".ndjson":
        return [json.loads(line) for line in p.read_text(encoding="utf-8-sig").splitlines()]
    return json_data(p)


def raw(pointer):
    filename, location = pointer.split("#")
    value = load_proof(filename)
    if location.startswith("line-"):
        return value[int(location[5:]) - 1]
    for part in location.split("."):
        value = value[int(part)] if part.isdigit() else value[part]
    return value


def first(value, *keys):
    return next(value[k] for k in keys if k in value)


def check_row(row):
    p = row["proof"]
    src = raw(p)
    assert first(src, "requestId", "correlationId") == row["correlationId"], p
    assert row["verdict"] == "PASS" and src.get("verdict", "PASS") == "PASS", p
    assert abs(float(row["durationMs"]) - first(src, "ms", "elapsed", "elapsedMs")) < 0.000051, p
    if row["channel"] == "Browser":
        assert src["bytes"] > 0 and row["actual"] == row["expected"] == "PASS"
        assert first(src, "format", "type") in ("CSV", "JSON")
    else:
        actual = str(first(src, "status", "actual", "observed"))
        expected = src["expected"]
        allowed = list(map(str, expected if isinstance(expected, list) else [expected]))
        assert row["expected"] == "|".join(allowed) and row["actual"] == actual, p
        assert actual in allowed or (
            expected == "deny"
            and actual.lower().replace("_", "-") in {"permission-denied", "storage/unauthorized"}
        ), p
    if row["channel"] == "HTTP":
        assert row["route"] == src["method"] + " " + src["path"], p
        assert int(row["actual"]) < 500, p
        if "response" in src and isinstance(src["response"], dict):
            assert src["response"].get("requestId", row["correlationId"]) == row["correlationId"]
    assert "[object Object]" not in row["dataAssertion"] + row["sanitizedInput"]
    assert row["actor"] == str(
        src.get("actor")
        or src.get("who")
        or src.get("role")
        or ("editor" if row["channel"] == "Browser" else "none")
    ), p
    for field in row.values():
        assert "eyJhbGciOi" not in field and not re.search(r"Bearer\s+\S{10,}", field)
    return src


def nearest(times, q):
    return times[math.ceil(len(times) * q) - 1]


assert __debug__, "Do not disable assertions"
base = Path("artifacts/qa/defense-v2_1/C07")
docs = Path("docs/defense-v2_1/qa")
inventory = json_data(docs / "OPERATION_INVENTORY.json")
origin = Path(inventory["output"])
assert origin.parent == base and inventory["status"] == "PASS"
assert not inventory["missing"] and not inventory["runsMissing"]
source_hashes = {}
for filename in ["OPERATION_INVENTORY.json", "API_TEST_MATRIX.csv", "PERMISSION_MATRIX.csv"]:
    assert digest(docs / filename) == digest(origin / filename)
    source_hashes[(docs / filename).as_posix()] = digest(docs / filename)
index = {op["id"]: op for op in inventory["list"]}
historical = json_data("docs/defense-v2/qa/OPERATION_INVENTORY.json")
assert all(op["status"] == "PASS" for op in index.values())
assert not ({op["id"] for op in historical["list"]} - index.keys())
api, permissions = matrix("API_TEST_MATRIX.csv"), matrix("PERMISSION_MATRIX.csv")
assert api == [row for row in permissions if row["operationId"] in index]
assert {row["operationId"] for row in api} == index.keys()
events = {}
coverage = {}
actors = defaultdict(Counter)
codes = defaultdict(Counter)
mappings = set()
for row in permissions:
    original = check_row(row)
    key = row["correlationId"]
    op = row["operationId"]
    assert (key, op) not in mappings
    mappings.add((key, op))
    if op in index:
        coverage.setdefault(op, Counter())[
            "success" if row["actual"] in {"200", "PASS", "allow", "success"} else "denied"
        ] += 1
    if key in events:
        assert events[key]["proof"] == row["proof"]
        continue
    events[key] = row
    actors[row["channel"]][row["actor"]] += 1
    codes[row["channel"]][row["actual"]] += 1
for op, counts in coverage.items():
    assert index[op]["success"] == counts["success"] > 0
    assert index[op]["denied"] == counts["denied"]
    assert counts["denied"] or index[op]["negativeNA"]
assert len(events) == inventory["stats"]["distinct"]
latencies = {}
for channel, metrics in inventory["stats"]["channels"].items():
    values = sorted(float(r["durationMs"]) for r in events.values() if r["channel"] == channel)
    actual = dict(total=len(values), p50=nearest(values, 0.5), p95=nearest(values, 0.95), max=max(values))
    assert all(value == metrics[k] for k, value in actual.items())
    latencies[channel] = actual

snapshot = base / inventory["sourceSnapshot"]["run"] / "source.json"
assert digest(snapshot) == inventory["sourceSnapshot"]["sha256"]
files = json_data(snapshot)["hashes"]
product = {
    file: old
    for file, old in files.items()
    if file.startswith(("apps/", "packages/", "content/"))
    or file in {"firestore.rules", "database.rules.json", "storage.rules"}
}
diff = {
    file: {"atTest": old, "current": digest(file)} for file, old in product.items() if old != digest(file)
}
# Four frontend changes since the API snapshot, checked against both immutable
# build inputs. Re-verify the delayed READ on the running build as well.
release = base.parent
reviewed = {
    "apps/web/src/Defense.tsx",
    "apps/web/src/defense.css",
    "packages/game-engine/src/defense/combat.ts",
    "packages/game-engine/src/defense/health.ts",
}
assert set(diff) == reviewed, "Recheck the API inputs after product changes"
for origin_name, expected in (
    ("mirrorF", "4e16800eac1c76afcbdb3b11c9aaecdc71df3ec587a2146717dd5e7a9daa7c27"),
    ("buildF", "229a16f8531107e6dab6abe2d896eec653cd031723170d2246630fadf28c4ac7"),
):
    version = release / "C09" / origin_name / "source.json"
    assert digest(version) == expected
    frozen = json_data(version)["hashes"]
    assert all(frozen[f] == diff[f]["current"] for f in reviewed)
delayed = release / "C03/lateF"
assert json_data(delayed / "run.json")["exitCode"] == 0
receipt = json_data(delayed / "browser.json")["delay"]
assert receipt["status"] == 200 and receipt["stage"] == "SETTLE" and receipt["sameKey"]
assert receipt["released"] - receipt["at"] >= 8000 and receipt["alert"]["contrast"] >= 4.5
assert json_data(base / "unit6/run.json")["exitCode"] == 0
assert json_data(base / "recoverE2/run.json")["exitCode"] == 0
assert json_data(release / "C09/chainF-check/run.json")["exitCode"] == 0
room_builds = set()
room_sources = set()
for tag in inventory["inputs"]:
    run = json_data(base / tag / "run.json")
    assert run["status"] == "PASS" and run["exitCode"] == 0
    if tag.startswith("api-"):
        assert run["stable"] and run["reference"] == inventory["sourceSnapshot"]
    else:
        for file, checksum in run["files"].items():
            normal = file.replace("\\", "/")
            if normal == "apps/functions/lib/index.js":
                room_builds.add(checksum)
            if normal in product:
                room_sources.add(normal)
                assert product[normal] == checksum, normal
assert len(room_builds) == 1 and len(room_sources) >= 9
stamp = datetime.now(timezone.utc)
dest = base / ("api-proof-" + stamp.strftime("%Y%m%d%H%M%S%f"))
dest.mkdir()
proof = dict(
    phase="C07",
    at=stamp.isoformat(),
    status="PASS",
    script=digest(__file__),
    command="python tools/defense-v2_1/verify-api.py",
    origin=origin.as_posix(),
    matrix=len(api),
    permissions=len(permissions),
    unique=len(events),
    operations=len(index),
    mappings=len(mappings),
    actors=actors,
    codes=codes,
    latency=latencies,
    sourceCount=len(product),
    sourceDelta=diff,
    classroomSourceMatched=sorted(room_sources),
    classroomFunctions=sorted(room_builds),
)
for name, obj in [("run.json", proof), ("evidence-index.json", source_hashes)]:
    (dest / name).write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
(dest / "SHA256SUMS.txt").write_text(
    "".join(digest(p) + "  " + p.name + "\n" for p in sorted(dest.iterdir())), encoding="utf-8"
)
print(dest.as_posix(), proof["status"], "rows", len(permissions), "unique", len(events))
