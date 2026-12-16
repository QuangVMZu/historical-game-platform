"""Check and extract selected real classroom frames using decoded PTS, not estimated indices."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path

os.environ.setdefault("OPENCV_FFMPEG_THREADS", "1")
if os.name == "nt":
    # The evidence reader must yield resources to the emulator.
    import ctypes
    ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x40)

import cv2
import numpy as np

cv2.setNumThreads(1)
parser = argparse.ArgumentParser()
parser.add_argument("folder", type=Path)
parser.add_argument("--check", nargs="+", type=int, help="wave numbers to compare to live stills")
parser.add_argument("--event", nargs="+", action="append", help="event suffix followed by seconds")
args = parser.parse_args()
folder = args.folder
run = json.loads((folder / "run.json").read_text(encoding="utf-8"))
movie = run["video"]
observed = json.loads((folder / "combat-events" / "matched.json").read_text(encoding="utf-8"))
video = folder / movie["path"]
assert hashlib.sha256(video.read_bytes()).hexdigest() == movie["sha256"]
stream = cv2.VideoCapture(str(video))
assert stream.isOpened()
fps = stream.get(cv2.CAP_PROP_FPS)
assert fps > 0
output = folder / "frame-pts"
output.mkdir(exist_ok=True)
metadata = output / "decoded.json"
index = json.loads(metadata.read_text(encoding="utf-8")) if metadata.exists() else {
    "source": movie["path"], "sha256": movie["sha256"], "fps": fps,
    "check": [], "images": [], "decoder": "OpenCV " + cv2.__version__,
}
assert index["sha256"] == movie["sha256"]


def frames(start, stop):
    # In long Playwright captures an index seek may land before the requested
    # timestamp. The timestamp of the actual decoded frame is authoritative.
    seek = max(0, start - 0.4)
    for _ in range(5):
        stream.set(cv2.CAP_PROP_POS_MSEC, seek * 1000)
        ok, frame = stream.read()
        assert ok
        t = stream.get(cv2.CAP_PROP_POS_MSEC) / 1000
        if t <= start + 0.5 / fps:
            break
        seek = max(0, seek - (t - start) - 0.6)
    assert t <= start + 0.5 / fps, (start, t)
    while ok and t <= stop + 1 / fps:
        if t >= start - 1 / fps:
            yield t, frame
        ok, frame = stream.read()
        if ok:
            at = stream.get(cv2.CAP_PROP_POS_MSEC) / 1000
            assert at > t, (t, at)
            t = at


def small(frame):
    # This thumbnail is only used for comparison, never saved as evidence.
    return cv2.resize(frame, (300, 170), interpolation=cv2.INTER_AREA).astype(np.float32)


for w in args.check or []:
    snap = next(s for s in run["images"] if s["stage"] in {"active-" + str(w - 1), "first-active"})
    target = small(cv2.imread(str(folder / snap["path"])))
    stamp = datetime.fromisoformat(snap["timestamp"].replace("Z", "+00:00")).timestamp()
    expected = stamp - movie["startEstimate"] / 1000
    scores = [(float(np.mean(abs(small(f) - target))), t) for t, f in frames(expected - 3, expected + 4)]
    error, actual = min(scores)
    anchors = [e for e in observed["all"] if e["wave"] == w and e["evidence"]]
    entry = {
        "wave": w, "screenshot": snap["path"], "expected": expected, "nearest": actual,
        "mae": error, "shift": actual - expected,
        "events": [{
            "id": e["id"], "launch": round(e["path"][0]["at"] / 1000 - stamp + actual, 3),
            "contact": round(e["contact"]["time"] / 1000 - stamp + actual, 3),
        } for e in anchors],
    }
    index["check"].append(entry)
    print("PTS", w, expected, actual, error, flush=True)

for request in args.event or []:
    suffix, *times = request
    assert times
    candidates = [e for e in observed["all"] if e["id"].endswith("-" + suffix)]
    assert len(candidates) == 1 and candidates[0]["evidence"], suffix
    event = candidates[0]
    wanted = sorted(set(float(s) for s in times))
    assert wanted[-1] - wanted[0] <= 8
    cursor = 0
    for t, frame in frames(wanted[0] - 0.12, wanted[-1] + 0.5):
        if t + 0.5 / fps < wanted[cursor]:
            continue
        number = round(t * fps)
        f = output / f"pts-{suffix}-{number}.png"
        assert not f.exists(), f
        assert cv2.imwrite(str(f), frame)
        index["images"].append({
            "path": f.relative_to(folder).as_posix(), "seconds": t, "requested": wanted[cursor],
            "event": event["id"], "frame": number, "wave": event["wave"],
            "sha256": hashlib.sha256(f.read_bytes()).hexdigest(),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        })
        print("PTS", f.name, t, flush=True)
        cursor += 1
        if cursor == len(wanted):
            break
    assert cursor == len(wanted)
    metadata.write_text(json.dumps(index, indent=2, ensure_ascii=False), encoding="utf-8")

stream.release()
metadata.write_text(json.dumps(index, indent=2, ensure_ascii=False), encoding="utf-8")

