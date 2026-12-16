"""Selected 1x PTS intervals following review of full recordings."""

import json
import os
import subprocess
from pathlib import Path

import imageio_ffmpeg

out = Path(os.environ["QA_DIR"])
(out / "videos").mkdir(exist_ok=True)
clips = []
for name, run, start, end in [
    ("loss-retry", "C06/retry", 69, 81),
    ("LOGISTICS", "C04/roster", 412, 418),
    ("MEDICAL", "C04/roster", 467, 473),
    ("ENGINEERS", "C04/roster", 513, 519),
]:
    folder = Path("artifacts/qa/defense-v2_1") / run
    v = next((folder / "videos").glob("*.webm"))
    path = out / "videos" / (name + ".webm")
    subprocess.run(
        [
            imageio_ffmpeg.get_ffmpeg_exe(),
            "-loglevel",
            "error",
            "-threads",
            "2",
            "-ss",
            str(start),
            "-i",
            str(v),
            "-t",
            str(end - start),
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
            str(path),
        ],
        check=True,
    )
    w = json.loads((folder / "browser.json").read_text())["waves"]
    ref = next((row["events"] for row in w if row.get("kind") == name), "c1-loss-w2")
    clips.append(dict(source=v.as_posix(), path=path.as_posix(), begin=start, end=end, ref=ref, point=3))
    print(name, start, end)
(out / "film.json").write_text(json.dumps(dict(clips=clips), indent=2), encoding="utf8")
