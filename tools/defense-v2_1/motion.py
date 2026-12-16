"""Independent measurements using samples captured during live combat."""

import itertools
import json
import math
import os
import re
import statistics
import sys
from collections import defaultdict
from pathlib import Path

root = Path("artifacts/qa/defense-v2_1")
out = Path(os.environ["QA_DIR"])


def load(p):
    return json.loads(p.read_text("utf-8-sig"))


schedule = load(root / "C01/timing1/timing.json")["comparison"]
rows = []
for name in sys.argv[1:]:
    run = root / name
    comparison = load(run.parent / (run.name + "-check") / "comparison.json")
    for wave in comparison["waves"]:
        tag = wave["tag"]
        if "-loss" in tag:
            continue
        c, w = [int(x) - 1 for x in re.findall(r"\d+", tag)]
        samples = load(run / "combat-events" / (tag + "-frames.json"))
        actors = defaultdict(list)
        for f in samples:
            _, _, rw, rh = f["rect"]
            turned = rh > rw * 1.18
            safe = min(rh * 0.16, 56 if turned else 38 if rh < 445 else 0)
            scale = min(rw / (840 if turned else 1600), (rh - safe) / (1600 if turned else 840))
            for a in f["actors"]:
                id, family, hp, pose, x, y = a
                match = re.search(r"-E(\d+)$", id)
                if not match or pose == "EXIT" or hp <= 0 or f["ft"] < 1:
                    continue
                num = int(match[1])
                actors[num].append([x / scale, y / scale, f["ft"], f["epoch"], family])
        for t in (s for s in schedule if s["c"] == c and s["w"] == w):
            p = actors[t["id"]]
            if len(p) < 2 or p[-1][2] - p[0][2] < 4:
                continue
            assert all(x[-1] == t["family"] for x in p)
            # Use the displayed body, including changes in apparent altitude. For AIR
            # also compare the level footprint using its analytic elevation envelope.
            path = 0
            corrected = 0
            for x, z in itertools.pairwise(p):
                path += math.dist(x[:2], z[:2])

                def floor(a):
                    u = (a[2] - t["entry"]) / (t["arrival"] - t["entry"])
                    return (a[0], a[1] + (70 + 16 * math.sin(math.pi * u) if t["sky"] else 0))

                corrected += math.dist(floor(x), floor(z))
            sim = (p[-1][2] - p[0][2]) / 10
            wall = (p[-1][3] - p[0][3]) / 1000
            rows.append(
                dict(
                    run=name,
                    tag=tag,
                    id=t["id"],
                    family=t["family"],
                    n=len(p),
                    sec=sim,
                    wall=wall,
                    bodySpeed=path / sim,
                    realSpeed=path / wall,
                    worldSpeed=corrected / sim,
                    ratio=corrected / sim / t["normalizedReference"],
                )
            )
summary = []
for name in sys.argv[1:]:
    for family in ["FOOT", "SCOUT", "WHEEL", "TRACK", "AIR"]:
        s = [r for r in rows if r["run"] == name and r["family"] == family]
        if not s:
            continue
        summary.append(
            dict(
                run=name,
                family=family,
                n=len(s),
                **{
                    key: statistics.median(r[key] for r in s)
                    for key in ["bodySpeed", "realSpeed", "worldSpeed", "ratio"]
                },
                lo=min(r["ratio"] for r in s),
                hi=max(r["ratio"] for r in s),
            )
        )
(out / "motion.json").write_text(json.dumps(dict(summary=summary, actors=rows), indent=2))
for t in summary:
    print(t["run"], t["family"], t["n"], *[round(t[x], 3) for x in ("lo", "ratio", "hi")])
assert len(set(t["family"] for t in summary)) == 5
assert all(0.45 <= t["ratio"] <= 0.55 for t in summary)
