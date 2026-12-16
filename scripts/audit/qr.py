"""Read QR symbols directly from the local Playwright screenshots."""
import datetime
import json
import re
import sys
from pathlib import Path
import cv2

root = Path(sys.argv[1])
records = []
for label in sys.argv[2:]:
    image = root / label / "screenshots/host/qr.png"
    pixels = cv2.imread(str(image))
    assert pixels is not None
    for scale in (1, 1.5, 2):
        view = cv2.resize(pixels, None, fx=scale, fy=scale)
        value, corners, _ = cv2.QRCodeDetector().detectAndDecode(view)
        if value:
            break
    assert corners is not None and re.fullmatch(
        r"http://127\.0\.0\.1:4173/rooms\?code=[A-Z0-9]{6}", value
    ), label
    records.append({"image": image.relative_to(root).as_posix(), "url": value, "scale": scale})
out = {"opencv": cv2.__version__, "time": datetime.datetime.now().astimezone().isoformat(), "qr": records}
(root / "qr-scan.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
print("PASS", len(records), "room links decoded")
