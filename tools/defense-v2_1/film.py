"""Extract frames from the continuous Playwright recording. Canvas samples give exact tick evidence."""

import json
import os
import sys
from pathlib import Path

import cv2 as cv
import numpy as np

cv.setNumThreads(1)
base = Path(sys.argv[1])
out = Path(os.environ.get("QA_DIR", str(base)))
for folder in ["screenshots", "videos", "frame-strips"]:
    (out / folder).mkdir(parents=True, exist_ok=True)
p = json.loads((base / "browser.json").read_text("utf8"))
origin = p["videoEpoch"]
video = next((base / "videos").glob("*.webm"))
v = cv.VideoCapture(str(video), cv.CAP_FFMPEG, [cv.CAP_PROP_N_THREADS, 2])
assert v.isOpened()
fps = v.get(5)
W, H = int(v.get(3)), int(v.get(4))


def at(i):
    if int(v.get(1)) != i:
        v.set(1, i)
    ok, b = v.read()
    assert ok and abs(v.get(1) - i - 1) <= 1, (i, v.get(1))
    return b


def mark(at):
    return max(0, round((at - origin) * fps / 1000))


def snap(file, b):
    assert cv.imwrite(str(file), b, [cv.IMWRITE_PNG_COMPRESSION, 3])


info = dict(
    source=video.as_posix(),
    epoch=origin,
    fps=fps,
    size=[W, H],
    frames=int(v.get(7)),
    stills=[],
    clips=[],
    strips=[],
)


def shot(t, name, tick, tag, frame=None):
    i = mark(t) if frame is None else frame
    f = out / "screenshots" / (name + ".png")
    snap(f, at(i))
    info["stills"].append(
        dict(label=name, path=f.as_posix(), frame=i, sec=i / fps, tickAtMarker=tick, tag=tag)
    )


def cut(name, t, pre, post, ref="", frame=None):
    frame = mark(t) if frame is None else frame
    i = max(0, frame - round(pre * fps))
    end = min(info["frames"] - 2, frame + round(post * fps))
    f = out / "videos" / (name + ".webm")
    # Limit local encoder concurrency to reduce impact on other browser journeys.
    import subprocess

    import imageio_ffmpeg

    subprocess.run(
        [
            imageio_ffmpeg.get_ffmpeg_exe(),
            "-loglevel",
            "error",
            "-threads",
            "2",
            "-ss",
            str(i / fps),
            "-i",
            str(video),
            "-t",
            str((end - i) / fps),
            "-an",
            "-c:v",
            "libvpx",
            "-b:v",
            "3M",
            "-crf",
            "10",
            "-threads",
            "2",
            "-deadline",
            "realtime",
            "-cpu-used",
            "7",
            str(f),
        ],
        check=True,
    )
    info["clips"].append(
        dict(path=f.as_posix(), begin=i / fps, end=end / fps, ref=ref, point=(frame - i) / fps)
    )


for m in p.get("videoFrames", []):
    if not m["state"].startswith("c") or m["state"].endswith(
        ("-133", "-139", "-368", "-47", "-90", "-143", "-54", "-12", "-317", "-125", "-335")
    ):
        shot(m["at"], m["state"], m["tick"], m["route"])


# Page time and video PTS can differ under load. Match the actual target pixels.
def register(tag, folder, c):
    row = c["rows"][4]
    rect = next(
        f["rect"]
        for f in json.loads((base / "combat-events" / (tag + "-frames.json")).read_text())
        if f["draw"] == row["draw"]
    )
    x = round(row["left"] + rect[0]) + 116
    y = round(row["top"] + rect[1]) + 106
    rw = min(x, W - x, 52)
    rh = min(y, H - y, 75)
    assert min(rw, rh) > 12
    target = cv.imread(str(folder / row["path"]))[106 - rh : 106 + rh, 116 - rw : 116 + rw]
    est = mark(row["epoch"])
    first = max(0, est - round(fps * 2.8))
    last = min(info["frames"] - 2, est + round(fps * 7.5))
    # Narrow repeated, visually identical contacts using inspected video PTS.
    # Bounds are offsets in seconds from the page estimate. Keep them in the run command.
    if "CLIP_BOUNDS" in os.environ:
        bounds = json.loads(os.environ["CLIP_BOUNDS"]).get(tag + "-" + c["name"])
        if bounds:
            start, end = bounds
            first, last = max(first, est + round(fps * start)), min(last, est + round(fps * end) + 1)
            assert first < last
    scores = []
    for j in range(first, last):
        src = at(j)[y - rh : y + rh, x - rw : x + rw]
        scores.append((round(float(cv.absdiff(target, src).mean()), 3), j))
    score, i = min(scores)
    print(tag, c["name"], est, i, score, flush=True)
    return i, score


for file in sorted((base / "frame-strips").glob("*/index.json")):
    tag = file.parent.name
    for c in json.loads(file.read_text("utf8")):
        if len(c["rows"]) != 6 or not c.get("event"):
            continue
        cells = []
        for i, r in enumerate(c["rows"]):
            b = cv.imread(str(file.parent / r["path"]))
            assert b is not None
            b = cv.copyMakeBorder(b, 28, 30, 1, 1, cv.BORDER_CONSTANT, value=(33, 33, 25))
            cv.putText(
                b,
                r["state"] + "  %.2f" % (r["tick"]),
                (6, 19),
                cv.FONT_HERSHEY_SIMPLEX,
                0.53,
                (255, 240, 210),
                1,
                cv.LINE_AA,
            )
            detail = "%.3f s  #%d" % ((r["epoch"] - origin) / 1000, r["draw"])
            if r.get("hp") is not None:
                detail += "  HP " + str(r["hp"])
            cv.putText(b, detail, (5, 258), cv.FONT_HERSHEY_SIMPLEX, 0.48, (190, 220, 255), 1, cv.LINE_AA)
            cells.append(b)
        name = tag + "-" + c["name"]
        f = out / "frame-strips" / (name + ".png")
        snap(f, np.hstack(cells))
        t = c["rows"][4]["epoch"]
        if p["journey"] == "air" and tag.endswith("w1"):
            continue
        i, score = register(tag, file.parent, c)
        info["strips"].append(
            dict(
                tag=tag,
                event=c["event"],
                path=f.as_posix(),
                raw=file.as_posix(),
                at=i / fps,
                epochEstimate=mark(t) / fps,
                meanPixelError=score,
                draw=c["rows"][4]["draw"],
            )
        )
        shot(t, name, None, tag, i)
        if "videos" in sys.argv and (tag.endswith("w4") or tag.endswith("w5") or "air" != p["journey"]):
            cut(name, t, 2.2, 2.5, c["id"], i)
if "roster" == p["journey"] and "videos" in sys.argv:
    for i, w in enumerate(p["waves"]):
        if w["events"]:
            t = p["videoFrames"][i * 2 + 1]["at"] + 27000
            cut(w["kind"], t, 2, 2, w["events"][0]["id"])
if p["journey"] == "retry" and "videos" in sys.argv:
    cut("loss-retry", p["waves"][1]["endAt"], 4, 6, "c1-loss-w2")
v.release()
(out / "film.json").write_text(json.dumps(info, indent=2), encoding="utf8")
print(fps, W, H, info["frames"], len(info["stills"]), len(info["strips"]), len(info["clips"]))
