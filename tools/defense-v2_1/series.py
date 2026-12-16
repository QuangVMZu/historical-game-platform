"""Read game reducer outputs, including control repeats. Never synthesize outcomes."""

import hashlib
import itertools
import json
import os
from pathlib import Path

out = Path(os.environ["QA_DIR"])


def load(p):
    return json.loads(Path(p).read_text("utf-8-sig"))


def calc(batch):
    root = Path("artifacts/qa")
    p = root / ("defense-v2/P09/balance2" if batch == "old" else "defense-v2_1/C08/" + batch) / "balance.json"
    data = load(p)
    rr = data["rows"]
    assert len(rr) == data["attempts"] == 4800 and len(data["summary"]) == 48
    seen = set()
    target = {}
    for r in rr:
        k = r["campaign"], r["policy"], r["profile"], r["seed"]
        assert k not in seen
        seen.add(k)
        assert not (r["policy"] == "empty" and r["win"])
        assert all(w["credits"] >= 0 for w in r["waves"])
        assert len(r["correct"]) == len(r["waves"]) * 3
        target[k] = r["correct"]

    def count_inputs(v):
        return len({json.dumps([r["campaign"], r["correct"], r["ops"]], sort_keys=True) for r in v})

    groups = []
    for c, policy in itertools.product(range(3), ["empty", "basic", "support", "mixed"]):
        group = [r for r in rr if r["campaign"] == c and r["policy"] == policy]
        assert len(group) == 400
        g = dict(
            c=c + 1,
            policy=policy,
            counts=[],
            wins=[],
            initialMiss=[],
            uniqueInputs=count_inputs(group),
            distinctDigests=len(set(r["digest"] for r in group)),
        )
        for profile in (0, 0.5, 0.75, 1):
            t = [r for r in group if r["profile"] == profile]
            assert len(t) == 100
            g["counts"].append(len(t))
            g["wins"].append(sum(r["win"] for r in t))
            g["initialMiss"].append(sum(r["win"] and not r["correct"][0] for r in t))
        groups.append(g)
    if batch == "finalbalance":
        for g in [g for g in groups if g["policy"] == "mixed"]:
            assert sum(g["initialMiss"]) > 0 and g["wins"][2] > 0
        for r in rr:
            for w in r["waves"]:
                assert w["combat"]["healed"] <= 200
    return target, dict(
        groups=groups,
        batch=batch,
        path=p.as_posix(),
        sha256=hashlib.sha256(p.read_bytes()).hexdigest(),
        n=len(rr),
        win=sum(r["win"] for r in rr),
        distinctInputs=count_inputs(rr),
        distinctDigests=len({r["digest"] for r in rr}),
        lostAfterFirstError=sum(not r["win"] and not r["correct"][0] for r in rr),
        winsAfterFirstError=sum(r["win"] and not r["correct"][0] for r in rr),
        maxHeal=max(w.get("combat", {}).get("healed", 0) for r in rr for w in r["waves"]),
    )


series = []
prior = {}
for group in ["old", "pilot", "trial2", "finalbalance"]:
    inputs, g = calc(group)
    if prior:
        assert prior.keys() == inputs.keys()
        for k, a in prior.items():
            b = inputs[k]
            assert all(x == y for x, y in zip(a, b))
    prior = inputs
    series.append(g)
    print(g["batch"], g["win"], g["distinctInputs"], g["distinctDigests"], g["winsAfterFirstError"])
(out / "series.json").write_text(json.dumps(series, indent=2), encoding="utf8")
