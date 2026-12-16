"""Reconcile the non-recorded release measurements, retaining the original combined verdict."""

import os
from pathlib import Path
from reports import OUT, data, final_perf, profilecheck, perf, samples
from verify import dump, sha

assert perf["build"] == data("C09/launchF", "origin.json")["checks"][1]["html"]
assert [(g["w"], g["h"], g["cpu"], g["dpr"]) for g in samples] == [
    (1440, 900, 1, 1),
    (1912, 901, 1, 1),
    (390, 844, 3, 2),
]
assert not perf["errors"]
for g in samples:
    trials = g["samples"]
    assert len(trials) == 10 and profilecheck(g)
    assert all(t["key"].startswith("profiles-") and not t["calls"] and t["motionPx"] > 10 for t in trials)
    assert sorted(t["fps"] for t in trials)[4] == g["median"]
    assert any(t["full"] and t["matched"] == 176 for t in trials)
out = dict(
    scope="C09 · Chỉ xét 30 phép đo đã có, không bật ghi. Chi phí ghi báo cáo riêng theo cập nhật của người dùng.",
    build=perf["build"],
    source=final_perf + "/campaign-performance.json",
    sha256=sha(OUT / final_perf / "campaign-performance.json"),
    original=perf["status"],
    originalExit=data(final_perf)["exitCode"],
    gameplay=[
        dict(
            width=g["w"],
            median=g["median"],
            threshold=g["threshold"],
            cases=len(g["samples"]),
            status=g["status"],
        )
        for g in samples
    ],
    recording=[dict(width=g["w"], fps=g["median"], status=g["status"]) for g in perf["observer"]],
    interruptedRepeat=data("C08/art-perf8")["status"],
)
dump(Path(os.environ["QA_DIR"]) / "scope.json", out)
print(out)
