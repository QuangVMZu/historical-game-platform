"""Decode real WebM frames from T12. No compositing, filters or scene simulation."""
from pathlib import Path
from datetime import datetime, timezone
import hashlib
import json
import sys
import cv2
import numpy as np


folder = Path(sys.argv[1])
meta = json.loads((folder / "run.json").read_text(encoding="utf-8"))
movie = meta["video"]
video = folder / movie["path"]
assert hashlib.sha256(video.read_bytes()).hexdigest() == movie["sha256"]
stream = cv2.VideoCapture(str(video))
assert stream.isOpened()
fps = stream.get(cv2.CAP_PROP_FPS)
frames = int(stream.get(cv2.CAP_PROP_FRAME_COUNT))
assert fps > 0 and frames > 0
output = folder / "frame-strips"
output.mkdir(exist_ok=True)
index = {
    "source": movie["path"], "sha256": movie["sha256"], "fps": fps,
    "duration": frames / fps, "reportedFrames": frames, "codec": "WebM",
    "size": [int(stream.get(cv2.CAP_PROP_FRAME_WIDTH)), int(stream.get(cv2.CAP_PROP_FRAME_HEIGHT))],
    "calibration": [], "images": [], "status": "DECODED",
    "decoder": "OpenCV " + cv2.__version__, "at": datetime.now(timezone.utc).isoformat(),
}
observed = json.loads((folder / "combat-events/matched.json").read_text(encoding="utf-8"))


def read(idx):
    stream.set(cv2.CAP_PROP_POS_FRAMES, int(idx))
    ok, frame = stream.read()
    assert ok, idx
    return frame


def extract(seconds, name, event=None, reference=None):
    number = max(0, min(frames - 1, round(seconds * fps)))
    image = read(number)
    filename = output / (name + ".png")
    assert cv2.imwrite(str(filename), image)
    data = {
        "path": filename.relative_to(folder).as_posix(), "seconds": number / fps, "frame": number,
        "event": event, "referenceTick": reference,
        "sha256": hashlib.sha256(filename.read_bytes()).hexdigest(),
    }
    index["images"].append(data)


def reduced(source):
    # This downsample is only used to align the wall and video clocks.
    return cv2.resize(source, (300, 170), interpolation=cv2.INTER_AREA).astype(np.float32)


def align(still):
    picture = folder / still["path"]
    assert hashlib.sha256(picture.read_bytes()).hexdigest() == still["sha256"]
    target = reduced(cv2.imread(str(picture)))
    epoch = datetime.fromisoformat(still["timestamp"].replace("Z", "+00:00")).timestamp()
    estimate = epoch - movie["startEstimate"] / 1000
    start = max(0, round((estimate - 2) * fps))
    stream.set(cv2.CAP_PROP_POS_FRAMES, start)
    options = []
    for idx in range(start, start + int(fps * 4)):
        ok, frame = stream.read()
        if not ok:
            break
        diff = np.abs(target - reduced(frame)).mean()
        options.append((float(diff), idx))
    score, candidate = min(options)
    offset = epoch - candidate / fps
    index["calibration"].append({
        "file": still["path"], "mae": score, "frame": candidate, "seconds": candidate / fps,
        "epochAtVideoZero": offset, "estimatedShift": estimate - candidate / fps,
    })
    return offset


for w in observed["summaries"]:
    wave = w["wave"]
    snap = next(s for s in meta["images"] if s["stage"] in {"active-" + str(wave - 1), "first-active"})
    delta = align(snap)
    traces = [e for e in observed["all"] if e["wave"] == wave and e["evidence"]]
    for side in ("unitHp", "enemyHp"):
        options = [e for e in traces if e["pool"] == side]
        if not options:
            continue
        if wave >= 4:
            sky = [e for e in options if e["visual"] == "AIR" or e["contact"]["actor"]["air"]]
            if sky:
                options = sky
        e = max(options, key=lambda x: (len(x["path"]), abs(x["before"] - x["after"])))
        marker = "wave-" + str(wave) + "-" + side
        launch = e["path"][0]["at"] / 1000 - delta
        hit = e["contact"]["time"] / 1000 - delta
        if wave in (1, 4) and len(observed["summaries"]) > 1:
            extract(launch - .1, marker + "-anticipation", e["id"], e["launchTick"] - 1)
            extract(launch, marker + "-launch", e["id"], e["launchTick"])
            extract((launch + hit) / 2, marker + "-travel", e["id"])
        if wave in (1, 4, 5) or side == "unitHp":
            extract(hit + .04, marker + "-contact", e["id"], e["resolveTick"])
        if wave in (1, 4) and len(observed["summaries"]) > 1:
            extract(hit + .42, marker + "-settled", e["id"])
extract(max(0, frames / fps - 2.5), "replay-closing")
stream.release()
(output / "decoded.json").write_text(json.dumps(index, indent=2, ensure_ascii=False), encoding="utf-8")
print("DECODED", len(index["images"]), "frames", index["duration"], "seconds")

