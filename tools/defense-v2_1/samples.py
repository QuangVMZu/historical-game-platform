"""Sample encoded video for human or AI review. Never infer a visual verdict from successful decoding."""

import json
import os
import sys
from pathlib import Path

import cv2 as cv
import numpy as np

cv.setNumThreads(1)


def read(p):
    return json.loads(p.read_text(encoding="utf-8-sig"))


def film(src, sec, width=430, limit=3):
    cap = cv.VideoCapture(str(src), cv.CAP_FFMPEG, [cv.CAP_PROP_N_THREADS, 1])
    assert cap.isOpened(), src
    fps = cap.get(cv.CAP_PROP_FPS)
    rows = []
    labels = []
    for t in sec:
        k = round(fps * t)
        cap.set(1, k)
        ok, b = cap.read()
        assert ok and abs(cap.get(1) - 1 - k) <= 1, (src, t)
        scale = min(1, width / b.shape[1], 550 / b.shape[0])
        b = cv.resize(b, None, fx=scale, fy=scale, interpolation=cv.INTER_AREA)
        b = cv.copyMakeBorder(b, 0, 25, 2, 2, cv.BORDER_CONSTANT, value=(21, 32, 22))
        cv.putText(
            b,
            ("%.3fs  frame %d" % (k / fps, k)),
            (6, b.shape[0] - 6),
            cv.FONT_HERSHEY_SIMPLEX,
            0.5,
            (180, 220, 250),
            1,
            cv.LINE_AA,
        )
        labels.append(k / fps)
        rows.append(b)
    cap.release()
    while len(rows) % limit:
        rows.append(np.zeros_like(rows[0]))
    return labels, np.vstack([np.hstack(rows[j : j + limit]) for j in range(0, len(rows), limit)])


if __name__ == "__main__":
    root = Path("artifacts/qa/defense-v2_1")
    target = Path(os.environ.get("QA_DIR", ".local/review21"))
    target.mkdir(exist_ok=True, parents=True)
    review = []
    for source in sys.argv[1:]:
        run, param = source.split("@")
        folder = root / run
        if param == "clips":
            cuts = read(folder / "film.json")["clips"]
            files = [
                (
                    Path(c["path"]),
                    [c["point"] - 0.36, c["point"] - 0.08, c["point"] + 0.08, c["point"] + 0.32],
                    4,
                )
                for c in cuts
            ]
        else:
            path = next((folder / "videos").glob("*.webm"))
            files = [(path, [float(s) for s in param.split(",")], 3)]
        for path, seconds, n in files:
            sec, b = film(path, seconds, 430 if n == 4 else 490, n)
            f = target / (folder.name + "-" + path.stem + ".png")
            assert cv.imwrite(str(f), b)
            review.append(dict(path=path.as_posix(), seconds=sec, contactSheet=f.as_posix()))
    (target / "samples.json").write_text(json.dumps(review, indent=2), encoding="utf8")
    print("Decoded", len(review), "sources for review")
