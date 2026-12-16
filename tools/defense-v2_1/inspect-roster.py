"""Auditor's contact sheets. Copy pixels from the unmodified native captures at 1:1."""

import json
import os
from pathlib import Path

from PIL import Image

src = Path("artifacts/qa/defense-v2_1/C04/roster")
out = Path(os.environ["QA_DIR"])
names = [w["kind"] for w in json.loads((src / "browser.json").read_text())["waves"]]
for part in range(2):
    page = Image.new("RGB", (3 * 396, 5 * 170))
    refs = []
    for row, kind in enumerate(names[part * 5 : part * 5 + 5]):
        for col in range(3):
            f = src / "screenshots" / f"{kind}-{col + 1}.png"
            raw = Image.open(f)
            assert raw.size == (1366, 768)
            boxes = [(163, 303, 275, 469), (1077, 542, 1359, 708)]
            for box, offset in zip(boxes, [0, 113]):
                page.paste(raw.crop(box), (396 * col + offset, 170 * row))
            refs.append(dict(source=f.as_posix(), boxes=boxes, row=row, column=col))
    page.save(out / f"level-{part}.png")
    (out / f"level-{part}.json").write_text(json.dumps(refs, indent=2))
