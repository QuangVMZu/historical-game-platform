"""Reconstruct the approved JSONL serialization in memory, without publishing questions."""
import csv
from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
from uuid import uuid4


EXPECTED = "4fb11eddecceb82e9e80a2db6888d90acf8dcc13661b9cc1dd014478872e3f56"
PRIVATE = "ffb8d54cccf8e8544ab5d616cded37e2f7604249457448f5be03522502c26e48"
TIERS = ("Dễ", "Vừa", "Khó")


def restore(item):
    """Inverse of the lossless V2.2 import, including multiline choices and sources."""
    options = item["options"]
    indices = item["correctIndices"]
    assert len(options) == len(set(options)) == 4
    assert item["correct"] == indices[0]
    assert len(indices) == len(set(indices)) and set(indices) <= set(range(4))
    return [
        item["stt"], item["typeLabel"], item["originalCognitiveLevel"],
        item["topic"], item["prompt"],
        "\n".join(f"{letter}. {value}" for letter, value in zip("ABCD", options)),
        ", ".join("ABCD"[n] for n in indices), item["source"], item["explanation"]
    ]


def check(report):
    data = Path('.local/mln131/bank.json').read_bytes()
    bank = json.loads(data)
    assert sha256(data).hexdigest() == PRIVATE
    assert bank['version'] == 'mln131-an-binh-ch5-r1'
    assert bank['digest'] == EXPECTED
    source = Path('docs/defense-v2_2/QUESTION_ALLOCATION.csv')
    with source.open(encoding='utf-8-sig', newline='') as stream:
        _, *rows = csv.reader(stream)
    table = {int(r[0]): r for r in rows}
    items = sorted(bank['items'], key=lambda item: item['stt'])
    assert len(items) == len(table) == len(rows) == 45
    raw = bytearray()
    positions = set()
    cardinality = Counter()
    for index, item in enumerate(items, start=1):
        assert item['stt'] == index and item['id'] == f'AB05-{index:03d}'
        assert item['revision'] == 1 and item['profile'] == 'an-binh'
        assert item['pool'] == 'solo' and item['sourceRef'] == 'mln131-t0'
        chapter, wave, tier = item['campaign']+1, item['wave']+1, item['tier']
        assert chapter in range(1,4) and wave in range(1,6) and tier in range(3)
        assert item['gameDifficulty'] == TIERS[tier]
        positions.add((chapter, wave, tier))
        cardinality[len(item['correctIndices'])] += 1
        cells = restore(item)
        assert table[index] == [str(index), str(chapter), str(wave), TIERS[tier], *cells[1:4], cells[7]]
        row = dict(chapter=chapter, wave=wave, difficulty=TIERS[tier], cells=cells)
        raw.extend(json.dumps(row, ensure_ascii=False, separators=(',', ':')).encode('utf-8') + b'\n')
    actual = sha256(raw).hexdigest()
    assert actual == EXPECTED
    assert len(positions) == 45 and cardinality == {1:38, 2:4, 3:3}
    report.update({
        'release': bank['version'], 'convertedSha256': sha256(data).hexdigest(),
        'comparison': source.as_posix(), 'allocationSha256': sha256(source.read_bytes()).hexdigest(),
        'reconstructedSha256': actual, 'expectedSha256': EXPECTED, 'payloadBytes': len(raw),
        'serialization': 'STT ascending, chapter/wave/difficulty/cells, compact JSON, UTF-8, LF after every record',
        'rawSourceRead': False, 'columns': 9, 'rows': len(items), 'orderedPositions': len(positions),
        'difficulty': [sum(item['tier'] == t for item in items) for t in range(3)],
        'cardinality': dict(cardinality)
    })


if __name__ == '__main__':
    assert __debug__
    now = datetime.now(timezone.utc)
    run = 'baseline-' + now.strftime('%Y-%m-%dT%H-%M-%SZ-') + uuid4().hex[:6]
    folder = Path('artifacts/qa/defense-v2_3/P06') / run
    folder.mkdir()
    result = {
        'run': run, 'phase': 'P06', 'start': now.isoformat(), 'status': 'FAIL',
        'toolSha256': sha256(Path(__file__).read_bytes()).hexdigest(),
        'command': ['python', 'tools/v23/class/baseline.py'],
        'scope': 'offline baseline reverse conversion, no running services required'
    }
    try:
        check(result)
        result['status'] = 'PASS'
    finally:
        result['end'] = datetime.now(timezone.utc).isoformat()
        (folder / 'run.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
        print(run, result['status'])
